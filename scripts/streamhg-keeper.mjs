import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const FIRESTORE_PROJECT_ID = process.env.FIRESTORE_PROJECT_ID || 'webk-a064e';
const STREAMHG_API_KEY = (process.env.STREAMHG_API_KEY || '').trim();
const STATE_FILE = path.resolve(rootDir, process.env.STREAMHG_STATE_FILE || '.streamhg-keeper-state.json');
const ALERT_WEBHOOK_URL = (process.env.ALERT_WEBHOOK_URL || '').trim();

const STREAMHG_API_BASES = ['https://streamhgapi.com/api', 'https://streamhg.com/api'];
const EMBED_FALLBACK_DOMAINS = ['hgcloud.to', 'vibuxer.com'];

const INACTIVE_DELETE_DAYS = Math.max(30, Number(process.env.INACTIVE_DELETE_DAYS || 120));
const KEEP_ALIVE_AFTER_DAYS = Math.max(1, Number(process.env.KEEP_ALIVE_AFTER_DAYS || 60));
const ALERT_INACTIVE_DAYS = Math.max(KEEP_ALIVE_AFTER_DAYS, Number(process.env.ALERT_INACTIVE_DAYS || 95));
const MAX_KEEPALIVE_PER_RUN = Math.max(1, Number(process.env.MAX_KEEPALIVE_PER_RUN || 12));
const KEEP_ALIVE_COOLDOWN_HOURS = Math.max(1, Number(process.env.KEEP_ALIVE_COOLDOWN_HOURS || 48));
const ALERT_COOLDOWN_HOURS = Math.max(1, Number(process.env.ALERT_COOLDOWN_HOURS || 24));
const DEAD_ALERT_COOLDOWN_HOURS = Math.max(ALERT_COOLDOWN_HOURS, Number(process.env.DEAD_ALERT_COOLDOWN_HOURS || 168));
const PLAY_WAIT_MS = Math.max(8000, Number(process.env.PLAY_WAIT_MS || 28000));
const MAX_RUN_MS = Math.max(60_000, Number(process.env.MAX_RUN_MINUTES || 30) * 60_000);

