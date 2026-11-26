// Copies SciChart WASM files into /public so the app works fully offline.
import { cpSync, existsSync } from 'node:fs';

const src = 'node_modules/scichart/_wasm';
if (!existsSync(src)) {
  console.error('Run `npm install` first (node_modules/scichart/_wasm not found).');
  process.exit(1);
}
cpSync(src, 'public', { recursive: true });
console.log('SciChart WASM copied to public/. Now set VITE_SCICHART_OFFLINE=true in .env');
