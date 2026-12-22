import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const configPath = path.join(process.cwd(), 'src', 'config', 'authConfig.js');

function readHashes() {
  const src = fs.readFileSync(configPath, 'utf8');
  const match = src.match(/\/\*__GA_AUTH_HASHES_START__\*\/([\s\S]*?)\/\*__GA_AUTH_HASHES_END__\*\//);
  if (!match) return [];
  const inner = match[1].trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((s) => s.replace(/['"\s]/g, '').trim())
    .filter(Boolean);
}

function writeHashes(hashes) {
  const src = fs.readFileSync(configPath, 'utf8');
  const unique = Array.from(new Set(hashes));
  const formatted = unique.length
    ? `\n  ${unique.map((h) => `'${h}'`).join(',\n  ')}\n  `
    : '\n  ';
  const next = src.replace(
    /\/\*__GA_AUTH_HASHES_START__\*\/[\s\S]*?\/\*__GA_AUTH_HASHES_END__\*\//,
    `/*__GA_AUTH_HASHES_START__*/${formatted}/*__GA_AUTH_HASHES_END__*/`
  );
  fs.writeFileSync(configPath, next, 'utf8');
}

function hashEmail(email) {
  return crypto.createHash('sha256').update(String(email).trim().toLowerCase()).digest('hex');
}

const [, , cmd = 'help', rawEmail = ''] = process.argv;

if (cmd === 'add' && rawEmail) {
  const h = hashEmail(rawEmail);
  const list = readHashes();
  if (!list.includes(h)) list.push(h);
  writeHashes(list);
  console.log(`Added SHA-256 email hash for ${rawEmail.trim().toLowerCase()} -> ${h}`);
} else if (cmd === 'remove' && rawEmail) {
  const h = hashEmail(rawEmail);
  const list = readHashes().filter((item) => item !== h);
  writeHashes(list);
  console.log(`Removed hash for ${rawEmail.trim().toLowerCase()}`);
} else if (cmd === 'list') {
  console.log('Authorized email SHA-256 hashes:', readHashes());
} else {
  console.log('Usage: node scripts/manage-auth.mjs <add|remove|list> [email]');
}
