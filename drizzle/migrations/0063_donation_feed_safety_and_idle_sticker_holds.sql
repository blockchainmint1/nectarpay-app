ALTER TABLE public.egiving_recipients ADD COLUMN pending_address text, ADD COLUMN pending_payload jsonb, ADD COLUMN pending_activates_at timestamptz, ADD COLUMN retired_at timestamptz;
ALTER TABLE public.sticker_invoice_guards ADD COLUMN hold_released_at timestamptz;
CREATE TABLE public.egiving_sync_reviews(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), snapshot jsonb NOT NULL, sent_at timestamptz NOT NULL, status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','superseded')), created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz, actor_id uuid);
GRANT SELECT ON public.egiving_sync_reviews TO authenticated;
GRANT ALL ON public.egiving_sync_reviews TO service_role;
ALTER TABLE public.egiving_sync_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins read donation reviews" ON public.egiving_sync_reviews FOR SELECT TO authenticated USING(public.has_role(auth.uid(),'admin'));
CREATE OR REPLACE FUNCTION public.apply_nectargive_snapshot(_snapshot jsonb, _approved boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE state public.hme_give_sync%ROWTYPE; item jsonb; prev public.egiving_recipients%ROWTYPE; dest text; issued timestamptz; active_total int; removed int; rid uuid; local_block boolean;
BEGIN
 SELECT * INTO state FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
 issued:=(_snapshot->>'sent_at')::timestamptz;
 IF issued>now()+interval '5 minutes' THEN RAISE EXCEPTION 'Snapshot timestamp is in the future'; END IF;
 IF NOT _approved AND state.last_issued_at IS NOT NULL AND issued<=state.last_issued_at THEN RETURN jsonb_build_object('ok',false,'error','Snapshot is stale or repeated','status',409); END IF;
 IF _approved AND issued IS DISTINCT FROM state.last_issued_at THEN RAISE EXCEPTION 'Review has been superseded by a newer snapshot'; END IF;
 SELECT count(*) INTO active_total FROM public.egiving_recipients WHERE kind='church' AND active AND NOT blocked;
 SELECT count(*) INTO removed FROM public.egiving_recipients r WHERE r.kind='church' AND r.active AND NOT r.blocked AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(_snapshot->'institutions') x WHERE (lower(x->>'slug')=lower(r.slug) OR x->>'donation_address'=r.address) AND (x->>'active')::boolean);
 IF NOT _approved THEN UPDATE public.egiving_sync_reviews SET status='superseded',reviewed_at=now() WHERE status='pending'; END IF;
 IF NOT _approved AND active_total>0 AND removed*2>active_total THEN
  INSERT INTO public.egiving_sync_reviews(snapshot,sent_at) VALUES(_snapshot,issued) RETURNING id INTO rid;
  UPDATE public.hme_give_sync SET last_issued_at=issued,last_attempt_at=now(),last_error='Donation-list removals await Admin → Give approval' WHERE id=1;
  INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','list_removal_pending','review_id',rid,'removed_count',removed));
  RETURN jsonb_build_object('ok',true,'count',jsonb_array_length(_snapshot->'institutions'),'pending_review',true,'review_id',rid);
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(_snapshot->'institutions') LOOP
  dest:=item->>'donation_address';
  IF dest='TnrA8dWd4eYZekRVHXZjmwMznEDsVGdpsg' OR EXISTS(SELECT 1 FROM public.egiving_recipients WHERE address=dest AND kind='program') THEN RAISE EXCEPTION 'Fixed program address cannot be changed'; END IF;
  IF EXISTS(SELECT 1 FROM public.egiving_recipients WHERE address=dest AND slug IS NOT NULL AND lower(slug)<>lower(item->>'slug')) THEN RAISE EXCEPTION 'Address already belongs to a different institution'; END IF;
  SELECT * INTO prev FROM public.egiving_recipients WHERE kind='church' AND lower(slug)=lower(item->>'slug') ORDER BY active DESC, synced_at DESC NULLS LAST, created_at DESC LIMIT 1;
  SELECT coalesce(bool_or(blocked),false) INTO local_block FROM public.egiving_recipients WHERE address=dest OR (kind='church' AND lower(slug)=lower(item->>'slug'));
  IF prev.address IS NOT NULL AND dest IS NOT NULL AND dest<>prev.address AND (item->>'active')::boolean THEN
   IF prev.pending_address IS DISTINCT FROM dest THEN
    UPDATE public.egiving_recipients SET pending_address=dest,pending_payload=item,pending_activates_at=now()+interval '4 hours',synced_at=now() WHERE address=prev.address;
    INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','address_change_pending','slug',item->>'slug','old_address',prev.address,'new_address',dest,'activates_at',now()+interval '4 hours'));
   ELSE UPDATE public.egiving_recipients SET pending_payload=item,synced_at=now() WHERE address=prev.address; END IF;
   UPDATE public.egiving_recipients SET name=item->>'name',category=item->>'category',page_url=item->>'page_url',give_url=item->>'give_url',website=item->>'website',logo_url=item->>'logo_url',coin_id=item->>'coin_id' WHERE address=prev.address;
   CONTINUE;
  END IF;
  IF prev.pending_address IS NOT NULL THEN
   UPDATE public.egiving_recipients SET pending_address=NULL,pending_payload=NULL,pending_activates_at=NULL WHERE address=prev.address;
   INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','address_change_cancelled','slug',prev.slug,'old_address',prev.address,'new_address',prev.pending_address));
  END IF;
  IF dest IS NULL THEN CONTINUE; END IF;
  IF prev.active AND NOT (item->>'active')::boolean THEN INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','deactivated','slug',prev.slug,'old_address',prev.address)); END IF;
  INSERT INTO public.egiving_recipients(address,kind,name,slug,category,active,blocked,source,synced_at,page_url,give_url,coin_id,website,logo_url,retired_at) VALUES(dest,'church',item->>'name',item->>'slug',item->>'category',(item->>'active')::boolean AND NOT local_block,local_block,'nectargive',now(),item->>'page_url',item->>'give_url',item->>'coin_id',item->>'website',item->>'logo_url',CASE WHEN (item->>'active')::boolean AND NOT local_block THEN NULL ELSE now() END)
  ON CONFLICT(address) DO UPDATE SET name=excluded.name,slug=excluded.slug,category=excluded.category,active=excluded.active AND NOT egiving_recipients.blocked,blocked=egiving_recipients.blocked OR excluded.blocked,source=excluded.source,synced_at=excluded.synced_at,page_url=excluded.page_url,give_url=excluded.give_url,coin_id=excluded.coin_id,website=excluded.website,logo_url=excluded.logo_url,retired_at=CASE WHEN excluded.active AND NOT egiving_recipients.blocked THEN NULL ELSE coalesce(egiving_recipients.retired_at,now()) END;
 END LOOP;
 FOR prev IN SELECT * FROM public.egiving_recipients r WHERE r.kind='church' AND (r.active OR r.pending_address IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(_snapshot->'institutions') x WHERE lower(x->>'slug')=lower(r.slug) AND (x->>'active')::boolean OR x->>'donation_address'=r.address AND (x->>'active')::boolean) LOOP
  UPDATE public.egiving_recipients SET active=false,retired_at=coalesce(retired_at,now()),pending_address=NULL,pending_payload=NULL,pending_activates_at=NULL,synced_at=now() WHERE address=prev.address;
  INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','deactivated','old_address',prev.address,'slug',prev.slug));
 END LOOP;
 UPDATE public.hme_give_sync SET last_issued_at=issued,last_synced_at=now(),last_attempt_at=now(),last_error=NULL,recipient_count=(SELECT count(*) FROM public.egiving_recipients WHERE kind='church' AND active AND NOT blocked),backup=_snapshot WHERE id=1;
 RETURN jsonb_build_object('ok',true,'count',jsonb_array_length(_snapshot->'institutions'));
