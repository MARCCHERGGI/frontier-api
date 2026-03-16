/**
 * routes.js
 * All API route handlers.
 */

const { Router } = require('express');
const { getCache } = require('./data-loader');

const router = Router();

// ---------------------------------------------------------------------------
// GET /health
// ---------------------------------------------------------------------------
router.get('/health', (_req, res) => {
  const cache = getCache();
  res.json({
    ok: true,
    status: 'healthy',
    version: '1.0.0',
    dataLoaded: cache.loadedAt,
    discoveries: cache.discoveries.length,
    uptime: process.uptime(),
  });
});

// ---------------------------------------------------------------------------
// GET /api/discoveries — paginated list
// Query params: page (default 1), limit (default 20, max 100),
//   category, importance_min, source, implemented
// ---------------------------------------------------------------------------
router.get('/api/discoveries', (req, res) => {
  const cache = getCache();
  let items = [...cache.discoveries];

  // Filters
  const { category, importance_min, source, implemented, sort } = req.query;

  if (category) {
    const cat = category.toLowerCase();
    items = items.filter((d) => d.category === cat);
  }

  if (importance_min) {
    const min = parseInt(importance_min, 10);
    if (!isNaN(min)) items = items.filter((d) => d.importance >= min);
  }

  if (source) {
    const src = source.toLowerCase();
    items = items.filter((d) => (d.source || '').toLowerCase().includes(src));
  }

  if (implemented !== undefined) {
    const impl = implemented === 'true';
    items = items.filter((d) => d.implemented === impl);
  }

  // Sorting
  if (sort === 'date') {
    items.sort((a, b) => new Date(b.discoveredAt || 0) - new Date(a.discoveredAt || 0));
  } else if (sort === 'importance') {
    items.sort((a, b) => b.importance - a.importance);
  }
  // default sort is already importance desc

  // Pagination
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const total = items.length;
  const totalPages = Math.ceil(total / limit);
  const start = (page - 1) * limit;
  const paged = items.slice(start, start + limit);

  res.json({
    ok: true,
    data: paged,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    },
    tier: req.tier,
  });
});

// ---------------------------------------------------------------------------
// GET /api/discoveries/:id — single discovery with research data
// ---------------------------------------------------------------------------
router.get('/api/discoveries/:id', (req, res) => {
  const cache = getCache();
  const discovery = cache.discoveries.find((d) => d.id === req.params.id);

  if (!discovery) {
    return res.status(404).json({ ok: false, error: 'Discovery not found' });
  }

  // Try to attach deep research
  const researchKey = (discovery.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/_+$/, '');
  const research = cache.research[researchKey] || null;

  // Try to attach implementation info
  const impl = (cache.implementations.implemented || []).find(
    (i) => i.title.toLowerCase() === (discovery.title || '').toLowerCase()
  );

  res.json({
    ok: true,
    data: {
      ...discovery,
      research: research
        ? { readme: research.readme, owner: research.owner, repo: research.repo, fetchedAt: research.fetchedAt }
        : null,
      implementation: impl
        ? { filename: impl.filename, score: impl.score, type: impl.type, description: impl.description, implementedAt: impl.implementedAt }
        : null,
    },
    tier: req.tier,
  });
});

// ---------------------------------------------------------------------------
// GET /api/trending — what's hot right now
// ---------------------------------------------------------------------------
router.get('/api/trending', (req, res) => {
  const cache = getCache();
  const knowledge = cache.knowledge;

  // Top discoveries by importance (last 48h bias)
  const cutoff = Date.now() - 48 * 60 * 60 * 1000;
  const recent = cache.discoveries.filter(
    (d) => new Date(d.discoveredAt || 0).getTime() > cutoff
  );
  recent.sort((a, b) => b.importance - a.importance);

  // Category heat from knowledge.json
  const categoryHeat = knowledge.categoryHeat || {};

  // Trend history
  const trendHistory = (knowledge.trendHistory || []).slice(-10);

  // Top tools from knowledge
  const tools = Object.values(knowledge.tools || {});
  tools.sort((a, b) => (b.peakScore || 0) - (a.peakScore || 0));

  res.json({
    ok: true,
    data: {
      hotDiscoveries: recent.slice(0, 10),
      categoryHeat,
      trendingTopics: trendHistory,
      topTools: tools.slice(0, 10).map((t) => ({
        name: t.name,
        category: t.category,
        importance: t.importance,
        peakScore: t.peakScore,
        sources: t.sources,
        xVerified: t.xVerified,
        firstSeen: t.firstSeen,
        lastSeen: t.lastSeen,
        mentions: t.mentions,
      })),
    },
    generatedAt: new Date().toISOString(),
    tier: req.tier,
  });
});

