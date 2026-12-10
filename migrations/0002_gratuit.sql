-- Version 100 % gratuite : carte pré-calculée par le moteur, prix initial, file d'attente des alertes e-mail.
ALTER TABLE properties ADD COLUMN card TEXT;
ALTER TABLE properties ADD COLUMN first_price INTEGER;
UPDATE properties SET first_price = (SELECT price FROM price_history h WHERE h.property_id = properties.id ORDER BY h.id LIMIT 1);
CREATE TABLE IF NOT EXISTS email_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_property ON events(property_id);
CREATE INDEX IF NOT EXISTS idx_notif_property ON notifications(property_id);
