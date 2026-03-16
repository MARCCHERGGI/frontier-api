const express = require('express');
const cors = require('cors');
const { loadData, getCache } = require('./lib/data-loader');
const { authMiddleware, rateLimiter } = require('./lib/auth');
const routes = require('./lib/routes');

const PORT = process.env.PORT || 3888;
const app = express();

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
app.use(cors());
app.use(express.json());
app.use(authMiddleware);
app.use(rateLimiter);

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.use('/', routes);

// ---------------------------------------------------------------------------
// Global error handler
// ---------------------------------------------------------------------------
app.use((err, _req, res, _next) => {
  console.error('[ERROR]', err.message || err);
  const status = err.status || 500;
  res.status(status).json({
    ok: false,
    error: err.expose ? err.message : 'Internal server error',
  });
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function boot() {
  // Initial data load
  await loadData();
  const cache = getCache();
  console.log(
    `[frontier-api] Loaded ${cache.discoveries.length} discoveries, ` +
    `${Object.keys(cache.knowledge.tools || {}).length} knowledge entries`
  );

  // Refresh cache every 30 minutes
  setInterval(async () => {
    try {
      await loadData();
      const c = getCache();
      console.log(`[frontier-api] Cache refreshed — ${c.discoveries.length} discoveries`);
    } catch (e) {
      console.error('[frontier-api] Cache refresh failed:', e.message);
    }
  }, 30 * 60 * 1000);

  app.listen(PORT, () => {
    console.log(`[frontier-api] Listening on http://localhost:${PORT}`);
    console.log(`[frontier-api] Endpoints:`);
    console.log(`  GET /health`);
    console.log(`  GET /api/discoveries`);
    console.log(`  GET /api/discoveries/:id`);
    console.log(`  GET /api/trending`);
    console.log(`  GET /api/search?q=term`);
    console.log(`  GET /api/stats`);
  });
}

boot().catch((err) => {
  console.error('[frontier-api] Fatal:', err);
  process.exit(1);
});
