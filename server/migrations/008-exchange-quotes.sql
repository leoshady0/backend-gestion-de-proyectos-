CREATE TABLE exchange_quotes (
 id TEXT PRIMARY KEY,
 provider TEXT NOT NULL,
 branch TEXT NOT NULL,
 currency TEXT NOT NULL,
 side TEXT NOT NULL,
 quotation_date TEXT NOT NULL,
 rate REAL NOT NULL,
 source_url TEXT NOT NULL,
 fetched_at BIGINT NOT NULL
);
CREATE INDEX exchange_quotes_date ON exchange_quotes(provider,quotation_date,fetched_at);
