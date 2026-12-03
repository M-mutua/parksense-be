/* 1. locations: which parking lots exist */
create table locations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null check (type in ('mall', 'supermarket', 'airport')),
  city text not null,
  free_minutes int not null default 30 check (free_minutes >= 0),
  rate_per_hour_kes numeric(10,2) not null check (rate_per_hour_kes >= 0),
  reserve_timeout_minutes int not null default 5 check (reserve_timeout_minutes > 0)
);

/* 2. bays: the parking spaces inside each lot */
create table bays (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations(id) on delete cascade,
  label text not null,
  sensor_id text unique,
  sensor_occupied boolean not null default false,
  sensor_updated_at timestamptz,
  unique (location_id, label)
);

/* 3. tickets: who is parked where, and since when */
create table tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_number text not null unique,
  location_id uuid not null references locations(id),
  bay_id uuid references bays(id),
  status text not null default 'issued'
    check (status in ('issued', 'reserved', 'parked', 'paid', 'expired')),
  entered_at timestamptz not null default now(),
  reserved_until timestamptz,
  parked_at timestamptz,
  exited_at timestamptz,
  amount_kes numeric(10,2) check (amount_kes >= 0)
);

/* Only one active ticket can hold a bay at a time */
create unique index one_active_ticket_per_bay
  on tickets (bay_id)
  where status in ('reserved', 'parked');

/* 4. payments: has a ticket been paid */
create table payments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references tickets(id),
  method text not null default 'mpesa',
  amount_kes numeric(10,2) not null check (amount_kes >= 0),
  mpesa_checkout_request_id text unique,
  mpesa_receipt text unique,
  status text not null default 'pending'
    check (status in ('pending', 'success', 'failed')),
  created_at timestamptz not null default now()
);

/* Lock every table. Nobody can use them through the API until we add rules. */
alter table locations enable row level security;
alter table bays enable row level security;
alter table tickets enable row level security;
alter table payments enable row level security;