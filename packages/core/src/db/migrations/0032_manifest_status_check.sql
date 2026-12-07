ALTER TABLE repo_manifests ADD CONSTRAINT repo_manifests_status_check CHECK (status IN ('ok','no-manifest','failed'));
