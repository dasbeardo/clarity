/**
 * Vite dev-server middleware: the Claude panel's backend.
 *
 * POST /api/claude/chat writes the current document into a sandboxed
 * per-chat workspace (.claude-live/<chat id>/instrument.clarity +
 * SYNTAX.md — one folder per panel tab, so parallel chats never share
 * files, and the CLI's --resume sessions stay keyed to that folder), spawns the
 * local `claude` CLI headless with file tools confined to that folder,
 * and streams its stream-json output back as NDJSON. While the turn
 * runs, the workspace is watched: every change to instrument.clarity is
 * pushed into the stream as a {type:'doc_update', text} event so the
 * editor updates live mid-turn.
 *
 * POST /api/claude/upload stores a pasted image in the OS temp dir (never
 * the repo) and GET /api/claude/uploads/<name> serves it back; the CLI is
 * granted read access to that folder via --add-dir.
 *
 * Dev-only by construction — the production build has no server. The
 * panel probes GET /api/claude/ping and hides itself when absent.
 *
 * Every /api/claude/* request passes guardRequest first: the page itself
 * (same origin, on a local host name or address) may call it, no other
 * site may. POSTs must carry JSON (or, for uploads, an image type), which
 * a cross-site form or no-cors fetch cannot send without a CORS preflight,
 * and the preflight is never answered.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const WORKSPACE_ROOT = path.resolve('.claude-live');
const UPLOADS = path.join(os.tmpdir(), 'clarity-claude-uploads');
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const MAX_UPLOAD = 10 * 1024 * 1024;
const MODELS = new Set(['haiku', 'sonnet', 'opus']);

// The only tools the CLI gets; the permission rules below confine them to
// the chat's folder (and Read to pasted images), and anything else is
// refused without asking (dontAsk)
const TOOLS = 'Read,Write,Edit';
export function toolRules(workspace, uploads) {
  // `//` starts an absolute path in a permission rule
  const abs = (p) => '/' + path.resolve(p).split(path.sep).join('/');
  return [
    `Read(${abs(workspace)}/**)`,
    `Edit(${abs(workspace)}/**)`,
    `Write(${abs(workspace)}/**)`,
    `Read(${abs(uploads)}/**)`,
  ].join(',');
}

// Session ids the CLI hands out are UUIDs; anything else never reaches --resume
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isSessionId(value) {
  return typeof value === 'string' && SESSION_ID.test(value);
}

const LOCAL_HOST = /^(localhost|[\w-]+\.localhost|127(\.\d{1,3}){3}|\[[0-9a-f:.]+\]|\d{1,3}(\.\d{1,3}){3})$/i;

function isLoopback(address) {
  const a = String(address).toLowerCase().replace(/^::ffff:/, '');
  return a === '::1' || /^127(\.\d{1,3}){3}$/.test(a);
}

function hostname(hostHeader) {
  const h = String(hostHeader || '').trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.replace(/:\d+$/, '');
}

/**
 * Is this request from Clarity's own page? Pure, for tests.
 * @param {{method?: string, headers: object, socket?: {remoteAddress?: string}}} req
 *   Node-style request (lowercase headers)
 * @returns {{ok: true} | {ok: false, status: number, reason: string}}
 */
export function guardRequest(req) {
  const headers = req.headers || {};

  // From this machine only, even when the dev server is open to the
  // network (`vite --host`): the CLI runs as you
  const remote = req.socket?.remoteAddress;
  if (remote !== undefined && !isLoopback(remote)) {
    return { ok: false, status: 403, reason: 'this machine only' };
  }

  const method = (req.method || 'GET').toUpperCase();
  const host = String(headers.host || '').toLowerCase();

  // Reached by a host name that isn't this machine (DNS rebinding): no
  if (!host || !LOCAL_HOST.test(hostname(host))) {
    return { ok: false, status: 403, reason: 'local requests only' };
  }

  // Browsers say where a request comes from; only the page itself may call
  const origin = headers.origin;
  if (origin !== undefined) {
    let originHost;
    try { originHost = new URL(origin).host.toLowerCase(); } catch (e) { originHost = null; }
    if (originHost !== host) return { ok: false, status: 403, reason: 'cross-origin request refused' };
  }
  const site = headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') {
    return { ok: false, status: 403, reason: 'cross-origin request refused' };
  }

  if (method === 'OPTIONS') return { ok: false, status: 403, reason: 'no cross-origin access' };
  if (method === 'POST') {
    const type = String(headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json' && !IMAGE_TYPES[type]) {
      return { ok: false, status: 415, reason: 'send application/json' };
    }
  }
  return { ok: true };
}

