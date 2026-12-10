-- Fresh install: create the default admin account (admin / admin).
-- Apply after migrations/0003_accounts_comments.sql and 0004_profiles.sql:
--   npx wrangler d1 execute hunterboard --local  --file seed/admin.sql
--   npx wrangler d1 execute hunterboard --remote --file seed/admin.sql
-- Change this password at /admin -> Akun before the site is public.
INSERT OR REPLACE INTO users (username, password_hash, is_admin, disabled, session_version)
VALUES ('admin', 'pbkdf2$210000$8AZZHIw4Q3nJjStmYHcR1w$ZVrRiKZt-XglcunIrRZJcqcdPQt0-qsSS4klcbfXikk', 1, 0, 0);