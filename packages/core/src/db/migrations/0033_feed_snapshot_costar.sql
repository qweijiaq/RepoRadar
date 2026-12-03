-- Feed 快照的 co-star 证据：与快照顺序同口径，避免页面二次计算。
ALTER TABLE feed_snapshots ADD COLUMN IF NOT EXISTS costar_evidence JSONB NOT NULL DEFAULT '{}'::jsonb;
