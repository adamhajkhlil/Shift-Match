REVOKE EXECUTE ON FUNCTION public.validate_swap_request_integrity() FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.attendance_records TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.user_favorites TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.message_pins TO authenticated;