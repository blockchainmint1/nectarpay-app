CREATE UNIQUE INDEX IF NOT EXISTS store_invites_token_store_idx ON public.store_invites (token_hash, store_id);
DROP INDEX IF EXISTS public.store_invites_token_idx;