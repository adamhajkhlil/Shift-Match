-- Allow a post author to clean up media attached to comments when deleting
-- their own post. Other users can still delete only files in their own folder.
DROP POLICY IF EXISTS employee_feed_media_delete_own ON storage.objects;
CREATE POLICY employee_feed_media_delete_own ON storage.objects
FOR DELETE TO authenticated USING (
  bucket_id = 'employee-feed'
  AND public.is_approved(auth.uid())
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
);