// ---------------------------------------------------------------------------
// GET /api/search?q=term — full-text search across discoveries
// ---------------------------------------------------------------------------
router.get('/api/search', (req, res) => {
  const q = (req.query.q || '').trim().toLowerCase();

  if (!q) {
    return res.status(400).json({ ok: false, error: 'Missing search query parameter "q"' });
  }

  if (q.length < 2) {
    return res.status(400).json({ ok: false, error: 'Search query must be at least 2 characters' });
  }

  const cache = getCache();
  const terms = q.split(/\s+/);

  // Score each discovery by relevance
  const scored = cache.discoveries
    .map((d) => {
      const haystack = [
        d.title,
        d.summary,
        d.category,
        d.source,
        d.implementation_idea,
        d.why_elite,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      let score = 0;
      for (const term of terms) {
        // Title match worth more
        if ((d.title || '').toLowerCase().includes(term)) score += 10;
        // Category exact match
        if ((d.category || '').toLowerCase() === term) score += 5;
        // General text match
        const matches = haystack.split(term).length - 1;
        score += matches;
      }

      return { discovery: d, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  // Paginate
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
  const total = scored.length;
  const start = (page - 1) * limit;

  res.json({
    ok: true,
    query: q,
    data: scored.slice(start, start + limit).map((s) => ({
      ...s.discovery,
      relevance: s.score,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
    tier: req.tier,
  });
});

// ---------------------------------------------------------------------------
// GET /api/stats — ecosystem statistics
// ---------------------------------------------------------------------------
router.get('/api/stats', (req, res) => {
  const cache = getCache();
  const discoveries = cache.discoveries;
  const implementations = cache.implementations;
  const knowledge = cache.knowledge;
  const tracker = cache.tracker || {};

  // Category breakdown
  const categories = {};
  for (const d of discoveries) {
    const cat = d.category || 'unknown';
    categories[cat] = (categories[cat] || 0) + 1;
  }

  // Source breakdown
  const sources = {};
  for (const d of discoveries) {
    const src = (d.source || 'unknown').split(' ')[0]; // simplify "r/singularity" etc
    sources[src] = (sources[src] || 0) + 1;
  }

  // Importance distribution
  const importanceDist = {};
  for (const d of discoveries) {
    const imp = d.importance || 0;
    importanceDist[imp] = (importanceDist[imp] || 0) + 1;
  }

  // Implementation stats
  const implStats = implementations.stats || {};

  // Velocity
  const velocity = tracker.velocityLog || [];
  const recentVelocity = velocity.slice(-5);

  // Active agents from metrics
  const agentCount = Object.keys(cache.metrics || {}).length;

  res.json({
    ok: true,
    data: {
      totalDiscoveries: discoveries.length,
      totalImplemented: (implementations.implemented || []).length,
      totalRejected: (implementations.rejected || []).length,
      implementationRate: discoveries.length > 0
        ? Math.round(((implementations.implemented || []).length / discoveries.length) * 100)
        : 0,
      categories,
      sources,
      importanceDistribution: importanceDist,
      categoryHeat: knowledge.categoryHeat || {},
      scannerStats: {
        totalRuns: tracker.stats?.runs || 0,
        totalScanned: tracker.stats?.totalScanned || 0,
        totalDiscoveries: tracker.stats?.totalDiscoveries || 0,
      },
      implementationPipeline: {
        implemented: implStats.totalImplemented || 0,
        rejected: implStats.totalRejected || 0,
        inProgress: (implementations.in_progress || []).length,
        scored: implStats.totalScored || 0,
        researched: implStats.totalResearched || 0,
      },
      velocity: recentVelocity,
      activeAgents: agentCount,
      dataLoadedAt: cache.loadedAt,
    },
    tier: req.tier,
  });
});

// ---------------------------------------------------------------------------
// 404 catch-all
// ---------------------------------------------------------------------------
router.use((_req, res) => {
  res.status(404).json({
    ok: false,
    error: 'Not found',
    endpoints: [
      'GET /health',
      'GET /api/discoveries',
      'GET /api/discoveries/:id',
      'GET /api/trending',
      'GET /api/search?q=term',
      'GET /api/stats',
    ],
  });
});

module.exports = router;
