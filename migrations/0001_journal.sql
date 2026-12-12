CREATE TABLE children (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    gender TEXT NOT NULL CHECK (gender IN ('girl', 'boy', 'nonbinary', 'another', 'unspecified')),
    birth_date TEXT NOT NULL,
    photo BLOB,
    photo_version INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE measurements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    measured_on TEXT NOT NULL,
    height_cm REAL CHECK (height_cm > 0),
    weight_kg REAL CHECK (weight_kg > 0),
    CHECK (height_cm IS NOT NULL OR weight_kg IS NOT NULL),
    UNIQUE (child_id, measured_on)
) STRICT;

CREATE TRIGGER measurement_birth_date_insert
BEFORE INSERT ON measurements
WHEN NEW.measured_on < (SELECT birth_date FROM children WHERE id = NEW.child_id)
BEGIN
    SELECT RAISE(ABORT, 'measurement_before_birth');
END;

CREATE TRIGGER measurement_birth_date_update
BEFORE UPDATE OF measured_on, child_id ON measurements
WHEN NEW.measured_on < (SELECT birth_date FROM children WHERE id = NEW.child_id)
BEGIN
    SELECT RAISE(ABORT, 'measurement_before_birth');
END;

CREATE TRIGGER child_birth_date_update
BEFORE UPDATE OF birth_date ON children
WHEN EXISTS (SELECT 1 FROM measurements WHERE child_id = NEW.id AND measured_on < NEW.birth_date)
BEGIN
    SELECT RAISE(ABORT, 'birth_after_measurement');
END;
