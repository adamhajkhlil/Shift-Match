-- Applied to production as migration 20261225034207.
-- Compare preferred shift start times only. End time and break timing are irrelevant.
-- Require reciprocal preferred starts before any match is created.
-- Keep matched offers published until a swap reaches completed status.
DO $$
DECLARE
  v_definition TEXT;
BEGIN
  SELECT pg_get_functiondef('public.recompute_matches_for_week(date)'::regprocedure)
    INTO v_definition;

  v_definition := replace(v_definition,
    'v_pair.a_p1_start = v_pair.b_start AND v_pair.a_p1_end = v_pair.b_end',
    'v_pair.a_p1_start = v_pair.b_start');
  v_definition := replace(v_definition,
    'v_pair.a_p2_start = v_pair.b_start AND v_pair.a_p2_end = v_pair.b_end',
    'v_pair.a_p2_start = v_pair.b_start');
  v_definition := replace(v_definition,
    'v_pair.a_p3_start = v_pair.b_start AND v_pair.a_p3_end = v_pair.b_end',
    'v_pair.a_p3_start = v_pair.b_start');
  v_definition := replace(v_definition,
    'v_pair.b_p1_start = v_pair.a_start AND v_pair.b_p1_end = v_pair.a_end',
    'v_pair.b_p1_start = v_pair.a_start');
  v_definition := replace(v_definition,
    'v_pair.b_p2_start = v_pair.a_start AND v_pair.b_p2_end = v_pair.a_end',
    'v_pair.b_p2_start = v_pair.a_start');
  v_definition := replace(v_definition,
    'v_pair.b_p3_start = v_pair.a_start AND v_pair.b_p3_end = v_pair.a_end',
    'v_pair.b_p3_start = v_pair.a_start');

  v_definition := replace(v_definition,
    'IF v_a_days_ok OR v_b_days_ok THEN',
    'IF v_a_pref IS NOT NULL AND v_b_pref IS NOT NULL AND (v_a_days_ok OR v_b_days_ok) THEN');

  v_definition := replace(v_definition,
    E'      UPDATE public.weekly_offers SET status = ''matched''\n      WHERE id IN (v_pair.offer_a_id, v_pair.offer_b_id) AND status = ''published'';',
    '      -- Offers remain published while matches are only possibilities.');

  IF position('v_pair.a_p1_end = v_pair.b_end' in v_definition) > 0
     OR position('UPDATE public.weekly_offers SET status = ''matched''' in v_definition) > 0
     OR position('IF v_a_days_ok OR v_b_days_ok THEN' in v_definition) > 0 THEN
    RAISE EXCEPTION 'Matching function update did not replace all legacy rules; migration aborted.';
  END IF;

  EXECUTE v_definition;
END;
$$;

UPDATE public.weekly_offers wo
SET status = 'published'
WHERE wo.status = 'matched'
  AND NOT EXISTS (
    SELECT 1 FROM public.swap_requests sr
    WHERE sr.status IN ('pending', 'accepted_by_colleague', 'awaiting_management')
      AND (sr.requester_offer_id = wo.id OR sr.target_offer_id = wo.id)
  );

DROP POLICY IF EXISTS swaps_select_completed_company_feed ON public.swap_requests;
CREATE POLICY swaps_select_completed_company_feed ON public.swap_requests
  FOR SELECT TO authenticated
  USING (public.is_approved(auth.uid()) AND status IN ('completed', 'approved'));
