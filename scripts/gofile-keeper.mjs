import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const FIRESTORE_PROJECT_ID = process.env.FIRESTORE_PROJECT_ID || 'webk-a064e';
const STATE_FILE = path.resolve(rootDir, process.env.GOFILE_STATE_FILE || '.gofile-keeper-state.json');
const LINKS_FILE = path.resolve(rootDir, process.env.GOFILE_LINKS_FILE || 'scripts/gofile_links.txt');
const USER_AGENT =
  process.env.GOFILE_USER_AGENT ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const MIN_INTERVAL_HOURS = Math.max(1, Number(process.env.MIN_INTERVAL_HOURS || 24));
const MAX_INTERVAL_HOURS = Math.max(MIN_INTERVAL_HOURS, Number(process.env.MAX_INTERVAL_HOURS || 72));
const MAX_LINKS_PER_RUN = Math.max(1, Number(process.env.MAX_LINKS_PER_RUN || 15));
const MAX_RUN_MS = Math.max(60_000, Number(process.env.MAX_RUN_MINUTES || 40) * 60_000);
const ACCOUNT_SCAN_INTERVAL_HOURS = Math.max(1, Number(process.env.ACCOUNT_SCAN_INTERVAL_HOURS || 12));
const ALERT_COOLDOWN_HOURS = Math.max(1, Number(process.env.ALERT_COOLDOWN_HOURS || 24));
const ALERT_WEBHOOK_URL = (process.env.ALERT_WEBHOOK_URL || '').trim();

const GOFILE_URL_REGEX = /https?:\/\/(?:www\.)?gofile\.io\/d\/([A-Za-z0-9_-]+)/gi;

function parseArgs(argv) {
  const args = {
    dryRun: process.env.DRY_RUN === 'true',
    forceAll: process.env.FORCE_ALL === 'true',
    noJitter: process.env.NO_JITTER === 'true',
    links: []
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--force-all') args.forceAll = true;
    else if (arg === '--no-jitter') args.noJitter = true;
    else if (arg === '--link' && argv[i + 1]) {
      args.links.push(argv[i + 1]);
      i += 1;
    }
  }
  return args;
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function unwrapFirestoreValue(val) {
  if (!val || typeof val !== 'object') return val;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map(unwrapFirestoreValue);
  }
  if ('mapValue' in val) {
    return unwrapFirestoreFields(val.mapValue.fields);
  }
  return null;
}

function unwrapFirestoreFields(fields) {
  if (!fields) return {};
  const result = {};
  for (const [key, val] of Object.entries(fields)) {
    result[key] = unwrapFirestoreValue(val);
  }
  return result;
}

async function fetchFirestoreGames() {
  const docs = [];
  let pageToken = '';
  do {
    const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/games?pageSize=300${
      pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
    }`;
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) {
      throw new Error(`Firestore REST HTTP ${res.status}`);
    }
    const json = await res.json();
    if (Array.isArray(json.documents)) {
      for (const doc of json.documents) {
        const docId = doc.name.split('/').pop();
        docs.push({ id: docId, ...unwrapFirestoreFields(doc.fields) });
      }
    }
    pageToken = json.nextPageToken || '';
  } while (pageToken);

  return docs;
}

function extractGofileIdsFromText(text) {
  if (typeof text !== 'string' || !text) return [];
  const ids = [];
  for (const match of text.matchAll(GOFILE_URL_REGEX)) {
    if (match[1]) ids.push(match[1]);
  }
  return ids;
}

function collectGofileFromValue(value, out) {
  if (!value) return;
  if (typeof value === 'string') {
    for (const id of extractGofileIdsFromText(value)) {
      out.add(id);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectGofileFromValue(item, out);
    return;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) collectGofileFromValue(item, out);
  }
}

function parseLinkEntry(rawLine, defaultSource) {
  const line = rawLine.trim();
  if (!line || line.startsWith('#')) return null;
  const [urlPart, passwordPart] = line.split('|').map((s) => s.trim());
  const ids = extractGofileIdsFromText(urlPart);
  const contentId = ids[0] || (/^[A-Za-z0-9_-]{4,64}$/.test(urlPart) ? urlPart : '');
  if (!contentId) return null;
  return {
    contentId,
    url: `https://gofile.io/d/${contentId}`,
    password: passwordPart || '',
    source: defaultSource
  };
}

