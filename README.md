# Cloudflare Worker - Sentiment Analysis

A Cloudflare Worker that performs sentiment analysis on feedback reviews stored in a D1 database using Workers AI.

## Setup

1. Update `wrangler.toml` with your actual database_id
2. Create the sentiment_results table:
```bash
wrangler d1 execute music_streaming_db --file=schema.sql
```

3. Deploy the worker:
```bash
wrangler deploy
```

## Interactive Dashboard

Access the interactive dashboard at:
```
https://your-worker.workers.dev/dashboard
```

The dashboard provides:
- Real-time metrics (total reviews, positive/negative counts, avg confidence)
- Sentiment distribution pie chart
- Confidence scores bar chart
- Recent feedback table with sentiment labels
- Auto-refresh every 30 seconds
- One-click analyze new feedback button

**Local testing:**
```
http://localhost:8787/dashboard
```

## API Endpoints

### POST /api/analyze
Analyzes feedback reviews that haven't been processed yet.

**Parameters:**
- `limit` (optional, default: 50) - Number of reviews to analyze

**Example:**
```bash
curl -X POST "https://your-worker.workers.dev/api/analyze?limit=50"
```

**Response:**
```json
{
  "message": "Analysis complete",
  "analyzed": 50,
  "results": [
    {
      "feedback_id": 1,
      "label": "POSITIVE",
      "score": 0.9998
    }
  ]
}
```

### GET /api/summary
Returns sentiment analysis summary with counts and average scores by label.

**Example:**
```bash
curl "https://your-worker.workers.dev/api/summary"
```

**Response:**
```json
{
  "summary": [
    {
      "label": "POSITIVE",
      "count": 120,
      "average_score": 0.9876
    },
    {
      "label": "NEGATIVE",
      "count": 30,
      "average_score": 0.9234
    }
  ]
}
```

### GET /api/results
Returns feedback reviews with their sentiment analysis results.

**Parameters:**
- `limit` (optional, default: 50) - Number of results to return
- `offset` (optional, default: 0) - Pagination offset

**Example:**
```bash
curl "https://your-worker.workers.dev/api/results?limit=50&offset=0"
```

**Response:**
```json
{
  "results": [
    {
      "feedback_id": 1,
      "review": "This app is amazing!",
      "label": "POSITIVE",
      "score": 0.9998,
      "analyzed_at": "2024-01-19 10:30:45"
    }
  ],
  "limit": 50,
  "offset": 0,
  "count": 50
}
```

### GET /api/insights
Returns detailed analytics and insights about sentiment analysis results.

**Example:**
```bash
curl "https://your-worker.workers.dev/api/insights"
```

**Response:**
```json
{
  "overall_confidence": 0.9654,
  "total_analyzed": 150,
  "min_confidence": 0.7234,
  "max_confidence": 0.9998,
  "breakdown": [
    {
      "label": "POSITIVE",
      "count": 120,
      "avg_confidence": 0.9876,
      "min_confidence": 0.8123,
      "max_confidence": 0.9998
    }
  ],
  "recent_24h": [
    {
      "label": "POSITIVE",
      "count": 45
    }
  ]
}
```

## Testing Locally

Run the worker locally:
```bash
wrangler dev
```

Then use the curl commands with `http://localhost:8787` instead of your worker URL:

```bash
# View dashboard
open http://localhost:8787/dashboard

# Analyze feedback
curl -X POST "http://localhost:8787/api/analyze?limit=10"

# Get summary
curl "http://localhost:8787/api/summary"

# Get results
curl "http://localhost:8787/api/results?limit=10&offset=0"

# Get insights
curl "http://localhost:8787/api/insights"
```

## Database Schema

The worker creates a `sentiment_results` table with the following structure:

- `id` - Auto-incrementing primary key
- `feedback_id` - Unique foreign key to feedback.id
- `label` - Sentiment label (POSITIVE/NEGATIVE)
- `score` - Confidence score (0-1)
- `analyzed_at` - Timestamp of analysis

## Model

Uses `@cf/huggingface/distilbert-sst-2-int8` for sentiment analysis via Workers AI.
