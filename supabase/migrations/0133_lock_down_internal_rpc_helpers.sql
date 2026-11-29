-- Internal defaults/helpers are callable through PostgREST unless EXECUTE is
-- revoked. In particular, next_order_code() advances order_code_seq; leaving
-- it public lets anonymous callers consume order codes without placing orders.
-- The only order-creation path is the server-side place_order() RPC, which
-- runs with the function owner's privileges. Keep service_role access for
-- trusted operational tooling.

revoke all privileges on function public.next_order_code() from public, anon, authenticated;
grant execute on function public.next_order_code() to service_role;

revoke all privileges on sequence public.order_code_seq from public, anon, authenticated;
grant usage, select on sequence public.order_code_seq to service_role;

-- This SECURITY DEFINER helper only supplies the internal dispatch timeout.
-- It is used by dispatch functions and the offer default, not as a public RPC.
revoke all privileges on function public._dispatch_offer_ttl() from public, anon, authenticated;
grant execute on function public._dispatch_offer_ttl() to service_role;
