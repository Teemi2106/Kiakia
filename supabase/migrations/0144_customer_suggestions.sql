-- Customer ideas are private to the platform team.
create table public.customer_suggestions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references auth.users(id) on delete cascade,
  message text not null check (char_length(trim(message)) between 10 and 2000),
  created_at timestamptz not null default now()
);
create index customer_suggestions_customer_created_idx on public.customer_suggestions (customer_id, created_at desc);
alter table public.customer_suggestions enable row level security;
revoke all on public.customer_suggestions from anon, authenticated;

create function public.submit_customer_suggestion(p_message text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'authentication required'; end if;
  if p_message is null or char_length(trim(p_message)) not between 10 and 2000 then
    raise exception 'invalid suggestion';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text, 0));
  if (select count(*) from public.customer_suggestions where customer_id = v_user and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate limit reached';
  end if;
  insert into public.customer_suggestions (customer_id, message) values (v_user, trim(p_message));
end; $$;
revoke all on function public.submit_customer_suggestion(text) from public, anon;
grant execute on function public.submit_customer_suggestion(text) to authenticated;

create function public.list_customer_suggestions()
returns table (id uuid, customer_id uuid, message text, created_at timestamptz)
language sql security definer set search_path = '' as $$
  select s.id, s.customer_id, s.message, s.created_at from public.customer_suggestions s order by s.created_at desc limit 200;
$$;
revoke all on function public.list_customer_suggestions() from public, anon, authenticated;
grant execute on function public.list_customer_suggestions() to service_role;
