import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const FIRESTORE_PROJECT_ID = 'webk-a064e';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents`;
const CDN_BASE = 'https://img-cdn.takarvn.workers.dev';
const DEFAULT_CONFIG_PATH = 'C:\\Users\\Admin\\OneDrive\\Desktop\\app_uploader\\config.json';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArgs(argv) {
  const args = {
    dryRun: false,
    limit: 0,
    timeoutMs: 25000,
    retries: 2,
    delayMs: 400,
    concurrency: 4,
    configPath: DEFAULT_CONFIG_PATH,
    uploadKey: (process.env.UPLOAD_API_KEY || '').trim()
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--limit' && argv[i + 1]) {
      args.limit = Math.max(0, Number(argv[++i]) || 0);
    } else if (a === '--timeout-ms' && argv[i + 1]) {
      args.timeoutMs = Math.max(2000, Number(argv[++i]) || 25000);
    } else if (a === '--retries' && argv[i + 1]) {
      const n = Number(argv[++i]);
      args.retries = Number.isFinite(n) && n >= 0 ? n : 2;
    } else if (a === '--delay-ms' && argv[i + 1]) {
      args.delayMs = Math.max(0, Number(argv[++i]) || 400);
    } else if (a === '--concurrency' && argv[i + 1]) {
      args.concurrency = Math.max(1, Math.min(10, Number(argv[++i]) || 4));
    } else if (a === '--config' && argv[i + 1]) {
      args.configPath = argv[++i];
    } else if (a === '--upload-key' && argv[i + 1]) {
      args.uploadKey = String(argv[++i]).trim();
    }
  }
  return args;
}

function isHuntrexusUrl(url) {
  return typeof url === 'string' && /huntrexus\.com/i.test(url);
}

function extractStreamHGCode(url) {
  if (!url || typeof url !== 'string') return '';
  let target = url.trim();
  const iframeMatch = target.match(/<iframe[^>]*src\s*=\s*["']([^"']+)["']/i);
  if (iframeMatch) target = iframeMatch[1];
  const m = target.match(
    /(?:https?:\/\/)?(?:www\.)?[a-zA-Z0-9.-]*(?:hgcloud|vibuxer|streamhg|hgstream|huntrexus)[a-zA-Z0-9.-]*\/(?:(?:d|e|v|download)\/)?([a-zA-Z0-9_-]+)/i
  );
  return m ? m[1] : '';
}

function buildHuntrexusVariants(url, code = '') {
  const candidates = [];
  const push = (u) => {
    const clean = String(u || '').trim();
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };

  if (url && isHuntrexusUrl(url)) {
    const upgraded = url.trim().replace(/(?:_xt|_t)\.(jpg|jpeg|png|webp)$/i, '.$1');
    const match = upgraded.match(/^(https?:\/\/huntrexus\.com\/[a-zA-Z0-9_-]+)\.(jpg|jpeg|png|webp)$/i);
    if (match) {
      push(`${match[1]}.${match[2]}`);
      push(`${match[1]}_xt.${match[2]}`);
      push(`${match[1]}_t.${match[2]}`);
    } else {
      push(upgraded);
      push(url.trim());
    }
  }

  if (code) {
    push(`https://huntrexus.com/${code}.jpg`);
    push(`https://huntrexus.com/${code}_xt.jpg`);
    push(`https://huntrexus.com/${code}_t.jpg`);
  }

  return candidates;
}

