import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function walk(dir, filterFn, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, filterFn, acc);
    else if (filterFn(full)) acc.push(full);
  }
  return acc;
}

const rel = file => path.relative(ROOT, file).replace(/\\/g, '/');

// 1. Missing i18n keys check across src/
const baseMessages = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/lib/messages.json'), 'utf8'));
const extraMessages = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/lib/messages-extra.json'), 'utf8'));
const knownKeys = new Set([...Object.keys(baseMessages), ...Object.keys(extraMessages)]);

const srcFiles = walk(path.join(ROOT, 'src'), f => /\.(ts|tsx)$/.test(f));
const tCallRegex = /\bt\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g;
const missingKeys = [];

for (const file of srcFiles) {
  const content = fs.readFileSync(file, 'utf8');
  let match;
  while ((match = tCallRegex.exec(content)) !== null) {
    const key = match[2]
      .replace(/\\n/g, '\n')
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'");
    if (key.includes('${')) continue;
    if (!knownKeys.has(key)) {
      missingKeys.push({ file: rel(file), key });
    }
  }
}

// 2. Em dash check on active UI & feature code
const emDashTargets = [
  ...walk(path.join(ROOT, 'src/components'), f => /\.(ts|tsx)$/.test(f)),
  ...walk(path.join(ROOT, 'src/features/quotes'), f => /\.(ts|tsx)$/.test(f)),
  ...walk(path.join(ROOT, 'src/features/studio'), f => /\.(ts|tsx)$/.test(f)),
  path.join(ROOT, 'src/App.tsx'),
  path.join(ROOT, 'src/config/pricing-config.ts'),
];

const emDashHits = [];
for (const file of emDashTargets) {
  if (!fs.existsSync(file)) continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, idx) => {
    if (line.includes('\u2014')) {
      emDashHits.push({ file: rel(file), line: idx + 1, text: line.trim().slice(0, 120) });
    }
  });
}

// 3. Vendor name check on customer-facing UI files
const vendorTargets = [
  ...walk(path.join(ROOT, 'src/components'), f => /\.(ts|tsx)$/.test(f)),
  path.join(ROOT, 'src/App.tsx'),
  path.join(ROOT, 'src/config/pricing-config.ts'),
];
const vendorRegex = /\b(?:ElevenLabs|AssemblyAI|Scribe|Whisper)\b/i;
const vendorHits = [];

for (const file of vendorTargets) {
  if (!fs.existsSync(file)) continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, idx) => {
    // Allow legacy optional prop name and internal backend provider enum checks (not rendered UI text)
    const sanitized = line
      .replace(/\bonOpenWhisperDrawer\b/g, '')
      .replace(/(?:provider\s*===\s*|providerId:\s*)['"](?:elevenlabs-scribe|assemblyai-universal-2)['"]/g, '');
    if (vendorRegex.test(sanitized)) {
      vendorHits.push({ file: rel(file), line: idx + 1, text: line.trim().slice(0, 120) });
    }
  });
}

console.log(`MISSING_I18N_KEYS: ${missingKeys.length}`);
console.log(`EM_DASH_HITS: ${emDashHits.length}`);
console.log(`VENDOR_COPY_HITS: ${vendorHits.length}`);

if (missingKeys.length > 0) {
  console.error('Missing i18n keys:', missingKeys);
}
if (emDashHits.length > 0) {
  console.error('Em dash violations:', emDashHits);
}
if (vendorHits.length > 0) {
  console.error('Vendor copy violations:', vendorHits);
}

if (missingKeys.length > 0 || emDashHits.length > 0 || vendorHits.length > 0) {
  process.exit(1);
}
console.log('All quality gates passed.');
