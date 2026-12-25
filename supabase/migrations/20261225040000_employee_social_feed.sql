-- Employee social feed: photo/GIF posts, comments, and independent reactions.
CREATE TABLE IF NOT EXISTS public.employee_feed_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content text NOT NULL DEFAULT '',
  media_paths text[] NOT NULL DEFAULT '{}',
  media_types text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_feed_posts_content_or_media CHECK (
    length(btrim(content)) > 0 OR cardinality(media_paths) > 0
  ),
  CONSTRAINT employee_feed_posts_media_count CHECK (cardinality(media_paths) <= 4),
  CONSTRAINT employee_feed_posts_media_types_count CHECK (cardinality(media_paths) = cardinality(media_types))
);

CREATE TABLE IF NOT EXISTS public.employee_feed_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.employee_feed_posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content text NOT NULL DEFAULT '',
  media_paths text[] NOT NULL DEFAULT '{}',
  media_types text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT employee_feed_comments_content_or_media CHECK (
    length(btrim(content)) > 0 OR cardinality(media_paths) > 0
  ),
  CONSTRAINT employee_feed_comments_media_count CHECK (cardinality(media_paths) <= 3),
  CONSTRAINT employee_feed_comments_media_types_count CHECK (cardinality(media_paths) = cardinality(media_types))
);

CREATE TABLE IF NOT EXISTS public.employee_feed_post_reactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.employee_feed_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reaction text NOT NULL DEFAULT 'like' CHECK (reaction IN ('like','love','haha','wow','sad','angry')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.employee_feed_comment_reactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comment_id uuid NOT NULL REFERENCES public.employee_feed_comments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reaction text NOT NULL DEFAULT 'like' CHECK (reaction IN ('like','love','haha','wow','sad','angry')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (comment_id, user_id)
);

CREATE INDEX IF NOT EXISTS employee_feed_posts_created_idx ON public.employee_feed_posts(created_at DESC);
CREATE INDEX IF NOT EXISTS employee_feed_posts_author_idx ON public.employee_feed_posts(author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS employee_feed_comments_post_idx ON public.employee_feed_comments(post_id, created_at ASC);
CREATE INDEX IF NOT EXISTS employee_feed_post_reactions_post_idx ON public.employee_feed_post_reactions(post_id);
CREATE INDEX IF NOT EXISTS employee_feed_comment_reactions_comment_idx ON public.employee_feed_comment_reactions(comment_id);

ALTER TABLE public.employee_feed_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_feed_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_feed_post_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_feed_comment_reactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS employee_feed_posts_read_approved ON public.employee_feed_posts;
CREATE POLICY employee_feed_posts_read_approved ON public.employee_feed_posts
FOR SELECT TO authenticated USING (public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_posts_insert_own ON public.employee_feed_posts;
CREATE POLICY employee_feed_posts_insert_own ON public.employee_feed_posts
FOR INSERT TO authenticated WITH CHECK (author_id = auth.uid() AND public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_posts_delete_own ON public.employee_feed_posts;
CREATE POLICY employee_feed_posts_delete_own ON public.employee_feed_posts
FOR DELETE TO authenticated USING (author_id = auth.uid() AND public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_comments_read_approved ON public.employee_feed_comments;
CREATE POLICY employee_feed_comments_read_approved ON public.employee_feed_comments
FOR SELECT TO authenticated USING (public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_comments_insert_own ON public.employee_feed_comments;
CREATE POLICY employee_feed_comments_insert_own ON public.employee_feed_comments
FOR INSERT TO authenticated WITH CHECK (author_id = auth.uid() AND public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_comments_delete_own ON public.employee_feed_comments;
CREATE POLICY employee_feed_comments_delete_own ON public.employee_feed_comments
FOR DELETE TO authenticated USING (author_id = auth.uid() AND public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_post_reactions_read_approved ON public.employee_feed_post_reactions;
CREATE POLICY employee_feed_post_reactions_read_approved ON public.employee_feed_post_reactions
FOR SELECT TO authenticated USING (public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_post_reactions_insert_own ON public.employee_feed_post_reactions;
CREATE POLICY employee_feed_post_reactions_insert_own ON public.employee_feed_post_reactions
FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_post_reactions_update_own ON public.employee_feed_post_reactions;
CREATE POLICY employee_feed_post_reactions_update_own ON public.employee_feed_post_reactions
FOR UPDATE TO authenticated USING (user_id = auth.uid() AND public.is_approved(auth.uid()))
WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_post_reactions_delete_own ON public.employee_feed_post_reactions;
CREATE POLICY employee_feed_post_reactions_delete_own ON public.employee_feed_post_reactions
FOR DELETE TO authenticated USING (user_id = auth.uid() AND public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_comment_reactions_read_approved ON public.employee_feed_comment_reactions;
CREATE POLICY employee_feed_comment_reactions_read_approved ON public.employee_feed_comment_reactions
FOR SELECT TO authenticated USING (public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_comment_reactions_insert_own ON public.employee_feed_comment_reactions;
CREATE POLICY employee_feed_comment_reactions_insert_own ON public.employee_feed_comment_reactions
FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_comment_reactions_update_own ON public.employee_feed_comment_reactions;
CREATE POLICY employee_feed_comment_reactions_update_own ON public.employee_feed_comment_reactions
FOR UPDATE TO authenticated USING (user_id = auth.uid() AND public.is_approved(auth.uid()))
WITH CHECK (user_id = auth.uid() AND public.is_approved(auth.uid()));

DROP POLICY IF EXISTS employee_feed_comment_reactions_delete_own ON public.employee_feed_comment_reactions;
CREATE POLICY employee_feed_comment_reactions_delete_own ON public.employee_feed_comment_reactions
FOR DELETE TO authenticated USING (user_id = auth.uid() AND public.is_approved(auth.uid()));

GRANT SELECT, INSERT, DELETE ON public.employee_feed_posts TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.employee_feed_comments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_feed_post_reactions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employee_feed_comment_reactions TO authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('employee-feed', 'employee-feed', true, 8388608, ARRAY['image/jpeg','image/png','image/webp','image/gif'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS employee_feed_media_read ON storage.objects;
CREATE POLICY employee_feed_media_read ON storage.objects
FOR SELECT TO public USING (bucket_id = 'employee-feed');

DROP POLICY IF EXISTS employee_feed_media_insert_own ON storage.objects;
CREATE POLICY employee_feed_media_insert_own ON storage.objects
FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'employee-feed'
  AND (storage.foldername(name))[1] = auth.uid()::text
  AND public.is_approved(auth.uid())
);

DROP POLICY IF EXISTS employee_feed_media_delete_own ON storage.objects;
CREATE POLICY employee_feed_media_delete_own ON storage.objects
FOR DELETE TO authenticated USING (
  bucket_id = 'employee-feed'
  AND (storage.foldername(name))[1] = auth.uid()::text
  AND public.is_approved(auth.uid())
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'employee_feed_posts'
  ) THEN ALTER PUBLICATION supabase_realtime ADD TABLE public.employee_feed_posts; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'employee_feed_comments'
  ) THEN ALTER PUBLICATION supabase_realtime ADD TABLE public.employee_feed_comments; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'employee_feed_post_reactions'
  ) THEN ALTER PUBLICATION supabase_realtime ADD TABLE public.employee_feed_post_reactions; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'employee_feed_comment_reactions'
  ) THEN ALTER PUBLICATION supabase_realtime ADD TABLE public.employee_feed_comment_reactions; END IF;
END $$;
