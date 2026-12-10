-- Schéma de la base Chasseur Immo (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS properties (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  published_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',          -- active | removed
  removed_at TEXT,
  relisted_at TEXT,
  data TEXT NOT NULL,                              -- données fusionnées (JSON)
  analysis TEXT,                                   -- analyse + notation (JSON)
  analysis_key TEXT,                               -- version d'analyse + empreinte des réglages
  score INTEGER NOT NULL DEFAULT 0,
  compatible INTEGER NOT NULL DEFAULT 0,
  category TEXT,
  price INTEGER,
  insee TEXT,
  city TEXT,
  lat REAL,
  lon REAL,
  user_status TEXT NOT NULL DEFAULT 'nouveau',     -- nouveau | a_contacter | a_visiter | visite | refuse | archive
  favorite INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  swipe TEXT,                                      -- like | dislike
  swipe_fingerprint TEXT,
  fingerprint TEXT,                                -- empreinte des changements significatifs
  ai_hash TEXT,
  ai_at TEXT,
  last_price_drop_at TEXT,
  became_compatible_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_prop_score ON properties(compatible, score DESC);
CREATE INDEX IF NOT EXISTS idx_prop_insee ON properties(insee);
CREATE INDEX IF NOT EXISTS idx_prop_first_seen ON properties(first_seen);

CREATE TABLE IF NOT EXISTS ads (
  key TEXT PRIMARY KEY,                            -- source:identifiant
  property_id TEXT NOT NULL,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  url TEXT NOT NULL,
  raw TEXT NOT NULL,
  price INTEGER,
  insee TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  missed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',           -- active | removed
  removed_at TEXT,
  updated_marker TEXT
);
CREATE INDEX IF NOT EXISTS idx_ads_property ON ads(property_id);
CREATE INDEX IF NOT EXISTS idx_ads_source ON ads(source, status);

CREATE TABLE IF NOT EXISTS price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id TEXT NOT NULL,
  ad_key TEXT NOT NULL,
  source TEXT NOT NULL,
  price INTEGER NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ph_property ON price_history(property_id);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id TEXT NOT NULL,
  type TEXT NOT NULL,                              -- new | new_source | price_drop | price_up | removed | relisted | became_compatible
  at TEXT NOT NULL,
  payload TEXT,
  notified INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_events_at ON events(at);
CREATE INDEX IF NOT EXISTS idx_events_notified ON events(notified);

CREATE TABLE IF NOT EXISTS source_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  ok INTEGER NOT NULL DEFAULT 0,
  ads_found INTEGER NOT NULL DEFAULT 0,
  new_ads INTEGER NOT NULL DEFAULT 0,
  updated_ads INTEGER NOT NULL DEFAULT 0,
  removed_ads INTEGER NOT NULL DEFAULT 0,
  http_calls INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  warnings TEXT,
  trigger TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_source ON source_runs(source, started_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  channel TEXT NOT NULL,
  at TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  UNIQUE(property_id, kind, fingerprint, channel)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id TEXT,
  at TEXT NOT NULL,
  model TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cost_usd REAL,
  ok INTEGER NOT NULL,
  error TEXT
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id TEXT NOT NULL,
  at TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_property ON comments(property_id);
