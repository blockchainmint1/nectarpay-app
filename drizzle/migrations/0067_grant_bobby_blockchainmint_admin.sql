INSERT INTO public.user_roles (user_id, role)
SELECT p.user_id, 'admin'::public.app_role
FROM public.profiles p
WHERE lower(p.email) = lower('bobby@blockchainmint.com')
  AND p.deactivated_at IS NULL
ON CONFLICT (user_id, role) DO NOTHING;