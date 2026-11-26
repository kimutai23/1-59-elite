// Run once WITH internet: copies MediaPipe WASM and downloads both pose models into /public.
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';

const wasm = 'node_modules/@mediapipe/tasks-vision/wasm';
if (!existsSync(wasm)) {
  console.error(`Run \`npm install\` first (${wasm} not found).`);
  process.exit(1);
}
cpSync(wasm, 'public/mediapipe-wasm', { recursive: true });
mkdirSync('public/models', { recursive: true });

for (const m of ['full', 'lite']) {
  const name = `pose_landmarker_${m}`;
  const url = `https://storage.googleapis.com/mediapipe-models/pose_landmarker/${name}/float16/1/${name}.task`;
  const res = await fetch(url);
  if (!res.ok) {
    console.error(`Download failed (${res.status}): ${url}`);
    process.exit(1);
  }
  writeFileSync(`public/models/${name}.task`, Buffer.from(await res.arrayBuffer()));
  console.log(`Saved public/models/${name}.task`);
}
console.log('Done. Now set VITE_MEDIAPIPE_OFFLINE=true in .env');
