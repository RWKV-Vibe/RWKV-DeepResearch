import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const web = join(root, 'apps/web');
const slidepilot = join(root, 'apps/slidepilot');
process.chdir(root);
const require = createRequire(join(web, 'package.json'));
const home = resolve(
  process.env.RWKV_SEARCH_HOME || join(homedir(), '.local/share/rwkv-deepresearch'),
);
const python = join(home, 'venv/bin/python');
const local = 'http://127.0.0.1:4000';
const children = new Set();
let stopping = false;

function shutdown(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

function run(command, args, options = {}) {
  const child = spawn(command, args, { stdio: 'inherit', ...options });
  children.add(child);
  child.once('error', (error) => {
    console.error(error.message);
    shutdown(1);
  });
  child.once('exit', (code) => {
    children.delete(child);
    shutdown(code ?? 1);
  });
}

function configuredSearchURL() {
  const files = [
    '.env.development.local',
    '.env.local',
    '.env.development',
    '.env',
  ];
  const env =
    process.env.SEARXNG_API_URL ||
    files
      .filter(existsSync)
      .map((file) => parseEnv(readFileSync(file, 'utf8')).SEARXNG_API_URL)
      .find(Boolean);
  if (env) return env.replace(/\/+$/, '');
  const config = join(process.env.DATA_DIR || '.', 'data/config.json');
  return existsSync(config)
    ? JSON.parse(readFileSync(config, 'utf8')).search?.searxngURL
    : '';
}

async function ready() {
  try {
    const res = await fetch(local + '/healthz', {
      signal: AbortSignal.timeout(700),
      headers: { 'X-Real-IP': '127.0.0.1' },
    });
    return res.ok && (await res.text()).trim() === 'OK';
  } catch {
    return false;
  }
}

async function ensureSearch() {
  const url = configuredSearchURL();
  if (url && url !== local && url !== 'http://localhost:4000') return;
  if (!(await ready())) {
    if (!existsSync(python)) {
      console.warn(
        'Local web search unavailable. Run pnpm setup:search or set SEARXNG_API_URL.',
      );
      return;
    }
    const etc = join(home, 'etc');
    mkdirSync(etc, { recursive: true, mode: 0o700 });
    const settings = join(etc, 'settings.yml');
    copyFileSync('scripts/searxng.local.yml', settings);
    copyFileSync(
      join(home, 'searxng/searx/limiter.toml'),
      join(etc, 'limiter.toml'),
    );
    const secret = join(etc, 'secret');
    if (!existsSync(secret))
      writeFileSync(secret, randomBytes(32).toString('hex'), {
        mode: 0o600,
        flag: 'wx',
      });
    run(python, ['-m', 'searx.webapp'], {
      cwd: join(home, 'searxng'),
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([key]) =>
            /^(https?_proxy|all_proxy|no_proxy|ssl_cert_file|ssl_cert_dir|requests_ca_bundle|curl_ca_bundle)$/i.test(
              key,
            ),
          ),
        ),
        HOME: homedir(),
        PATH: process.env.PATH,
        LANG: process.env.LANG || 'en_US.UTF-8',
        SEARXNG_SETTINGS_PATH: settings,
        SEARXNG_SECRET: readFileSync(secret, 'utf8').trim(),
        SEARXNG_PORT: '4000',
        SEARXNG_BIND_ADDRESS: '127.0.0.1',
      },
    });
    for (let i = 0; !stopping && i < 80; i++) {
      await delay(250);
      if (await ready()) break;
    }
    if (stopping) return;
    if (!(await ready()))
      throw new Error('SearXNG did not start on port 4000.');
  }
  process.env.SEARXNG_API_URL = local;
  console.log('SearXNG ready at ' + local);
}

function startSlidePilot() {
  if (process.env.SLIDEPILOT_DISABLE === '1') return;
  try {
    const requirePpt = createRequire(join(slidepilot, 'package.json'));
    const tsc = requirePpt.resolve('typescript/bin/tsc');
    // Compile before running: tsx/esbuild's keepNames helper breaks page.evaluate inside Playwright QA.
    const build = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.json'], {
      cwd: slidepilot,
      stdio: 'inherit',
    });
    if (build.status !== 0) throw new Error('SlidePilot TypeScript build failed');
    cpSync(
      join(slidepilot, 'src/prompts/templates'),
      join(slidepilot, 'dist/prompts/templates'),
      { recursive: true },
    );
    const child = spawn(process.execPath, ['dist/server.js'], {
      cwd: slidepilot,
      stdio: 'inherit',
      env: { ...process.env },
    });
    children.add(child);
    child.once('error', (error) => {
      children.delete(child);
      console.warn('SlidePilot failed to start: ' + error.message);
    });
    child.once('exit', (code) => {
      children.delete(child);
      if (!stopping && code)
        console.warn('SlidePilot exited with code ' + code + '; /ppt is unavailable.');
    });
  } catch (error) {
    console.warn('SlidePilot not started: ' + error.message);
  }
}

try {
  await ensureSearch();
  if (!stopping) {
    startSlidePilot();
    const args = process.argv.slice(2);
    if (!args.some((arg) => ['-H', '--hostname'].includes(arg)))
      args.push('-H', '127.0.0.1');
    if (
      !args.some((arg) => ['--turbo', '--turbopack', '--webpack'].includes(arg))
    )
      args.push('--webpack');
    run(
      process.execPath,
      [
        '--import',
        './scripts/env.mjs',
        require.resolve('next/dist/bin/next'),
        'dev',
        ...args,
      ],
      { cwd: web },
    );
  }
} catch (error) {
  console.error(error.message);
  shutdown(1);
}