async function discoverTargets(cliLinks) {
  const targets = new Map();

  const upsertTarget = ({ contentId, title, password, source }) => {
    if (!contentId) return;
    const prev = targets.get(contentId);
    targets.set(contentId, {
      contentId,
      url: `https://gofile.io/d/${contentId}`,
      title: title || prev?.title || contentId,
      password: password || prev?.password || '',
      source: prev?.source ? `${prev.source}, ${source}` : source
    });
  };

  if (cliLinks.length > 0) {
    for (const raw of cliLinks) {
      const parsed = parseLinkEntry(raw, 'cli');
      if (parsed) upsertTarget(parsed);
    }
    return Array.from(targets.values());
  }

  // 1. Scan Firestore collection `games`
  try {
    const games = await fetchFirestoreGames();
    let gameMatches = 0;
    for (const game of games) {
      const foundIds = new Set();
      collectGofileFromValue(game.downloadUrl, foundIds);
      collectGofileFromValue(game.androidDownloadUrl, foundIds);
      collectGofileFromValue(game.mirrorUrl, foundIds);
      collectGofileFromValue(game.description, foundIds);
      collectGofileFromValue(game.updateHistory, foundIds);
      for (const contentId of foundIds) {
        gameMatches += 1;
        upsertTarget({
          contentId,
          title: game.title || game.id,
          password: game.downloadPassword || '',
          source: 'firestore:games'
        });
      }
    }
    console.log(`[Discovery] Quét ${games.length} game trên Firestore -> tìm thấy ${gameMatches} link Gofile.`);
  } catch (err) {
    console.warn(`[Discovery] Không đọc được Firestore games: ${err.message}`);
  }

  // 2. Read optional scripts/gofile_links.txt
  try {
    const content = await fs.readFile(LINKS_FILE, 'utf8');
    let fileCount = 0;
    for (const line of content.split(/\r?\n/)) {
      const parsed = parseLinkEntry(line, 'file:gofile_links.txt');
      if (parsed) {
        fileCount += 1;
        upsertTarget(parsed);
      }
    }
    if (fileCount > 0) {
      console.log(`[Discovery] Đọc từ ${path.basename(LINKS_FILE)}: ${fileCount} link Gofile.`);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn(`[Discovery] Lỗi đọc ${LINKS_FILE}: ${err.message}`);
    }
  }

  // 3. Read optional GOFILE_LINKS env
  if (process.env.GOFILE_LINKS) {
    let envCount = 0;
    for (const line of process.env.GOFILE_LINKS.split(/[\r\n,]+/)) {
      const parsed = parseLinkEntry(line, 'env:GOFILE_LINKS');
      if (parsed) {
        envCount += 1;
        upsertTarget(parsed);
      }
    }
    if (envCount > 0) {
      console.log(`[Discovery] Đọc từ env GOFILE_LINKS: ${envCount} link Gofile.`);
    }
  }

  return Array.from(targets.values());
}

async function fetchWithRetry(url, options = {}, { retries = 3, label = url } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, options);
      if ([429, 500, 502, 503, 504].includes(res.status) && attempt < retries) {
        const waitMs = Math.min(20_000, attempt * 3000 + randomInt(400, 1500));
        console.warn(`[Retry ${attempt}/${retries}] ${label} -> HTTP ${res.status}, chờ ${waitMs}ms...`);
        await sleep(waitMs);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        const waitMs = Math.min(20_000, attempt * 2500 + randomInt(400, 1500));
        console.warn(`[Retry ${attempt}/${retries}] ${label} -> ${err.message}, chờ ${waitMs}ms...`);
        await sleep(waitMs);
      }
    }
  }
  throw lastError || new Error(`Request thất bại sau ${retries} lần thử: ${label}`);
}

