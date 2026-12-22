-- ShiftMatch: attendance records, favorites, pinned messages, and stricter swap validation.
CREATE TABLE IF NOT EXISTS public.attendance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  shift_date date NOT NULL,
  status text NOT NULL DEFAULT 'present' CHECK (status IN ('present','late','absent','leave')),
  clock_in timestamptz,
  clock_out timestamptz,
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT attendance_one_record_per_day UNIQUE (user_id, shift_date),
  CONSTRAINT attendance_clock_order CHECK (clock_out IS NULL OR clock_in IS NULL OR clock_out >= clock_in)
);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON public.attendance_records(shift_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON public.attendance_records(user_id, shift_date DESC);
ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS attendance_select_own_or_management ON public.attendance_records;
CREATE POLICY attendance_select_own_or_management ON public.attendance_records
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_management(auth.uid()));
DROP POLICY IF EXISTS attendance_insert_own_or_management ON public.attendance_records;
CREATE POLICY attendance_insert_own_or_management ON public.attendance_records
  FOR INSERT TO authenticated WITH CHECK (
    public.is_approved(auth.uid()) AND (user_id = auth.uid() OR public.is_management(auth.uid()))
    AND (recorded_by IS NULL OR recorded_by = auth.uid() OR public.is_management(auth.uid()))
  );
DROP POLICY IF EXISTS attendance_update_own_or_management ON public.attendance_records;
CREATE POLICY attendance_update_own_or_management ON public.attendance_records
  FOR UPDATE TO authenticated
  USING (public.is_approved(auth.uid()) AND (user_id = auth.uid() OR public.is_management(auth.uid())))
  WITH CHECK (public.is_approved(auth.uid()) AND (user_id = auth.uid() OR public.is_management(auth.uid())));
DROP POLICY IF EXISTS attendance_delete_management ON public.attendance_records;
CREATE POLICY attendance_delete_management ON public.attendance_records
  FOR DELETE TO authenticated USING (public.is_management(auth.uid()));
DROP TRIGGER IF EXISTS trg_attendance_updated_at ON public.attendance_records;
CREATE TRIGGER trg_attendance_updated_at BEFORE UPDATE ON public.attendance_records
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.user_favorites (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  favorite_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  PRIMARY KEY (user_id, favorite_user_id),
  CONSTRAINT favorites_not_self CHECK (user_id <> favorite_user_id)
);
ALTER TABLE public.user_favorites ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS favorites_select_own ON public.user_favorites;
CREATE POLICY favorites_select_own ON public.user_favorites FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS favorites_insert_own ON public.user_favorites;
CREATE POLICY favorites_insert_own ON public.user_favorites FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()) AND public.is_approved(favorite_user_id));
DROP POLICY IF EXISTS favorites_delete_own ON public.user_favorites;
CREATE POLICY favorites_delete_own ON public.user_favorites FOR DELETE TO authenticated USING (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.message_pins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  pinned_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT message_pin_once UNIQUE (conversation_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_message_pins_conversation ON public.message_pins(conversation_id, created_at DESC);
ALTER TABLE public.message_pins ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS message_pins_select_member ON public.message_pins;
CREATE POLICY message_pins_select_member ON public.message_pins FOR SELECT TO authenticated
  USING (public.is_approved(auth.uid()) AND public.is_conversation_member(conversation_id, auth.uid()));
DROP POLICY IF EXISTS message_pins_insert_member ON public.message_pins;
CREATE POLICY message_pins_insert_member ON public.message_pins FOR INSERT TO authenticated
  WITH CHECK (
    pinned_by = auth.uid() AND public.is_approved(auth.uid())
    AND public.is_conversation_member(conversation_id, auth.uid())
    AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_id AND m.conversation_id = message_pins.conversation_id)
  );
DROP POLICY IF EXISTS message_pins_delete_member_or_admin ON public.message_pins;
CREATE POLICY message_pins_delete_member_or_admin ON public.message_pins FOR DELETE TO authenticated
  USING (
    pinned_by = auth.uid()
    OR EXISTS (SELECT 1 FROM public.conversation_members cm WHERE cm.conversation_id = message_pins.conversation_id AND cm.user_id = auth.uid() AND cm.is_admin)
  );

-- One employee cannot commit to two simultaneous swaps for the same week.
-- Lock both participants in a stable order to avoid concurrent double-booking.
CREATE OR REPLACE FUNCTION public.validate_swap_request_integrity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_req public.weekly_offers%ROWTYPE;
  v_tgt public.weekly_offers%ROWTYPE;
  v_uid uuid;
BEGIN
  IF NEW.status NOT IN ('pending','accepted_by_colleague','awaiting_management','approved') THEN
    RETURN NEW;
  END IF;
  IF NEW.requester_id = NEW.target_id THEN
    RAISE EXCEPTION 'A swap requires two different employees.';
  END IF;
  SELECT * INTO v_req FROM public.weekly_offers WHERE id = NEW.requester_offer_id;
  SELECT * INTO v_tgt FROM public.weekly_offers WHERE id = NEW.target_offer_id;
  IF v_req.id IS NULL OR v_tgt.id IS NULL
     OR v_req.user_id <> NEW.requester_id OR v_tgt.user_id <> NEW.target_id
     OR v_req.week_start <> NEW.week_start OR v_tgt.week_start <> NEW.week_start THEN
    RAISE EXCEPTION 'The selected offers must belong to the two participants and the same week.';
  END IF;
  IF v_req.status NOT IN ('published','matched','pending_swap')
     OR v_tgt.status NOT IN ('published','matched','pending_swap') THEN
    RAISE EXCEPTION 'One of the selected schedules is no longer available.';
  END IF;
  FOR v_uid IN SELECT x FROM unnest(ARRAY[NEW.requester_id, NEW.target_id]) AS x ORDER BY x LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || NEW.week_start::text, 0));
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM public.swap_requests sr
    WHERE sr.id IS DISTINCT FROM NEW.id
      AND sr.week_start = NEW.week_start
      AND sr.status IN ('pending','accepted_by_colleague','awaiting_management','approved')
      AND (sr.requester_id IN (NEW.requester_id, NEW.target_id) OR sr.target_id IN (NEW.requester_id, NEW.target_id))
  ) THEN
    RAISE EXCEPTION 'One of these employees already has an active swap for this week. Cancel or complete it first.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_validate_swap_request_integrity ON public.swap_requests;
CREATE TRIGGER trg_validate_swap_request_integrity
  BEFORE INSERT OR UPDATE OF status, week_start, requester_id, target_id, requester_offer_id, target_offer_id
  ON public.swap_requests FOR EACH ROW EXECUTE FUNCTION public.validate_swap_request_integrity();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'attendance_records') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_records;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'message_pins') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.message_pins;
  END IF;
END $$;