const SYSTEM_NOTE = `You are the assistant embedded in Clarity, a text-based synthesizer, replying inside a small chat panel in its web UI.
Your working directory holds exactly two files:
- instrument.clarity — the user's live instrument document. This is the ONLY file you should change. The UI applies your edits to the running synth immediately after every Write/Edit, so prefer small targeted edits over full rewrites.
- SYNTAX.md — the complete language reference, generated from the app's schemas. Read it before your first edit; only syntax it documents will parse.
The user may attach screenshots as "[Attached image: <path>]" — Read that path to see it.
Ground rules: keep the document parseable at every step (2-space indent for attributes, 4-space for modulation lines); component names must be unique; be conservative with volumes (keep master volume <= 80). After editing, confirm what changed in one short sentence — long answers do not fit the panel.`;

function findClaudeBin() {
  const candidates = [
    ...(process.env.PATH || '').split(path.delimiter).map(d => path.join(d, 'claude')),
    path.join(os.homedir(), '.claude', 'local', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
  ];
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch (e) { /* keep looking */ }
  }
  return null;
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

export function claudeLivePlugin() {
  return {
    name: 'clarity-claude-live',
    configureServer(server) {
      server.middlewares.use('/api/claude', (req, res, next) => {
        const verdict = guardRequest(req);
        if (verdict.ok) { next(); return; }
        res.statusCode = verdict.status;
        res.end(verdict.reason);
      });

      server.middlewares.use('/api/claude/ping', (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: !!findClaudeBin() }));
      });

      server.middlewares.use('/api/claude/upload', async (req, res) => {
        const ext = IMAGE_TYPES[(req.headers['content-type'] || '').split(';')[0]];
        if (req.method !== 'POST' || !ext) {
          res.statusCode = 400;
          res.end('POST an image (png, jpeg, gif, webp)');
          return;
        }
        let data;
        try {
          data = await readRaw(req, MAX_UPLOAD);
        } catch (e) {
          res.statusCode = 413;
          res.end('image too large (10 MB max)');
          return;
        }
        fs.mkdirSync(UPLOADS, { recursive: true });
        const name = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
        const file = path.join(UPLOADS, name);
        fs.writeFileSync(file, data);
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ url: `/api/claude/uploads/${name}`, path: file }));
      });

      server.middlewares.use('/api/claude/uploads', (req, res) => {
        const name = path.basename(decodeURIComponent((req.url || '').split('?')[0]));
        const type = Object.keys(IMAGE_TYPES).find(t => name.endsWith('.' + IMAGE_TYPES[t]));
        const file = path.join(UPLOADS, name);
        if (!type || !fs.existsSync(file)) {
          res.statusCode = 404;
          res.end('not found');
          return;
        }
        res.setHeader('Content-Type', type);
        fs.createReadStream(file).pipe(res);
      });

      server.middlewares.use('/api/claude/chat', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('POST only');
          return;
        }

        let payload;
        try {
          payload = JSON.parse(await readBody(req));
        } catch (e) {
          res.statusCode = 400;
          res.end('invalid JSON');
          return;
        }
        if (!payload || typeof payload !== 'object') {
          res.statusCode = 400;
          res.end('send a JSON object');
          return;
        }
        if (payload.session_id != null && !isSessionId(payload.session_id)) {
          res.statusCode = 400;
          res.end('session_id must be a session UUID');
          return;
        }

        const message = (typeof payload.message === 'string' ? payload.message : '').trim();
        if (!message) {
          res.statusCode = 400;
          res.end('message is required');
          return;
        }
        const model = payload.model || 'sonnet';
        if (!MODELS.has(model)) {
          res.statusCode = 400;
          res.end(`model must be one of: ${[...MODELS].join(', ')}`);
          return;
        }
        const bin = findClaudeBin();
        if (!bin) {
          res.statusCode = 500;
          res.end('claude CLI not found — install Claude Code first');
          return;
        }

        // One folder per chat tab; fresh document state for this turn
        const chatId = String(payload.chat_id || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'default';
        const WORKSPACE = path.join(WORKSPACE_ROOT, chatId);
        const DOC_FILE = path.join(WORKSPACE, 'instrument.clarity');
        const SYNTAX_FILE = path.join(WORKSPACE, 'SYNTAX.md');
        fs.mkdirSync(WORKSPACE, { recursive: true });
        fs.mkdirSync(UPLOADS, { recursive: true });
        fs.writeFileSync(DOC_FILE, typeof payload.doc === 'string' ? payload.doc : '');
        if (typeof payload.syntax === 'string' && payload.syntax) {
          fs.writeFileSync(SYNTAX_FILE, payload.syntax);
        }

        const args = [
          '-p',
          '--output-format', 'stream-json', '--verbose',
          '--include-partial-messages',
          '--model', model,
          '--tools', TOOLS,
          '--permission-mode', 'dontAsk',
          '--allowedTools', toolRules(WORKSPACE, UPLOADS),
          '--append-system-prompt', SYSTEM_NOTE,
          '--add-dir', UPLOADS, // pasted screenshots are readable, nothing else
        ];
        if (payload.session_id) args.push('--resume', payload.session_id);

        let proc;
        try {
          proc = spawn(bin, args, {
            cwd: WORKSPACE,
            stdio: ['pipe', 'pipe', 'pipe'],
            detached: true, // own process group -> clean kill
          });
        } catch (e) {
          res.statusCode = 500;
          res.end(`could not start claude: ${e.message}`);
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-cache',
        });

        // Live document mirror: any change to instrument.clarity flows
        // into the stream immediately
        let lastSent = payload.doc || '';
        const pushDoc = () => {
          if (res.destroyed || res.writableEnded) return; // client gone
          try {
            const text = fs.readFileSync(DOC_FILE, 'utf8');
            if (text !== lastSent) {
              lastSent = text;
              res.write(JSON.stringify({ type: 'doc_update', text }) + '\n');
            }
          } catch (e) { /* mid-write race — the next event catches up */ }
        };
        let watcher = null;
        try {
          watcher = fs.watch(WORKSPACE, pushDoc); // dir watch survives atomic renames
        } catch (e) { /* fall back to per-event checks */ }

        const kill = () => {
          if (proc.exitCode !== null || proc.signalCode !== null) return; // done
          try { process.kill(-proc.pid, 'SIGTERM'); } catch (e) { /* already gone */ }
        };
        // Stop, or the tab closing, aborts the fetch: the response closes
        // (the request's own 'close' already fired once its body was read)
        res.on('close', kill);

        let stderrBuf = '';
        proc.stderr.on('data', d => { stderrBuf += d; });

        const rl = readline.createInterface({ input: proc.stdout });
        rl.on('line', line => {
          if (res.destroyed || res.writableEnded) return;
          res.write(line + '\n');
          pushDoc(); // belt-and-braces alongside the watcher
        });

        proc.on('close', (code) => {
          if (watcher) watcher.close();
          if (res.writableEnded || res.destroyed) return;
          pushDoc();
          if (code !== 0) {
            res.write(JSON.stringify({
              type: 'server_error',
              error: stderrBuf.trim() || `claude exited with code ${code}`,
            }) + '\n');
          }
          res.end();
        });

        proc.stdin.end(message);
      });
    },
  };
}
