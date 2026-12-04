/* Drivers (anonymous visitors) may read lots and bays. */
create policy "Anyone can read locations"
  on locations for select
  to anon
  using (true);

create policy "Anyone can read bays"
  on bays for select
  to anon
  using (true);

/* tickets and payments: no policy on purpose. They stay locked. */