import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import { groupVideosIntoSeries } from '../src/utils/videoSeriesGrouping.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const siteUrl = 'https://web18p.xyz';
const today = new Date().toISOString().slice(0, 10);
const FIRESTORE_PROJECT_ID = 'webk-a064e';

// Helper function to unwrap Firestore typed JSON into a normal JS object
function unwrapFirestore(fields) {
  if (!fields) return {};
  const result = {};
  for (const [key, val] of Object.entries(fields)) {
    if ('stringValue' in val) result[key] = val.stringValue;
    else if ('integerValue' in val) result[key] = Number(val.integerValue);
    else if ('doubleValue' in val) result[key] = Number(val.doubleValue);
    else if ('booleanValue' in val) result[key] = val.booleanValue;
    else if ('timestampValue' in val) result[key] = val.timestampValue;
    else if ('arrayValue' in val) {
      result[key] = (val.arrayValue.values || []).map(v => {
        if ('stringValue' in v) return v.stringValue;
        if ('integerValue' in v) return Number(v.integerValue);
        if ('doubleValue' in v) return Number(v.doubleValue);
        if ('booleanValue' in v) return v.booleanValue;
        if ('mapValue' in v) return unwrapFirestore(v.mapValue.fields);
        return v;
      });
    } else if ('mapValue' in val) {
      result[key] = unwrapFirestore(val.mapValue.fields);
    }
  }
  return result;
}

// Fetch all documents in a Firestore collection with pagination support
async function fetchFirestoreCollection(collectionName) {
  try {
    const docs = [];
    let pageToken = '';
    do {
      const url = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/${collectionName}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await new Promise((resolve) => {
        https.get(url, (r) => {
          let body = '';
          r.on('data', chunk => { body += chunk; });
          r.on('end', () => {
            try {
              resolve(JSON.parse(body));
            } catch {
              resolve({});
            }
          });
        }).on('error', (err) => {
          console.warn(`[SEO Generator] Error fetching ${collectionName} from Firestore:`, err.message);
          resolve({});
        });
      });

      if (res.documents && Array.isArray(res.documents)) {
        for (const doc of res.documents) {
          const docId = doc.name.split('/').pop();
          const unwrapped = unwrapFirestore(doc.fields);
          docs.push({ id: docId, ...unwrapped });
        }
      }
      pageToken = res.nextPageToken || '';
    } while (pageToken);

    return docs;
  } catch (err) {
    console.warn(`[SEO Generator] Failed to fetch collection ${collectionName}:`, err.message);
    return [];
  }
}

