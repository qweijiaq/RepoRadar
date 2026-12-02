INSERT INTO users (login)
VALUES ('radar-system')
ON CONFLICT (login) DO NOTHING;
