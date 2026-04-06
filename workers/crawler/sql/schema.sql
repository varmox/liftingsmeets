-- LiftingMeets Crawler — D1 Schema

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,                    -- slug derived from title + date
  title TEXT NOT NULL,
  sport TEXT NOT NULL,                    -- powerlifting, hyrox, crossfit, strongman
  event_date TEXT NOT NULL,               -- YYYY-MM-DD
  end_date TEXT,                          -- YYYY-MM-DD (for multi-day)
  location TEXT NOT NULL,                 -- "City, Country"
  venue TEXT,
  organizer TEXT,
  level TEXT DEFAULT 'open',              -- beginner, intermediate, national, international, pro
  region TEXT,                            -- north-america, europe, asia, oceania, south-america, africa
  registration_url TEXT,
  price TEXT,
  summary TEXT,
  description TEXT,
  source_url TEXT,                        -- where we scraped it from
  source_name TEXT,                       -- e.g. "USAPL Calendar"
  scraped_at TEXT NOT NULL,               -- ISO timestamp
  updated_at TEXT NOT NULL,
  pushed_to_github INTEGER DEFAULT 0,     -- 0 = pending, 1 = pushed
  status TEXT DEFAULT 'active'            -- active, cancelled, past
);

CREATE INDEX IF NOT EXISTS idx_events_sport ON events(sport);
CREATE INDEX IF NOT EXISTS idx_events_date ON events(event_date);
CREATE INDEX IF NOT EXISTS idx_events_pushed ON events(pushed_to_github);
CREATE INDEX IF NOT EXISTS idx_events_status ON events(status);

-- Track scraper runs for monitoring
CREATE TABLE IF NOT EXISTS scrape_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_name TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  events_found INTEGER DEFAULT 0,
  events_new INTEGER DEFAULT 0,
  events_updated INTEGER DEFAULT 0,
  status TEXT DEFAULT 'running',          -- running, success, error
  error_message TEXT
);