// Slug generator matching src/utils/gameRoutes.js exactly
function createGameSlug(game) {
  const source = game?.title || game?.id?.toString() || 'game';
  return source
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'game';
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function cleanDescription(text, maxLen = 160) {
  if (!text) return '';
  const cleaned = String(text)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen).trim()}...` : cleaned;
}

const staticRoutes = [
  '/',
  '/about',
  '/contact',
  '/privacy',
  '/games',
  '/ai-search',
  '/category/hot',
  '/category/new',
  '/category/popular',
  '/category/top-rated',
  '/category/18-plus',
  '/category/18-all',
  '/category/18-vn',
  '/category/18-uncensored',
  '/category/18-pc',
  '/category/18-android',
  '/videos',
  '/videos/all',
  '/videos/vam',
  '/videos/3d',
  '/videos/cosplay',
  '/videos/vietsub',
  '/videos/hentai',
  '/manga',
  '/report'
];

// Client-only SPA routes: generate /route/index.html (with noindex) so F5/Ctrl+F5 never 404s on GitHub Pages,
// while keeping them out of sitemap.xml.
const spaOnlyRoutes = [
  '/admin',
  '/profile',
  '/auth',
  '/uploader',
  '/blog',
  '/wallet'
];

const titleByRoute = {
  '/': 'WEB18P - Kho Game Việt Hóa và Phim Chất Lượng Cao',
  '/about': 'Về Chúng Tôi | WEB18P',
  '/contact': 'Liên Hệ & Hỗ Trợ | WEB18P',
  '/privacy': 'Chính Sách Quyền Riêng Tư | WEB18P',
  '/games': 'Tất Cả Trò Chơi | WEB18P',
  '/ai-search': 'Tìm Kiếm Game Bằng AI | WEB18P',
  '/category/hot': 'Game Hot | WEB18P',
  '/category/new': 'Game Mới Nhất | WEB18P',
  '/category/popular': 'Game Nhiều Người Chơi | WEB18P',
  '/category/top-rated': 'Game Đánh Giá Cao | WEB18P',
  '/category/18-plus': 'Game 18+ | WEB18P',
  '/category/18-all': 'Tất Cả Game 18+ | WEB18P',
  '/category/18-vn': 'Việt Hóa 18+ | WEB18P',
  '/category/18-uncensored': '18+ Không Che | WEB18P',
  '/category/18-pc': 'Game 18+ Cho PC | WEB18P',
  '/category/18-android': 'Game 18+ Cho Android | WEB18P',
  '/videos': 'Kho Phim | WEB18P',
  '/videos/all': 'Tất Cả Phim | WEB18P',
  '/videos/vam': 'Phim VAM | WEB18P',
  '/videos/3d': 'Phim 3D | WEB18P',
  '/videos/cosplay': 'Phim Cosplay | WEB18P',
  '/videos/vietsub': 'Phim Vietsub | WEB18P',
  '/videos/hentai': 'Phim Hentai | WEB18P',
  '/manga': 'Kho Truyện Tranh Online | WEB18P',
  '/report': 'Báo Lỗi | WEB18P'
};

const descriptionByRoute = {
  '/': 'WEB18P - Kho game Việt hóa, game PC và Android, phim VAM, 3D được cập nhật thường xuyên với link tải tốc độ cao.',
  '/about': 'Tìm hiểu về WEB18P - Nền tảng game Việt Hóa, phim và truyện tranh online.',
  '/contact': 'Kênh liên hệ chính thức, giải đáp kỹ thuật và tiếp nhận DMCA tại WEB18P.',
  '/privacy': 'Cam kết bảo mật dữ liệu cá nhân và quyền riêng tư người dùng tại WEB18P.',
  '/games': 'Danh sách tất cả trò chơi Việt hóa đang có trên WEB18P.',
  '/ai-search': 'Tìm kiếm thông tin game bằng AI và cơ sở dữ liệu RAWG trên WEB18P.',
  '/videos': 'Kho phim VAM, 3D, Cosplay, Vietsub, Hentai chất lượng cao cập nhật liên tục.',
  '/videos/all': 'Xem tất cả phim trên WEB18P - cập nhật liên tục với chất lượng cao.',
  '/videos/vam': 'Xem phim VAM trên WEB18P - bộ sưu tập phim VAM chất lượng cao.',
  '/videos/3d': 'Xem phim 3D trên WEB18P - bộ sưu tập phim 3D chất lượng cao.',
  '/videos/cosplay': 'Xem phim Cosplay trên WEB18P - bộ sưu tập Cosplay chọn lọc.',
  '/videos/vietsub': 'Xem phim Vietsub trên WEB18P - cập nhật phụ đề tiếng Việt.',
  '/videos/hentai': 'Xem phim Hentai trên WEB18P - cập nhật liên tục chất lượng cao.',
  '/manga': 'Đọc truyện tranh online miễn phí cập nhật chương mới liên tục.',
  '/report': 'Gửi báo lỗi và góp ý cho đội ngũ WEB18P.'
};

// Video URL Parser & Thumbnail Extractor for SEO previews
function getVideoThumbnail(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let url = rawUrl.trim();
  const iframeMatch = url.match(/<iframe[^>]*src\s*=\s*["']([^"']+)["']/i);
  if (iframeMatch) url = iframeMatch[1];

  // VOE
  const voeMatch = url.match(/(?:voe\.sx|voecdn\.com|voe-sx\.com|launchreed\.com|caseyimpactstation\.com)\/(?:e\/)?([a-zA-Z0-9]+)/i);
  if (voeMatch && !['cache', 'embed', 'api'].includes(voeMatch[1])) {
    return `https://voe.sx/cache/${voeMatch[1]}_storyboard_L1.jpg`;
  }

  // YouTube
  const ytMatch = url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/i);
  if (ytMatch) {
    return `https://img.youtube.com/vi/${ytMatch[1]}/hqdefault.jpg`;
  }

  // StreamHG / Filemoon / Huntrexus
  const fmMatch = url.match(/(?:filemoon|fmoonembed|fmoon|hgcloud|vibuxer|streamhg|hgstream|huntrexus)[a-zA-Z0-9.-]*\/(?:(?:d|e|v|download)\/)?([a-zA-Z0-9_-]+)/i);
  if (fmMatch) {
    return `https://huntrexus.com/${fmMatch[1]}.jpg`;
  }

  return null;
}

