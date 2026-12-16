-- PENDING: apply only after every admin account has a verified second factor,
-- in the same window as 01. Admin role only; the merchant role is untouched.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR _user_id IS DISTINCT FROM auth.uid() THEN
    RETURN false;
  END IF;
  IF NOT public.is_active_user(_user_id) THEN
    RETURN false;
  END IF;
  IF _role = 'admin' AND public.admin_mfa_ok() IS NOT TRUE THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role AND revoked_at IS NULL
  );
END;
$$;

-- Self-test. Fixtures are rolled back by raising a custom SQLSTATE inside a
-- sub-block (same pattern as 0081). It proves:
--   * an active merchant owner keeps level 4 on their own store,
--   * an admin session WITHOUT the second step is not an admin (the lock),
--   * an admin session WITH the second step and a verified factor is (the key),
--   * a closed owner gets level 0.
DO $$
DECLARE
  v_owner uuid; v_store uuid; v_admin uuid; v_admin_mfa uuid; v_level int;
BEGIN
  SELECT s.owner_id, s.id INTO v_owner, v_store
    FROM public.stores s JOIN public.profiles p ON p.user_id = s.owner_id
   WHERE p.deactivated_at IS NULL AND s.deactivated_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = s.owner_id AND r.role = 'admin')
   LIMIT 1;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'self-test: no active merchant store found'; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SELECT public.store_access_level(v_store) INTO v_level;
  IF v_level IS DISTINCT FROM 4 THEN RAISE EXCEPTION 'self-test: active owner lost access (level %)', v_level; END IF;

  -- The lock: any active admin at aal1 is refused.
  SELECT r.user_id INTO v_admin
    FROM public.user_roles r JOIN public.profiles p ON p.user_id = r.user_id
   WHERE r.role = 'admin' AND r.revoked_at IS NULL AND p.deactivated_at IS NULL
   LIMIT 1;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'self-test: no active admin found'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  IF public.has_role(v_admin, 'admin') THEN RAISE EXCEPTION 'self-test: admin without second step still passes'; END IF;

  -- The key: an active admin with a verified factor at aal2 is accepted.
  SELECT r.user_id INTO v_admin_mfa
    FROM public.user_roles r JOIN public.profiles p ON p.user_id = r.user_id
   WHERE r.role = 'admin' AND r.revoked_at IS NULL AND p.deactivated_at IS NULL
     AND EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = r.user_id AND f.status = 'verified')
   LIMIT 1;
  IF v_admin_mfa IS NULL THEN RAISE EXCEPTION 'self-test: no admin with a verified second factor; applying this would lock every admin out'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_mfa, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_mfa::text, true);
  IF public.has_role(v_admin_mfa, 'admin') IS NOT TRUE THEN RAISE EXCEPTION 'self-test: admin with second step is refused'; END IF;
  -- Same admin, same factor, but aal1: refused.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_mfa, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  IF public.has_role(v_admin_mfa, 'admin') THEN RAISE EXCEPTION 'self-test: enrolled admin at aal1 still passes'; END IF;
  -- The merchant role is untouched by the second-step rule.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  IF public.has_role(v_owner, 'admin') THEN RAISE EXCEPTION 'self-test: merchant passes as admin'; END IF;

  BEGIN
    UPDATE public.profiles SET deactivated_at = now() WHERE user_id = v_owner;
    SELECT public.store_access_level(v_store) INTO v_level;
    IF v_level IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'self-test: closed owner still has level %', v_level; END IF;
    RAISE EXCEPTION USING ERRCODE = 'ZX002', MESSAGE = 'rollback self-test fixtures';
  EXCEPTION WHEN SQLSTATE 'ZX002' THEN NULL;
  END;

  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;
