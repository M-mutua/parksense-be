create sequence ticket_number_seq;

create function issue_ticket(p_location_id uuid)
returns table (ticket_id uuid, ticket_no text)
language sql
security definer
set search_path = public
as $$
  insert into tickets (ticket_number, location_id)
  values (
    'PK' || lpad(nextval('ticket_number_seq')::text, 6, '0'),
    p_location_id
  )
  returning id, ticket_number;
$$;

revoke all on function issue_ticket(uuid) from public;
grant execute on function issue_ticket(uuid) to anon;