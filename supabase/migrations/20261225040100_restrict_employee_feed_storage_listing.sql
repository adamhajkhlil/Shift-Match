-- Public bucket URLs allow rendering known media paths without granting
-- anonymous users permission to enumerate every stored object.
DROP POLICY IF EXISTS employee_feed_media_read ON storage.objects;