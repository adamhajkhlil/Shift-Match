-- Add a dedicated notification type for pending employee registrations.
-- Run this migration separately before 0005 so PostgreSQL commits the enum value first.
ALTER TYPE public.notification_type ADD VALUE IF NOT EXISTS 'account_pending';
