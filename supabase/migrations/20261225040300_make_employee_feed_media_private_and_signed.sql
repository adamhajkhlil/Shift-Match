-- Employee feed images are visible only to signed-in, approved employees.
-- Short-lived signed URLs are issued by the client after Storage checks RLS.
UPDATE storage.buckets SET public = false WHERE id = 'employee-feed';

DROP POLICY IF EXISTS employee_feed_media_read_approved ON storage.objects;
CREATE POLICY employee_feed_media_read_approved ON storage.objects
FOR SELECT TO authenticated USING (
  bucket_id = 'employee-feed'
  AND public.is_approved(auth.uid())
  AND (
    storage.allow_only_operation('storage.object.sign_many')
    OR (
      storage.allow_only_operation('storage.object.delete_many')
      AND (
        (storage.foldername(name))[1] = auth.uid()::text
        OR EXISTS (
          SELECT 1 FROM public.employee_feed_posts p
          WHERE p.author_id = auth.uid() AND name = ANY(p.media_paths)
        )
        OR EXISTS (
          SELECT 1
          FROM public.employee_feed_comments c
          JOIN public.employee_feed_posts p ON p.id = c.post_id
          WHERE p.author_id = auth.uid() AND name = ANY(c.media_paths)
        )
      )
    )
  )
);