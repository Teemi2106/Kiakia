-- The admin settlement page uses the server-side service-role client to read
-- this policy. Keep anonymous access revoked and add the explicitly required
-- server-role grant without broadening client access.
grant execute on function public.get_settlement_policy() to service_role;
