-- Bulk email to members, sent from Admin -> Member emails.
-- member_broadcasts holds each email (subject and the uploaded HTML).
-- member_broadcast_recipients holds one row per address per email: the list is
-- fixed when sending starts, every address is claimed exactly once, and the
-- row records what happened to it. Both tables are for the server only.

CREATE TABLE public.member_broadcasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 200),
  html text NOT NULL CHECK (octet_length(html) BETWEEN 1 AND 512000),
  text_body text NOT NULL,
  file_name text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'sent')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_by uuid,
  started_at timestamptz,
  finished_at timestamptz
);

CREATE TABLE public.member_broadcast_recipients (
  broadcast_id uuid NOT NULL REFERENCES public.member_broadcasts (id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(email)),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  tries integer NOT NULL DEFAULT 0,
  error text,
  claimed_at timestamptz,
  sent_at timestamptz,
  PRIMARY KEY (broadcast_id, email)
);
CREATE INDEX member_broadcast_recipients_status_idx
  ON public.member_broadcast_recipients (broadcast_id, status);

REVOKE ALL ON TABLE public.member_broadcasts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.member_broadcast_recipients FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.member_broadcasts TO service_role;
GRANT ALL ON public.member_broadcast_recipients TO service_role;
ALTER TABLE public.member_broadcasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_broadcast_recipients ENABLE ROW LEVEL SECURITY;

-- Hands out the next addresses to send to. Each waiting row is given to one
-- caller only: two admins (or two tabs) sending at once can never both get
-- the same address, so nobody receives a second copy.
CREATE FUNCTION public.claim_member_broadcast_batch(_broadcast_id uuid, _limit integer)
RETURNS TABLE (email text)
LANGUAGE sql
VOLATILE
SET search_path = public
AS $$
  UPDATE public.member_broadcast_recipients r
     SET status = 'sending', tries = r.tries + 1, claimed_at = now()
   WHERE r.broadcast_id = _broadcast_id
     AND r.email IN (
       SELECT q.email
         FROM public.member_broadcast_recipients q
         JOIN public.member_broadcasts b ON b.id = q.broadcast_id AND b.status = 'sending'
        WHERE q.broadcast_id = _broadcast_id AND q.status = 'queued'
        ORDER BY q.email
        LIMIT greatest(1, least(coalesce(_limit, 25), 100))
        FOR UPDATE OF q SKIP LOCKED
     )
  RETURNING r.email;
$$;

-- How many addresses of each email are in each state.
CREATE FUNCTION public.member_broadcast_counts(_broadcast_ids uuid[])
RETURNS TABLE (broadcast_id uuid, status text, n bigint)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT r.broadcast_id, r.status, count(*)
    FROM public.member_broadcast_recipients r
   WHERE r.broadcast_id = ANY (_broadcast_ids)
   GROUP BY r.broadcast_id, r.status;
$$;

REVOKE ALL ON FUNCTION public.claim_member_broadcast_batch(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_broadcast_counts(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_member_broadcast_batch(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.member_broadcast_counts(uuid[]) TO service_role;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['public.member_broadcasts', 'public.member_broadcast_recipients'] LOOP
    IF has_table_privilege('anon', t, 'SELECT') OR has_table_privilege('authenticated', t, 'SELECT')
       OR has_table_privilege('anon', t, 'INSERT') OR has_table_privilege('authenticated', t, 'INSERT')
       OR has_table_privilege('authenticated', t, 'UPDATE') OR has_table_privilege('authenticated', t, 'DELETE') THEN
      RAISE EXCEPTION '% must be service-role only', t;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.claim_member_broadcast_batch(uuid, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.claim_member_broadcast_batch(uuid, integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.member_broadcast_counts(uuid[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.member_broadcast_counts(uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'member broadcast functions must be service-role only';
  END IF;
END $$;
