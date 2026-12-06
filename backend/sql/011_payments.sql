/* PayHero payments: charge calculation, payment lifecycle, ticket read.
   Run after 010_sensor_health.sql. */

/* 1. Extra payment columns for PayHero */
alter table payments
  add column if not exists payhero_reference text unique,
  add column if not exists phone_last4 text,
  add column if not exists failure_reason text,
  add column if not exists updated_at timestamptz not null default now();

/* At most one pending payment per ticket (blocks double charging) */
create unique index if not exists one_pending_payment_per_ticket
  on payments (ticket_id)
  where status = 'pending';

/* 2. Charge: whole hours after the free minutes, at the location rate.
      Internal helper, not callable through the API. */
create function calculate_charge(p_ticket_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case
    when t.parked_at is null or t.exited_at is null then 0
    else
      ceil(
        greatest(
          0,
          ceil(extract(epoch from (t.exited_at - t.parked_at)) / 60.0) - l.free_minutes
        ) / 60.0
      ) * l.rate_per_hour_kes
  end
  from tickets t
  join locations l on l.id = t.location_id
  where t.id = p_ticket_id;
$$;

revoke all on function calculate_charge(uuid) from public, anon, authenticated;
grant execute on function calculate_charge(uuid) to service_role;

/* 3. Read one ticket by its secret id. Never look up by ticket_no. */
create function get_ticket(p_ticket_id uuid)
returns table (
  ticket_id uuid,
  ticket_no text,
  location_id uuid,
  bay_id uuid,
  bay_label text,
  status text,
  entered_at timestamptz,
  reserved_until timestamptz,
  parked_at timestamptz,
  exited_at timestamptz,
  amount_kes numeric,
  payment_status text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    t.id,
    t.ticket_number,
    t.location_id,
    t.bay_id,
    b.label,
    /* a reservation past its deadline reads as expired */
    case when t.status = 'reserved' and t.reserved_until <= now()
         then 'expired' else t.status end,
    t.entered_at,
    t.reserved_until,
    t.parked_at,
    t.exited_at,
    case when t.status = 'exited' then calculate_charge(t.id) else t.amount_kes end,
    (select p.status from payments p
      where p.ticket_id = t.id
      order by p.created_at desc limit 1)
  from tickets t
  left join bays b on b.id = t.bay_id
  where t.id = p_ticket_id;
$$;

revoke all on function get_ticket(uuid) from public, authenticated;
grant execute on function get_ticket(uuid) to anon, service_role;

/* 4. A stay inside the free period costs nothing: close the ticket directly. */
create function settle_free_exit(p_ticket_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update tickets
  set status = 'paid', amount_kes = 0
  where id = p_ticket_id
    and status = 'exited'
    and calculate_charge(id) = 0;
  return found;
end;
$$;

revoke all on function settle_free_exit(uuid) from public, authenticated;
grant execute on function settle_free_exit(uuid) to anon, service_role;

/* 5. Start a payment. Called only by the pay-start Edge Function. */
create function begin_payment(p_ticket_id uuid, p_phone_last4 text)
returns table (payment_id uuid, amount numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_amount numeric;
  v_payment_id uuid;
begin
  select status into v_status
  from tickets where id = p_ticket_id
  for update;

  if v_status is null or v_status <> 'exited' then
    raise exception 'Ticket is not ready for payment';
  end if;

  v_amount := calculate_charge(p_ticket_id);
  if v_amount <= 0 then
    raise exception 'Nothing to pay';
  end if;

  /* A prompt sent under 90 seconds ago is still live: do not send another.
     An older pending one has timed out on the phone, so retire it. */
  if exists (
    select 1 from payments
    where ticket_id = p_ticket_id and status = 'pending'
      and created_at > now() - interval '90 seconds'
  ) then
    raise exception 'Payment already pending';
  end if;

  update payments
  set status = 'failed', failure_reason = 'Timed out', updated_at = now()
  where ticket_id = p_ticket_id and status = 'pending';

  insert into payments (ticket_id, amount_kes, phone_last4)
  values (p_ticket_id, v_amount, p_phone_last4)
  returning id into v_payment_id;

  update tickets set amount_kes = v_amount where id = p_ticket_id;

  return query select v_payment_id, v_amount;
end;
$$;

revoke all on function begin_payment(uuid, text) from public, anon, authenticated;
grant execute on function begin_payment(uuid, text) to service_role;

/* 6. Store PayHero's identifiers once the STK push is queued. */
create function attach_payhero_ref(
  p_payment_id uuid,
  p_reference text,
  p_checkout_request_id text
)
returns void
language sql
security definer
set search_path = public
as $$
  update payments
  set payhero_reference = p_reference,
      mpesa_checkout_request_id = nullif(p_checkout_request_id, ''),
      updated_at = now()
  where id = p_payment_id and status = 'pending';
$$;

revoke all on function attach_payhero_ref(uuid, text, text) from public, anon, authenticated;
grant execute on function attach_payhero_ref(uuid, text, text) to service_role;

/* 7. Finish a payment. Safe to call many times (callback retries, polling).
      The amount is always the one we stored, never one sent by a caller. */
create function complete_payment(
  p_payment_id uuid,
  p_success boolean,
  p_receipt text,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_ticket_id uuid;
begin
  select status, ticket_id into v_status, v_ticket_id
  from payments where id = p_payment_id
  for update;

  if v_status is null then
    raise exception 'Unknown payment';
  end if;

  /* Already settled: report the stored result, change nothing */
  if v_status <> 'pending' then
    return v_status;
  end if;

  if p_success then
    update payments
    set status = 'success',
        mpesa_receipt = nullif(p_receipt, ''),
        updated_at = now()
    where id = p_payment_id;

    update tickets set status = 'paid'
    where id = v_ticket_id and status = 'exited';

    return 'success';
  end if;

  update payments
  set status = 'failed',
      failure_reason = left(coalesce(p_reason, 'Payment failed'), 200),
      updated_at = now()
  where id = p_payment_id;

  return 'failed';
end;
$$;

revoke all on function complete_payment(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function complete_payment(uuid, boolean, text, text) to service_role;
