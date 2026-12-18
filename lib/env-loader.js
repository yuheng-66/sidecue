'use strict';

const fs = require('fs');
const path = require('path');

const ALLOWED_ENV_KEYS = {
  GEMINI_API_KEY: 'keyGemini',
  GROQ_API_KEY: 'keyGroq',
  OPENAI_API_KEY: 'keyOpenAI',
  ANTHROPIC_API_KEY: 'keyAnthropic',
  DEEPSEEK_API_KEY: 'keyDeepseek',
  ZAI_API_KEY: 'keyZai'
};

function parseEnvContent(text) {
  const out = {};
  if (typeof text !== 'string') return out;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key in ALLOWED_ENV_KEYS && val) {
      out[ALLOWED_ENV_KEYS[key]] = val;
    }
  }
  return out;
}

function loadLocalEnvKeys(baseDir) {
  const result = {};
  for (const [envName, cfgName] of Object.entries(ALLOWED_ENV_KEYS)) {
    const v = process.env[envName];
    if (typeof v === 'string' && v.trim()) {
      result[cfgName] = v.trim();
    }
  }
  const envPath = path.join(baseDir || path.join(__dirname, '..'), '.env');
  try {
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      Object.assign(result, parseEnvContent(content));
    }
  } catch (_) {}
  return result;
}

module.exports = {
  ALLOWED_ENV_KEYS,
  parseEnvContent,
  loadLocalEnvKeys
};
