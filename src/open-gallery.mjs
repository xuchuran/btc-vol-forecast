// src/open-gallery.mjs
// Run after the cards are rendered: make sure the loopback gallery service is
// answering, then open it in the browser.
//
// This exists because "a server you must remember to keep running" is a bad
// contract: close the console window (or leave the machine idle for 30 min)
// and the next Download click hits ERR_CONNECTION_REFUSED. So the service is
// started detached and hidden, outlives this script, and is also registered to
// start at logon. --serve-only starts it without opening a tab.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8791;
const URL_ = `http://127.0.0.1:${PORT}/`;
const SERVE_ONLY = process.argv.includes('--serve-only');
const LOG = path.join(ROOT, 'out', 'serve.log');

async function up() {
  try {
    const res = await fetch(URL_, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

function startService() {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const out = fs.openSync(LOG, 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'serve.mjs')], {
    detached: true,
    stdio: ['ignore', out, out],
    windowsHide: true,
    env: { ...process.env, BTC_QUIET: '1' },
  });
  child.unref();
}

if (!(await up())) {
  startService();
  for (let i = 0; i < 40 && !(await up()); i++) await sleep(250);
}

if (!(await up())) {
  console.error('[gallery] service did not come up - see out/serve.log');
  process.exit(1);
}

if (!SERVE_ONLY) {
  spawn('cmd', ['/c', 'start', '', URL_], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  console.log(`[gallery] ${URL_}`);
}
process.exit(0);