const USER_AGENT =
  process.env.STREAMHG_USER_AGENT ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function parseArgs(argv) {
  const args = {
    dryRun: process.env.DRY_RUN === 'true',
    testCode: (process.env.TEST_CODE || '').trim(),
    keepAliveAfterDays: Number(process.env.FORCE_KEEPALIVE_DAYS || 0) || KEEP_ALIVE_AFTER_DAYS
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--test-code' && argv[i + 1]) {
      args.testCode = argv[i + 1].trim();
      i += 1;
    } else if (arg === '--keep-after-days' && argv[i + 1]) {
      const n = Number(argv[i + 1]);
      if (Number.isFinite(n) && n >= 0) args.keepAliveAfterDays = n;
      i += 1;
    }
  }
  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function parseStreamHgUtc(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return 0;
  const trimmed = dateStr.trim();
  if (!trimmed || trimmed.startsWith('0000-00-00')) return 0;
  const iso = trimmed.includes('T') ? (trimmed.endsWith('Z') ? trimmed : `${trimmed}Z`) : `${trimmed.replace(' ', 'T')}Z`;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

function unwrapFirestoreValue(val) {
  if (!val || typeof val !== 'object') return val;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(unwrapFirestoreValue);
  if ('mapValue' in val) return unwrapFirestoreFields(val.mapValue.fields);
  return null;
}

function unwrapFirestoreFields(fields) {
  if (!fields) return {};
  const result = {};
  for (const [k, v] of Object.entries(fields)) {
    result[k] = unwrapFirestoreValue(v);
  }
  return result;
}

function extractStreamHgCode(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let url = rawUrl.trim();
  const iframeMatch = url.match(/<iframe[^>]*src\s*=\s*["']([^"']+)["']/i);
  if (iframeMatch) url = iframeMatch[1];

  const m = url.match(
    /(?:https?:\/\/)?(?:www\.)?[a-zA-Z0-9.-]*(?:streamhg|hgcloud|vibuxer|huntrexus|audinifer|hanerix|hgstream|filemoon|fmoonembed|fmoon)[a-zA-Z0-9.-]*\/(?:(?:d|e|v|f|download)\/)?([a-zA-Z0-9_-]{8,})/i
  );
  if (!m) return null;
  const code = m[1].replace(/_[a-z]$/i, '');
  if (['embed', 'download', 'assets', 'player'].includes(code.toLowerCase())) return null;
  return code;
}

async function fetchFirestoreVideos() {
  const docs = [];
  let pageToken = '';
  do {
    const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/videos?pageSize=300${
      pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
    }`;
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) {
      throw new Error(`Firestore HTTP ${res.status}`);
    }
    const json = await res.json();
    for (const doc of json.documents || []) {
      const id = doc.name.split('/').pop();
      docs.push({ id, ...unwrapFirestoreFields(doc.fields) });
    }
    pageToken = json.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function fetchStreamHgJson(endpointPath, params = {}) {
  if (!STREAMHG_API_KEY) {
    throw new Error('Thiếu STREAMHG_API_KEY (hãy cấu hình secret STREAMHG_API_KEY trên GitHub).');
  }

  const qs = new URLSearchParams({ key: STREAMHG_API_KEY, ...params }).toString();
  let lastError = null;

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const base = STREAMHG_API_BASES[(attempt - 1) % STREAMHG_API_BASES.length];
    const url = `${base}/${endpointPath}?${qs}`;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
      });
      const contentType = res.headers.get('content-type') || '';
      const text = await res.text();
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} (${base}/${endpointPath})`);
      }
      if (!contentType.includes('json') && text.trim().startsWith('<')) {
        throw new Error(`Phản hồi HTML không phải JSON (${base}/${endpointPath})`);
      }
      const data = JSON.parse(text);
      if (Number(data.status) === 429) {
        throw new Error('StreamHG API rate limit (429)');
      }
      return data;
    } catch (err) {
      lastError = err;
      const waitMs = Math.min(15000, attempt * 2000 + randomInt(300, 1200));
      console.warn(`[API Retry ${attempt}/4] ${endpointPath}: ${err.message} -> chờ ${waitMs}ms`);
      await sleep(waitMs);
    }
  }
  throw lastError || new Error(`Gọi StreamHG API thất bại: ${endpointPath}`);
}

async function listAllAccountFiles() {
  const files = [];
  let page = 1;
  while (true) {
    const data = await fetchStreamHgJson('file/list', { per_page: '100', page: String(page) });
    const batch = data?.result?.files || [];
    files.push(...batch);
    const totalPages = Number(data?.result?.pages || 1);
    if (batch.length === 0 || page >= totalPages || page >= 50) break;
    page += 1;
    await sleep(250);
  }
  return files;
}

async function fetchFileInfoBatch(fileCodes) {
  const infoMap = new Map();
  const chunkSize = 25;
  for (let i = 0; i < fileCodes.length; i += chunkSize) {
    const chunk = fileCodes.slice(i, i + chunkSize);
    const data = await fetchStreamHgJson('file/info', { file_code: chunk.join(',') });
    const list = Array.isArray(data?.result) ? data.result : [];
    for (const item of list) {
      if (item?.file_code) infoMap.set(item.file_code, item);
    }
    if (i + chunkSize < fileCodes.length) {
      await sleep(300);
    }
  }
  return infoMap;
}

