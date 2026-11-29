-- pgTAP: internal SQL helpers must not be callable by app roles. In
-- particular, next_order_code() advances a sequence and must not be exposed
-- as an anonymous PostgREST RPC.

begin;
select plan(11);

select ok(not has_function_privilege('anon', 'public.next_order_code()', 'execute'),
  'anon cannot call next_order_code');
select ok(not has_function_privilege('authenticated', 'public.next_order_code()', 'execute'),
  'authenticated cannot call next_order_code');
select ok(has_function_privilege('service_role', 'public.next_order_code()', 'execute'),
  'service_role retains next_order_code for trusted operations');

select ok(not has_sequence_privilege('anon', 'public.order_code_seq', 'usage'),
  'anon cannot advance the order code sequence');
select ok(not has_sequence_privilege('authenticated', 'public.order_code_seq', 'usage'),
  'authenticated cannot advance the order code sequence');
select ok(not has_sequence_privilege('anon', 'public.order_code_seq', 'select'),
  'anon cannot inspect the order code sequence');
select ok(not has_sequence_privilege('authenticated', 'public.order_code_seq', 'select'),
  'authenticated cannot inspect the order code sequence');
select ok(has_sequence_privilege('service_role', 'public.order_code_seq', 'usage'),
  'service_role retains order code sequence usage');

select ok(not has_function_privilege('anon', 'public._dispatch_offer_ttl()', 'execute'),
  'anon cannot call the internal dispatch TTL helper');
select ok(not has_function_privilege('authenticated', 'public._dispatch_offer_ttl()', 'execute'),
  'authenticated cannot call the internal dispatch TTL helper');
select ok(has_function_privilege('service_role', 'public._dispatch_offer_ttl()', 'execute'),
  'service_role retains the dispatch TTL helper');

select * from finish();
rollback;
