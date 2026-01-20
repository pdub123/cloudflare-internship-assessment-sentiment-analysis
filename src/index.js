export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // GET / - Redirect to dashboard
    if (path === "/" && request.method === "GET") {
      return Response.redirect(new URL("/dashboard", request.url).toString(), 302);
    }

    // GET /dashboard
    if (path === "/dashboard" && request.method === "GET") {
      return serveDashboard();
    }

    // POST /api/analyze
    if (path === "/api/analyze" && request.method === "POST") {
      return await handleAnalyze(request, env);
    }

    // GET /api/summary
    if (path === "/api/summary" && request.method === "GET") {
      return await handleSummary(env);
    }

    // GET /api/results
    if (path === "/api/results" && request.method === "GET") {
      return await handleResults(request, env);
    }

    // GET /api/insights
    if (path === "/api/insights" && request.method === "GET") {
      return await handleInsights(env);
    }

    return new Response(`Not Found: ${path}`, { status: 404 });
  },
};

async function handleAnalyze(request, env) {
  const url = new URL(request.url);
  const limit = parseInt(url.searchParams.get("limit") || "50", 10);

  try {
    // Find feedback that does NOT yet have a sentiment row
    const { results: feedbackRows } = await env.music_streaming_db_binding
      .prepare(`
        SELECT f.id, f.review
        FROM feedback f
        LEFT JOIN sentiment_results sr ON f.id = sr.feedback_id
        WHERE sr.feedback_id IS NULL
        LIMIT ?
      `)
      .bind(limit)
      .all();

    if (!feedbackRows || feedbackRows.length === 0) {
      return Response.json({ message: "No new feedback to analyze", analyzed: 0 });
    }

    const insertRows = [];

    for (const row of feedbackRows) {
      const aiResp = await env.AI_for_sentiment_analysis.run(
        "@cf/huggingface/distilbert-sst-2-int8",
        { text: row.review }
      );

      // Handle all possible response shapes
const candidates =
  Array.isArray(aiResp) ? aiResp :
  Array.isArray(aiResp?.items) ? aiResp.items :
  Array.isArray(aiResp?.result) ? aiResp.result :
  [];

// Pick the best one (highest score)
candidates.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

const top = candidates[0] ?? {};
const label = top.label ?? "UNKNOWN";
const score = typeof top.score === "number" ? top.score : 0;
const positivity =
  label === "POSITIVE" ? score :
  label === "NEGATIVE" ? 1 - score :
  0.5;


      insertRows.push({ feedback_id: row.id, label, score, positivity });
    }

    // Insert results into D1
    for (const r of insertRows) {
      await env.music_streaming_db_binding
        .prepare(
          `INSERT INTO sentiment_results (feedback_id, label, score) VALUES (?, ?, ?)`
        )
        .bind(r.feedback_id, r.label, r.score)
        .run();
    }

    return Response.json({
      message: "Analysis complete",
      analyzed: insertRows.length,
      results: insertRows,
    });
  } catch (error) {
    return Response.json({ error: String(error) }, { status: 500 });
  }
}

async function handleSummary(env) {
  try {
    const { results } = await env.music_streaming_db_binding.prepare(`
      SELECT
        label,
        COUNT(*) as count,
        AVG(score) as average_score
      FROM sentiment_results
      GROUP BY label
      ORDER BY count DESC
    `).all();

    return Response.json({ summary: results });
  } catch (error) {
    return Response.json({ error: String(error) }, { status: 500 });
  }
}

async function handleResults(request, env) {
  const url = new URL(request.url);
  const limit = parseInt(url.searchParams.get("limit") || "50", 10);
  const offset = parseInt(url.searchParams.get("offset") || "0", 10);

  try {
    const { results } = await env.music_streaming_db_binding
      .prepare(`
        SELECT
          f.id as feedback_id,
          f.source,
          f.time as feedback_time,
          f.city,
          f.country,
          f.review,
          sr.label,
          sr.score,
          sr.analyzed_at
        FROM feedback f
        INNER JOIN sentiment_results sr ON f.id = sr.feedback_id
        ORDER BY sr.analyzed_at DESC
        LIMIT ? OFFSET ?
      `)
      .bind(limit, offset)
      .all();

    return Response.json({
      results,
      limit,
      offset,
      count: results.length,
    });
  } catch (error) {
    return Response.json({ error: String(error) }, { status: 500 });
  }
}

