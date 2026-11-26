// Starts both halves of the merged project: the Python coach backend and the
// Vite dev server for the desktop UI. Ctrl+C stops both.
// No extra dependencies - plain child_process.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const python = process.platform === 'win32' ? 'python' : 'python3';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const children = [];

function run(label, command, args, cwd) {
  const child = spawn(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) console.log(`[${label}] exited with code ${code}`);
  });
  children.push(child);
  return child;
}

// backend = the repo-root run.py (seeds demo athletes if the DB is empty)
const repo = dirname(root);
run('backend', python, [join(repo, 'run.py')], repo);
run('ui', npm, ['run', 'dev'], root);

const stop = () => {
  children.forEach((c) => { try { c.kill(); } catch { /* already gone */ } });
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
