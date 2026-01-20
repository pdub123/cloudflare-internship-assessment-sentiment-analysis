-- Create sentiment_results table
CREATE TABLE IF NOT EXISTS sentiment_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id INTEGER UNIQUE NOT NULL,
  label TEXT NOT NULL,
  score REAL NOT NULL,
  analyzed_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (feedback_id) REFERENCES feedback(id)
);

-- Create index for faster lookups
CREATE INDEX IF NOT EXISTS idx_feedback_id ON sentiment_results(feedback_id);
CREATE INDEX IF NOT EXISTS idx_label ON sentiment_results(label);
