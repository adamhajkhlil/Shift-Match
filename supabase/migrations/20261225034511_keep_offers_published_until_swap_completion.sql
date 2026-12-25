-- Keep offers in the public marketplace until a swap is actually completed.
-- A colleague accepting a request while management approval is pending is not
-- yet a completed exchange, so both offers remain published.
-- Active requests lock the underlying offers in the RPCs to prevent double booking.
DO $$
DECLARE
  v_definition TEXT;
BEGIN
  SELECT pg_get_functiondef('public.respond_to_swap_request(uuid,text,text)'::regprocedure)
    INTO v_definition;
  v_definition := replace(v_definition,
    E'      UPDATE public.weekly_offers SET status = ''pending_swap''\n       WHERE id IN (v_sr.requester_offer_id, v_sr.target_offer_id);',
    '      -- Keep offers published until management approval completes the exchange.');
  IF position('UPDATE public.weekly_offers SET status = ''pending_swap''' in v_definition) > 0 THEN
    RAISE EXCEPTION 'Could not remove premature pending_swap status update.';
  END IF;
  EXECUTE v_definition;

  SELECT pg_get_functiondef('public.create_swap_request(uuid,text)'::regprocedure)
    INTO v_definition;
  v_definition := replace(v_definition,
    '  SELECT require_management_approval INTO v_require_mgmt FROM public.application_settings WHERE id = 1;',
    E'  IF EXISTS (SELECT 1 FROM public.swap_requests sr WHERE sr.status IN (''pending'', ''accepted_by_colleague'', ''awaiting_management'') AND (sr.requester_offer_id IN (v_req_offer.id, v_tgt_offer.id) OR sr.target_offer_id IN (v_req_offer.id, v_tgt_offer.id))) THEN\n    RAISE EXCEPTION ''One of these offers already has an active swap request.'';\n  END IF;\n\n  SELECT require_management_approval INTO v_require_mgmt FROM public.application_settings WHERE id = 1;');
  IF position('One of these offers already has an active swap request.' in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not add active-offer guard to match-based swap requests.';
  END IF;
  EXECUTE v_definition;

  SELECT pg_get_functiondef('public.create_swap_request_from_offer(uuid,text)'::regprocedure)
    INTO v_definition;
  v_definition := replace(v_definition,
    '  SELECT require_management_approval INTO v_require_mgmt FROM public.application_settings WHERE id = 1;',
    E'  IF EXISTS (SELECT 1 FROM public.swap_requests sr WHERE sr.status IN (''pending'', ''accepted_by_colleague'', ''awaiting_management'') AND (sr.requester_offer_id IN (v_requester_offer.id, v_target.id) OR sr.target_offer_id IN (v_requester_offer.id, v_target.id))) THEN\n    RAISE EXCEPTION ''One of these offers already has an active swap request.'';\n  END IF;\n\n  SELECT require_management_approval INTO v_require_mgmt FROM public.application_settings WHERE id = 1;');
  IF position('One of these offers already has an active swap request.' in v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not add active-offer guard to marketplace swap requests.';
  END IF;
  EXECUTE v_definition;
END;
$$;