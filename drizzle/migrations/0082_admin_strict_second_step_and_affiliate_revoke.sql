CREATE OR REPLACE FUNCTION public.admin_mfa_ok()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT auth.uid() IS NOT NULL
     AND coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
     AND EXISTS (
       SELECT 1 FROM auth.mfa_factors f
        WHERE f.user_id = auth.uid() AND f.status = 'verified'
     );
$$;

COMMENT ON FUNCTION public.admin_mfa_ok() IS
  'Strict second-step check for platform admins: true only for an aal2 session of a user with a verified factor. Unlike mfa_ok(), an account with no factor does not pass.';

REVOKE ALL ON FUNCTION public.admin_mfa_ok() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mfa_ok() TO authenticated, service_role;

-- The July revoke drifted on the live database: re-apply it.
REVOKE ALL ON FUNCTION public.increment_affiliate_click(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_affiliate_click(text) TO service_role;

DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public.increment_affiliate_click(text)', 'execute')
     OR has_function_privilege('anon', 'public.increment_affiliate_click(text)', 'execute') THEN
    RAISE EXCEPTION 'increment_affiliate_click is still callable by a browser role';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.increment_affiliate_click(text)', 'execute') THEN
    RAISE EXCEPTION 'service_role lost increment_affiliate_click';
  END IF;
  IF has_function_privilege('anon', 'public.admin_mfa_ok()', 'execute') THEN
    RAISE EXCEPTION 'admin_mfa_ok is callable by anon';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.admin_mfa_ok()', 'execute') THEN
    RAISE EXCEPTION 'authenticated cannot call admin_mfa_ok';
  END IF;
  -- No session: must be false, never null.
  IF public.admin_mfa_ok() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'admin_mfa_ok must be false without a session';
  END IF;
END $$;