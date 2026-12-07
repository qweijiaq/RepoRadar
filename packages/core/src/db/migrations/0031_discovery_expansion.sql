CREATE TABLE IF NOT EXISTS repo_manifests (
  repo_full_name TEXT PRIMARY KEY,
  content_hash   TEXT NOT NULL,
  deps           TEXT[] NOT NULL DEFAULT '{}',
  fetched_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  status         TEXT NOT NULL DEFAULT 'ok'
);
CREATE INDEX IF NOT EXISTS repo_manifests_deps_gin ON repo_manifests USING GIN (deps);

CREATE TABLE IF NOT EXISTS repo_stargazers (
  repo_full_name  TEXT NOT NULL,
  stargazer_login TEXT NOT NULL,
  starred_at      TIMESTAMPTZ,
  PRIMARY KEY (repo_full_name, stargazer_login)
);
CREATE INDEX IF NOT EXISTS repo_stargazers_login ON repo_stargazers (stargazer_login);

CREATE TABLE IF NOT EXISTS co_star_cache (
  repo_a       TEXT NOT NULL,
  repo_b       TEXT NOT NULL,
  shared_count INT NOT NULL,
  sample_pairs INT NOT NULL,
  computed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (repo_a, repo_b)
);
