-- 1. Restrictive two-step login (MFA) policies on card_partners
CREATE POLICY "Two-step login required (insert)"
  ON public.card_partners
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (public.mfa_ok());

CREATE POLICY "Two-step login required (update)"
  ON public.card_partners
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (public.mfa_ok())
  WITH CHECK (public.mfa_ok());

CREATE POLICY "Two-step login required (delete)"
  ON public.card_partners
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (public.mfa_ok());

-- 2. Extend log_security_event() to audit card_partners changes (never logging secrets)
CREATE OR REPLACE FUNCTION public.log_security_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  actor uuid := COALESCE(auth.uid(), NULLIF(current_setting('nectar.actor_id', true), '')::uuid);
BEGIN
  IF TG_TABLE_NAME = 'stores' THEN
    IF NEW.webhook_url IS DISTINCT FROM OLD.webhook_url
       OR (NEW.webhook_secret IS DISTINCT FROM OLD.webhook_secret AND NEW.webhook_url IS NOT NULL) THEN
      INSERT INTO public.security_events (kind, store_id, actor_id, detail)
      VALUES ('webhook_changed', NEW.id, actor, jsonb_build_object(
        'old_url', OLD.webhook_url, 'new_url', NEW.webhook_url,
        'secret_changed', NEW.webhook_secret IS DISTINCT FROM OLD.webhook_secret));
    END IF;
  ELSIF TG_TABLE_NAME = 'user_roles' THEN
    IF NEW.role = 'admin'::app_role AND (TG_OP = 'INSERT' OR OLD.role IS DISTINCT FROM NEW.role) THEN
      INSERT INTO public.security_events (kind, store_id, actor_id, detail)
      VALUES ('admin_granted', NULL, actor, jsonb_build_object('user_id', NEW.user_id));
    END IF;
  ELSIF TG_TABLE_NAME = 'store_members' THEN
    IF NEW.role = 'admin'::store_member_role AND (TG_OP = 'INSERT' OR OLD.role IS DISTINCT FROM NEW.role) THEN
      INSERT INTO public.security_events (kind, store_id, actor_id, detail)
      VALUES ('store_admin_added', NEW.store_id, actor, jsonb_build_object('user_id', NEW.user_id));
    END IF;
  ELSIF TG_TABLE_NAME = 'api_keys' THEN
    INSERT INTO public.security_events (kind, store_id, actor_id, detail)
    VALUES ('api_key_created', NEW.store_id, actor, jsonb_build_object('label', NEW.label, 'prefix', NEW.prefix));
  ELSIF TG_TABLE_NAME = 'terminals' THEN
    INSERT INTO public.security_events (kind, store_id, actor_id, detail)
    VALUES ('terminal_paired', NEW.store_id, actor, jsonb_build_object('label', NEW.label, 'device_model', NEW.device_model));
  ELSIF TG_TABLE_NAME = 'card_partners' THEN
    IF TG_OP = 'DELETE' THEN
      INSERT INTO public.security_events (kind, store_id, actor_id, detail)
      VALUES ('card_partner_changed', NULL, actor, jsonb_build_object(
        'action', 'removed', 'partner_id', OLD.id, 'name', OLD.name));
      RETURN OLD;
    ELSE
      INSERT INTO public.security_events (kind, store_id, actor_id, detail)
      VALUES ('card_partner_changed', NULL, actor, jsonb_build_object(
        'action', CASE WHEN TG_OP = 'INSERT' THEN 'added' ELSE 'updated' END,
        'partner_id', NEW.id,
        'name', NEW.name,
        'active', NEW.active,
        'is_default', NEW.is_default,
        'secret_changed', TG_OP = 'UPDATE' AND NEW.secret IS DISTINCT FROM OLD.secret,
        'fingerprint', NEW.secret_fingerprint));
    END IF;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS card_partners_log_security_event ON public.card_partners;
CREATE TRIGGER card_partners_log_security_event
  AFTER INSERT OR UPDATE OR DELETE ON public.card_partners
  FOR EACH ROW EXECUTE FUNCTION public.log_security_event();

-- 3. Service-role-only helper so server-side partner secret writes attribute the actor
CREATE OR REPLACE FUNCTION public.set_card_partner_secret(
  _partner_id uuid,
  _secret text,
  _fingerprint text,
  _actor uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM set_config('nectar.actor_id', _actor::text, true);
  UPDATE public.card_partners
  SET secret = _secret,
      secret_fingerprint = _fingerprint,
      uses_legacy_secret = false
  WHERE id = _partner_id;
  PERFORM set_config('nectar.actor_id', '', true);
END $function$;

REVOKE ALL ON FUNCTION public.set_card_partner_secret(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_card_partner_secret(uuid, text, text, uuid) TO service_role;