function resolveVideoThumbnail(video) {
  let thumb = video.thumbnail || video.thumbnailUrl;
  if (!thumb) {
    const rawUrl = video.videoUrl || video.streamtapeUrl || '';
    thumb = getVideoThumbnail(rawUrl);
  }
  if (thumb && thumb.match(/_t\.(jpg|jpeg|png|webp)$/i)) {
    thumb = thumb.replace(/_t\.(jpg|jpeg|png|webp)$/i, '.$1');
  }
  if (!thumb || thumb.endsWith('.svg') || thumb.includes('placehold.co')) {
    thumb = 'https://web18p.xyz/og-banner.jpg';
  }
  return thumb;
}

function formatIsoDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function renderLinkList(heading, items) {
  if (!items || items.length === 0) return '';
  return `
      <section style="margin-top: 1.5rem;">
        <h2 style="font-size: 1.2rem; margin-bottom: 0.75rem;">${escapeHtml(heading)}</h2>
        <ul style="line-height: 1.8; padding-left: 1.25rem;">
          ${items
            .map(
              (item) =>
                `<li><a href="${escapeHtml(item.href)}">${escapeHtml(item.label)}</a>${item.note ? ` — ${escapeHtml(item.note)}` : ''}</li>`
            )
            .join('\n          ')}
        </ul>
      </section>`;
}

