-- PENDING: apply only after the build that reads this count with the server key is published.
-- (The older published build calls it with the public key and waives the limit on error.)
REVOKE ALL ON FUNCTION public.fast_enrollment_ip_recent(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fast_enrollment_ip_recent(text, integer) TO service_role;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.fast_enrollment_ip_recent(text, integer)', 'execute')
     OR has_function_privilege('authenticated', 'public.fast_enrollment_ip_recent(text, integer)', 'execute') THEN
    RAISE EXCEPTION 'fast_enrollment_ip_recent is still callable by a browser role';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.fast_enrollment_ip_recent(text, integer)', 'execute') THEN
    RAISE EXCEPTION 'service_role lost fast_enrollment_ip_recent';
  END IF;
END $$;
