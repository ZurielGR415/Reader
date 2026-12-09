import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcBase = path.join(rootDir, 'node_modules', 'pdfjs-dist');
const dstBase = path.join(rootDir, 'public', 'pdfjs');
const folders = ['wasm', 'cmaps', 'standard_fonts'];

if (!fs.existsSync(srcBase)) {
  console.warn('[setup-pdfjs] pdfjs-dist not installed yet; skipping asset copy.');
  process.exit(0);
}

for (const folder of folders) {
  const from = path.join(srcBase, folder);
  const to = path.join(dstBase, folder);
  if (!fs.existsSync(from)) continue;
  fs.mkdirSync(to, { recursive: true });
  fs.cpSync(from, to, { recursive: true, force: true });
}

console.log('[setup-pdfjs] Offline PDF.js decoders ready in public/pdfjs/');
