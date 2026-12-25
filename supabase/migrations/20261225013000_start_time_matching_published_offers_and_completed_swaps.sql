-- Keep every published offer visible until its swap is actually completed.
-- Match scoring now compares shift START times only; shift end and break timing are irrelevant.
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

  -- A match requires both employees' preferred starts to match the other
  -- employee's actual start, plus at least one day-off overlap.
  v_definition := replace(v_definition,
    'IF v_a_days_ok OR v_b_days_ok THEN',
    'IF v_a_pref IS NOT NULL AND v_b_pref IS NOT NULL AND (v_a_days_ok OR v_b_days_ok) THEN');

  -- Matches never consume or hide an offer from the public marketplace.
  v_definition := replace(v_definition,
    '      UPDATE public.weekly_offers SET status = ''matched''\n      WHERE id IN (v_pair.offer_a_id, v_pair.offer_b_id) AND status = ''published'';',
    '      -- Keep both offers published while a match is only a possibility.');

  EXECUTE v_definition;
END;
$$;

-- Restore offers hidden by the old matched status. Offers locked by an active
-- swap remain pending_swap; only completed swaps become completed.
UPDATE public.weekly_offers wo
SET status = 'published'
WHERE wo.status = 'matched'
  AND NOT EXISTS (
    SELECT 1 FROM public.swap_requests sr
    WHERE sr.status IN ('pending', 'accepted_by_colleague', 'awaiting_management')
      AND (sr.requester_offer_id = wo.id OR sr.target_offer_id = wo.id)
  );

-- Approved employees may see the company-wide completed-swap feed. No pending,
-- rejected, or cancelled requests are exposed by this policy.
DROP POLICY IF EXISTS swaps_select_completed_company_feed ON public.swap_requests;
CREATE POLICY swaps_select_completed_company_feed ON public.swap_requests
  FOR SELECT TO authenticated
  USING (public.is_approved(auth.uid()) AND status IN ('completed', 'approved'));
