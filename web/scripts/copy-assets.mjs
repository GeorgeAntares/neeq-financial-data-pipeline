import fs from 'node:fs';
import path from 'node:path';

const wasmDir = path.resolve('public/wasm');
const cmapDir = path.join(wasmDir, 'cmaps');
fs.mkdirSync(cmapDir, { recursive: true });

// 1. Copy SQLite WASM binaries
for (const f of ['sql-wasm.wasm', 'sql-wasm-browser.wasm']) {
  const src = path.resolve('node_modules/sql.js/dist', f);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(wasmDir, f));
  }
}

// 2. Copy PDF.js module worker
const workerSrc = path.resolve('node_modules/pdfjs-dist/build/pdf.worker.min.mjs');
if (fs.existsSync(workerSrc)) {
  fs.copyFileSync(workerSrc, path.join(wasmDir, 'pdf.worker.min.mjs'));
}

// 3. Copy PDF.js CMap binaries (required for Chinese CID-font annual report PDFs)
const srcCmapDir = path.resolve('node_modules/pdfjs-dist/cmaps');
if (fs.existsSync(srcCmapDir)) {
  for (const name of fs.readdirSync(srcCmapDir)) {
    if (name.endsWith('.bcmap')) {
      fs.copyFileSync(path.join(srcCmapDir, name), path.join(cmapDir, name));
    }
  }
}