END $$;
REVOKE ALL ON FUNCTION public.apply_nectargive_snapshot(jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_nectargive_snapshot(jsonb,boolean) TO service_role;
CREATE OR REPLACE FUNCTION public.promote_due_donation_addresses() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.egiving_recipients%ROWTYPE; p jsonb; promoted int:=0;
BEGIN
 PERFORM 1 FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
 FOR r IN SELECT * FROM public.egiving_recipients WHERE pending_activates_at<=now() AND pending_address IS NOT NULL AND NOT blocked FOR UPDATE LOOP
  p:=r.pending_payload;
  IF EXISTS(SELECT 1 FROM public.egiving_recipients WHERE address=r.pending_address AND (blocked OR kind='program' OR lower(slug) IS DISTINCT FROM lower(r.slug))) THEN CONTINUE; END IF;
  UPDATE public.egiving_recipients SET active=false,retired_at=now(),pending_address=NULL,pending_payload=NULL,pending_activates_at=NULL WHERE address=r.address;
  INSERT INTO public.egiving_recipients(address,kind,name,slug,category,active,source,synced_at,page_url,give_url,coin_id,website,logo_url) VALUES(r.pending_address,'church',p->>'name',r.slug,p->>'category',true,'nectargive',now(),p->>'page_url',p->>'give_url',p->>'coin_id',p->>'website',p->>'logo_url') ON CONFLICT(address) DO UPDATE SET name=excluded.name,slug=excluded.slug,category=excluded.category,active=true,retired_at=NULL,synced_at=now(),page_url=excluded.page_url,give_url=excluded.give_url,coin_id=excluded.coin_id,website=excluded.website,logo_url=excluded.logo_url;
  INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','address_change_activated','slug',r.slug,'old_address',r.address,'new_address',r.pending_address)); promoted:=promoted+1;
 END LOOP;
 UPDATE public.hme_give_sync SET recipient_count=(SELECT count(*) FROM public.egiving_recipients WHERE kind='church' AND active AND NOT blocked) WHERE id=1;
 RETURN promoted;
END $$;
REVOKE ALL ON FUNCTION public.promote_due_donation_addresses() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.promote_due_donation_addresses() TO service_role;
CREATE OR REPLACE FUNCTION public.review_donation_snapshot(_id uuid,_approve boolean,_actor uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.egiving_sync_reviews%ROWTYPE; result jsonb;
BEGIN
 IF NOT public.has_role(_actor,'admin') THEN RAISE EXCEPTION 'Forbidden'; END IF;
 PERFORM 1 FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
 SELECT * INTO r FROM public.egiving_sync_reviews WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR r.status<>'pending' THEN RAISE EXCEPTION 'Review is no longer pending'; END IF;
 IF _approve THEN result:=public.apply_nectargive_snapshot(r.snapshot,true); ELSE result:=jsonb_build_object('ok',true); END IF;
 UPDATE public.egiving_sync_reviews SET status=CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,reviewed_at=now(),actor_id=_actor WHERE id=_id;
 INSERT INTO public.security_events(kind,actor_id,detail) VALUES('donation_feed_changed',_actor,jsonb_build_object('action',CASE WHEN _approve THEN 'list_removal_approved' ELSE 'list_removal_rejected' END,'review_id',_id));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.review_donation_snapshot(uuid,boolean,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.review_donation_snapshot(uuid,boolean,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.donation_settlement_recipients(_invoice uuid,_addresses text[]) RETURNS TABLE(address text,kind text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT r.address,r.kind FROM public.egiving_recipients r JOIN public.invoices i ON i.id=_invoice WHERE r.address=ANY(_addresses) AND NOT r.blocked AND (r.active OR r.retired_at>=i.created_at) $$;
REVOKE ALL ON FUNCTION public.donation_settlement_recipients(uuid,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.donation_settlement_recipients(uuid,text[]) TO service_role;
CREATE OR REPLACE FUNCTION public.get_public_egiving_causes() RETURNS TABLE(code text,name text,city text,blurb text,address text,featured boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT upper(r.code),r.name,r.city,r.blurb,r.address,r.featured FROM public.egiving_recipients r WHERE r.active AND NOT r.blocked AND r.kind='church' ORDER BY r.featured DESC,r.name $$;
CREATE OR REPLACE FUNCTION public.release_idle_sticker_hold(_invoice uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE i public.invoices%ROWTYPE;
BEGIN
 SELECT * INTO i FROM public.invoices WHERE id=_invoice FOR UPDATE;
 IF NOT FOUND OR i.status<>'pending' OR i.expires_at<=now() OR greatest(i.created_at,coalesce(i.last_viewed_at,i.created_at),coalesce(i.wallet_event_at,i.created_at))>now()-interval '5 minutes' OR i.wallet_event IS NOT NULL OR EXISTS(SELECT 1 FROM public.transactions WHERE invoice_id=i.id) THEN RETURN false; END IF;
 UPDATE public.sticker_invoice_guards SET hold_released_at=now() WHERE invoice_id=i.id AND hold_released_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.release_idle_sticker_hold(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.release_idle_sticker_hold(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.create_sticker_invoice(_code text,_amount numeric,_excluded text[]) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.fast_enrollments%ROWTYPE; iid uuid;
BEGIN
 SELECT * INTO f FROM public.fast_enrollments WHERE coin_id=_code AND released_at IS NULL FOR UPDATE;
 IF NOT FOUND OR f.status<>'activated' OR f.store_id IS NULL THEN RAISE EXCEPTION 'Merchant not activated'; END IF;
 IF _amount IS NULL OR _amount<=0 OR _amount<>round(_amount,2) THEN RAISE EXCEPTION 'Amount must be a positive amount in whole cents'; END IF;
 PERFORM 1 FROM public.stores WHERE id=f.store_id AND deactivated_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Merchant unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM public.invoices i JOIN public.sticker_invoice_guards g ON g.invoice_id=i.id WHERE i.address=f.tsd_address AND i.status IN ('pending','detected','underpaid') AND i.expires_at>now() AND (g.hold_released_at IS NULL OR i.fiat_amount=_amount OR i.status<>'pending' OR i.wallet_event IS NOT NULL OR greatest(i.created_at,coalesce(i.last_viewed_at,i.created_at))>now()-interval '5 minutes')) THEN RAISE EXCEPTION 'Another shopper is paying. Please try again shortly.'; END IF;
 INSERT INTO public.invoices(store_id,chain,token_symbol,fiat_amount,fiat_currency,crypto_amount,rate,address,status,description,expires_at,address_index,derivation_index) VALUES(f.store_id,'txc','TSD',_amount,'USD',_amount,1,f.tsd_address,'pending','Sticker payment · '||f.coin_id,now()+interval '15 minutes',0,0) RETURNING id INTO iid;
 INSERT INTO public.sticker_invoice_guards(invoice_id,excluded_txids) VALUES(iid,_excluded); RETURN iid;
END $$;
REVOKE ALL ON FUNCTION public.create_sticker_invoice(text,numeric,text[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_sticker_invoice(text,numeric,text[]) TO service_role;