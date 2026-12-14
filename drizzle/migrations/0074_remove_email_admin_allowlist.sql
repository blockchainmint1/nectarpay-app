DROP TRIGGER IF EXISTS on_auth_user_created_grant_bm_admin ON auth.users;
DROP TRIGGER IF EXISTS on_auth_user_confirmed_grant_bm_admin ON auth.users;
DROP FUNCTION IF EXISTS public.grant_admin_for_allowlisted_email();