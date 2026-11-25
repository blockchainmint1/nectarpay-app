ALTER TABLE public.egiving_recipients
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS page_url text,
  ADD COLUMN IF NOT EXISTS give_url text,
  ADD COLUMN IF NOT EXISTS coin_id text,
  ADD COLUMN IF NOT EXISTS website text,
  ADD COLUMN IF NOT EXISTS logo_url text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.egiving_recipients'::regclass
      AND conname = 'egiving_recipients_category_check'
  ) THEN
    ALTER TABLE public.egiving_recipients
      ADD CONSTRAINT egiving_recipients_category_check
      CHECK (category IS NULL OR category IN ('church', 'school', 'booster_club', 'nonprofit', 'other'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS egiving_recipients_slug_idx
  ON public.egiving_recipients (lower(slug))
  WHERE slug IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS egiving_recipients_active_slug_uidx
  ON public.egiving_recipients (lower(slug))
  WHERE slug IS NOT NULL AND active = true;

DROP POLICY IF EXISTS "Admins manage eGiving recipients" ON public.egiving_recipients;
DROP POLICY IF EXISTS "Admins read eGiving recipients" ON public.egiving_recipients;

CREATE POLICY "Admins read eGiving recipients"
  ON public.egiving_recipients
  FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

REVOKE INSERT, UPDATE, DELETE ON public.egiving_recipients FROM authenticated;
GRANT SELECT ON public.egiving_recipients TO authenticated;
GRANT ALL ON public.egiving_recipients TO service_role;