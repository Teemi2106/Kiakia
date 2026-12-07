-- 0117 added this deferred ledger guard after the earlier PostgREST commit
-- role-reset hardening in 0059. Constraint triggers run at COMMIT, after
-- PostgREST has reset the request role to authenticator; the trigger must
-- therefore use its owner's privileges to inspect accounts and ledger rows.
-- Keep the balance checks unchanged and pin the same safe search path used by
-- the other ledger constraint-trigger functions.
create or replace function public.check_wallet_hold_not_negative()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_balance bigint;
begin
  if not exists (
    select 1 from accounts
    where id = new.account_id and owner_type = 'platform' and owner_id is null and kind = 'wallet_hold'
  ) then
    return new;
  end if;

  select coalesce(sum(case when direction = 'credit' then amount_kobo else -amount_kobo end), 0)
  into v_balance
  from ledger_entries
  where account_id = new.account_id;

  if v_balance < 0 then
    raise exception 'The wallet hold account would be overdrawn (resulting balance % kobo)', v_balance
      using errcode = 'check_violation';
  end if;

  if new.order_id is not null then
    select coalesce(sum(case when direction = 'credit' then amount_kobo else -amount_kobo end), 0)
    into v_balance
    from ledger_entries
    where account_id = new.account_id and order_id = new.order_id;

    if v_balance < 0 then
      raise exception 'Order % would release more wallet money than it holds (resulting hold % kobo)', new.order_id, v_balance
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

comment on function public.check_wallet_hold_not_negative() is
  'Deferred constraint trigger: the platform wallet-hold account and each order share can never go negative. SECURITY DEFINER because PostgREST resets to authenticator before the deferred trigger runs at COMMIT; see 0059 and 0140.';
