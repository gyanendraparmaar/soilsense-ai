-- Anonymous research records (feedback, SHC). No names, phone numbers, Aadhaar or location.
CREATE TABLE IF NOT EXISTS records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('feedback', 'shc')),
    ts TEXT NOT NULL,
    data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_records_kind ON records (kind, id);