function unpackDeanEdwards(html) {
  const m = String(html || '').match(
    /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('([\s\S]*?)',\s*(\d+)\s*,\s*(\d+)\s*,\s*'([\s\S]*?)'\.split\('\|'\)/
  );
  if (!m) return '';
  const p = m[1].replace(/\\\\/g, '\u0000').replace(/\\'/g, "'").replace(/\u0000/g, '\\');
  const a = parseInt(m[2], 10);
  let c = parseInt(m[3], 10);
  const k = m[4].split('|');
  const toBase = (num, radix) => {
    const prefix = num < radix ? '' : toBase(Math.floor(num / radix), radix);
    const rem = num % radix;
    return prefix + (rem > 35 ? String.fromCharCode(rem + 29) : rem.toString(36));
  };
  const dict = Object.create(null);
  while (c--) {
    const key = toBase(c, a);
    dict[key] = k[c] || key;
  }
  return p.replace(/\b\w+\b/g, (w) => (Object.prototype.hasOwnProperty.call(dict, w) ? dict[w] : w));
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function tryDownloadImage(imgUrl, timeoutMs, retries) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchWithTimeout(
        imgUrl,
        {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
          }
        },
        timeoutMs
      );
      if (res.ok) {
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (!ct.startsWith('image/')) {
          return { ok: false, reason: `content-type=${ct || 'unknown'}` };
        }
        const buffer = Buffer.from(await res.arrayBuffer());
        if (buffer.byteLength < 1000) {
          return { ok: false, reason: `too_small=${buffer.byteLength}B` };
        }
        return { ok: true, buffer, contentType: ct.split(';')[0].trim(), sourceUrl: imgUrl };
      }
      if (res.status !== 504 && res.status !== 502 && res.status !== 503 && res.status !== 429) {
        return { ok: false, reason: `HTTP ${res.status}` };
      }
      if (attempt < retries) {
        await sleep(600 * (attempt + 1));
      } else {
        return { ok: false, reason: `HTTP ${res.status}` };
      }
    } catch (err) {
      if (attempt < retries) {
        await sleep(600 * (attempt + 1));
      } else {
        return { ok: false, reason: err?.name === 'AbortError' ? 'timeout' : (err?.message || 'network_error') };
      }
    }
  }
  return { ok: false, reason: 'exhausted' };
}

async function extractEmbedImageUrl(code, timeoutMs) {
  if (!code) return '';
  try {
    const res = await fetchWithTimeout(
      `https://vibuxer.com/e/${code}`,
      { headers: { 'User-Agent': USER_AGENT, Referer: 'https://web18p.xyz/' } },
      timeoutMs
    );
    if (!res.ok) return '';
    const html = await res.text();
    const unpacked = unpackDeanEdwards(html);
    const match = (unpacked || html).match(/image\s*:\s*["'](https?:\/\/[^"']+)["']/i);
    return match ? match[1].trim() : '';
  } catch {
    return '';
  }
}

async function downloadHuntrexusImage(url, code, { timeoutMs, retries }) {
  const variants = buildHuntrexusVariants(url, code);
  const tried = new Set();
  let lastReason = 'no_candidates';

  for (const variant of variants) {
    tried.add(variant);
    const result = await tryDownloadImage(variant, timeoutMs, retries);
    if (result.ok) return result;
    lastReason = `${variant} (${result.reason})`;
  }

  if (code) {
    const embedImg = await extractEmbedImageUrl(code, timeoutMs);
    if (embedImg && !tried.has(embedImg)) {
      const result = await tryDownloadImage(embedImg, timeoutMs, retries);
      if (result.ok) return result;
      lastReason = `${embedImg} (${result.reason})`;
    }
  }

  return { ok: false, reason: lastReason };
}

function getExtensionForContentType(ct) {
  if (ct.includes('png')) return 'png';
  if (ct.includes('webp')) return 'webp';
  if (ct.includes('gif')) return 'gif';
  return 'jpg';
}

async function uploadToTelegramCdn(buffer, contentType, label, uploadKey) {
  const ext = getExtensionForContentType(contentType || 'image/jpeg');

  for (let attempt = 0; attempt <= 1; attempt += 1) {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: contentType || 'image/jpeg' }), `thumb.${ext}`);
    form.append('manga_title', 'thumb');
    form.append('chapter', String(label || 'video').slice(0, 120));
    form.append('page_index', '1');
    form.append('total_pages', '1');

    const res = await fetchWithTimeout(
      `${CDN_BASE}/upload`,
      {
        method: 'POST',
        headers: {
          'X-Upload-Key': uploadKey,
          'User-Agent': 'WebX-ThumbMigrator/1.0'
        },
        body: form
      },
      35000
    );

    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (res.ok && data?.success && data?.url) {
      return data.url;
    }

    const isTransient = res.status === 429 || res.status >= 500;
    if (attempt === 0 && isTransient) {
      await sleep(3000);
      continue;
    }

    throw new Error(data?.error || `CDN upload HTTP ${res.status}`);
  }
}

function fromFirestoreValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map(fromFirestoreValue);
  }
  if ('mapValue' in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function fetchAllVideos() {
  const docs = [];
  let pageToken = '';
  do {
    const url = `${FIRESTORE_BASE}/videos?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetchWithTimeout(url, {}, 20000);
    if (!res.ok) {
      throw new Error(`Firestore list HTTP ${res.status}`);
    }
    const data = await res.json();
    for (const doc of data.documents || []) {
      const id = doc.name.split('/').pop();
      const fields = {};
      for (const [k, v] of Object.entries(doc.fields || {})) {
        fields[k] = fromFirestoreValue(v);
      }
      docs.push({ id, ...fields });
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return docs;
}

async function readFirebaseApiKey() {
  if (process.env.FIREBASE_API_KEY) return process.env.FIREBASE_API_KEY.trim();
  const firebaseJs = await fs.readFile(path.join(rootDir, 'src', 'firebase.js'), 'utf8');
  const match = firebaseJs.match(/apiKey\s*:\s*["']([^"']+)["']/);
  if (!match) {
    throw new Error('Không tìm thấy FIREBASE_API_KEY trong biến môi trường hoặc src/firebase.js.');
  }
  return match[1];
}

async function readUploaderConfig(configPath) {
  const raw = await fs.readFile(configPath, 'utf8');
  return JSON.parse(raw);
}

async function refreshIdToken(apiKey, refreshToken) {
  const res = await fetchWithTimeout(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken
      }).toString()
    },
    15000
  );
  const data = await res.json();
  if (!res.ok || !data?.id_token) {
    throw new Error(data?.error?.message || `Không thể làm mới Firebase id_token (HTTP ${res.status}).`);
  }
  return data.id_token;
}

async function verifyCdnEndpoint(uploadKey) {
  if (!uploadKey) {
    throw new Error(
      'Thiếu UPLOAD_API_KEY! Vui lòng đặt secret UPLOAD_API_KEY trên Cloudflare Worker img-cdn, sau đó chạy:\n' +
      '  $env:UPLOAD_API_KEY="<key-cua-ban>"; node scripts/migrate-huntrexus-thumbs.mjs'
    );
  }
  const res = await fetchWithTimeout(
    `${CDN_BASE}/check`,
    { headers: { 'X-Upload-Key': uploadKey } },
    15000
  );
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const msg = body?.error || `HTTP ${res.status}`;
    if (res.status === 500 && /UPLOAD_API_KEY/i.test(msg)) {
      throw new Error(
        `Cloudflare Worker img-cdn chưa cấu hình Secret UPLOAD_API_KEY (${msg}).\n` +
        'Hãy vào Cloudflare Dashboard -> Workers & Pages -> img-cdn -> Settings -> Variables and Secrets -> thêm Secret UPLOAD_API_KEY rồi chạy lại script.'
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(`UPLOAD_API_KEY không khớp với Secret trên Worker img-cdn (${msg}).`);
    }
    throw new Error(`Kiểm tra img-cdn /check thất bại: ${msg}`);
  }
  if (body?.status !== 'CONNECTED_OK') {
    throw new Error(`img-cdn /check chưa sẵn sàng: ${JSON.stringify(body?.status || body)}`);
  }
}

async function patchVideoThumbnail(videoId, fieldsToPatch, authState) {
  const fields = {};
  const maskParams = [];
  for (const [k, v] of Object.entries(fieldsToPatch)) {
    fields[k] = toFirestoreValue(v);
    maskParams.push(`updateMask.fieldPaths=${encodeURIComponent(k)}`);
  }
  const url = `${FIRESTORE_BASE}/videos/${encodeURIComponent(videoId)}?key=${encodeURIComponent(authState.apiKey)}&${maskParams.join('&')}`;
  const body = JSON.stringify({ fields });

  const send = (token) =>
    fetchWithTimeout(
      url,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body
      },
      20000
    );

  let res = await send(authState.idToken);
  if ((res.status === 401 || res.status === 403) && authState.refreshToken) {
    authState.idToken = await refreshIdToken(authState.apiKey, authState.refreshToken);
    res = await send(authState.idToken);
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore PATCH HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(
    `[Migrate Thumbs] dryRun=${args.dryRun} | limit=${args.limit || 'all'} | timeoutMs=${args.timeoutMs} | retries=${args.retries} | delayMs=${args.delayMs} | concurrency=${args.concurrency}`
  );

  const videos = await fetchAllVideos();
  const targets = [];
  let episodesToMigrate = 0;

  for (const v of videos) {
    const rawThumb = String(v.thumbnail || '').trim();
    const rawVideoUrl = String(v.videoUrl || v.streamtapeUrl || '').trim();
    const videoCode = extractStreamHGCode(rawThumb) || extractStreamHGCode(rawVideoUrl);
    const needsDocThumb = isHuntrexusUrl(rawThumb) || (!rawThumb && Boolean(videoCode));

    let epHits = 0;
    if (Array.isArray(v.episodes)) {
      for (const ep of v.episodes) {
        if (isHuntrexusUrl(ep?.thumbnailUrl) || isHuntrexusUrl(ep?.thumbnail)) {
          epHits += 1;
        }
      }
    }

    if (needsDocThumb || epHits > 0) {
      episodesToMigrate += epHits;
      targets.push({ video: v, videoCode, needsDocThumb, epHits });
    }
  }

  console.log(
    `[Scan] Total videos=${videos.length} | Videos needing migration=${targets.length} | Episode thumbs needing migration=${episodesToMigrate}`
  );

  const batch = args.limit > 0 ? targets.slice(0, args.limit) : targets;
  if (batch.length === 0) {
    console.log('[Done] Không còn video nào cần di trú ảnh bìa.');
    return;
  }

  if (args.dryRun) {
    console.log(`[Dry-Run] Kiểm tra thử ${batch.length} video đầu (không upload, không ghi Firestore):`);
    for (let i = 0; i < batch.length; i += 1) {
      const { video, videoCode, needsDocThumb, epHits } = batch[i];
      console.log(
        `  [${i + 1}/${batch.length}] ${video.id} | docThumb=${needsDocThumb} | epHits=${epHits} | code=${videoCode || '-'} | ${video.title}`
      );
      if (needsDocThumb) {
        const dl = await downloadHuntrexusImage(video.thumbnail || '', videoCode, {
          timeoutMs: args.timeoutMs,
          retries: args.retries
        });
        if (dl.ok) {
          console.log(`      -> DOWNLOAD OK (${dl.buffer.byteLength}B, ${dl.contentType}) từ ${dl.sourceUrl}`);
        } else {
          console.log(`      -> DOWNLOAD FAIL: ${dl.reason}`);
        }
      }
    }
    return;
  }

  await verifyCdnEndpoint(args.uploadKey);

  const apiKey = await readFirebaseApiKey();
  const cfg = await readUploaderConfig(args.configPath);
  const refreshToken = String(cfg?.refresh_token || '').trim();
  let idToken = String(cfg?.id_token || '').trim();
  if (refreshToken) {
    idToken = await refreshIdToken(apiKey, refreshToken);
    console.log('[Auth] Đã làm mới Firebase id_token thành công.');
  } else if (!idToken) {
    throw new Error(`Không tìm thấy refresh_token hoặc id_token trong ${args.configPath}`);
  }
  const authState = { apiKey, idToken, refreshToken };

  let migrated = 0;
  let skipped = 0;
  const failed = [];
  const uploadedUrlCache = new Map();

  for (let chunkStart = 0; chunkStart < batch.length; chunkStart += args.concurrency) {
    const chunk = batch.slice(chunkStart, chunkStart + args.concurrency);

    // Pre-fetch huntrexus images in parallel within the chunk while keeping Telegram uploads serialized
    const prefetched = await Promise.all(
      chunk.map(async (item) => {
        const { video, videoCode, needsDocThumb, epHits } = item;
        let docDl = null;
        const epDls = new Map();

        if (needsDocThumb) {
          const cacheKey = video.thumbnail || (videoCode ? `code:${videoCode}` : '');
          if (!cacheKey || !uploadedUrlCache.has(cacheKey)) {
            docDl = await downloadHuntrexusImage(video.thumbnail || '', videoCode, {
              timeoutMs: args.timeoutMs,
              retries: args.retries
            });
          }
        }

        if (epHits > 0 && Array.isArray(video.episodes)) {
          for (const ep of video.episodes) {
            const srcThumb = isHuntrexusUrl(ep?.thumbnailUrl)
              ? ep.thumbnailUrl
              : (isHuntrexusUrl(ep?.thumbnail) ? ep.thumbnail : '');
            if (srcThumb && !uploadedUrlCache.has(srcThumb) && !epDls.has(srcThumb)) {
              const epCode = extractStreamHGCode(srcThumb) || extractStreamHGCode(ep?.videoUrl);
              epDls.set(
                srcThumb,
                await downloadHuntrexusImage(srcThumb, epCode, {
                  timeoutMs: args.timeoutMs,
                  retries: args.retries
                })
              );
            }
          }
        }

        return { item, docDl, epDls };
      })
    );

    for (let j = 0; j < prefetched.length; j += 1) {
      const idx = chunkStart + j;
      const { item, docDl, epDls } = prefetched[j];
      const { video, videoCode, needsDocThumb, epHits } = item;
      const patchFields = {};
      let hadError = false;
      let errorMsg = '';

      try {
        if (needsDocThumb) {
          const cacheKey = video.thumbnail || (videoCode ? `code:${videoCode}` : '');
          let cdnUrl = cacheKey ? uploadedUrlCache.get(cacheKey) : '';
          if (!cdnUrl) {
            const dl =
              docDl ||
              (await downloadHuntrexusImage(video.thumbnail || '', videoCode, {
                timeoutMs: args.timeoutMs,
                retries: args.retries
              }));
            if (!dl.ok) {
              hadError = true;
              errorMsg = `docThumb download fail: ${dl.reason}`;
            } else {
              cdnUrl = await uploadToTelegramCdn(dl.buffer, dl.contentType, video.title || video.id, args.uploadKey);
              if (cacheKey) uploadedUrlCache.set(cacheKey, cdnUrl);
              if (args.delayMs > 0) await sleep(args.delayMs);
            }
          }
          if (cdnUrl) {
            patchFields.thumbnail = cdnUrl;
          }
        }

        if (epHits > 0 && Array.isArray(video.episodes)) {
          let epChanged = false;
          const nextEpisodes = [];
          for (const ep of video.episodes) {
            const epCopy = { ...ep };
            const srcThumb = isHuntrexusUrl(ep?.thumbnailUrl)
              ? ep.thumbnailUrl
              : (isHuntrexusUrl(ep?.thumbnail) ? ep.thumbnail : '');
            if (srcThumb) {
              const epCode = extractStreamHGCode(srcThumb) || extractStreamHGCode(ep?.videoUrl);
              let cdnUrl = uploadedUrlCache.get(srcThumb) || '';
              if (!cdnUrl) {
                const dl =
                  epDls.get(srcThumb) ||
                  (await downloadHuntrexusImage(srcThumb, epCode, {
                    timeoutMs: args.timeoutMs,
                    retries: args.retries
                  }));
                if (dl.ok) {
                  cdnUrl = await uploadToTelegramCdn(
                    dl.buffer,
                    dl.contentType,
                    `${video.title || video.id} - ${ep?.title || 'ep'}`,
                    args.uploadKey
                  );
                  uploadedUrlCache.set(srcThumb, cdnUrl);
                  if (args.delayMs > 0) await sleep(args.delayMs);
                } else {
                  hadError = true;
                  errorMsg = errorMsg || `epThumb fail (${ep?.title || ep?.id}): ${dl.reason}`;
                }
              }
              if (cdnUrl) {
                if (isHuntrexusUrl(epCopy.thumbnailUrl)) epCopy.thumbnailUrl = cdnUrl;
                if (isHuntrexusUrl(epCopy.thumbnail)) epCopy.thumbnail = cdnUrl;
                epChanged = true;
              }
            }
            nextEpisodes.push(epCopy);
          }
          if (epChanged) {
            patchFields.episodes = nextEpisodes;
          }
        }

        if (Object.keys(patchFields).length > 0) {
          await patchVideoThumbnail(video.id, patchFields, authState);
          migrated += 1;
          console.log(
            `[${idx + 1}/${batch.length}] OK ${video.id} | fields=${Object.keys(patchFields).join(',')} | ${video.title}`
          );
        } else if (hadError) {
          failed.push({ id: video.id, title: video.title, reason: errorMsg });
          console.log(`[${idx + 1}/${batch.length}] FAIL ${video.id} | ${errorMsg} | ${video.title}`);
        } else {
          skipped += 1;
        }

        if (Object.keys(patchFields).length > 0 && hadError) {
          failed.push({ id: video.id, title: video.title, reason: `partial: ${errorMsg}` });
        }
      } catch (err) {
        failed.push({ id: video.id, title: video.title, reason: err?.message || String(err) });
        console.log(`[${idx + 1}/${batch.length}] FAIL ${video.id} | ${err?.message || err} | ${video.title}`);
      }
    }
  }

  console.log(`\n=== SUMMARY ===`);
  console.log(`migrated=${migrated} | skipped=${skipped} | failed=${failed.length}`);
  if (failed.length > 0) {
    console.log('Failed items:');
    for (const f of failed) {
      console.log(`  - ${f.id} | ${f.title} | ${f.reason}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[Error]', err?.message || err);
  process.exit(1);
});
