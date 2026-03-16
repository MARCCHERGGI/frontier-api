/**
 * auth.js
 * API key authentication + tiered rate limiting.
 *
 * Tiers:
 *   free  — 100 requests/day, no key needed, IP-based
 *   pro   — 10,000 requests/day, requires valid x-api-key header
 *
 * API keys are stored in keys.json (auto-created on first run).
 */

const fs = require('fs');
const path = require('path');

const KEYS_FILE = path.join(__dirname, '..', 'keys.json');
const FREE_LIMIT = 100;
const PRO_LIMIT = 10_000;

// In-memory rate counters: { identifier: { count, resetAt } }
const counters = {};

// ---------------------------------------------------------------------------
// Key store
// ---------------------------------------------------------------------------

function loadKeys() {
  try {
    return JSON.parse(fs.readFileSync(KEYS_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

function isValidKey(key) {
  if (!key) return false;
  const keys = loadKeys();
  return !!keys[key];
}

function getKeyMeta(key) {
  const keys = loadKeys();
  return keys[key] || null;
}

// ---------------------------------------------------------------------------
// Middleware: attach tier info to request
// ---------------------------------------------------------------------------

function authMiddleware(req, _res, next) {
  const apiKey = req.headers['x-api-key'] || req.query.api_key || null;

  if (apiKey && isValidKey(apiKey)) {
    const meta = getKeyMeta(apiKey);
    req.tier = 'pro';
    req.apiKey = apiKey;
    req.keyMeta = meta;
    req.rateLimit = PRO_LIMIT;
  } else {
    req.tier = 'free';
    req.apiKey = null;
    req.keyMeta = null;
    req.rateLimit = FREE_LIMIT;
  }

  next();
}

// ---------------------------------------------------------------------------
// Middleware: rate limiter
// ---------------------------------------------------------------------------

function getIdentifier(req) {
  if (req.tier === 'pro') return `key:${req.apiKey}`;
  // IP-based for free tier
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  return `ip:${ip}`;
}

function rateLimiter(req, res, next) {
  // Skip rate limiting for health check
  if (req.path === '/health') return next();

  const id = getIdentifier(req);
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  if (!counters[id] || now > counters[id].resetAt) {
    counters[id] = { count: 0, resetAt: now + dayMs };
  }

  counters[id].count++;

  const remaining = Math.max(0, req.rateLimit - counters[id].count);
  const resetAt = counters[id].resetAt;

  // Always set rate limit headers
  res.set('X-RateLimit-Limit', String(req.rateLimit));
  res.set('X-RateLimit-Remaining', String(remaining));
  res.set('X-RateLimit-Reset', String(Math.ceil(resetAt / 1000)));
  res.set('X-RateLimit-Tier', req.tier);

  if (counters[id].count > req.rateLimit) {
    return res.status(429).json({
      ok: false,
      error: 'Rate limit exceeded',
      tier: req.tier,
      limit: req.rateLimit,
      resetAt: new Date(resetAt).toISOString(),
      upgrade: req.tier === 'free'
        ? 'Add an x-api-key header for 10,000 requests/day'
        : undefined,
    });
  }

  next();
}

// Periodically clean up stale counters (every hour)
setInterval(() => {
  const now = Date.now();
  for (const id of Object.keys(counters)) {
    if (now > counters[id].resetAt) delete counters[id];
  }
}, 60 * 60 * 1000);

module.exports = { authMiddleware, rateLimiter, loadKeys, isValidKey };