async function loadState() {
  try {
    const raw = await fs.readFile(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') {
      return {
        version: 1,
        items: parsed.items,
        alerts: parsed.alerts && typeof parsed.alerts === 'object' ? parsed.alerts : {},
        accountScanAt: Number(parsed.accountScanAt || 0),
        accountFiles: Array.isArray(parsed.accountFiles) ? parsed.accountFiles : []
      };
    }
  } catch {
    // Missing or invalid state file starts fresh
  }
  return { version: 1, items: {}, alerts: {}, accountScanAt: 0, accountFiles: [] };
}

async function saveState(state) {
  await fs.writeFile(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function createGofileClient({ forceGuest = false } = {}) {
  const wtRes = await fetchWithRetry('https://gofile.io/js/wt.obf.js', {
    headers: { 'User-Agent': USER_AGENT }
  }, { label: 'wt.obf.js' });
  if (!wtRes.ok) {
    throw new Error(`Không tải được wt.obf.js (HTTP ${wtRes.status})`);
  }
  const wtCode = await wtRes.text();

  const sandbox = {
    navigator: { userAgent: USER_AGENT, language: 'en-US', webdriver: false },
    location: { hostname: 'gofile.io', protocol: 'https:', href: 'https://gofile.io/' },
    document: { cookie: '' },
    performance: { now: () => Date.now() },
    crypto: crypto.webcrypto,
    TextEncoder,
    Uint8Array,
    Date,
    Math,
    Promise,
    console
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(wtCode, sandbox);

  if (typeof sandbox.generateWT !== 'function') {
    throw new Error('wt.obf.js không khởi tạo được generateWT');
  }

  let token = forceGuest ? '' : (process.env.GOFILE_TOKEN || '').trim();
  if (!token) {
    const accRes = await fetchWithRetry('https://api.gofile.io/accounts', {
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        Origin: 'https://gofile.io',
        Referer: 'https://gofile.io/'
      }
    }, { label: 'POST /accounts' });
    const accJson = await accRes.json();
    if (!accRes.ok || accJson.status !== 'ok' || !accJson.data?.token) {
      throw new Error(`Tạo guest token thất bại: ${accJson?.status || accRes.status}`);
    }
    token = accJson.data.token;
    console.log('[Gofile] Đã tạo guest session token ẩn danh để tải file.');
  } else {
    console.log('[Gofile] Sử dụng GOFILE_TOKEN chỉ để quét danh sách file trong tài khoản.');
  }

  return {
    token,
    async generateWt() {
      return sandbox.generateWT(token);
    },
    async getAccountRoot() {
      const res = await fetchWithRetry('https://api.gofile.io/accounts/website', {
        headers: {
          Authorization: `Bearer ${token}`,
          'User-Agent': USER_AGENT,
          Origin: 'https://gofile.io',
          Referer: 'https://gofile.io/'
        }
      }, { label: 'accounts/website' });
      const json = await res.json();
      if (!res.ok || json.status !== 'ok') {
        throw new Error(`Lấy thông tin account thất bại: ${json?.status || res.status}`);
      }
      return json.data?.rootFolder || '';
    },
    async getContents(contentId, { page = 1, pageSize = 100, password = '' } = {}) {
      const wt = await this.generateWt();
      const query = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        sortField: 'name',
        sortDirection: '1'
      });
      if (password) {
        query.set('password', sha256Hex(password));
      }

      const res = await fetchWithRetry(`https://api.gofile.io/contents/${encodeURIComponent(contentId)}?${query}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Website-Token': wt,
          'X-BL': 'en-US',
          'User-Agent': USER_AGENT,
          Origin: 'https://gofile.io',
          Referer: 'https://gofile.io/'
        }
      }, { label: `contents/${contentId}` });

      const json = await res.json().catch(() => null);
      if (!res.ok || json?.status !== 'ok') {
        throw new Error(`Gofile API lỗi (${contentId}): HTTP ${res.status} / ${json?.status || 'unknown'}`);
      }
      return json;
    },
    async listAllFiles(contentId, password = '', visited = new Set()) {
      if (visited.has(contentId)) return [];
      visited.add(contentId);

      const files = [];
      let page = 1;
      let hasMore = true;

      while (hasMore) {
        const envelope = await this.getContents(contentId, { page, pageSize: 100, password });
        const data = envelope.data || {};
        if (data.canAccess === false) {
          throw new Error(`Không có quyền truy cập ${contentId} (passwordStatus: ${data.passwordStatus || 'locked'})`);
        }

        if (data.type === 'file') {
          if (data.link) {
            files.push({
              id: data.id,
              name: data.name || data.id,
              size: Number(data.size) || 0,
              link: data.link,
              isFrozen: Boolean(data.isFrozen)
            });
          }
          break;
        }

        const children = Object.values(data.children || {});
        for (const item of children) {
          if (item.type === 'folder') {
            const subFiles = await this.listAllFiles(item.id, password, visited);
            files.push(...subFiles);
          } else if (item.type === 'file' && item.link) {
            files.push({
              id: item.id,
              name: item.name || item.id,
              size: Number(item.size) || 0,
              link: item.link,
              isFrozen: Boolean(item.isFrozen)
            });
          }
        }

        hasMore = Boolean(envelope.metadata?.hasNextPage);
        page += 1;
      }

      return files;
    },
    async getAccountFiles(rootFolderId, visited = new Set()) {
      const accountFiles = [];
      const walk = async (folderId, folderLabel = '') => {
        if (!folderId || visited.has(folderId)) return;
        visited.add(folderId);

        let page = 1;
        let hasMore = true;
        while (hasMore) {
          const envelope = await this.getContents(folderId, { page, pageSize: 100 });
          const data = envelope.data || {};
          const currentName = folderLabel || (data.name && data.name !== 'root' ? data.name : '');
          const children = Object.values(data.children || {});

          let skippedPrivateFiles = 0;
          for (const item of children) {
            if (item.type === 'folder') {
              const nextLabel = currentName ? `${currentName}/${item.name}` : item.name;
              await walk(item.id, nextLabel);
            } else if (item.type === 'file') {
              if (data.public === false) {
                skippedPrivateFiles += 1;
                continue;
              }
              const fileShareCode = item.code || data.code || folderId;
              accountFiles.push({
                contentId: item.id,
                parentFolderId: folderId,
                fileName: item.name || item.id,
                title: currentName ? `${currentName}/${item.name || item.id}` : (item.name || item.id),
                url: `https://gofile.io/d/${fileShareCode}`,
                password: '',
                source: 'gofile:account',
                isAccountFile: true
              });
            }
          }
          if (skippedPrivateFiles > 0) {
            console.warn(
              `[Discovery] Cảnh báo: Thư mục "${currentName || folderId}" đang ở chế độ Private (public: false) -> bỏ qua ${skippedPrivateFiles} file. Hãy bật Public trên Gofile để khách và bot tải được.`
            );
          }

          hasMore = Boolean(envelope.metadata?.hasNextPage);
          page += 1;
        }
      };

      await walk(rootFolderId, '');
      return accountFiles;
    },
    async getAuthorizedFileFromFolder(folderId, fileId, password = '') {
      let page = 1;
      let hasMore = true;
      while (hasMore) {
        const envelope = await this.getContents(folderId, { page, pageSize: 100, password });
        const data = envelope.data || {};
        if (data.canAccess === false) {
          throw new Error(`Không có quyền truy cập folder ${folderId}`);
        }
        const children = Object.values(data.children || {});
        const match = children.find((item) => item.id === fileId && item.type === 'file');
        if (match && match.link) {
          return {
            id: match.id,
            name: match.name || match.id,
            size: Number(match.size) || 0,
            link: match.link,
            isFrozen: Boolean(match.isFrozen)
          };
        }
        hasMore = Boolean(envelope.metadata?.hasNextPage);
        page += 1;
      }
      return null;
    },
    async streamDiscardDownload(file) {
      const startedAt = Date.now();
      const res = await fetchWithRetry(file.link, {
        headers: {
          Cookie: `accountToken=${token}`,
          'User-Agent': USER_AGENT,
          Referer: 'https://gofile.io/'
        }
      }, { label: `download ${file.name}` });

      if (!res.ok || !res.body) {
        throw new Error(`Download HTTP ${res.status} cho file ${file.name}`);
      }

      let downloadedBytes = 0;
      for await (const chunk of res.body) {
        downloadedBytes += chunk.byteLength;
      }

      const elapsedSec = Math.max(0.01, (Date.now() - startedAt) / 1000);
      const speedMbps = (downloadedBytes * 8) / (elapsedSec * 1_000_000);
      console.log(
        `    ✓ ${file.name} | ${formatBytes(downloadedBytes)} trong ${elapsedSec.toFixed(1)}s (${speedMbps.toFixed(1)} Mbps)${
          file.isFrozen ? ' [đã kích hoạt lại từ trạng thái frozen]' : ''
        }`
      );
      return downloadedBytes;
    }
  };
}

