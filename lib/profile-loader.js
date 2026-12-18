'use strict';

const fs = require('fs');
const path = require('path');

const MAX_PROFILE_CHARS = 24000; // ~3,500–4,500 English words (~6,000 tokens): plenty for full CV + SOP + project notes

function loadLocalProfile(baseDir) {
  const root = baseDir || path.join(__dirname, '..');
  const filePath = path.join(root, 'profile.md');
  try {
    if (!fs.existsSync(filePath)) {
      return { exists: false, text: '', chars: 0, words: 0 };
    }
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) {
      return { exists: true, text: '', chars: 0, words: 0 };
    }
    const text = raw.slice(0, MAX_PROFILE_CHARS);
    const words = text.split(/\s+/).filter(Boolean).length;
    return { exists: true, text, chars: text.length, words };
  } catch (_) {
    return { exists: false, text: '', chars: 0, words: 0 };
  }
}

module.exports = {
  MAX_PROFILE_CHARS,
  loadLocalProfile
};
