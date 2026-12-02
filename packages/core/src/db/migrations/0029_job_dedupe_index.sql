ALTER TABLE ai_jobs ADD COLUMN IF NOT EXISTS priority INT NOT NULL DEFAULT 0;

ALTER TABLE ai_jobs ADD COLUMN IF NOT EXISTS run_token UUID;

DELETE FROM ai_jobs a USING ai_jobs b
 WHERE a.status IN ('queued', 'running')
   AND b.status IN ('queued', 'running')
   AND a.id < b.id
   AND a.user_id = b.user_id
   AND a.kind = b.kind
   AND a.title = b.title
   AND (a.payload - 'token') = (b.payload - 'token');

CREATE UNIQUE INDEX IF NOT EXISTS jobs_active_dedupe
  ON ai_jobs (user_id, kind, title, (payload - 'token'))
  WHERE status IN ('queued', 'running');