async function handleInsights(env) {
  try {
    // Get overall statistics
    const { results: stats } = await env.music_streaming_db_binding.prepare(`
      SELECT
        COUNT(*) as total_analyzed,
        AVG(score) as overall_confidence,
        MIN(score) as min_confidence,
        MAX(score) as max_confidence
      FROM sentiment_results
    `).all();

    // Get sentiment breakdown
    const { results: breakdown } = await env.music_streaming_db_binding.prepare(`
      SELECT
        label,
        COUNT(*) as count,
        AVG(score) as avg_confidence,
        MIN(score) as min_confidence,
        MAX(score) as max_confidence
      FROM sentiment_results
      GROUP BY label
    `).all();

    // Get recent trend (last 24 hours if timestamps are available)
    const { results: recent } = await env.music_streaming_db_binding.prepare(`
      SELECT
        label,
        COUNT(*) as count
      FROM sentiment_results
      WHERE analyzed_at >= datetime('now', '-24 hours')
      GROUP BY label
    `).all();

    return Response.json({
      overall_confidence: stats[0]?.overall_confidence || 0,
      total_analyzed: stats[0]?.total_analyzed || 0,
      min_confidence: stats[0]?.min_confidence || 0,
      max_confidence: stats[0]?.max_confidence || 0,
      breakdown: breakdown,
      recent_24h: recent
    });

  } catch (error) {
    return Response.json({ error: String(error) }, { status: 500 });
  }
}
function serveDashboard() {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Sentiment Analysis Dashboard</title>
    <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            min-height: 100vh;
            padding: 20px;
        }
        .container { max-width: 1400px; margin: 0 auto; }
        header { text-align: center; color: white; margin-bottom: 30px; }
        h1 { font-size: 2.5em; margin-bottom: 10px; }
        .subtitle { font-size: 1.1em; opacity: 0.9; }
        .metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 20px; margin-bottom: 30px; }
        .metric-card { background: white; border-radius: 12px; padding: 25px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1); transition: transform 0.2s; }
        .metric-card:hover { transform: translateY(-5px); }
        .metric-label { color: #666; font-size: 0.9em; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 10px; }
        .metric-value { font-size: 2.5em; font-weight: bold; color: #333; }
        .metric-subtext { color: #999; font-size: 0.85em; margin-top: 5px; }
        .positive { color: #10b981; }
        .negative { color: #ef4444; }
        .charts-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(400px, 1fr)); gap: 20px; margin-bottom: 30px; }
        .chart-card { background: white; border-radius: 12px; padding: 25px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1); }
        .chart-title { font-size: 1.3em; font-weight: 600; color: #333; margin-bottom: 20px; }
        .chart-container { position: relative; height: 300px; }
        .feedback-table { background: white; border-radius: 12px; padding: 25px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1); }
        table { width: 100%; border-collapse: collapse; }
        th { background: #f3f4f6; padding: 12px; text-align: left; font-weight: 600; color: #333; border-bottom: 2px solid #e5e7eb; }
        td { padding: 12px; border-bottom: 1px solid #e5e7eb; }
        tr:hover { background: #f9fafb; }
        .badge { display: inline-block; padding: 4px 12px; border-radius: 20px; font-size: 0.85em; font-weight: 600; }
        .badge-positive { background: #d1fae5; color: #065f46; }
        .badge-negative { background: #fee2e2; color: #991b1b; }
        .controls { background: white; border-radius: 12px; padding: 20px; margin-bottom: 20px; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1); display: flex; gap: 15px; align-items: center; flex-wrap: wrap; }
        button { background: #667eea; color: white; border: none; padding: 10px 20px; border-radius: 8px; font-size: 1em; cursor: pointer; transition: background 0.2s; }
        button:hover { background: #5568d3; }
        button:disabled { background: #ccc; cursor: not-allowed; }
        .loading { text-align: center; color: white; font-size: 1.2em; padding: 40px; }
        .error { background: #fee2e2; color: #991b1b; padding: 15px; border-radius: 8px; margin-bottom: 20px; }
    </style>
</head>
<body>
    <div class="container">
        <header>
            <h1>Sentiment Analysis Dashboard</h1>
            <p class="subtitle">Real-time insights from customer feedback</p>
        </header>
        <div class="controls">
            <button onclick="loadData()">Refresh Data</button>
            <button onclick="analyzeNew()">Analyze New Feedback</button>
            <span id="lastUpdated" style="margin-left: auto; color: #667eea; font-weight: 600;"></span>
        </div>
        <div id="error" class="error" style="display: none;"></div>
        <div id="loading" class="loading">Loading dashboard...</div>
        <div id="dashboard" style="display: none;">
            <div class="metrics-grid">
                <div class="metric-card">
                    <div class="metric-label">Total Reviews</div>
                    <div class="metric-value" id="totalReviews">0</div>
                    <div class="metric-subtext">Analyzed feedback</div>
                </div>
                <div class="metric-card">
                    <div class="metric-label">Positive Reviews</div>
                    <div class="metric-value positive" id="positiveCount">0</div>
                    <div class="metric-subtext"><span id="positivePercent">0</span>% of total</div>
                </div>
                <div class="metric-card">
                    <div class="metric-label">Negative Reviews</div>
                    <div class="metric-value negative" id="negativeCount">0</div>
                    <div class="metric-subtext"><span id="negativePercent">0</span>% of total</div>
                </div>
                <div class="metric-card">
                    <div class="metric-label">Avg Confidence</div>
                    <div class="metric-value" id="avgConfidence">0%</div>
                    <div class="metric-subtext">Model accuracy</div>
                </div>
            </div>
            <div class="charts-grid">
                <div class="chart-card">
                    <div class="chart-title">Sentiment Distribution</div>
                    <div class="chart-container"><canvas id="pieChart"></canvas></div>
                </div>
                <div class="chart-card">
                    <div class="chart-title">Confidence Scores</div>
                    <div class="chart-container"><canvas id="barChart"></canvas></div>
                </div>
            </div>
            <div class="feedback-table">
                <div class="chart-title">Recent Feedback</div>
                <div style="margin-bottom: 15px; display: flex; gap: 10px; align-items: center;">
                    <label style="font-weight: 600; color: #666;">Sort/Group by:</label>
                    <select id="sortBy" onchange="sortTable()" style="padding: 8px; border-radius: 6px; border: 1px solid #ddd; cursor: pointer;">
                        <option value="analyzed_time">Time Analyzed (Newest)</option>
                        <option value="feedback_time">Feedback Time (Newest)</option>
                        <option value="id">Feedback ID</option>
                        <option value="sentiment">Sentiment</option>
                        <option value="source">Source</option>
                        <option value="country">Country</option>
                        <option value="city">City</option>
                    </select>
                </div>
                <table style="font-size: 0.9em;">
                    <thead>
                        <tr><th>ID</th><th>Source</th><th>Review</th><th>City</th><th>Country</th><th>Sentiment</th><th>Confidence</th><th>Feedback Time</th><th>Analyzed</th></tr>
                    </thead>
                    <tbody id="feedbackTableBody"></tbody>
                </table>
            </div>
        </div>
    </div>
    <script>
        let pieChart, barChart;
        let allResults = [];
        async function loadData() {
            try {
                document.getElementById('loading').style.display = 'block';
                document.getElementById('dashboard').style.display = 'none';
                document.getElementById('error').style.display = 'none';
                const [summaryRes, resultsRes, insightsRes] = await Promise.all([
                    fetch('/api/summary'), fetch('/api/results?limit=100'), fetch('/api/insights')
                ]);
                const summary = await summaryRes.json();
                const results = await resultsRes.json();
                const insights = await insightsRes.json();
                allResults = results.results;
                updateMetrics(summary, insights);
                updateCharts(summary);
                sortTable();
                document.getElementById('loading').style.display = 'none';
                document.getElementById('dashboard').style.display = 'block';
                document.getElementById('lastUpdated').textContent = 'Last updated: ' + new Date().toLocaleTimeString();
            } catch (error) {
                showError('Failed to load data: ' + error.message);
            }
        }
        function updateMetrics(summary, insights) {
            const positive = summary.summary.find(s => s.label === 'POSITIVE') || { count: 0, average_score: 0 };
            const negative = summary.summary.find(s => s.label === 'NEGATIVE') || { count: 0, average_score: 0 };
            const total = positive.count + negative.count;
            document.getElementById('totalReviews').textContent = total;
            document.getElementById('positiveCount').textContent = positive.count;
            document.getElementById('negativeCount').textContent = negative.count;
            const posPercent = total > 0 ? Math.round((positive.count / total) * 100) : 0;
            const negPercent = total > 0 ? Math.round((negative.count / total) * 100) : 0;
            document.getElementById('positivePercent').textContent = posPercent;
            document.getElementById('negativePercent').textContent = negPercent;
            const avgConfidence = insights.overall_confidence || 0;
            document.getElementById('avgConfidence').textContent = Math.round(avgConfidence * 100) + '%';
        }
        function updateCharts(summary) {
            const positive = summary.summary.find(s => s.label === 'POSITIVE') || { count: 0 };
            const negative = summary.summary.find(s => s.label === 'NEGATIVE') || { count: 0 };
            if (pieChart) pieChart.destroy();
            const pieCtx = document.getElementById('pieChart').getContext('2d');
            pieChart = new Chart(pieCtx, {
                type: 'doughnut',
                data: { labels: ['Positive', 'Negative'], datasets: [{ data: [positive.count, negative.count], backgroundColor: ['#10b981', '#ef4444'], borderWidth: 0 }] },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }
            });
            if (barChart) barChart.destroy();
            const barCtx = document.getElementById('barChart').getContext('2d');
            barChart = new Chart(barCtx, {
                type: 'bar',
                data: { labels: ['Positive', 'Negative'], datasets: [{ label: 'Average Confidence Score', data: [positive.average_score || 0, negative.average_score || 0], backgroundColor: ['#10b981', '#ef4444'], borderRadius: 8 }] },
                options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, max: 1, ticks: { callback: function(value) { return (value * 100) + '%'; } } } }, plugins: { legend: { display: false } } }
            });
        }
        function sortTable() {
            const sortBy = document.getElementById('sortBy').value;
            let sorted = [...allResults];

            if (sortBy === 'id') {
                sorted.sort((a, b) => a.feedback_id - b.feedback_id);
            } else if (sortBy === 'sentiment') {
                sorted.sort((a, b) => {
                    if (a.label === b.label) return b.feedback_id - a.feedback_id;
                    return a.label === 'POSITIVE' ? -1 : 1;
                });
            } else if (sortBy === 'source') {
                sorted.sort((a, b) => {
                    const sourceCompare = (a.source || '').localeCompare(b.source || '');
                    if (sourceCompare !== 0) return sourceCompare;
                    return new Date(b.feedback_time) - new Date(a.feedback_time);
                });
            } else if (sortBy === 'country') {
                sorted.sort((a, b) => {
                    const countryCompare = (a.country || '').localeCompare(b.country || '');
                    if (countryCompare !== 0) return countryCompare;
                    return (a.city || '').localeCompare(b.city || '');
                });
            } else if (sortBy === 'city') {
                sorted.sort((a, b) => {
                    const cityCompare = (a.city || '').localeCompare(b.city || '');
                    if (cityCompare !== 0) return cityCompare;
                    return (a.country || '').localeCompare(b.country || '');
                });
            } else if (sortBy === 'feedback_time') {
                sorted.sort((a, b) => new Date(b.feedback_time) - new Date(a.feedback_time));
            } else {
                sorted.sort((a, b) => new Date(b.analyzed_at) - new Date(a.analyzed_at));
            }

            updateTable(sorted);
        }
        function updateTable(results) {
            const tbody = document.getElementById('feedbackTableBody');
            tbody.innerHTML = '';
            results.forEach(row => {
                const tr = document.createElement('tr');
                const badgeClass = row.label === 'POSITIVE' ? 'badge-positive' : 'badge-negative';
                const confidencePercent = (row.score * 100).toFixed(4);
                const feedbackTime = row.feedback_time ? new Date(row.feedback_time).toLocaleString() : 'N/A';
                tr.innerHTML = \`<td>\${row.feedback_id}</td><td style="max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="\${row.source || 'N/A'}">\${row.source || 'N/A'}</td><td>\${truncate(row.review, 50)}</td><td>\${row.city || 'N/A'}</td><td>\${row.country || 'N/A'}</td><td><span class="badge \${badgeClass}">\${row.label}</span></td><td>\${confidencePercent}%</td><td>\${feedbackTime}</td><td>\${new Date(row.analyzed_at).toLocaleString()}</td>\`;
                tbody.appendChild(tr);
            });
        }
        function truncate(text, maxLength) {
            if (text.length <= maxLength) return text;
            return text.substring(0, maxLength) + '...';
        }
        async function analyzeNew() {
            try {
                const response = await fetch('/api/analyze?limit=50', { method: 'POST' });
                const data = await response.json();
                if (data.analyzed > 0) {
                    alert(\`Successfully analyzed \${data.analyzed} new reviews!\`);
                    loadData();
                } else {
                    alert('No new feedback to analyze.');
                }
            } catch (error) {
                showError('Failed to analyze: ' + error.message);
            }
        }
        function showError(message) {
            const errorDiv = document.getElementById('error');
            errorDiv.textContent = message;
            errorDiv.style.display = 'block';
            document.getElementById('loading').style.display = 'none';
        }
        loadData();
    </script>
</body>
</html>`;

  return new Response(html, {
    headers: { "content-type": "text/html; charset=UTF-8" },
  });
}
