// migrate.js
const SCHEMA_SQL = `
-- EDOM & YOHI additive schema. Idempotent. Never drops, truncates, or renames.

CREATE TABLE IF NOT EXISTS rsvps (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150),
  phone VARCHAR(30),
  attending BOOLEAN NOT NULL,
  guests INTEGER DEFAULT 1 CHECK (guests BETWEEN 1 AND 10),
  message TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS media (
  id SERIAL PRIMARY KEY,
  type VARCHAR(10) NOT NULL CHECK (type IN ('image','video')),
  url TEXT NOT NULL,
  public_id TEXT,
  caption TEXT,
  is_featured BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS guests (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150),
  phone VARCHAR(30),
  invited_by VARCHAR(50) DEFAULT 'Edom & Yohi',
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE media ADD COLUMN IF NOT EXISTS category VARCHAR(40) NOT NULL DEFAULT 'general';
ALTER TABLE media ADD COLUMN IF NOT EXISTS caption_en TEXT;
ALTER TABLE media ADD COLUMN IF NOT EXISTS caption_am TEXT;
ALTER TABLE media ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS media_categories (
  slug VARCHAR(40) PRIMARY KEY,
  name_en VARCHAR(80) NOT NULL,
  name_am VARCHAR(80) NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO media_categories (slug, name_en, name_am, sort_order) VALUES
  ('general',     'General',     'አጠቃላይ',      0),
  ('engagement',  'Engagement',  'እጮኝነት',       1),
  ('ceremony',    'Ceremony',    'ሥነ ሥርዓት',     2),
  ('celebration', 'Celebration', 'በዓል',          3),
  ('family',      'Family',      'ቤተሰብ',        4),
  ('videos',      'Videos',      'ቪዲዮዎች',       5)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS guest_wishes (
  id SERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  language VARCHAR(2) NOT NULL DEFAULT 'en' CHECK (language IN ('en','am')),
  message TEXT,
  signature_url TEXT,
  signature_public_id TEXT,
  status VARCHAR(12) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','hidden')),
  content_hash CHAR(64) UNIQUE,
  ip_hash CHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  moderated_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_rsvps_attending ON rsvps(attending, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_featured ON media(is_featured, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_category ON media(category, sort_order);
CREATE INDEX IF NOT EXISTS idx_wishes_status_created ON guest_wishes(status, created_at DESC);
`;

async function runMigrations(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(424242)');
    await client.query(SCHEMA_SQL);
    await client.query('COMMIT');
    console.log('✅ Schema ready');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { runMigrations };