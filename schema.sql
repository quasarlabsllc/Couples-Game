CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text UNIQUE NOT NULL,
  name text NOT NULL,
  avatar text NOT NULL,
  color text NOT NULL,
  lang text NOT NULL DEFAULT 'en',
  friend_code text UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS friend_requests (
  from_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (from_id, to_id)
);

CREATE TABLE IF NOT EXISTS friendships (
  user_a uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (user_a, user_b)
);

CREATE TABLE IF NOT EXISTS rooms (
  code text PRIMARY KEY,
  p1 uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p2 uuid REFERENCES users(id) ON DELETE SET NULL,
  state jsonb NOT NULL,
  version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS messages (
  id bigserial PRIMARY KEY,
  room_code text NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_room_idx ON messages (room_code, id);

ALTER TABLE users ADD COLUMN IF NOT EXISTS photo text;

CREATE TABLE IF NOT EXISTS flags (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, card_id)
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS username text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS use_photo boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_bot boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS users_username_idx ON users (lower(username));

CREATE TABLE IF NOT EXISTS auth_codes (
  email text NOT NULL,
  kind text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  PRIMARY KEY (email, kind)
);

CREATE TABLE IF NOT EXISTS couples (
  user_a uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (user_a, user_b)
);

ALTER TABLE flags ADD COLUMN IF NOT EXISTS vote smallint NOT NULL DEFAULT -1;

CREATE TABLE IF NOT EXISTS reports (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'bug',
  text text NOT NULL,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'new',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reports_created_idx ON reports (created_at DESC);

-- Partner links: a confirmed, mutual Couples link between two accounts. Additive and safe to run repeatedly.
-- Historical pair records stay in the couples table untouched; a link only says who may use Couples features together.
-- Rollback: DROP TABLE IF EXISTS partner_links;  (couples, balances and keepsakes are not stored here)
CREATE TABLE IF NOT EXISTS partner_links (
  id bigserial PRIMARY KEY,
  user_a uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'declined', 'ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  ended_at timestamptz,
  CHECK (user_a < user_b)
);
CREATE UNIQUE INDEX IF NOT EXISTS partner_links_active_a ON partner_links (user_a) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS partner_links_active_b ON partner_links (user_b) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS partner_links_open_pair ON partner_links (user_a, user_b) WHERE status IN ('pending', 'active');
