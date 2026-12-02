CREATE OR REPLACE FUNCTION public.review_donation_snapshot(_id uuid,_approve boolean,_actor uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.egiving_sync_reviews%ROWTYPE; result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_actor AND role='admin') THEN RAISE EXCEPTION 'Forbidden'; END IF;
 PERFORM 1 FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
 SELECT * INTO r FROM public.egiving_sync_reviews WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR r.status<>'pending' THEN RAISE EXCEPTION 'Review is no longer pending'; END IF;
 IF _approve THEN result:=public.apply_nectargive_snapshot(r.snapshot,true); ELSE result:=jsonb_build_object('ok',true); END IF;
 UPDATE public.egiving_sync_reviews SET status=CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,reviewed_at=now(),actor_id=_actor WHERE id=_id;
 UPDATE public.hme_give_sync SET last_error=NULL WHERE id=1;
 INSERT INTO public.security_events(kind,actor_id,detail) VALUES('donation_feed_changed',_actor,jsonb_build_object('action',CASE WHEN _approve THEN 'list_removal_approved' ELSE 'list_removal_rejected' END,'review_id',_id));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.review_donation_snapshot(uuid,boolean,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.review_donation_snapshot(uuid,boolean,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.cancel_donation_address_change(_address text,_actor uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.egiving_recipients%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_actor AND role='admin') THEN RAISE EXCEPTION 'Forbidden'; END IF;
 PERFORM 1 FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
 SELECT * INTO r FROM public.egiving_recipients WHERE address=_address AND kind='church' FOR UPDATE;
 IF NOT FOUND OR r.pending_address IS NULL THEN RAISE EXCEPTION 'No pending address change'; END IF;
 UPDATE public.egiving_recipients SET pending_address=NULL,pending_payload=NULL,pending_activates_at=NULL WHERE address=_address;
 INSERT INTO public.security_events(kind,actor_id,detail) VALUES('donation_feed_changed',_actor,jsonb_build_object('action','address_change_cancelled','slug',r.slug,'old_address',r.address,'new_address',r.pending_address));
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.cancel_donation_address_change(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_donation_address_change(text,uuid) TO service_role;