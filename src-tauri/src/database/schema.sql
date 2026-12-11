CREATE TABLE migrations (
    source TEXT PRIMARY KEY
) STRICT;

CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;

CREATE TABLE track_stats (
    path TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    plays INTEGER NOT NULL CHECK (plays >= 0),
    seconds REAL NOT NULL CHECK (seconds >= 0)
) STRICT;

CREATE TABLE library_files (
    path TEXT PRIMARY KEY,
    duration REAL NOT NULL,
    entry TEXT NOT NULL
) STRICT;

CREATE TABLE listening_spans (
    id TEXT PRIMARY KEY,
    day TEXT NOT NULL,
    entry TEXT NOT NULL
) STRICT;
CREATE INDEX listening_spans_day ON listening_spans (day);

CREATE TABLE mood_estimates (
    path TEXT PRIMARY KEY,
    entry TEXT NOT NULL
) STRICT;

CREATE TABLE recap_days (
    year INTEGER NOT NULL,
    day INTEGER NOT NULL,
    PRIMARY KEY (year, day)
) STRICT, WITHOUT ROWID;

CREATE TABLE recap_entries (
    year INTEGER NOT NULL,
    category TEXT NOT NULL,
    parent TEXT NOT NULL,
    key TEXT NOT NULL,
    details TEXT NOT NULL,
    seconds REAL NOT NULL CHECK (seconds >= 0),
    plays INTEGER NOT NULL CHECK (plays >= 0),
    first_at REAL,
    days TEXT NOT NULL,
    PRIMARY KEY (year, category, parent, key)
) STRICT, WITHOUT ROWID;

CREATE TABLE recap_archive (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    snapshot TEXT NOT NULL
) STRICT;
