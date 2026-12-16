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

-- Self-test, rolled back by raising inside a sub-block: an active owner keeps
-- level 4 on their own store, a closed owner gets 0, and an admin session
-- without the second step is not an admin.
DO $$
DECLARE
  v_owner uuid; v_store uuid; v_admin uuid; v_level int;
BEGIN
  SELECT s.owner_id, s.id INTO v_owner, v_store
    FROM public.stores s JOIN public.profiles p ON p.id = s.owner_id
   WHERE p.deactivated_at IS NULL AND s.deactivated_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = s.owner_id AND r.role = 'admin')
   LIMIT 1;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'self-test: no active merchant store found'; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  SELECT public.store_access_level(v_store) INTO v_level;
  IF v_level IS DISTINCT FROM 4 THEN RAISE EXCEPTION 'self-test: active owner lost access (level %)', v_level; END IF;

  SELECT r.user_id INTO v_admin FROM public.user_roles r WHERE r.role = 'admin' AND r.revoked_at IS NULL LIMIT 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  IF public.has_role(v_admin, 'admin') THEN RAISE EXCEPTION 'self-test: admin without second step still passes'; END IF;

  BEGIN
    UPDATE public.profiles SET deactivated_at = now() WHERE id = v_owner;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated', 'aal', 'aal1')::text, true);
    SELECT public.store_access_level(v_store) INTO v_level;
    IF v_level IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'self-test: closed owner still has level %', v_level; END IF;
    RAISE EXCEPTION 'rollback-fixture';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'rollback-fixture' THEN RAISE; END IF;
  END;

  PERFORM set_config('request.jwt.claims', '', true);
END $$;