function scheduleNextRunMs(nowMs, minHours = MIN_INTERVAL_HOURS, maxHours = MAX_INTERVAL_HOURS) {
  const minMs = minHours * 3600_000;
  const maxMs = maxHours * 3600_000;
  return nowMs + randomInt(minMs, maxMs);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const startedAt = Date.now();
  const now = Date.now();

  console.log('=== Web18P Gofile Keeper Bot ===');
  console.log(`Thời gian UTC: ${new Date(now).toISOString()}`);
  console.log(`Chu kỳ mỗi link: ${MIN_INTERVAL_HOURS}h - ${MAX_INTERVAL_HOURS}h | Tối đa mỗi lượt: ${MAX_LINKS_PER_RUN} link`);

  const state = await loadState();
  const targets = await discoverTargets(args.links);

  // If GOFILE_TOKEN is set (and GOFILE_SCAN_ACCOUNT !== 'false'), scan owner root only once every ACCOUNT_SCAN_INTERVAL_HOURS
  // (or on forceAll / empty cache) so owner token is never queried redundantly on every scheduled run;
  // actual downloads always use a separate anonymous guest token.
  const shouldScanAccount = Boolean((process.env.GOFILE_TOKEN || '').trim()) && process.env.GOFILE_SCAN_ACCOUNT !== 'false';
  if (shouldScanAccount && args.links.length === 0) {
    const cacheAgeMs = now - (state.accountScanAt || 0);
    const cacheFresh = state.accountFiles.length > 0 && cacheAgeMs < ACCOUNT_SCAN_INTERVAL_HOURS * 3600_000 && !args.forceAll;
    let accountFiles = state.accountFiles;

    if (!cacheFresh) {
      const accountClient = await createGofileClient({ forceGuest: false });
      const rootId = await accountClient.getAccountRoot();
      if (rootId) {
        accountFiles = await accountClient.getAccountFiles(rootId);
        state.accountFiles = accountFiles;
        state.accountScanAt = now;
      }
    } else {
      console.log(
        `[Discovery] Dùng cache danh sách tài khoản Gofile (${accountFiles.length} file, quét cách đây ${(cacheAgeMs / 3600_000).toFixed(1)}h).`
      );
    }

    const existingFolderIds = new Set(targets.map((t) => t.contentId));
    let addedCount = 0;
    for (const fileTarget of accountFiles) {
      if (!existingFolderIds.has(fileTarget.parentFolderId) && !targets.some((t) => t.contentId === fileTarget.contentId)) {
        targets.push(fileTarget);
        addedCount += 1;
      }
    }
    if (!cacheFresh) {
      console.log(`[Discovery] Quét tài khoản Gofile -> tìm thấy ${accountFiles.length} file public (thêm ${addedCount} file vào lịch).`);
    }
  }

  if (targets.length === 0) {
    console.log('[Info] Hiện chưa có link gofile.io nào trong Firestore hoặc scripts/gofile_links.txt.');
    await saveState(state);
    return;
  }

  // Initialize schedule for newly discovered targets, spreading across [0..36h] so they run at random hours
  let hasAnyDue = false;
  for (const target of targets) {
    if (!state.items[target.contentId]) {
      const initialDelayHours = targets.length === 1 ? 0 : randomInt(0, 36);
      const nextRunAt = now + initialDelayHours * 3600_000 + randomInt(0, 3599) * 1000;
      state.items[target.contentId] = {
        title: target.title,
        url: target.url,
        lastRunAt: null,
        nextRunAt,
        lastStatus: 'scheduled',
        lastBytes: 0
      };
    } else {
      state.items[target.contentId].title = target.title;
      state.items[target.contentId].url = target.url;
    }
    if (now >= (state.items[target.contentId].nextRunAt || 0)) {
      hasAnyDue = true;
    }
  }

  // If brand-new state happened to schedule every item in the future, promote 1 random item to run now
  if (!hasAnyDue && targets.every((t) => !state.items[t.contentId].lastRunAt)) {
    const pick = targets[randomInt(0, targets.length - 1)];
    state.items[pick.contentId].nextRunAt = now;
  }

  const dueTargets = targets.filter((t) => args.forceAll || now >= (state.items[t.contentId]?.nextRunAt || 0));

  // Prioritize the oldest/most-overdue items first so large libraries rotate fairly without starvation
  dueTargets.sort((a, b) => {
    const aDue = state.items[a.contentId]?.nextRunAt || 0;
    const bDue = state.items[b.contentId]?.nextRunAt || 0;
    if (aDue !== bDue) return aDue - bDue;
    return Math.random() - 0.5;
  });

  const batch = args.forceAll ? dueTargets : dueTargets.slice(0, MAX_LINKS_PER_RUN);

  console.log(`[Schedule] Tổng link: ${targets.length} | Đến hạn: ${dueTargets.length} | Chạy lượt này: ${batch.length}`);
  for (const t of targets) {
    const entry = state.items[t.contentId];
    const nextIso = entry?.nextRunAt ? new Date(entry.nextRunAt).toISOString() : 'now';
    const isDue = now >= (entry?.nextRunAt || 0);
    console.log(`  - ${t.title} (${t.contentId}) [${t.source}] | ${isDue ? 'DUE NOW' : `next: ${nextIso}`}`);
  }

  if (args.dryRun || batch.length === 0) {
    if (args.dryRun) console.log('[Dry Run] Không tải file, chỉ kiểm tra lịch.');
    await saveState(state);
    return;
  }

  if (!args.noJitter && !args.forceAll) {
    const jitterSec = randomInt(5, 90);
    console.log(`[Jitter] Chờ ngẫu nhiên ${jitterSec}s trước khi bắt đầu...`);
    await sleep(jitterSec * 1000);
  }

  const client = await createGofileClient({ forceGuest: true });

  let totalBytesAll = 0;
  let successCount = 0;
  let errorCount = 0;
  let emptyCount = 0;
  const failedItems = [];

  for (let tIdx = 0; tIdx < batch.length; tIdx += 1) {
    const target = batch[tIdx];
    if (Date.now() - startedAt > MAX_RUN_MS) {
      console.warn('[Budget] Gần hết thời gian chạy tối đa cho phép, các link còn lại sẽ chạy ở lượt sau.');
      break;
    }

    if (tIdx > 0 && !args.noJitter) {
      const pauseSec = randomInt(5, 14);
      console.log(`[Pace] Nghỉ ${pauseSec}s trước khi chuyển sang link tiếp theo...`);
      await sleep(pauseSec * 1000);
    }

    console.log(`\n[Process] ${target.title} -> ${target.url}`);
    const entry = state.items[target.contentId] || {};
    try {
      let files = [];
      if (target.isAccountFile && target.parentFolderId) {
        const singleFile = await client.getAuthorizedFileFromFolder(target.parentFolderId, target.contentId, target.password);
        if (singleFile) files = [singleFile];
      } else {
        files = await client.listAllFiles(target.contentId, target.password);
      }
      if (files.length === 0) {
        emptyCount += 1;
        failedItems.push({
          key: `empty:${target.contentId}`,
          title: target.title,
          url: target.url,
          reason: 'Folder rỗng / file đã bị xóa hoặc không còn công khai'
        });
        console.error('  ! Không có file nào trong folder/link này (có thể đã bị xóa hoặc hết hạn).');
        entry.lastStatus = 'empty';
        entry.lastBytes = 0;
        entry.lastRunAt = Date.now();
        entry.nextRunAt = scheduleNextRunMs(Date.now());
      } else {
        let linkBytes = 0;
        let hitBudgetMidFolder = false;
        for (let fIdx = 0; fIdx < files.length; fIdx += 1) {
          if (Date.now() - startedAt > MAX_RUN_MS) {
            hitBudgetMidFolder = true;
            console.warn(
              `  [Budget] Hết thời gian ở file ${fIdx + 1}/${files.length} của ${target.title} -> tạm hoãn sang lượt sau (không báo lỗi chết).`
            );
            break;
          }
          if (fIdx > 0 && !args.noJitter) {
            await sleep(randomInt(3000, 7000));
          }
          linkBytes += await client.streamDiscardDownload(files[fIdx]);
        }
        totalBytesAll += linkBytes;
        entry.lastBytes = linkBytes;
        entry.lastRunAt = Date.now();
        if (hitBudgetMidFolder) {
          entry.lastStatus = 'partial';
          // Defer 4-8 hours so remaining overdue targets run first without starvation
          entry.nextRunAt = Date.now() + randomInt(4, 8) * 3600_000;
        } else {
          entry.lastStatus = 'ok';
          entry.nextRunAt = scheduleNextRunMs(Date.now());
          successCount += 1;
        }
      }
      console.log(`  -> Lịch chạy tiếp theo: ${new Date(entry.nextRunAt).toISOString()}`);
    } catch (err) {
      errorCount += 1;
      failedItems.push({
        key: `error:${target.contentId}`,
        title: target.title,
        url: target.url,
        reason: err.message
      });
      entry.lastStatus = `error: ${err.message}`;
      // Retry in 2-6 hours on transient error instead of waiting 3 days
      entry.nextRunAt = Date.now() + randomInt(2, 6) * 3600_000;
      console.error(`  ✗ Lỗi xử lý ${target.contentId}: ${err.message}`);
    }
    state.items[target.contentId] = entry;
    await saveState(state);
  }

  console.log(
    `\n=== Hoàn tất: ${successCount} thành công, ${errorCount} lỗi, ${emptyCount} rỗng | Tổng đã tải (stream): ${formatBytes(totalBytesAll)} ===`
  );
  if (failedItems.length > 0) {
    const alertNow = Date.now();
    const unnotifiedAlerts = failedItems.filter((item) => {
      const lastSent = Number(state.alerts?.[item.key] || 0);
      return alertNow - lastSent >= ALERT_COOLDOWN_HOURS * 3600_000;
    });

    console.error('\n=== CẢNH BÁO FILE LỖI / KHÔNG CÒN SỐNG ===');
    for (const item of failedItems) {
      console.error(`- ${item.title} (${item.url}): ${item.reason}`);
    }

    if (unnotifiedAlerts.length > 0) {
      for (const item of unnotifiedAlerts) {
        state.alerts[item.key] = alertNow;
      }
      await saveState(state);

      if (ALERT_WEBHOOK_URL) {
        try {
          const lines = unnotifiedAlerts.map((i) => `• **${i.title}** (${i.url}): ${i.reason}`).slice(0, 15).join('\n');
          await fetch(ALERT_WEBHOOK_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              content: `⚠️ **Gofile Keeper Alert (${unnotifiedAlerts.length} file lỗi/rỗng):**\n${lines}`
            })
          });
        } catch (hookErr) {
          console.warn('[Alert] Gửi webhook thất bại:', hookErr.message);
        }
      }
      // Fail the job only for newly alerted issues (with 24h cooldown) to prevent hourly email spam
      process.exitCode = 1;
    } else {
      console.log(`[Alert] Đã báo ${failedItems.length} lỗi này trong ${ALERT_COOLDOWN_HOURS}h gần đây -> tạm ẩn email lặp.`);
    }
  }
}

main().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
