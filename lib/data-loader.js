/**
 * data-loader.js
 * Reads frontier-data files from disk and builds a unified in-memory cache.
 * Re-invoked every 30 minutes by the server.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Resolve ~ to actual home dir
const DATA_DIR = path.join(
  process.env.FRONTIER_DATA_DIR ||
    path.join(require('os').homedir(), 'Playground', 'scripts', 'frontier-data')
);

let cache = {
  discoveries: [],        // merged & de-duped from tracker + elite files
  knowledge: {},           // knowledge.json (tools, trends, categories)
  implementations: {},     // implementations.json
  metrics: {},             // metrics.json (agent uptimes)
  systemPulse: {},         // system_pulse.json
  research: {},            // per-discovery deep research
  eliteRaw: [],            // raw elite posts
  loadedAt: null,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function readJSON(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function readJSONL(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return raw
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        try { return JSON.parse(l); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** Stable short id from a string (8 hex chars). */
function shortId(str) {
  return crypto.createHash('md5').update(str).digest('hex').slice(0, 8);
}

// ---------------------------------------------------------------------------
// Main loader
// ---------------------------------------------------------------------------

async function loadData() {
  const tracker = readJSON(path.join(DATA_DIR, 'tracker.json')) || {};
  const knowledge = readJSON(path.join(DATA_DIR, 'knowledge.json')) || {};
  const implementations = readJSON(path.join(DATA_DIR, 'implementations.json')) || {};
  const metrics = readJSON(path.join(DATA_DIR, 'metrics.json')) || {};
  const systemPulse = readJSON(path.join(DATA_DIR, 'system_pulse.json')) || {};

  // Load all elite_YYYY-MM-DD.json files
  const eliteFiles = fs.readdirSync(DATA_DIR).filter((f) => f.startsWith('elite_') && f.endsWith('.json'));
  let eliteRaw = [];
  for (const f of eliteFiles) {
    const data = readJSON(path.join(DATA_DIR, f));
    if (Array.isArray(data)) eliteRaw = eliteRaw.concat(data);
  }

  // Load research files
  const researchDir = path.join(DATA_DIR, 'research');
  const research = {};
  if (fs.existsSync(researchDir)) {
    for (const f of fs.readdirSync(researchDir).filter((f) => f.endsWith('.json'))) {
      const key = f.replace('.json', '');
      research[key] = readJSON(path.join(researchDir, f));
    }
  }

  // Build discoveries array from tracker.discoveries (curated)
  // Each gets a stable id
  const trackerDiscoveries = (tracker.discoveries || []).map((d) => ({
    id: shortId(d.title),
    title: d.title,
    category: d.category,
    importance: d.importance,
    summary: d.summary,
    implementation_idea: d.implementation_idea,
    source: d.source,
    url: d.url,
    engagement: d.engagement,
    why_elite: d.why_elite,
    difficulty: d.implementation_difficulty,
    time_to_implement: d.time_to_implement,
    xBuzz: d.xBuzz,
    xVerified: d.xVerified,
    discoveredAt: d.discoveredAt,
    // Check if implemented
    implemented: (implementations.implemented || []).some(
      (i) => i.title.toLowerCase() === d.title.toLowerCase()
    ),
  }));

  // Also index elite posts that aren't already in tracker discoveries
  const trackerTitles = new Set(trackerDiscoveries.map((d) => d.title.toLowerCase()));
  const elitePosts = eliteRaw
    .filter((e) => !trackerTitles.has((e.title || '').toLowerCase()))
    .map((e) => ({
      id: shortId(e.id || e.title || e.url),
      title: e.title,
      category: guessCategory(e),
      importance: scoreElite(e),
      summary: e.text ? e.text.slice(0, 300) : '',
      source: e.source,
      url: e.url,
      engagement: formatEngagement(e),
      discoveredAt: e.date,
      xVerified: false,
      implemented: false,
    }));

  // Merge, de-dupe by id, sort by importance desc then date desc
  const seen = new Set();
  const all = [...trackerDiscoveries, ...elitePosts].filter((d) => {
    if (seen.has(d.id)) return false;
    seen.add(d.id);
    return true;
  });

  all.sort((a, b) => {
    if (b.importance !== a.importance) return b.importance - a.importance;
    return new Date(b.discoveredAt || 0) - new Date(a.discoveredAt || 0);
  });

  cache = {
    discoveries: all,
    knowledge,
    implementations,
    metrics,
    systemPulse,
    research,
    eliteRaw,
    tracker,
    loadedAt: new Date().toISOString(),
  };
}

function guessCategory(post) {
  const t = ((post.title || '') + ' ' + (post.text || '')).toLowerCase();
  if (t.includes('framework') || t.includes('library') || t.includes('sdk')) return 'framework';
  if (t.includes('agent') || t.includes('swarm') || t.includes('multi-agent')) return 'agent';
  if (t.includes('model') || t.includes('llm') || t.includes('gpt') || t.includes('claude')) return 'model';
  if (t.includes('tool') || t.includes('plugin') || t.includes('extension')) return 'tool';
  if (t.includes('technique') || t.includes('method') || t.includes('approach')) return 'technique';
  return 'general';
}

function scoreElite(post) {
  const s = post.score || 0;
  if (s > 1000) return 9;
  if (s > 500) return 8;
  if (s > 200) return 7;
  if (s > 100) return 6;
  return 5;
}

function formatEngagement(post) {
  const parts = [];
  if (post.score) parts.push(`${post.score} ${post.source?.includes('GitHub') ? 'stars' : 'upvotes'}`);
  if (post.comments) parts.push(`${post.comments} ${post.forks != null ? 'forks' : 'comments'}`);
  return parts.join(', ') || null;
}

function getCache() {
  return cache;
}

module.exports = { loadData, getCache, DATA_DIR };
