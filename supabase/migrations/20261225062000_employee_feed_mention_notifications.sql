-- Send a direct feed alert to every employee explicitly mentioned in a post or comment.
-- The special @[Everyone](all) token alerts every approved colleague.
CREATE OR REPLACE FUNCTION public.notify_employee_feed_mentions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_author_id uuid;
  v_content text;
  v_entity_id uuid;
  v_entity_label text;
  v_author_name text;
  v_recipient_id uuid;
  v_match text[];
BEGIN
  v_author_id := NEW.author_id;
  v_content := COALESCE(NEW.content, '');
  v_entity_id := NEW.id;

  IF TG_TABLE_NAME = 'employee_feed_comments' THEN
    v_entity_label := 'comment';
  ELSE
    v_entity_label := 'post';
  END IF;

  SELECT concat_ws(' ', p.first_name, p.last_name)
    INTO v_author_name
    FROM public.profiles p
   WHERE p.id = v_author_id;
  v_author_name := COALESCE(NULLIF(v_author_name, ''), 'A colleague');

  IF position('@[Everyone](all)' IN v_content) > 0 THEN
    FOR v_recipient_id IN
      SELECT p.id
        FROM public.profiles p
       WHERE p.status = 'approved'
         AND p.id <> v_author_id
    LOOP
      INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
      VALUES (
        v_recipient_id,
        'feed_post'::public.notification_type,
        v_author_name || ' mentioned everyone',
        v_author_name || ' mentioned everyone in a feed ' || v_entity_label || '.',
        '/feed',
        'feed_mention:' || v_entity_label || ':' || v_entity_id::text || ':' || v_recipient_id::text
      )
      ON CONFLICT (user_id, dedupe_key) DO NOTHING;
    END LOOP;
  ELSE
    FOR v_match IN
      SELECT regexp_matches(
        v_content,
        '@\\[[^]]+\\]\\(([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\\)',
        'g'
      )
    LOOP
      v_recipient_id := v_match[1]::uuid;
      IF v_recipient_id = v_author_id THEN
        CONTINUE;
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.profiles p
         WHERE p.id = v_recipient_id AND p.status = 'approved'
      ) THEN
        INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
        VALUES (
          v_recipient_id,
          'feed_post'::public.notification_type,
          v_author_name || ' mentioned you',
          v_author_name || ' mentioned you in a feed ' || v_entity_label || '.',
          '/feed',
          'feed_mention:' || v_entity_label || ':' || v_entity_id::text || ':' || v_recipient_id::text
        )
        ON CONFLICT (user_id, dedupe_key) DO NOTHING;
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_employee_feed_mentions() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS employee_feed_post_mentions_notify ON public.employee_feed_posts;
CREATE TRIGGER employee_feed_post_mentions_notify
AFTER INSERT ON public.employee_feed_posts
FOR EACH ROW EXECUTE FUNCTION public.notify_employee_feed_mentions();

DROP TRIGGER IF EXISTS employee_feed_comment_mentions_notify ON public.employee_feed_comments;
CREATE TRIGGER employee_feed_comment_mentions_notify
AFTER INSERT ON public.employee_feed_comments
FOR EACH ROW EXECUTE FUNCTION public.notify_employee_feed_mentions();
