#!/usr/bin/env node
/**
 * manage-keys.js — CLI to manage API keys for the Frontier API.
 *
 * Usage:
 *   node manage-keys.js list
 *   node manage-keys.js add <name>
 *   node manage-keys.js revoke <key>
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEYS_FILE = path.join(__dirname, 'keys.json');

function loadKeys() {
  try {
    return JSON.parse(fs.readFileSync(KEYS_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

function saveKeys(keys) {
  fs.writeFileSync(KEYS_FILE, JSON.stringify(keys, null, 2) + '\n');
}

function generateKey() {
  return 'fapi_' + crypto.randomBytes(20).toString('hex');
}

const [,, action, ...rest] = process.argv;

switch (action) {
  case 'list': {
    const keys = loadKeys();
    const entries = Object.entries(keys);
    if (entries.length === 0) {
      console.log('No API keys configured.');
    } else {
      console.log(`\n  API Keys (${entries.length}):\n`);
      for (const [key, meta] of entries) {
        console.log(`  ${key}`);
        console.log(`    name: ${meta.name}  tier: ${meta.tier}  created: ${meta.createdAt}\n`);
      }
    }
    break;
  }
  case 'add': {
    const name = rest.join(' ') || 'unnamed';
    const key = generateKey();
    const keys = loadKeys();
    keys[key] = {
      name,
      tier: 'pro',
      createdAt: new Date().toISOString(),
    };
    saveKeys(keys);
    console.log(`\n  Key created:\n`);
    console.log(`  ${key}`);
    console.log(`  name: ${name}\n`);
    break;
  }
  case 'revoke': {
    const key = rest[0];
    if (!key) {
      console.error('Usage: node manage-keys.js revoke <key>');
      process.exit(1);
    }
    const keys = loadKeys();
    if (!keys[key]) {
      console.error(`Key not found: ${key}`);
      process.exit(1);
    }
    const meta = keys[key];
    delete keys[key];
    saveKeys(keys);
    console.log(`\n  Revoked: ${key} (${meta.name})\n`);
    break;
  }
  default:
    console.log(`
  Frontier API — Key Manager

  Usage:
    node manage-keys.js list            List all keys
    node manage-keys.js add <name>      Create a new pro-tier key
    node manage-keys.js revoke <key>    Revoke a key
`);
}