function buildSemanticRootHtml(route, meta, { gameEntries, videoEntries, mangaEntries }) {
  const pageTitle = escapeHtml(meta.title);
  const shortDesc = escapeHtml(meta.description);
  const fullDesc = escapeHtml(cleanDescription(meta.data?.description, 1500) || meta.description);
  const imageTag =
    meta.image && !meta.image.endsWith('.svg')
      ? `<img src="${escapeHtml(meta.image)}" alt="${pageTitle}" style="max-width:100%;height:auto;border-radius:8px;margin-bottom:1rem;" />`
      : '';

  const navHtml = `
    <header style="padding: 1.5rem 2rem; border-bottom: 1px solid #222;">
      <p style="font-weight: 700; margin: 0 0 0.5rem 0;"><a href="/">WEB18P - Kho Game Việt Hóa, Phim Bộ &amp; Truyện Tranh Online</a></p>
      <nav aria-label="Điều hướng chính">
        <a href="/games/">Kho Game Việt Hóa</a> |
        <a href="/videos/all/">Phim &amp; Video HD</a> |
        <a href="/manga/">Truyện Tranh Online</a> |
        <a href="/about/">Về Chúng Tôi</a> |
        <a href="/contact/">Liên Hệ &amp; Hỗ Trợ</a> |
        <a href="/privacy/">Chính Sách Riêng Tư</a> |
        <a href="/llms.txt">Agent Guide</a>
      </nav>
    </header>`;

  const footerHtml = `
    <footer style="padding: 1.5rem 2rem; border-top: 1px solid #222; text-align: center;">
      <p>&copy; 2026 WEB18P (web18p.xyz). Liên hệ hỗ trợ &amp; DMCA: <a href="/contact/">contact@web18p.xyz</a> | <a href="/llms.txt">llms.txt</a></p>
    </footer>`;

  let mainBody = '';

  if (meta.type === 'game' && meta.data) {
    const g = meta.data;
    const details = [
      g.category ? `Thể loại: ${g.category}` : '',
      g.platform ? `Nền tảng: ${g.platform}` : '',
      g.version ? `Phiên bản: ${g.version}` : '',
      g.translator || g.author ? `Nhóm dịch / Tác giả: ${g.translator || g.author}` : '',
    ].filter(Boolean);
    const androidInfo = g.androidGuide ? `<p style="margin-top: 0.75rem;"><strong>Hướng dẫn Android:</strong> ${escapeHtml(cleanDescription(g.androidGuide, 600))}</p>` : '';
    const otherGames = gameEntries.filter((x) => x.route !== route).slice(0, 8);
    mainBody = `
        <h1 style="font-size:1.8rem;margin-bottom:1rem;">${escapeHtml(g.title || meta.title)}</h1>
        ${imageTag}
        ${details.length ? `<p style="color:#9ca3af;">${escapeHtml(details.join(' | '))}</p>` : ''}
        <p style="font-size:1.05rem;line-height:1.7;color:#d1d5db;">${fullDesc}</p>
        ${androidInfo}
        ${renderLinkList('Game Việt Hóa Khác Trên WEB18P', otherGames)}`;
  } else if (meta.type === 'video' && meta.data) {
    const v = meta.data;
    const epList = Array.isArray(v.episodes) ? v.episodes : [];
    const catSlug = (v.category || 'all').toLowerCase();
    const catPath = `/videos/${encodeURIComponent(catSlug)}/`;
    const tagsArr = Array.isArray(v.tags) ? v.tags.filter(Boolean) : [];
    const epSection =
      v.isSeries && epList.length > 0
        ? `<section style="margin-top: 1.25rem;"><h2>Danh sách tập (${epList.length} tập)</h2><ul>${epList
            .slice(0, 50)
            .map((ep, idx) => `<li>${escapeHtml(ep?.title || `Tập ${ep?.episodeNumber || idx + 1}`)}</li>`)
            .join('')}</ul></section>`
        : '';
    const sameCatVideos = videoEntries.filter((x) => x.route !== route && (x.category || '').toLowerCase() === catSlug);
    const fallbackVideos = videoEntries.filter((x) => x.route !== route);
    const relatedVideos = (sameCatVideos.length > 0 ? sameCatVideos : fallbackVideos).slice(0, 8);
    mainBody = `
        <h1 style="font-size:1.8rem;margin-bottom:1rem;">${escapeHtml(v.title || meta.title)}</h1>
        ${imageTag}
        <p style="color:#9ca3af;">Danh mục: <a href="${escapeHtml(catPath)}">${escapeHtml((v.category || 'all').toUpperCase())}</a>${v.isSeries ? ` | Phim bộ (${epList.length} tập)` : ' | Phim lẻ HD'}</p>
        <p style="font-size:1.05rem;line-height:1.7;color:#d1d5db;">${fullDesc}</p>
        <p style="font-size:0.95rem;line-height:1.65;color:#9ca3af;">Xem phim ${escapeHtml(v.title || '')} bản đẹp trực tuyến trên WEB18P với trình phát tốc độ cao và đa máy chủ dự phòng.${tagsArr.length ? ` Từ khóa: ${escapeHtml(tagsArr.join(', '))}.` : ''}</p>
        ${epSection}
        ${renderLinkList('Video & Phim Liên Quan', relatedVideos)}`;
  } else if (meta.type === 'manga' && meta.data) {
    const m = meta.data;
    const chapters = Array.isArray(m.chapters) ? m.chapters : [];
    const chapSection =
      chapters.length > 0
        ? `<section style="margin-top: 1.25rem;"><h2>Danh sách chương (${chapters.length} chương)</h2><ul>${chapters
            .slice(0, 50)
            .map((ch, idx) => `<li>${escapeHtml(ch?.title || `Chương ${ch?.number || idx + 1}`)}</li>`)
            .join('')}</ul></section>`
        : '';
    const relatedManga = mangaEntries.filter((x) => x.route !== route).slice(0, 8);
    mainBody = `
        <h1 style="font-size:1.8rem;margin-bottom:1rem;">${escapeHtml(m.title || meta.title)}</h1>
        ${imageTag}
        ${m.author ? `<p style="color:#9ca3af;">Tác giả: ${escapeHtml(m.author)}</p>` : ''}
        <p style="font-size:1.05rem;line-height:1.7;color:#d1d5db;">${fullDesc}</p>
        ${chapSection}
        ${renderLinkList('Truyện Tranh Khác', relatedManga)}`;
  } else if (route === '/') {
    mainBody = `
        <h1 style="font-size:1.8rem;margin-bottom:1rem;">WEB18P - Kho Game Việt Hóa, Phim Bộ &amp; Truyện Tranh Online</h1>
        <p style="font-size:1.05rem;line-height:1.7;color:#d1d5db;">${shortDesc}</p>
        ${renderLinkList(`Kho Game Việt Hóa (${gameEntries.length})`, gameEntries)}
        ${renderLinkList(`Kho Truyện Tranh (${mangaEntries.length})`, mangaEntries)}
        ${renderLinkList(`Phim &amp; Video Mới Cập Nhật (${videoEntries.length})`, videoEntries)}`;
  } else if (route === '/games' || route.startsWith('/category/')) {
    mainBody = `
        <h1 style="font-size:1.8rem;margin-bottom:1rem;">${pageTitle}</h1>
        <p style="font-size:1.05rem;line-height:1.7;color:#d1d5db;">${shortDesc}</p>
        ${renderLinkList(`Danh sách Game (${gameEntries.length})`, gameEntries)}`;
  } else if (route === '/videos' || route.startsWith('/videos/')) {
    const catKey = route === '/videos' || route === '/videos/all' ? '' : route.replace('/videos/', '').toLowerCase();
    const filtered = catKey ? videoEntries.filter((v) => (v.category || '').toLowerCase() === catKey) : videoEntries;
    const listToShow = filtered.length > 0 ? filtered : videoEntries;
    mainBody = `
        <h1 style="font-size:1.8rem;margin-bottom:1rem;">${pageTitle}</h1>
        <p style="font-size:1.05rem;line-height:1.7;color:#d1d5db;">${shortDesc}</p>
        ${renderLinkList(`Danh sách Video (${listToShow.length})`, listToShow)}`;
  } else if (route === '/manga') {
    mainBody = `
        <h1 style="font-size:1.8rem;margin-bottom:1rem;">${pageTitle}</h1>
        <p style="font-size:1.05rem;line-height:1.7;color:#d1d5db;">${shortDesc}</p>
        ${renderLinkList(`Danh sách Truyện Tranh (${mangaEntries.length})`, mangaEntries)}`;
  } else {
    mainBody = `
        <h1 style="font-size:1.8rem;margin-bottom:1rem;">${pageTitle}</h1>
        ${imageTag}
        <p style="font-size:1.05rem;line-height:1.7;color:#d1d5db;">${shortDesc}</p>`;
  }

  return `
  <div id="root">
    <div class="web18p-boot-splash" aria-hidden="true" style="position:fixed;inset:0;z-index:9999;background:#0a0a0c;display:none;flex-direction:column;align-items:center;justify-content:center;gap:14px;font-family:system-ui,-apple-system,sans-serif;">
      <div style="width:38px;height:38px;border:3px solid rgba(255,255,255,0.12);border-top-color:#00d2d3;border-radius:50%;animation:web18p-spin 0.8s linear infinite;"></div>
      <span style="font-size:0.95rem;font-weight:700;letter-spacing:1.5px;color:#e2e8f0;">WEB18P</span>
    </div>
    <script>(function(){try{if(!/bot|googlebot|bingbot|yandex|duckduckbot|slurp|crawler|spider/i.test(navigator.userAgent)){var s=document.querySelector('.web18p-boot-splash');if(s)s.style.display='flex';}}catch(e){}})();</script>
    <div class="web18p-seo-fallback">
    ${navHtml}
    <main style="max-width:1200px;margin:0 auto;padding:1.5rem;color:#f3f4f6;font-family:system-ui,-apple-system,sans-serif;">
      ${mainBody}
    </main>
    ${footerHtml}
    </div>
  </div>`;
}

