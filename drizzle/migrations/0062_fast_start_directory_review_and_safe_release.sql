ALTER TABLE public.fast_enrollments ADD COLUMN directory_approved_at timestamptz, ADD COLUMN directory_approved_by uuid, ADD COLUMN released_at timestamptz, ADD COLUMN released_by uuid;
GRANT SELECT (directory_approved_at,directory_approved_by,released_at,released_by) ON public.fast_enrollments TO authenticated;
UPDATE public.fast_enrollments f SET directory_approved_at=now() FROM public.stores s WHERE f.store_id=s.id AND f.status='activated' AND s.listing_visibility <> 'hidden';
CREATE UNIQUE INDEX fast_enrollments_live_coin_key ON public.fast_enrollments(coin_id) WHERE released_at IS NULL;
CREATE UNIQUE INDEX fast_enrollments_live_address_key ON public.fast_enrollments(tsd_address) WHERE released_at IS NULL;
DROP INDEX public.fast_enrollments_coin_id_key;
DROP INDEX public.fast_enrollments_tsd_address_key;
CREATE OR REPLACE FUNCTION public.fast_enrollment_coin_taken(_coin_id text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ SELECT EXISTS(SELECT 1 FROM public.fast_enrollments WHERE coin_id=_coin_id AND released_at IS NULL); $$;
CREATE OR REPLACE FUNCTION public.activate_fast_sticker(_id uuid,_manager uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.fast_enrollments%ROWTYPE; sid uuid;
BEGIN
 SELECT * INTO f FROM public.fast_enrollments WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR f.released_at IS NOT NULL THEN RAISE EXCEPTION 'Enrollment unavailable'; END IF;
 IF f.status='activated' THEN RETURN f.store_id; END IF;
 IF f.status <> 'pending' THEN RAISE EXCEPTION 'Enrollment is not pending'; END IF;
 IF substring(f.tsd_address from 2 for 6) <> f.coin_id THEN RAISE EXCEPTION 'Coin code mismatch'; END IF;
 INSERT INTO public.stores(owner_id,name,website,business_description,fiat_currency,business_address,business_city,business_region,business_country,business_postal_code,business_category,business_phone,egiving_enabled,listing_visibility,mempool_accept_slow,tsd_instant,tsd_instant_max_usd)
 VALUES(_manager,f.business_name,f.website,f.business_description,'USD',f.street,f.city,f.region,f.country,f.postal_code,f.category,f.phone,f.egiving_opt_in,'hidden',true,true,250) RETURNING id INTO sid;
 INSERT INTO public.chain_configs(store_id,chain,xpub_or_address,xpub,enabled,stables) VALUES(sid,'txc',f.tsd_address,NULL,true,ARRAY['TSD']);
 INSERT INTO public.store_notification_prefs(store_id,user_id,enabled,email_enabled,email_address,telegram_enabled,events) VALUES(sid,_manager,true,true,f.email,false,'{"invoice_paid":true,"invoice_underpaid":true,"invoice_overpaid":true}'::jsonb);
 UPDATE public.fast_enrollments SET store_id=sid,status='activated',activated_at=now() WHERE id=_id;
 RETURN sid;
END $$;
CREATE OR REPLACE FUNCTION public.guard_fast_directory_listing() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.listing_visibility <> 'hidden' AND EXISTS(SELECT 1 FROM public.fast_enrollments f WHERE f.store_id=NEW.id AND f.released_at IS NULL AND f.directory_approved_at IS NULL) THEN RAISE EXCEPTION 'Fast Start directory listing needs administrator approval'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_fast_directory_listing BEFORE INSERT OR UPDATE OF listing_visibility ON public.stores FOR EACH ROW EXECUTE FUNCTION public.guard_fast_directory_listing();
CREATE OR REPLACE FUNCTION public.review_fast_enrollment(_id uuid,_actor uuid,_action text,_manager uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.fast_enrollments%ROWTYPE; s public.stores%ROWTYPE;
BEGIN
 IF NOT public.has_role(_actor,'admin'::public.app_role) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 SELECT * INTO f FROM public.fast_enrollments WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR f.released_at IS NOT NULL THEN RAISE EXCEPTION 'Enrollment unavailable'; END IF;
 IF f.store_id IS NOT NULL THEN SELECT * INTO s FROM public.stores WHERE id=f.store_id FOR UPDATE; END IF;
 IF _action='approve_directory' THEN
  IF f.status <> 'activated' OR f.store_id IS NULL OR s.deactivated_at IS NOT NULL OR NOT f.directory_opt_in THEN RAISE EXCEPTION 'Only live merchants who requested listing can be approved'; END IF;
  UPDATE public.fast_enrollments SET directory_approved_at=now(),directory_approved_by=_actor WHERE id=_id;
  UPDATE public.stores SET listing_visibility='full' WHERE id=f.store_id;
 ELSIF _action='release' THEN
  IF f.store_id IS NOT NULL AND (s.owner_id IS DISTINCT FROM _manager OR EXISTS(SELECT 1 FROM public.store_members WHERE store_id=f.store_id) OR EXISTS(SELECT 1 FROM public.invoices WHERE store_id=f.store_id) OR EXISTS(SELECT 1 FROM public.terminals WHERE store_id=f.store_id) OR EXISTS(SELECT 1 FROM public.api_keys WHERE store_id=f.store_id)) THEN RAISE EXCEPTION 'This store has sales, devices, keys or merchant ownership. Release requires manual review'; END IF;
  IF f.store_id IS NOT NULL THEN
   UPDATE public.stores SET deactivated_at=coalesce(deactivated_at,now()),listing_visibility='hidden' WHERE id=f.store_id;
   UPDATE public.store_notification_prefs SET enabled=false WHERE store_id=f.store_id;
   DELETE FROM public.telegram_bind_codes WHERE store_id=f.store_id;
  END IF;
  UPDATE public.fast_enrollments SET status='cancelled',released_at=now(),released_by=_actor WHERE id=_id;
 ELSE RAISE EXCEPTION 'Unknown review action'; END IF;
 INSERT INTO public.security_events(kind,actor_id,detail) VALUES('fast_start_review',_actor,jsonb_build_object('action',_action,'enrollment_id',f.id,'store_id',f.store_id,'coin_id',f.coin_id));
END $$;
REVOKE ALL ON FUNCTION public.review_fast_enrollment(uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.review_fast_enrollment(uuid,uuid,text,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.activate_fast_sticker(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.activate_fast_sticker(uuid,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.guard_fast_directory_listing() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.create_sticker_invoice(_code text,_amount numeric,_excluded text[]) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.fast_enrollments%ROWTYPE; iid uuid;
BEGIN
 SELECT * INTO f FROM public.fast_enrollments WHERE coin_id=_code AND released_at IS NULL FOR UPDATE;
 IF NOT FOUND OR f.status <> 'activated' OR f.store_id IS NULL THEN RAISE EXCEPTION 'Merchant not activated'; END IF;
 IF _amount IS NULL OR _amount <= 0 OR _amount <> round(_amount,2) THEN RAISE EXCEPTION 'Amount must be a positive amount in whole cents'; END IF;
 PERFORM 1 FROM public.stores WHERE id=f.store_id AND deactivated_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Merchant unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM public.invoices i JOIN public.sticker_invoice_guards g ON g.invoice_id=i.id WHERE i.address=f.tsd_address AND i.status IN ('pending','detected','underpaid') AND i.expires_at>now()) THEN RAISE EXCEPTION 'Another shopper is paying. Please try again shortly.'; END IF;
 INSERT INTO public.invoices(store_id,chain,token_symbol,fiat_amount,fiat_currency,crypto_amount,rate,address,status,description,expires_at,address_index,derivation_index) VALUES(f.store_id,'txc','TSD',_amount,'USD',_amount,1,f.tsd_address,'pending','Sticker payment · '||f.coin_id,now()+interval '15 minutes',0,0) RETURNING id INTO iid;
 INSERT INTO public.sticker_invoice_guards(invoice_id,excluded_txids) VALUES(iid,_excluded);
 RETURN iid;
END $$;
REVOKE ALL ON FUNCTION public.create_sticker_invoice(text,numeric,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_sticker_invoice(text,numeric,text[]) TO service_role;