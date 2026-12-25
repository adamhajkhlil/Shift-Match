-- Dedicated notification types for employee feed events.
-- Keep this enum change in its own migration so the new values are committed before trigger functions use them.
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'feed_post';
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'feed_reaction';