async function findBrowserBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);

  for (const bin of candidates) {
    try {
      await fs.access(bin);
      return bin;
    } catch {
      // try next candidate
    }
  }

  // Try Playwright cached chromium on local dev machines
  const msPlaywrightDir = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  try {
    const entries = await fs.readdir(msPlaywrightDir);
    const chromiumDirs = entries.filter((e) => e.startsWith('chromium-')).sort().reverse();
    for (const dir of chromiumDirs) {
      const exe = path.join(msPlaywrightDir, dir, 'chrome-win64', 'chrome.exe');
      try {
        await fs.access(exe);
        return exe;
      } catch {
        // continue
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function resolveEmbedCandidates(fileCode, accountLink) {
  const candidates = [];
  if (accountLink && /^https?:\/\//i.test(accountLink)) {
    try {
      const u = new URL(accountLink);
      candidates.push(`https://${u.hostname}/e/${fileCode}`);
    } catch {
      // ignore invalid URL
    }
  }
  for (const domain of EMBED_FALLBACK_DOMAINS) {
    const url = `https://${domain}/e/${fileCode}`;
    if (!candidates.includes(url)) candidates.push(url);
  }
  return candidates.slice(0, 2);
}

async function runKeepAliveInBrowser(browserBin, fileCode, embedUrls) {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), `shg-keep-${fileCode}-`));
  const port = 19300 + randomInt(0, 500);
  const proc = spawn(
    browserBin,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-blink-features=AutomationControlled',
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      'about:blank'
    ],
    { stdio: 'ignore' }
  );

  let ws = null;
  try {
    let targets = [];
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        targets = await res.json();
        if (Array.isArray(targets) && targets.length > 0) break;
      } catch {
        // wait for DevTools port
      }
      await sleep(250);
    }

    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Không kết nối được DevTools của trình duyệt.');
    }

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    let seq = 1;
    const pending = new Map();
    const mediaHits = [];
    let segmentHits = 0;
    let viewBeaconHit = false;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
          const { resolve, reject } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message));
          else resolve(msg.result);
        } else if (msg.method === 'Network.responseReceived') {
          const u = msg.params?.response?.url || '';
          const st = msg.params?.response?.status || 0;
          if (st >= 200 && st < 400) {
            if (/m3u8|\.ts(?:\?|$)|\.m4s|master\.txt/i.test(u)) {
              mediaHits.push(u);
            }
            if (/\.ts(?:\?|$)|\.m4s/i.test(u)) {
              segmentHits += 1;
            }
            if (/\/dl\?[^#]*op=view/i.test(u)) {
              viewBeaconHit = true;
            }
          }
        }
      } catch {
        // ignore parse errors
      }
    };

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = seq++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }, 15_000);
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          }
        });
        ws.send(JSON.stringify({ id, method, params }));
      });

    await send('Page.enable');
    await send('Network.enable');
    await send('Runtime.enable');
    await send('Network.setExtraHTTPHeaders', {
      headers: { Referer: 'https://web18p.xyz/' }
    });

    let finalPlayback = { maxTime: 0, hlsHits: 0, segmentHits: 0, viewBeaconHit: false, tempUnavailable: false, domainUsed: '' };

    for (const url of embedUrls) {
      mediaHits.length = 0;
      segmentHits = 0;
      viewBeaconHit = false;
      await send('Page.navigate', { url });
      await sleep(5000);

      const started = Date.now();
      let maxTime = 0;
      while (Date.now() - started < PLAY_WAIT_MS) {
        await send('Runtime.evaluate', {
          expression: `(() => {
            try {
              if (window.jwplayer) {
                const p = window.jwplayer();
                const st = String(p?.getState?.() || '');
                if (p && (st === 'idle' || st === 'paused')) {
                  p.setMute?.(true);
                  p.play?.(true);
                }
              }
            } catch {}
            document.querySelectorAll('video').forEach(v => {
              try {
                if (v.paused && (!window.jwplayer || window.jwplayer?.().getState?.() !== 'buffering')) {
                  v.muted = true;
                  v.play?.().catch(() => {});
                }
              } catch {}
            });
          })()`
        });

        await sleep(3500);

        const stateEval = await send('Runtime.evaluate', {
          expression: `(() => {
            const vids = [...document.querySelectorAll('video')].map(v => Number(v.currentTime || 0));
            const jwPos = Number(window.jwplayer?.().getPosition?.() || 0);
            const jwState = String(window.jwplayer?.().getState?.() || '');
            return JSON.stringify({ t: Math.max(0, jwPos, ...vids), jwState, href: location.href });
          })()`,
          returnByValue: true
        });
        try {
          const parsed = JSON.parse(stateEval?.result?.value || '{}');
          if (parsed.t > maxTime) maxTime = parsed.t;
          if (maxTime >= 5 && (viewBeaconHit || segmentHits >= 2)) break;
        } catch {
          // ignore
        }
      }

      finalPlayback = {
        maxTime,
        hlsHits: mediaHits.length,
        segmentHits,
        viewBeaconHit,
        tempUnavailable: false,
        domainUsed: url
      };

      // Stop only once playback actually progressed or view beacon/segments were fetched
      if (maxTime >= 3 || viewBeaconHit || segmentHits >= 2) break;

      // Check /d/<code> once to detect StreamHG-side "Video temporarily not available" without wasting time on mirrors
      try {
        const dlUrl = url.replace(/\/e\/([^/?#]+)/, '/d/$1');
        await send('Page.navigate', { url: dlUrl });
        await sleep(3500);
        const dlEval = await send('Runtime.evaluate', {
          expression: `String(document.body?.innerText || '')`,
          returnByValue: true
        });
        if (/temporarily not available|file was deleted|file not found/i.test(dlEval?.result?.value || '')) {
          finalPlayback.tempUnavailable = true;
          break;
        }
      } catch {
        // ignore check failure and try next mirror
      }
    }

    return finalPlayback;
  } finally {
    try {
      ws?.close();
    } catch {
      // ignore
    }
    try {
      proc.kill('SIGKILL');
    } catch {
      // ignore
    }
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function loadState() {
  try {
    const raw = await fs.readFile(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        version: 1,
        items: parsed.items && typeof parsed.items === 'object' ? parsed.items : {},
        alerts: parsed.alerts && typeof parsed.alerts === 'object' ? parsed.alerts : {}
      };
    }
  } catch {
    // start fresh
  }
  return { version: 1, items: {}, alerts: {} };
}

async function saveState(state) {
  await fs.writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const startedAt = Date.now();
  const state = await loadState();

  console.log('=== StreamHG Keeper Bot ===');
  console.log(
    `[Config] dryRun=${args.dryRun} | keepAfter=${args.keepAliveAfterDays}d | alertAfter=${ALERT_INACTIVE_DAYS}d | deleteLimit=${INACTIVE_DELETE_DAYS}d`
  );

  // 1. Account check
  const accData = await fetchStreamHgJson('account/info');
  const acc = accData?.result || {};
  console.log(
    `[Account] login=${acc.login || '?'} | premium=${acc.premium ?? '?'} | files_total=${acc.files_total ?? '?'} | email=${acc.email || '?'}`
  );

  // 2. Discover all video codes from Firestore & StreamHG account
  const [fsVideos, accountFiles] = await Promise.all([fetchFirestoreVideos(), listAllAccountFiles()]);
  const accountByCode = new Map(accountFiles.map((f) => [f.file_code, f]));

  const firestoreCodes = new Map();
  for (const v of fsVideos) {
    const urls = [v.videoUrl, v.streamtapeUrl].filter(Boolean);
    if (Array.isArray(v.episodes)) {
      for (const ep of v.episodes) {
        if (ep?.videoUrl) urls.push(ep.videoUrl);
      }
    }
    for (const u of urls) {
      const code = extractStreamHgCode(u);
      if (code && !firestoreCodes.has(code)) {
        firestoreCodes.set(code, {
          code,
          firestoreTitle: v.title || v.id,
          firestoreId: v.id
        });
      }
    }
  }

  const allCodes = Array.from(new Set([...firestoreCodes.keys(), ...accountByCode.keys()]));
  console.log(
    `[Discovery] Firestore videos=${fsVideos.length} (${firestoreCodes.size} StreamHG codes) | Account live files=${accountFiles.length} | Unique codes=${allCodes.length}`
  );

  // 3. Batch verify every code with StreamHG file/info
  const infoMap = await fetchFileInfoBatch(allCodes);
  const now = Date.now();
  const deadItems = [];
  const urgentItems = [];
  const dueKeepAlive = [];

  for (const code of allCodes) {
    const fsMeta = firestoreCodes.get(code);
    const accMeta = accountByCode.get(code);
    const info = infoMap.get(code);
    const title = fsMeta?.firestoreTitle || info?.file_title || accMeta?.title || code;

    if (!info || Number(info.status) !== 200) {
      deadItems.push({ code, title, inFirestore: Boolean(fsMeta), reason: `API status=${info?.status || 'missing'}` });
      continue;
    }

    if (Number(info.canplay) !== 1) {
      deadItems.push({ code, title, inFirestore: Boolean(fsMeta), reason: `canplay=${info.canplay} (không phát được)` });
      continue;
    }

    const lastActivityStr = info.file_last_download || info.file_created || accMeta?.uploaded;
    const apiLastActivityMs = parseStreamHgUtc(lastActivityStr) || now;
    const currentViews = Number(info.file_views || 0);

    const entry = state.items[code] || {};
    const prevKnownViews = Number(entry.lastKnownViews);
    let renewedAtMs = Number(entry.lastRenewedAt || (entry.renewed ? entry.lastVerifiedAt : 0) || 0);
    // StreamHG embeds increment file_views without immediately updating file_last_download
    if (Number.isFinite(prevKnownViews) && currentViews > prevKnownViews) {
      renewedAtMs = Math.max(renewedAtMs, now);
    }
    state.items[code] = {
      ...entry,
      lastKnownViews: currentViews,
      ...(renewedAtMs > 0 ? { lastRenewedAt: renewedAtMs } : {})
    };

    const effectiveLastMs = Math.max(apiLastActivityMs, renewedAtMs);
    const inactiveDays = Math.max(0, (now - effectiveLastMs) / 86_400_000);
    const daysLeft = INACTIVE_DELETE_DAYS - inactiveDays;

    const lastAttemptMs = Number(entry.lastKeepAliveAttemptAt || 0);
    const cooldownHours = entry.renewed === false ? Math.min(KEEP_ALIVE_COOLDOWN_HOURS, 6) : KEEP_ALIVE_COOLDOWN_HOURS;
    const inKeepAliveCooldown = now - lastAttemptMs < cooldownHours * 3600_000;

    if (args.testCode === code || (inactiveDays >= args.keepAliveAfterDays && !inKeepAliveCooldown)) {
      dueKeepAlive.push({
        code,
        title,
        inactiveDays,
        daysLeft,
        lastDownloadBefore: info.file_last_download || '',
        viewsBefore: currentViews,
        accountLink: accMeta?.link || ''
      });
    }

    if (inactiveDays >= ALERT_INACTIVE_DAYS) {
      urgentItems.push({
        code,
        title,
        inactiveDays: Math.floor(inactiveDays),
        daysLeft: Math.max(0, Math.ceil(daysLeft)),
        lastDownload: lastActivityStr
      });
    }
  }

  dueKeepAlive.sort((a, b) => b.inactiveDays - a.inactiveDays);

  console.log(
    `[Health] Sống & phát tốt: ${allCodes.length - deadItems.length}/${allCodes.length} | Hỏng/Chết: ${deadItems.length} | Quá ${args.keepAliveAfterDays}d cần giữ sống: ${dueKeepAlive.length} | Nguy cấp (>=${ALERT_INACTIVE_DAYS}d): ${urgentItems.length}`
  );

  // Print top 5 oldest inactive files for visibility
  const oldestWatch = allCodes
    .map((code) => {
      const info = infoMap.get(code);
      if (!info || Number(info.status) !== 200) return null;
      const lastStr = info.file_last_download || info.file_created;
      const apiMs = parseStreamHgUtc(lastStr);
      const effectiveMs = Math.max(apiMs, Number(state.items[code]?.lastRenewedAt || 0));
      const inactiveDays = effectiveMs ? (now - effectiveMs) / 86_400_000 : 0;
      return { code, title: info.file_title || code, inactiveDays, views: info.file_views, lastStr };
    })
    .filter(Boolean)
    .sort((a, b) => b.inactiveDays - a.inactiveDays)
    .slice(0, 5);

  if (oldestWatch.length > 0) {
    console.log('[Top 5 lâu chưa xem nhất]:');
    for (const item of oldestWatch) {
      console.log(
        `  - ${item.code} | ${item.inactiveDays.toFixed(1)} ngày chưa xem (còn ~${Math.max(
          0,
          INACTIVE_DELETE_DAYS - item.inactiveDays
        ).toFixed(1)} ngày) | views=${item.views} | ${item.title}`
      );
    }
  }

  const failedKeepAlive = [];
  if (!args.dryRun && dueKeepAlive.length > 0) {
    const browserBin = await findBrowserBinary();
    if (!browserBin) {
      console.warn('[Browser] Không tìm thấy Chrome/Edge trên máy chạy để phát giữ sống video.');
    } else {
      console.log(`[Browser] Dùng trình duyệt: ${browserBin}`);
      const batch = args.testCode
        ? dueKeepAlive.filter((x) => x.code === args.testCode)
        : dueKeepAlive.slice(0, MAX_KEEPALIVE_PER_RUN);

      const processed = [];
      for (const target of batch) {
        if (Date.now() - startedAt > MAX_RUN_MS) {
          console.warn('[Budget] Đã gần hết thời gian chạy cho phép.');
          break;
        }
        console.log(`\n[KeepAlive] ${target.code} (${target.inactiveDays.toFixed(1)}d chưa xem) - ${target.title}`);
        const embedUrls = await resolveEmbedCandidates(target.code, target.accountLink);
        try {
          const playRes = await runKeepAliveInBrowser(browserBin, target.code, embedUrls);
          console.log(
            `  -> Trình duyệt chạy xong: currentTime=${playRes.maxTime.toFixed(1)}s | hlsHits=${playRes.hlsHits} | segs=${playRes.segmentHits} | view=${playRes.viewBeaconHit}${playRes.tempUnavailable ? ' | upstream=Video temporarily not available' : ''} | url=${playRes.domainUsed}`
          );
          state.items[target.code] = {
            ...(state.items[target.code] || {}),
            lastKeepAliveAttemptAt: Date.now(),
            lastPlaybackMaxTime: playRes.maxTime,
            lastHlsHits: playRes.hlsHits,
            lastTempUnavailable: Boolean(playRes.tempUnavailable),
            lastDownloadBefore: target.lastDownloadBefore
          };
          processed.push(target);
        } catch (err) {
          console.error(`  ✗ Lỗi mở trình duyệt cho ${target.code}: ${err.message}`);
          state.items[target.code] = {
            ...(state.items[target.code] || {}),
            lastKeepAliveAttemptAt: Date.now(),
            lastError: err.message
          };
          failedKeepAlive.push({ ...target, reason: err.message });
        }
        await sleep(randomInt(1500, 3500));
      }

      // Cross-verify with StreamHG API whether file_last_download actually renewed
      if (processed.length > 0) {
        await sleep(4000);
        const verifyMap = await fetchFileInfoBatch(processed.map((p) => p.code));
        console.log('\n[Verify] Đối chứng file_last_download sau khi giữ sống:');
        for (const p of processed) {
          const after = verifyMap.get(p.code);
          const afterLastDl = after?.file_last_download || '';
          const afterViews = Number(after?.file_views || 0);
          const renewed = Boolean(afterLastDl && afterLastDl !== p.lastDownloadBefore) || afterViews > p.viewsBefore;
          console.log(
            `  - ${p.code}: ${renewed ? 'ĐÃ GIA HẠN MỚI' : 'CHƯA ĐỔI NGÀY'} (before="${p.lastDownloadBefore}" views=${p.viewsBefore} -> after="${afterLastDl}" views=${afterViews})`
          );
          state.items[p.code] = {
            ...(state.items[p.code] || {}),
            lastVerifiedAt: Date.now(),
            renewed,
            lastKnownViews: afterViews,
            ...(renewed ? { lastRenewedAt: Date.now() } : {}),
            lastDownloadAfter: afterLastDl
          };
          if (!renewed && p.inactiveDays >= ALERT_INACTIVE_DAYS) {
            const isTempDown = Boolean(state.items[p.code]?.lastTempUnavailable);
            failedKeepAlive.push({
              ...p,
              tempUnavailable: isTempDown,
              reason: isTempDown
                ? `Server StreamHG tạm báo "Video temporarily not available" (tự thử lại ở lượt sau, views=${afterViews})`
                : `Đã quá ${Math.floor(p.inactiveDays)} ngày nhưng bot giữ sống chưa làm mới được file_last_download/views (vẫn "${afterLastDl}", views=${afterViews})`
            });
          }
        }
      }
    }
  } else if (args.dryRun) {
    console.log('[Dry Run] Chỉ kiểm tra sức khỏe file, không chạy trình duyệt.');
  }

  await saveState(state);

  // Filter alerts with cooldown so existing dead/urgent files don't spam every run
  const shouldNotify = (alertKey, cooldownHours = ALERT_COOLDOWN_HOURS) => {
    const prev = Number(state.alerts[alertKey] || 0);
    return now - prev >= cooldownHours * 3600_000;
  };

  const alertsToSend = [];
  const failedCodes = new Set(failedKeepAlive.map((f) => f.code));
  for (const d of deadItems) {
    const k = `dead:${d.code}`;
    if (shouldNotify(k, DEAD_ALERT_COOLDOWN_HOURS)) {
      alertsToSend.push({ key: k, line: `[CHẾT/HỎNG] ${d.title} (${d.code}) - ${d.reason}` });
    }
  }
  for (const u of urgentItems) {
    // Only alert if keepalive hasn't already renewed it on this run or already queued in failedKeepAlive
    const latestRenewed = state.items[u.code]?.renewed && state.items[u.code]?.lastVerifiedAt >= startedAt;
    if (latestRenewed || failedCodes.has(u.code)) continue;
    const isTempDown = Boolean(state.items[u.code]?.lastTempUnavailable);
    const k = `urgent:${u.code}`;
    if (shouldNotify(k, isTempDown ? DEAD_ALERT_COOLDOWN_HOURS : ALERT_COOLDOWN_HOURS)) {
      alertsToSend.push({
        key: k,
        line: `[SẮP XÓA ~${u.daysLeft}d] ${u.title} (${u.code}) - không view ${u.inactiveDays} ngày (lần cuối: ${u.lastDownload})`
      });
    }
  }
  for (const f of failedKeepAlive) {
    const k = `keepfail:${f.code}`;
    if (shouldNotify(k, f.tempUnavailable ? DEAD_ALERT_COOLDOWN_HOURS : ALERT_COOLDOWN_HOURS)) {
      alertsToSend.push({ key: k, line: `[GIỮ SỐNG LỖI] ${f.title} (${f.code}) - ${f.reason}` });
    }
  }

  if (alertsToSend.length > 0) {
    console.error('\n=== CẢNH BÁO VIDEO STREAMHG ===');
    for (const a of alertsToSend) {
      console.error(`- ${a.line}`);
      state.alerts[a.key] = now;
    }
    await saveState(state);

    if (ALERT_WEBHOOK_URL) {
      try {
        const bodyLines = alertsToSend.map((a) => `• ${a.line}`).slice(0, 20).join('\n');
        await fetch(ALERT_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: `⚠️ **StreamHG Keeper Alert (${alertsToSend.length} cảnh báo):**\n${bodyLines}`
          })
        });
      } catch (err) {
        console.warn('[Alert] Gửi webhook thất bại:', err.message);
      }
    }

    // Fail the GitHub Actions run so GitHub sends email alert automatically
    process.exitCode = 1;
  } else {
    console.log('\n=== Mọi video StreamHG đều ổn định (không có cảnh báo mới) ===');
  }
}

main().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
