-- Notify approved employees when a colleague publishes a feed post.
-- Notify only the owner when someone reacts to their post or comment.
-- Notifications are inserted into the existing table so in-app banners and
-- the existing FCM/web-push dispatch trigger deliver them consistently.

CREATE OR REPLACE FUNCTION public.notify_employee_feed_post()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_author_name text;
BEGIN
  SELECT concat_ws(' ', p.first_name, p.last_name)
    INTO v_author_name
    FROM public.profiles p
   WHERE p.id = NEW.author_id;

  v_author_name := COALESCE(NULLIF(v_author_name, ''), 'A colleague');

  INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
  SELECT
    recipient.id,
    'feed_post'::public.notification_type,
    'New post from ' || v_author_name,
    CASE
      WHEN length(btrim(NEW.content)) > 0 THEN left(btrim(NEW.content), 180)
      ELSE 'Shared a photo in the employee feed.'
    END,
    '/feed',
    'feed_post:' || NEW.id::text || ':' || recipient.id::text
  FROM public.profiles recipient
  WHERE recipient.status = 'approved'
    AND recipient.id <> NEW.author_id
  ON CONFLICT (user_id, dedupe_key) DO NOTHING;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_employee_feed_post() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_employee_feed_post_reaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner_id uuid;
  v_actor_name text;
  v_action text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.reaction IS NOT DISTINCT FROM OLD.reaction THEN
    RETURN NEW;
  END IF;

  SELECT post.author_id
    INTO v_owner_id
    FROM public.employee_feed_posts post
   WHERE post.id = NEW.post_id;

  IF v_owner_id IS NULL OR v_owner_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  SELECT concat_ws(' ', p.first_name, p.last_name)
    INTO v_actor_name
    FROM public.profiles p
   WHERE p.id = NEW.user_id
     AND p.status = 'approved';

  IF v_actor_name IS NULL OR v_actor_name = '' THEN
    RETURN NEW;
  END IF;

  v_action := CASE NEW.reaction
    WHEN 'like' THEN 'liked'
    WHEN 'love' THEN 'loved'
    WHEN 'haha' THEN 'laughed at'
    WHEN 'wow' THEN 'reacted to'
    WHEN 'sad' THEN 'reacted to'
    WHEN 'angry' THEN 'reacted to'
    ELSE 'reacted to'
  END;

  INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
  VALUES (
    v_owner_id,
    'feed_reaction'::public.notification_type,
    v_actor_name || ' reacted to your post',
    v_actor_name || ' ' || v_action || ' your post.',
    '/feed',
    'feed_reaction:post:' || NEW.id::text || ':' ||
      floor(extract(epoch FROM clock_timestamp()) * 1000000)::bigint::text
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_employee_feed_post_reaction() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_employee_feed_comment_reaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner_id uuid;
  v_actor_name text;
  v_action text;
  v_post_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.reaction IS NOT DISTINCT FROM OLD.reaction THEN
    RETURN NEW;
  END IF;

  SELECT comment.author_id, comment.post_id
    INTO v_owner_id, v_post_id
    FROM public.employee_feed_comments comment
   WHERE comment.id = NEW.comment_id;

  IF v_owner_id IS NULL OR v_owner_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  SELECT concat_ws(' ', p.first_name, p.last_name)
    INTO v_actor_name
    FROM public.profiles p
   WHERE p.id = NEW.user_id
     AND p.status = 'approved';

  IF v_actor_name IS NULL OR v_actor_name = '' THEN
    RETURN NEW;
  END IF;

  v_action := CASE NEW.reaction
    WHEN 'like' THEN 'liked'
    WHEN 'love' THEN 'loved'
    WHEN 'haha' THEN 'laughed at'
    WHEN 'wow' THEN 'reacted to'
    WHEN 'sad' THEN 'reacted to'
    WHEN 'angry' THEN 'reacted to'
    ELSE 'reacted to'
  END;

  INSERT INTO public.notifications (user_id, type, title, body, action_url, dedupe_key)
  VALUES (
    v_owner_id,
    'feed_reaction'::public.notification_type,
    v_actor_name || ' reacted to your comment',
    v_actor_name || ' ' || v_action || ' your comment.',
    '/feed',
    'feed_reaction:comment:' || NEW.id::text || ':' ||
      floor(extract(epoch FROM clock_timestamp()) * 1000000)::bigint::text
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_employee_feed_comment_reaction() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS employee_feed_post_notify ON public.employee_feed_posts;
CREATE TRIGGER employee_feed_post_notify
AFTER INSERT ON public.employee_feed_posts
FOR EACH ROW EXECUTE FUNCTION public.notify_employee_feed_post();

DROP TRIGGER IF EXISTS employee_feed_post_reaction_notify ON public.employee_feed_post_reactions;
CREATE TRIGGER employee_feed_post_reaction_notify
AFTER INSERT OR UPDATE OF reaction ON public.employee_feed_post_reactions
FOR EACH ROW EXECUTE FUNCTION public.notify_employee_feed_post_reaction();

DROP TRIGGER IF EXISTS employee_feed_comment_reaction_notify ON public.employee_feed_comment_reactions;
CREATE TRIGGER employee_feed_comment_reaction_notify
AFTER INSERT OR UPDATE OF reaction ON public.employee_feed_comment_reactions
FOR EACH ROW EXECUTE FUNCTION public.notify_employee_feed_comment_reaction();