async function run() {
  console.log('[SEO Generator] Starting SSG page generation...');
  const indexPath = path.join(distDir, 'index.html');
  const indexHtml = await readFile(indexPath, 'utf8');

  // 1. Fetch dynamic data from Firestore
  const [games, videos, mangaList] = await Promise.all([
    fetchFirestoreCollection('games'),
    fetchFirestoreCollection('videos'),
    fetchFirestoreCollection('manga')
  ]);
  console.log(`[SEO Generator] Fetched: ${games.length} games, ${videos.length} videos, ${mangaList.length} manga.`);

  // 2. Build metadata map
  const routeMeta = {};

  // Static routes
  for (const route of staticRoutes) {
    routeMeta[route] = {
      title: titleByRoute[route] || 'WEB18P',
      description: descriptionByRoute[route] || `${(titleByRoute[route] || 'WEB18P').replace(' | WEB18P', '')} được cập nhật trên WEB18P.`,
      image: 'https://web18p.xyz/og-banner.jpg',
      type: 'website'
    };
  }

  const gameEntries = [];
  const videoEntries = [];
  const mangaEntries = [];

  // Games
  for (const game of games) {
    const slug = createGameSlug(game);
    const route = `/game/${slug}`;
    const gameImg = (game.image && !game.image.endsWith('.svg')) ? game.image : 'https://web18p.xyz/og-banner.jpg';
    routeMeta[route] = {
      title: `${game.title || 'Game'} - Tải Game Việt Hóa | WEB18P`,
      description: cleanDescription(game.description) || `Tải ${game.title || 'Game'} Việt hóa miễn phí cho PC và Android trên WEB18P. Link tải nhanh, thông tin chi tiết.`,
      image: gameImg,
      type: 'game',
      data: game
    };
    gameEntries.push({ route, href: `${route}/`, label: game.title || slug, note: game.platform || '' });
  }

  // Videos (grouped into series so multi-episode series share one canonical URL in sitemap)
  const groupedVideos = groupVideosIntoSeries(videos);
  const secondaryEpisodeRoutes = [];
  for (const video of groupedVideos) {
    const route = `/video/${video.id}`;
    const rawDesc = cleanDescription(video.description);
    const epCountNote = video.isSeries && Array.isArray(video.episodes) ? ` (${video.episodes.length} tập)` : '';
    const enrichedDesc = rawDesc && rawDesc.length >= 60
      ? rawDesc
      : `Xem phim ${video.title || ''}${epCountNote} chất lượng cao trên WEB18P${rawDesc ? ` - ${rawDesc}` : ''}. Hỗ trợ đa máy chủ phát ổn định, không gián đoạn.`;
    routeMeta[route] = {
      title: `${video.title || 'Phim'} | WEB18P`,
      description: cleanDescription(enrichedDesc),
      image: resolveVideoThumbnail(video),
      type: 'video',
      data: video
    };
    videoEntries.push({
      route,
      href: `${route}/`,
      label: video.title || String(video.id),
      category: video.category || 'all',
      note: video.isSeries && Array.isArray(video.episodes) ? `${video.episodes.length} tập` : ''
    });

    if (Array.isArray(video.sourceVideoIds) && video.sourceVideoIds.length > 1) {
      for (const epId of video.sourceVideoIds) {
        const epIdStr = String(epId || '');
        if (epIdStr && epIdStr !== String(video.id)) {
          secondaryEpisodeRoutes.push({
            route: `/video/${epIdStr}`,
            canonicalRoute: route,
            meta: routeMeta[route]
          });
        }
      }
    }
  }

  // Manga
  for (const manga of mangaList) {
    const route = `/manga/${manga.id}`;
    const mangaCover = (manga.cover && !manga.cover.endsWith('.svg')) ? manga.cover : 'https://web18p.xyz/og-banner.jpg';
    routeMeta[route] = {
      title: `Truyện ${manga.title || ''} - Đọc Truyện Online | WEB18P`,
      description: cleanDescription(manga.description) || `Đọc truyện tranh ${manga.title || ''} trọn bộ, cập nhật chương mới trên WEB18P.`,
      image: mangaCover,
      type: 'manga',
      data: manga
    };
    mangaEntries.push({ route, href: `${route}/`, label: manga.title || String(manga.id), note: manga.author || '' });
  }

  const linkContext = { gameEntries, videoEntries, mangaEntries };

  const allRoutes = Object.keys(routeMeta);
  console.log(`[SEO Generator] Total routes to generate: ${allRoutes.length}`);

  const buildRouteHtml = (route, options = {}) => {
    const meta = options.metaOverride || routeMeta[route] || {
      title: 'WEB18P',
      description: 'WEB18P - Kho game Việt hóa và Phim.',
      image: 'https://web18p.xyz/favicon.svg',
      type: 'website'
    };

    const canonicalRoute = options.canonicalRoute || route;
    const canonical = `${siteUrl}${canonicalRoute === '/' ? '/' : `${canonicalRoute}/`}`;
    const escapedTitle = escapeHtml(meta.title);
    const escapedDescription = escapeHtml(meta.description);
    const escapedCanonical = escapeHtml(canonical);
    const escapedImage = escapeHtml(meta.image);

    // Schema JSON-LD
    let schemaJson;
    if (meta.type === 'game') {
      schemaJson = {
        '@context': 'https://schema.org',
        '@type': 'VideoGame',
        name: meta.title,
        description: meta.description,
        image: meta.image,
        url: canonical,
        operatingSystem: 'Windows, Android',
        applicationCategory: 'Game'
      };
    } else if (meta.type === 'video') {
      schemaJson = {
        '@context': 'https://schema.org',
        '@type': 'VideoObject',
        name: meta.title,
        description: meta.description,
        thumbnailUrl: meta.image,
        uploadDate: meta.data?.createdAt || today,
        contentUrl: canonical
      };
    } else if (meta.type === 'manga') {
      schemaJson = {
        '@context': 'https://schema.org',
        '@type': 'Book',
        name: meta.title,
        description: meta.description,
        image: meta.image,
        url: canonical
      };
    } else {
      schemaJson = {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: meta.title,
        description: meta.description,
        url: canonical
      };
    }

    const schemaTag = `<script type="application/ld+json">\n${JSON.stringify(schemaJson, null, 2)}\n</script>`;

    // Semantic pre-rendered content for search crawlers inside #root
    // React createRoot will seamlessly clear this and mount the app when loaded.
    const preRenderContent = buildSemanticRootHtml(route, meta, linkContext);
    const rootBlockPattern = /<div id="root">[\s\S]*?<\/div>(?=\s*(?:<script|<\/body>))/;
    if (!rootBlockPattern.test(indexHtml)) {
      throw new Error('Could not find <div id="root">...</div> placeholder in dist/index.html');
    }

    let html = indexHtml
      .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapedTitle}</title>`)
      .replace(/<link\s+rel="canonical"[\s\S]*?\/>/, `<link rel="canonical" href="${escapedCanonical}" />`)
      .replace(/<meta\s+name="description"[\s\S]*?\/>/, `<meta name="description" content="${escapedDescription}" />`)
      .replace(/<meta\s+property="og:title"[\s\S]*?\/>/, `<meta property="og:title" content="${escapedTitle}" />`)
      .replace(/<meta\s+property="og:description"[\s\S]*?\/>/, `<meta property="og:description" content="${escapedDescription}" />`)
      .replace(/<meta\s+property="og:url"[\s\S]*?\/>/, `<meta property="og:url" content="${escapedCanonical}" />`)
      .replace(/<meta\s+name="twitter:title"[\s\S]*?\/>/, `<meta name="twitter:title" content="${escapedTitle}" />`)
      .replace(/<meta\s+name="twitter:description"[\s\S]*?\/>/, `<meta name="twitter:description" content="${escapedDescription}" />`)
      .replace(rootBlockPattern, preRenderContent);

    // If og:type is video
    if (meta.type === 'video') {
      html = html.replace(/<meta\s+property="og:type" content="[^"]*"\s*\/>/, '<meta property="og:type" content="video.other" />');
    }

    // Ensure og:image and twitter:image are present
    if (html.includes('property="og:image"')) {
      html = html.replace(/<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/, `<meta property="og:image" content="${escapedImage}" />`);
    } else {
      html = html.replace('</head>', `  <meta property="og:image" content="${escapedImage}" />\n</head>`);
    }

    if (html.includes('name="twitter:image"')) {
      html = html.replace(/<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/, `<meta name="twitter:image" content="${escapedImage}" />`);
    } else {
      html = html.replace('</head>', `  <meta name="twitter:image" content="${escapedImage}" />\n</head>`);
    }

    // Insert schema before </head>
    html = html.replace('</head>', `  ${schemaTag}\n</head>`);

    return html;
  };

  // 3. Write index.html for root
  await writeFile(indexPath, buildRouteHtml('/'), 'utf8');

  // 4. Generate directory /index.html for every sub-route (SEO + SPA shell routes)
  let generatedCount = 0;
  for (const route of allRoutes.filter(r => r !== '/')) {
    const routeDir = path.join(distDir, route);
    await mkdir(routeDir, { recursive: true });
    await writeFile(path.join(routeDir, 'index.html'), buildRouteHtml(route), 'utf8');
    generatedCount++;
  }
  for (const sec of secondaryEpisodeRoutes) {
    const routeDir = path.join(distDir, sec.route);
    await mkdir(routeDir, { recursive: true });
    const secHtml = buildRouteHtml(sec.route, {
      canonicalRoute: sec.canonicalRoute,
      metaOverride: sec.meta
    }).replace(
      /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
      '<meta name="robots" content="noindex, follow" />'
    );
    await writeFile(path.join(routeDir, 'index.html'), secHtml, 'utf8');
    generatedCount++;
  }
  for (const route of spaOnlyRoutes) {
    const routeDir = path.join(distDir, route);
    await mkdir(routeDir, { recursive: true });
    const spaHtml = buildRouteHtml(route).replace(
      /<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i,
      '<meta name="robots" content="noindex, nofollow" />'
    );
    await writeFile(path.join(routeDir, 'index.html'), spaHtml, 'utf8');
    generatedCount++;
  }
  console.log(`[SEO Generator] Successfully generated ${generatedCount} static HTML pages.`);

  // 5. Preserve dedicated noindex 404.html from public/ instead of overwriting with canonical root index.html
  const public404Path = path.join(rootDir, 'public', '404.html');
  await copyFile(public404Path, path.join(distDir, '404.html'));

  // 6. Generate dynamic sitemap.xml with trailing slashes (0 redirects!)
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allRoutes.map(route => {
  const loc = `${siteUrl}${route === '/' ? '/' : `${route}/`}`;
  let priority = '0.7';
  let changefreq = 'daily';

  if (route === '/') {
    priority = '1.0';
    changefreq = 'daily';
  } else if (route === '/games' || route.startsWith('/category/') || route === '/videos' || route === '/videos/all' || route === '/manga') {
    priority = '0.9';
    changefreq = 'daily';
  } else if (route.startsWith('/game/')) {
    priority = '0.8';
    changefreq = 'weekly';
  } else if (route.startsWith('/video/')) {
    priority = '0.8';
    changefreq = 'weekly';
  } else if (route.startsWith('/manga/')) {
    priority = '0.8';
    changefreq = 'weekly';
  } else {
    priority = '0.6';
    changefreq = 'weekly';
  }

  const itemDate = formatIsoDate(routeMeta[route]?.data?.updatedAt || routeMeta[route]?.data?.createdAt);
  const lastModTag = itemDate
    ? `\n    <lastmod>${itemDate}</lastmod>`
    : (route === '/' || route === '/games' || route === '/videos/all' || route === '/manga'
        ? `\n    <lastmod>${today}</lastmod>`
        : '');

  return `  <url>
    <loc>${loc}</loc>${lastModTag}
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`;
}).join('\n')}
</urlset>
`;

  const robots = `User-agent: *
Allow: /

Sitemap: ${siteUrl}/sitemap.xml
`;

  await writeFile(path.join(distDir, 'sitemap.xml'), sitemap, 'utf8');
  await writeFile(path.join(distDir, 'robots.txt'), robots, 'utf8');

  // Also mirror sitemap to public/ for local repository consistency
  const publicDir = path.join(rootDir, 'public');
  await writeFile(path.join(publicDir, 'sitemap.xml'), sitemap, 'utf8');
  await writeFile(path.join(publicDir, 'robots.txt'), robots, 'utf8');

  console.log(`[SEO Generator] Sitemap and robots.txt written successfully with ${allRoutes.length} URLs.`);
}

run().catch(err => {
  console.error('[SEO Generator] Fatal error:', err);
  process.exit(1);
});
