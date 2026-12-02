import { searchGames, getActiveRawgKey } from '../services/gameInfo';
import { getStaffAuthHeaders } from './workerAuth';

const WORKER_BASE_URL = 'https://web18p-deloy.takarvn.workers.dev';

const ADULT_KEYWORDS = [
  '18+', 'adult', 'nsfw', 'hentai', 'eroge', 'sex', 'slut', 'porn', 'uncensored', 'nude', 'lust', 'naked'
];

const PREFERRED_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite'
];

const GEMINI_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' }
];

const modelListCache = new Map();

const cleanText = (text = '') => String(text)
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;/gi, "'")
  .replace(/<[^>]*>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const MONTH_MAP = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12'
};

const normalizeReleaseDate = (dateText = '') => {
  const raw = cleanText(dateText).split('|')[0].trim();
  if (!raw) return '';

  const isoMatch = raw.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }

  const dayMonthYear = raw.match(/\b(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\b/);
  if (dayMonthYear) {
    const month = MONTH_MAP[dayMonthYear[2].toLowerCase()];
    if (month) return `${dayMonthYear[3]}-${month}-${dayMonthYear[1].padStart(2, '0')}`;
  }

  const monthDayYear = raw.match(/\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (monthDayYear) {
    const month = MONTH_MAP[monthDayYear[1].toLowerCase()];
    if (month) return `${monthDayYear[3]}-${month}-${monthDayYear[2].padStart(2, '0')}`;
  }

  return '';
};

const translateSystemRequirements = (text = '') => cleanText(text)
  .replace(/\bMinimum\b/gi, 'Tối thiểu')
  .replace(/\bRecommended\b/gi, 'Đề nghị')
  .replace(/\bOS\b/gi, 'Hệ điều hành')
  .replace(/\bProcessor\b/gi, 'Bộ xử lý')
  .replace(/\bMemory\b/gi, 'Bộ nhớ')
  .replace(/\bGraphics\b/gi, 'Card đồ họa')
  .replace(/\bDirectX\b/gi, 'DirectX')
  .replace(/\bStorage\b/gi, 'Lưu trữ')
  .replace(/\bSound Card\b/gi, 'Card âm thanh')
  .replace(/\bAdditional Notes\b/gi, 'Ghi chú thêm')
  .replace(/\s*:\s*/g, ': ');

const normalizeSearchText = (text = '') => cleanText(text)
  .toLowerCase()
  .replace(/&/g, ' and ')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const STOP_WORDS = new Set(['the', 'game', 'vn', 'and', 'a', 'an', 'of', 'edition', 'remastered']);

const getGameNameTokens = (gameName) => normalizeSearchText(gameName)
  .split(' ')
  .filter(token => token.length > 1 && !STOP_WORDS.has(token));

const scoreGameNameMatch = (gameName, candidateText) => {
  const normalizedName = normalizeSearchText(gameName);
  const haystack = normalizeSearchText(candidateText);
  if (!normalizedName || !haystack) return 0;
  if (haystack === normalizedName) return 1.0;
  if (haystack.includes(normalizedName)) return 0.92;

  const tokens = getGameNameTokens(gameName);
  if (tokens.length === 0) return haystack.includes(normalizedName) ? 0.8 : 0;
  if (tokens.length === 1) return haystack.includes(tokens[0]) ? 0.85 : 0;

  const matched = tokens.filter(token => haystack.includes(token)).length;
  return matched / tokens.length;
};

const hasGameNameMatch = (gameName, text) => scoreGameNameMatch(gameName, text) >= 0.65;

const CORS_PROXIES = [
  (url) => `https://corsproxy.io/?${encodeURIComponent(url)}`,
  (url) => `https://thingproxy.freeboard.io/fetch/${url}`,
  (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  (url) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`
];

const isLocalhost = () =>
  typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname);

const fetchSteamJson = async ({ workerPath, directUrl, localProxyUrl }) => {
  const candidates = [];
  if (isLocalhost() && localProxyUrl) {
    candidates.push(localProxyUrl);
  }
  if (workerPath) {
    candidates.push(`${WORKER_BASE_URL}${workerPath}`);
  }
  if (directUrl) {
    candidates.push(directUrl);
    for (const proxyFn of CORS_PROXIES) {
      candidates.push(proxyFn(directUrl));
    }
  }

  const authHeaders = await getStaffAuthHeaders();
  for (const url of candidates) {
    try {
      const isWorkerRequest = url.startsWith(WORKER_BASE_URL);
      const response = await fetch(url, {
        headers: isWorkerRequest ? authHeaders : undefined,
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) continue;
      const json = await response.json();
      if (json && !json.error) return json;
    } catch {
      continue;
    }
  }
  return null;
};

const getSteamPriceValue = (priceData) => {
  if (!priceData) return 0;
  if (typeof priceData.final === 'number') return Math.round(priceData.final / 100);
  if (typeof priceData.initial === 'number') return Math.round(priceData.initial / 100);
  return 0;
};

const getSteamAppIdFromUrl = (url = '') => {
  const match = String(url).match(/(?:store\.steampowered\.com|steamcommunity\.com)\/(?:agecheck\/)?app\/(\d+)/i) ||
    String(url).match(/steam:\/\/(?:store|run)\/(\d{3,})/i) ||
    String(url).match(/\bapp[/: ]+(\d{3,})\b/i) ||
    String(url).match(/\bsteam(?:\s+)?id[/: ]+(\d{3,})\b/i);
  return match?.[1] || '';
};

const getItchUrlFromInput = (input = '') => {
  const match = String(input).match(/https?:\/\/[a-z0-9-]+\.itch\.io\/[a-z0-9_-]+/i);
  return match ? match[0] : '';
};

const extractHttpUrlFromInput = (input = '') => {
  const match = String(input).match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return '';
  return match[0].replace(/[),.;!?]+$/, '');
};

const getSteamAppDetails = async (appId) => {
  const attempts = [
    {
      workerPath: `/api/steam-proxy?target=details&appids=${appId}`,
      localProxyUrl: `/api/steam-store/api/appdetails?appids=${appId}&l=english&cc=us`,
      directUrl: `https://store.steampowered.com/api/appdetails?appids=${appId}&l=english&cc=us`
    },
    {
      workerPath: `/api/steam-proxy?target=details&appids=${appId}&filters=${encodeURIComponent('basic,genres,categories,release_date,developers,price_overview,pc_requirements,screenshots')}`,
      localProxyUrl: `/api/steam-store/api/appdetails?appids=${appId}&l=english&cc=us&filters=basic,genres,categories,release_date,developers,price_overview,pc_requirements,screenshots`,
      directUrl: `https://store.steampowered.com/api/appdetails?appids=${appId}&l=english&cc=us&filters=basic,genres,categories,release_date,developers,price_overview,pc_requirements,screenshots`
    }
  ];

  for (const cfg of attempts) {
    const data = await fetchSteamJson(cfg);
    const app = data?.[appId];
    if (app?.success !== false && app?.data) return app.data;
  }

  return null;
};

const getSteamAssetUrls = (appId) => {
  if (!appId) return [];
  return [
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
    `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg`,
    `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/capsule_616x353.jpg`,
    `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/library_600x900_2x.jpg`
  ];
};

const uniqueUrls = (urls = []) => [...new Set(urls.filter(Boolean))];

const extractJsonObject = (text = '') => {
  const cleaned = String(text).replace(/```json/gi, '').replace(/```/g, '').trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
      throw new Error('Gemini không trả về JSON hợp lệ.');
    }

    return JSON.parse(cleaned.slice(start, end + 1));
  }
};

const getGeminiErrorMessage = (data, fallback = 'Gemini API trả về lỗi.') => {
  const error = data?.error;
  if (!error) return fallback;
  if (typeof error === 'string') return error;
  if (error.message) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return fallback;
  }
};

const isFatalKeyError = (status, message = '') => {
  const lower = String(message).toLowerCase();
  return status === 401 || status === 403 || lower.includes('api key not valid') || lower.includes('api_key_invalid');
};

const getGeminiText = (data) => {
  if (data?.error) {
    throw new Error(getGeminiErrorMessage(data));
  }

  const candidate = data?.candidates?.[0];
  if (!candidate) {
    const blockReason = data?.promptFeedback?.blockReason;
    throw new Error(blockReason
      ? `Gemini đã chặn yêu cầu (${blockReason}).`
      : 'Gemini không trả về nội dung nào.');
  }

  if (candidate.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)) {
    throw new Error(`Gemini dừng phản hồi vì ${candidate.finishReason}.`);
  }

  const text = candidate.content?.parts
    ?.map(part => part.text)
    .filter(Boolean)
    .join('\n')
    .trim();

  if (!text) {
    throw new Error('Gemini trả về phản hồi rỗng.');
  }

  return text;
};

const extractGroundingSources = (data) => {
  const chunks = data?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  return chunks
    .map(c => c?.web?.uri)
    .filter(u => typeof u === 'string' && /^https?:\/\//i.test(u));
};

const getAvailableGeminiModels = async (apiKey) => {
  const cacheKey = String(apiKey || '').slice(0, 16);
  if (modelListCache.has(cacheKey)) {
    return modelListCache.get(cacheKey);
  }

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
    const data = await response.json().catch(() => ({}));

    if (!response.ok || data?.error) {
      const errMsg = getGeminiErrorMessage(data, `Không đọc được danh sách model Gemini (${response.status}).`);
      if (isFatalKeyError(response.status, errMsg)) {
        throw new Error(errMsg);
      }
      throw new Error(errMsg);
    }

    const availableModels = (data.models || [])
      .filter(model => model.supportedGenerationMethods?.includes('generateContent'))
      .map(model => model.name?.replace(/^models\//, ''))
      .filter(Boolean);

    const preferred = PREFERRED_GEMINI_MODELS.filter(model => availableModels.includes(model));
    const fallback = availableModels.filter(model =>
      model.includes('gemini') &&
      !model.includes('1.5') &&
      !model.includes('image') &&
      !model.includes('tts') &&
      !preferred.includes(model)
    );

    const resolved = [...preferred, ...fallback].slice(0, 4);
    const list = resolved.length ? resolved : PREFERRED_GEMINI_MODELS;
    modelListCache.set(cacheKey, list);
    return list;
  } catch (error) {
    if (isFatalKeyError(0, error.message)) {
      throw error;
    }
    console.warn('Gemini model list warning:', error.message);
    return PREFERRED_GEMINI_MODELS;
  }
};

const callGeminiWithFallback = async ({ apiKey, prompt, temperature = 0.2, useSearch = false, useUrlContext = false }) => {
  const models = await getAvailableGeminiModels(apiKey);
  if (!models.length) {
    throw new Error('API key này không có model Gemini nào hỗ trợ generateContent.');
  }

  let lastError = null;

  for (const model of models) {
    const buildBody = ({ withSearch, withUrlContext, withSafety }) => {
      const hasTools = withSearch || withUrlContext;
      const payload = {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: hasTools
          ? { temperature }
          : { temperature, response_mime_type: 'application/json' }
      };
      if (hasTools) {
        const tools = [];
        if (withUrlContext) tools.push({ url_context: {} });
        if (withSearch) tools.push({ google_search: {} });
        payload.tools = tools;
      }
      if (withSafety) {
        payload.safetySettings = GEMINI_SAFETY_SETTINGS;
      }
      return payload;
    };

    const attempts = [];
    if (useUrlContext && useSearch) {
      attempts.push({ withSearch: true, withUrlContext: true, withSafety: true });
      attempts.push({ withSearch: true, withUrlContext: false, withSafety: true });
      attempts.push({ withSearch: true, withUrlContext: false, withSafety: false });
      attempts.push({ withSearch: false, withUrlContext: false, withSafety: true });
    } else if (useSearch) {
      attempts.push({ withSearch: true, withUrlContext: false, withSafety: true });
      attempts.push({ withSearch: true, withUrlContext: false, withSafety: false });
      attempts.push({ withSearch: false, withUrlContext: false, withSafety: true });
    } else {
      attempts.push({ withSearch: false, withUrlContext: false, withSafety: true });
      attempts.push({ withSearch: false, withUrlContext: false, withSafety: false });
    }

    for (const opts of attempts) {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildBody(opts))
          }
        );
        const data = await response.json().catch(() => ({}));

        if (!response.ok || data?.error) {
          const msg = getGeminiErrorMessage(data, `Gemini trả về lỗi ${response.status}.`);
          if (isFatalKeyError(response.status, msg)) {
            throw new Error(`Gemini API Key không hợp lệ: ${msg}`);
          }
          const isUnsupportedToolOrSafety = response.status === 400 && /tool|search|safety|grounding|url_context|url context/i.test(msg);
          if (isUnsupportedToolOrSafety) {
            lastError = new Error(msg);
            continue;
          }
          throw new Error(msg);
        }

        const text = getGeminiText(data);
        const parsed = extractJsonObject(text);
        return {
          parsed,
          groundingUrls: extractGroundingSources(data),
          usedSearch: opts.withSearch
        };
      } catch (error) {
        if (isFatalKeyError(0, error.message)) {
          throw error;
        }
        lastError = error;
        break;
      }
    }
  }

  throw lastError || new Error('Không thể gọi Gemini API.');
};

const isLikelyDirectImageUrl = (url = '') => {
  const value = cleanText(url);
  if (!/^https?:\/\//i.test(value)) return false;
  if (/\.(svg|ico)(\?|#|$)/i.test(value)) return false;
  if (/(avatar|profile|logo|favicon|icon|sprite|placeholder|blank|loading|spinner|default|transparent)/i.test(value)) return false;
  return true;
};

const canLoadImage = (url, timeoutMs = 3000) => new Promise(resolve => {
  if (!isLikelyDirectImageUrl(url)) {
    resolve(false);
    return;
  }

  const image = new Image();
  let done = false;

  const finish = (result) => {
    if (done) return;
    done = true;
    image.onload = null;
    image.onerror = null;
    resolve(result);
  };

  const timer = window.setTimeout(() => finish(false), timeoutMs);

  image.onload = () => {
    window.clearTimeout(timer);
    finish(image.naturalWidth >= 120 && image.naturalHeight >= 80);
  };

  image.onerror = () => {
    window.clearTimeout(timer);
    finish(false);
  };

  image.referrerPolicy = 'no-referrer';
  image.src = url;
});

const getVerifiedImageUrls = async (urls = [], limit = 8) => {
  const candidates = uniqueUrls(urls.map(cleanText).filter(Boolean));
  const results = await Promise.all(candidates.map(async url => ({
    url,
    ok: await canLoadImage(url)
  })));

  return results
    .filter(result => result.ok)
    .map(result => result.url)
    .slice(0, limit);
};

const getDefaultSystemRequirements = (tags = []) => {
  const hasPc = tags.some(tag => /pc|windows|steam/i.test(tag));
  if (!hasPc) return '';

  return 'Hệ điều hành: Windows 10 trở lên; Bộ xử lý: Intel hoặc AMD; Bộ nhớ: 4 GB RAM; Card đồ họa: tương thích DirectX; Lưu trữ: cần dung lượng trống theo bản game.';
};

const buildVietnameseGameSummary = ({ gameName, tags = [], text = '', developer = '', releaseDate = '' }) => {
  const normalizedText = normalizeSearchText(text);
  const tagText = tags.length ? tags.slice(0, 4).join(', ') : 'PC';
  const intro = `${gameName} là trò chơi ${tagText}.`;
  const traits = [];

  if (/\bvisual novel\b/.test(normalizedText)) traits.push('thuộc phong cách visual novel');
  if (/\badult|18|nsfw|erotic\b/.test(normalizedText)) traits.push('có nội dung dành cho người lớn');
  if (/\bsurvival|survive\b/.test(normalizedText)) traits.push('có yếu tố sinh tồn');
  if (/\bpuzzle\b/.test(normalizedText)) traits.push('có các màn giải đố');
  if (/\bexploration|explore\b/.test(normalizedText)) traits.push('cho phép khám phá bản đồ và cốt truyện');
  if (/\bchoice|choices|decision\b/.test(normalizedText)) traits.push('có nhiều lựa chọn ảnh hưởng diễn biến');
  if (/\bjungle\b/.test(normalizedText)) traits.push('lấy bối cảnh rừng hoang dã');

  const detailSentence = traits.length
    ? `Game ${traits.slice(0, 4).join(', ')}.`
    : 'Game có lối chơi và nội dung được tổng hợp từ nguồn công khai.';

  const metaParts = [
    developer ? `Nhà phát triển: ${developer}.` : '',
    releaseDate ? `Ngày phát hành: ${releaseDate}.` : ''
  ].filter(Boolean);

  return [intro, detailSentence, ...metaParts].join(' ').trim();
};

const getSteamInfo = async (gameName) => {
  const searchData = await fetchSteamJson({
    workerPath: `/api/steam-proxy?target=search&term=${encodeURIComponent(gameName)}`,
    localProxyUrl: `/api/steam-store/api/storesearch/?term=${encodeURIComponent(gameName)}&l=english&cc=us`,
    directUrl: `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(gameName)}&l=english&cc=us`
  });

  const scored = (searchData?.items || [])
    .map(item => ({ item, score: scoreGameNameMatch(gameName, item.name || '') }))
    .filter(entry => entry.score >= 0.65)
    .sort((a, b) => b.score - a.score);

  const app = scored[0]?.item;
  if (!app?.id) return null;
  const steamAssets = getSteamAssetUrls(app.id);

  const searchFallback = {
    appId: app.id.toString(),
    title: app.name || gameName,
    image: app.tiny_image || steamAssets[0] || '',
    description: `${app.name || gameName} hiện có trên Steam.`,
    developer: '',
    releaseDate: '',
    price: getSteamPriceValue(app.price),
    platforms: {
      pc: Boolean(app.platforms?.windows ?? true),
      android: false
    },
    tags: [
      app.platforms?.windows ? 'PC' : '',
      app.platforms?.mac ? 'Mac' : '',
      app.platforms?.linux ? 'Linux' : ''
    ].filter(Boolean),
    systemRequirements: '',
    screenshots: steamAssets.slice(0, 3),
    source: `https://store.steampowered.com/app/${app.id}`
  };

  const details = await getSteamAppDetails(app.id);
  if (!details) return searchFallback;

  const minimumRequirements = details?.pc_requirements?.minimum || '';
  const recommendedRequirements = details?.pc_requirements?.recommended || '';
  const systemRequirements = translateSystemRequirements([
    minimumRequirements,
    recommendedRequirements
  ].filter(Boolean).join(' '));

  return {
    appId: app.id.toString(),
    title: details?.name || app.name || gameName,
    image: details?.header_image || app.tiny_image || steamAssets[0] || '',
    description: cleanText(details?.short_description || ''),
    developer: Array.isArray(details?.developers) ? details.developers.join(', ') : '',
    releaseDate: normalizeReleaseDate(details?.release_date?.date || ''),
    price: getSteamPriceValue(details?.price_overview || app.price),
    platforms: {
      pc: Boolean(details?.platforms?.windows ?? true),
      android: false
    },
    tags: [
      ...(details?.genres || []).map(item => item.description),
      ...(details?.categories || []).map(item => item.description)
    ].filter(Boolean),
    systemRequirements,
    screenshots: uniqueUrls([
      ...(details?.screenshots || []).map(item => item.path_full).filter(Boolean),
      ...steamAssets
    ]).slice(0, 6),
    source: `https://store.steampowered.com/app/${app.id}`
  };
};

const getSteamInfoByAppId = async (appId, gameName) => {
  if (!appId) return null;

  const steamAssets = getSteamAssetUrls(appId);
  const details = await getSteamAppDetails(appId);
  const shouldCheckName = gameName && !getSteamAppIdFromUrl(gameName) && !/^\d+$/.test(gameName.trim());
  if (!details || (shouldCheckName && !hasGameNameMatch(gameName, details.name || ''))) return null;

  const minimumRequirements = details?.pc_requirements?.minimum || '';
  const recommendedRequirements = details?.pc_requirements?.recommended || '';
  const systemRequirements = translateSystemRequirements([
    minimumRequirements,
    recommendedRequirements
  ].filter(Boolean).join(' '));

  return {
    appId: appId.toString(),
    title: details?.name || gameName,
    image: details?.header_image || steamAssets[0] || '',
    description: cleanText(details?.short_description || ''),
    developer: Array.isArray(details?.developers) ? details.developers.join(', ') : '',
    releaseDate: normalizeReleaseDate(details?.release_date?.date || ''),
    price: getSteamPriceValue(details?.price_overview),
    platforms: {
      pc: Boolean(details?.platforms?.windows ?? true),
      android: false
    },
    tags: [
      ...(details?.genres || []).map(item => item.description),
      ...(details?.categories || []).map(item => item.description)
    ].filter(Boolean),
    systemRequirements,
    screenshots: uniqueUrls([
      ...(details?.screenshots || []).map(item => item.path_full).filter(Boolean),
      ...steamAssets
    ]).slice(0, 6),
    source: `https://store.steampowered.com/app/${appId}`
  };
};

const parseHtmlInBrowser = (html, pageUrl) => {
  if (!html || typeof DOMParser === 'undefined') return null;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const getMeta = (sel) => cleanText(doc.querySelector(sel)?.getAttribute('content') || '');
    const resolveUrl = (raw) => {
      try {
        if (!raw || raw.startsWith('data:') || raw.startsWith('javascript:')) return '';
        const u = new URL(raw, pageUrl);
        return (u.protocol === 'https:' || u.protocol === 'http:') ? u.toString() : '';
      } catch {
        return '';
      }
    };

    const title =
      getMeta('meta[property="og:title"]') ||
      getMeta('meta[name="twitter:title"]') ||
      cleanText(doc.querySelector('h1')?.textContent || '') ||
      cleanText(doc.querySelector('title')?.textContent || '');
    const siteName = getMeta('meta[property="og:site_name"]') || new URL(pageUrl).hostname.replace(/^www\./i, '');
    const lang = cleanText(doc.documentElement?.getAttribute('lang') || '');
    const developer = getMeta('meta[name="author"]');
    const releaseDate = getMeta('meta[property="article:published_time"]') || getMeta('meta[property="og:updated_time"]');
    const description =
      getMeta('meta[property="og:description"]') ||
      getMeta('meta[name="twitter:description"]') ||
      getMeta('meta[name="description"]');
    const image = resolveUrl(getMeta('meta[property="og:image"]') || getMeta('meta[name="twitter:image"]'));

    const screenshots = [];
    for (const img of doc.querySelectorAll('main img, article img, body img')) {
      const src = resolveUrl(img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-original') || '');
      if (src && isLikelyDirectImageUrl(src) && src !== image && !screenshots.includes(src)) {
        screenshots.push(src);
        if (screenshots.length >= 8) break;
      }
    }

    const contentRoot = (doc.querySelector('main, article') || doc.body)?.cloneNode(true);
    if (contentRoot) {
      contentRoot.querySelectorAll('script, style, noscript, svg, nav, header, footer').forEach(el => el.remove());
    }
    const bodyText = cleanText(contentRoot?.textContent || '').slice(0, 5500);

    return {
      title,
      siteName,
      lang,
      developer,
      releaseDate,
      description,
      bodyText,
      tags: getMeta('meta[name="keywords"]').split(',').map(cleanText).filter(Boolean).slice(0, 8),
      image,
      screenshots,
      isAndroid: /android|\.apk\b|google play|joiplay/i.test(`${title} ${description} ${bodyText}`),
      isPc: /windows|win64|\bpc\b|linux|macos|\.exe/i.test(`${title} ${description} ${bodyText}`) || !/play\.google\.com/i.test(pageUrl),
      source: pageUrl
    };
  } catch {
    return null;
  }
};

const getWebPageInfo = async (pageUrl) => {
  if (!pageUrl) return null;

  // 1. Try Cloudflare Worker /api/web-meta (fast, supports Jina Reader fallback for SPAs)
  try {
    const authHeaders = await getStaffAuthHeaders();
    const res = await fetch(`${WORKER_BASE_URL}/api/web-meta?url=${encodeURIComponent(pageUrl)}`, {
      headers: authHeaders,
      signal: AbortSignal.timeout(12000)
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (json?.success && json?.data) {
        return { ...json.data, _blocked: Boolean(json.blocked) };
      }
    }
  } catch (err) {
    console.warn('Worker web-meta fallback:', err.message);
  }

  // 2. Client-side CORS proxy fallback if Worker endpoint is unavailable
  for (const proxyFn of CORS_PROXIES) {
    try {
      const res = await fetch(proxyFn(pageUrl), { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const html = await res.text();
      const parsed = parseHtmlInBrowser(html, pageUrl);
      if (parsed && (parsed.title || parsed.bodyText)) {
        return parsed;
      }
    } catch {
      continue;
    }
  }

  return {
    title: '',
    siteName: (() => {
      try {
        return new URL(pageUrl).hostname.replace(/^www\./i, '');
      } catch {
        return 'Web';
      }
    })(),
    source: pageUrl,
    _blocked: true
  };
};

const getItchInfo = async ({ url = '', query = '' }) => {
  try {
    const param = url ? `url=${encodeURIComponent(url)}` : `q=${encodeURIComponent(query)}`;
    const authHeaders = await getStaffAuthHeaders();
    const res = await fetch(`${WORKER_BASE_URL}/api/itch-meta?${param}`, {
      headers: authHeaders,
      signal: AbortSignal.timeout(9000)
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json?.success || !json?.data) return null;
    const d = json.data;
    if (!url && query && !hasGameNameMatch(query, d.title || '')) return null;

    return {
      appId: `itch-${Date.now()}`,
      title: d.title || query,
      image: d.image || '',
      description: cleanText(d.description || ''),
      developer: d.developer || '',
      releaseDate: '',
      price: 0,
      platforms: {
        pc: d.isPc !== false,
        android: Boolean(d.isAndroid)
      },
      tags: ['PC', ...(d.isAndroid ? ['Android'] : [])],
      systemRequirements: '',
      screenshots: Array.isArray(d.screenshots) ? d.screenshots : [],
      source: d.source || url
    };
  } catch {
    return null;
  }
};

const hasAdultSignal = (gameName, info) => {
  const text = [
    gameName,
    info.title,
    info.description,
    info.developer,
    ...(info.tags || [])
  ].join(' ').toLowerCase();

  return ADULT_KEYWORDS.some(keyword => text.includes(keyword));
};

const translateGameInfoWithGemini = async (apiKey, info, sourceLabel) => {
  const prompt = `Bạn chỉ được dùng dữ liệu game từ ${sourceLabel} bên dưới để dịch/tóm tắt, đồng thời dùng Google Search (nếu cần) để kiểm tra xem game "${info.title}" có bản Android (APK) hay chơi được trên Android qua giả lập (JoiPlay / Winlator / MaldiVes...) không.
Trả lời hoàn toàn bằng tiếng Việt, trừ tên riêng.
Mục tiêu:
- description: mô tả tiếng Việt tự nhiên 3-5 câu, đúng theo dữ liệu nguồn.
- systemRequirements: dịch cấu hình hệ thống sang tiếng Việt, giữ thông số kỹ thuật (nếu nguồn không có, viết ngắn gọn cấu hình PC tối thiểu phù hợp thể loại).
- tags: giữ thể loại/nền tảng ngắn gọn, có thể giữ tên tiếng Anh quen thuộc như Visual Novel, RPG, 18+.
- platforms: mảng gồm "PC" và/hoặc "Android" nếu thực sự có bản chính thức cho nền tảng đó.
- androidSupport: chỉ nhận 1 trong 3 giá trị: "native" (có bản APK/Android chính thức hoặc port Android chơi trực tiếp), "emulator" (không có APK nhưng có thể chơi trên Android qua giả lập như JoiPlay cho Ren'Py/RPG Maker/HTML hoặc Winlator cho game Windows nhẹ), hoặc "pc_only" (chỉ chơi trên PC / quá nặng cho điện thoại).
- androidGuide: 1-2 câu tiếng Việt nêu rõ Android có chơi được không và cách chơi cụ thể (ví dụ: cài trực tiếp file APK, hoặc dùng JoiPlay + plugin Ren'Py/RPGM, hoặc giả lập Winlator nếu máy mạnh, hoặc chỉ hỗ trợ PC).
Chỉ trả về DUY NHẤT JSON object hợp lệ (không thêm giải thích ngoài JSON):
{
  "description": "string",
  "systemRequirements": "string",
  "tags": ["PC"],
  "platforms": ["PC"],
  "androidSupport": "native | emulator | pc_only",
  "androidGuide": "string"
}

Dữ liệu nguồn (${sourceLabel}):
${JSON.stringify({
    title: info.title,
    developer: info.developer,
    releaseDate: info.releaseDate,
    tags: info.tags,
    description: info.description,
    systemRequirements: info.systemRequirements
  }, null, 2)}`;

  const { parsed } = await callGeminiWithFallback({
    apiKey,
    prompt,
    temperature: 0.15,
    useSearch: true
  });
  return parsed;
};

const generateCommunityGameInfoWithGemini = async (apiKey, gameName, existingInfo) => {
  const prompt = `Bạn là chuyên gia cơ sở dữ liệu game PC/Android, đặc biệt là game indie và game trên itch.io, F95Zone, Patreon, Steam.
Hãy dùng công cụ tìm kiếm Google để tra cứu thông tin CÓ THẬT về tựa game "${gameName}", bao gồm cả việc kiểm tra xem game này dùng engine gì (Ren'Py, RPG Maker, Unity, Unreal, HTML...) và **Android có chơi được không, chơi bằng cách nào** (có bản APK Android chính thức trên F95Zone/itch.io/Patreon, hay chơi qua JoiPlay + plugin, hay giả lập Winlator, hay chỉ chơi trên PC).
KHÔNG ĐƯỢC bịa link ảnh: chỉ điền URL ảnh trực tiếp (.jpg/.png/.webp) mà bạn thực sự tìm thấy trong kết quả tìm kiếm (ví dụ img.itch.zone, steamstatic.com, attachments.f95zone.to); nếu không chắc chắn, để rỗng "".

Hãy trả về DUY NHẤT một JSON object hợp lệ (không thêm chữ giải thích ngoài JSON):
{
  "title": "Tên chuẩn của game",
  "developer": "Tên nhà phát triển / studio",
  "releaseDate": "YYYY-MM-DD hoặc rỗng nếu không rõ",
  "description": "Mô tả tiếng Việt tự nhiên 3-5 câu về cốt truyện và lối chơi.",
  "systemRequirements": "Cấu hình PC tối thiểu bằng tiếng Việt",
  "tags": ["PC", "18+", "Visual Novel"],
  "platforms": ["PC"],
  "androidSupport": "native | emulator | pc_only",
  "androidGuide": "1-2 câu tiếng Việt ghi rõ Android có chơi được không và chơi bằng cách nào (VD: Tải bản APK cài trực tiếp / Chơi trên Android qua app JoiPlay + Plugin tương ứng / Chạy giả lập PC qua Winlator / Hiện chỉ hỗ trợ PC).",
  "image": "URL ảnh bìa thực tế tìm được hoặc rỗng",
  "screenshots": [],
  "source": "URL trang gốc tìm được hoặc rỗng"
}

Thông tin nền đã có (nếu có):
${JSON.stringify({
    title: existingInfo.title,
    developer: existingInfo.developer,
    releaseDate: existingInfo.releaseDate,
    description: existingInfo.description,
    image: existingInfo.image,
    screenshots: existingInfo.screenshots,
    tags: existingInfo.tags
  }, null, 2)}`;

  const { parsed, groundingUrls, usedSearch } = await callGeminiWithFallback({
    apiKey,
    prompt,
    temperature: 0.25,
    useSearch: true
  });

  return {
    ...parsed,
    _usedSearch: usedSearch,
    _groundingUrls: groundingUrls
  };
};

const analyzeWebPageWithGemini = async (apiKey, { pageUrl, extraNote = '', pageData = {}, existingInfo = {} }) => {
  const truncatedData = {
    url: pageUrl,
    siteName: pageData.siteName || '',
    language: pageData.lang || 'không rõ (có thể là tiếng Anh/Nhật/Trung/Hàn...)',
    rawTitle: pageData.title || '',
    developer: pageData.developer || '',
    releaseDate: pageData.releaseDate || '',
    tags: pageData.tags || [],
    metaDescription: pageData.description || '',
    extractedPageText: (pageData.bodyText || '').slice(0, 4500),
    foundImages: uniqueUrls([pageData.image, ...(pageData.screenshots || [])]).slice(0, 8),
    pageFetchBlocked: Boolean(pageData._blocked)
  };

  const prompt = `Bạn là chuyên gia phân tích, dịch thuật game đa ngôn ngữ và tra cứu cơ sở dữ liệu game PC/Android (Steam, itch.io, F95Zone, DLsite, VNDB, Patreon...).
Người dùng vừa cung cấp đường link trang web: ${pageUrl}
${extraNote ? `Ghi chú / yêu cầu tìm thêm của người dùng: "${extraNote}"` : ''}

NHIỆM VỤ CỦA BẠN:
1. Đọc kỹ toàn bộ dữ liệu trích xuất từ trang web bên dưới (dù trang web đó viết bằng tiếng Anh, tiếng Nhật, tiếng Trung, tiếng Hàn hay ngôn ngữ khác) và **DỊCH chuẩn xác sang tiếng Việt** tự nhiên, giữ đúng tên riêng của game và nhân vật/studio.
2. Nếu dữ liệu trích xuất bị thiếu hoặc bị chặn, hãy dùng **URL Context** đọc trực tiếp đường link trên VÀ dùng **Google Search** dựa theo tên game / tác giả / nội dung trên trang đó để **TÌM KIẾM THÊM** thông tin còn thiếu:
   - Tên chuẩn của game (nếu trang có tên tiếng Nhật/Trung hãy giữ dạng dễ nhận biết, có thể kèm tên tiếng Anh nếu phổ biến).
   - Nhà phát triển / Studio chính xác.
   - Ngày phát hành (YYYY-MM-DD hoặc rỗng nếu không rõ).
   - Engine game đang dùng (Ren'Py, RPG Maker, Unity, Unreal, HTML...) và **Android có chơi được không, chơi bằng cách nào** (có bản APK Android chính thức không, hay chơi qua giả lập JoiPlay + plugin / Winlator, hay chỉ chơi PC).
   - Cấu hình PC tối thiểu (tiếng Việt).
   - Thể loại / Tags ngắn gọn (có thể giữ tag quen thuộc như 18+, Visual Novel, RPG, Action...).
3. KHÔNG ĐƯỢC bịa link ảnh: ưu tiên giữ lại các link ảnh thật tìm thấy trong foundImages hoặc link ảnh trực tiếp (.jpg/.png/.webp) có trong kết quả tìm kiếm thật.

Chỉ trả về DUY NHẤT một JSON object hợp lệ (không thêm chữ giải thích ngoài JSON):
{
  "title": "Tên chuẩn của game",
  "developer": "Tên nhà phát triển / studio",
  "releaseDate": "YYYY-MM-DD hoặc rỗng",
  "description": "Mô tả tiếng Việt tự nhiên 3-5 câu được dịch & tổng hợp chính xác từ trang web + kết quả tìm thêm.",
  "systemRequirements": "Cấu hình PC tối thiểu bằng tiếng Việt",
  "tags": ["PC", "18+"],
  "platforms": ["PC"],
  "androidSupport": "native | emulator | pc_only",
  "androidGuide": "1-2 câu tiếng Việt nêu rõ Android có chơi được không và cách chơi cụ thể.",
  "image": "URL ảnh bìa trực tiếp hoặc rỗng",
  "screenshots": [],
  "source": "${pageUrl}"
}

Dữ liệu trích xuất từ trang web nguồn:
${JSON.stringify(truncatedData, null, 2)}
${existingInfo.description ? `\nThông tin nền khác:\n${existingInfo.description}` : ''}`;

  const { parsed, groundingUrls, usedSearch } = await callGeminiWithFallback({
    apiKey,
    prompt,
    temperature: 0.2,
    useSearch: true,
    useUrlContext: true
  });

  return {
    ...parsed,
    _usedSearch: usedSearch,
    _groundingUrls: groundingUrls
  };
};

export const searchSteamThenTranslateGameInfo = async (apiKey, input) => {
  const query = cleanText(input);
  const itchUrl = getItchUrlFromInput(query);
  const appId = getSteamAppIdFromUrl(query) || (/^\d+$/.test(query) ? query : '');
  const genericWebUrl = (!appId && !itchUrl) ? extractHttpUrlFromInput(query) : '';
  const extraPromptNote = genericWebUrl ? cleanText(query.replace(genericWebUrl, '')) : '';

  let baseInfo = null;
  let webPageData = null;
  let sourceLabel = '';
  let isFromSteam = false;

  // 1. Nếu là link itch.io -> lấy thẳng metadata itch.io qua Worker
  if (itchUrl) {
    baseInfo = await getItchInfo({ url: itchUrl });
    if (baseInfo) sourceLabel = 'itch.io';
  }

  // 2. Nếu là link trang web bất kỳ khác -> đọc & trích xuất nội dung trang qua Worker/CORS + dịch & tìm thêm với Gemini
  if (!baseInfo && genericWebUrl) {
    webPageData = await getWebPageInfo(genericWebUrl);
    if (webPageData) {
      baseInfo = {
        appId: `web-${Date.now()}`,
        title: cleanText(webPageData.title || '') || extraPromptNote || webPageData.siteName || '',
        image: webPageData.image || '',
        description: cleanText(webPageData.description || webPageData.bodyText || '').slice(0, 1200),
        developer: cleanText(webPageData.developer || ''),
        releaseDate: normalizeReleaseDate(webPageData.releaseDate || ''),
        price: 0,
        platforms: {
          pc: webPageData.isPc !== false,
          android: Boolean(webPageData.isAndroid)
        },
        tags: [...new Set([...(webPageData.tags || []), 'PC', ...(webPageData.isAndroid ? ['Android'] : [])])],
        systemRequirements: '',
        screenshots: Array.isArray(webPageData.screenshots) ? webPageData.screenshots : [],
        source: webPageData.source || genericWebUrl
      };
      sourceLabel = webPageData._blocked
        ? 'Gemini URL + Google Search'
        : `${webPageData.siteName || 'Web'} + Gemini Search`;
    }
  }

  // 3. Nếu chưa có -> tìm trên Steam (hỗ trợ cả Worker cookie 18+ và CORS proxies)
  if (!baseInfo && !itchUrl && !genericWebUrl) {
    try {
      baseInfo = appId
        ? await getSteamInfoByAppId(appId, '')
        : await getSteamInfo(query);
      if (baseInfo) {
        isFromSteam = true;
        sourceLabel = 'Steam';
      }
    } catch (err) {
      console.warn('Steam search failed:', err.message);
    }
  }

  // 4. Nếu không có trên Steam -> thử tìm trên itch.io qua Worker
  if (!baseInfo && !appId && !itchUrl && !genericWebUrl) {
    baseInfo = await getItchInfo({ query });
    if (baseInfo) sourceLabel = 'itch.io';
  }

  // 5. Nếu vẫn chưa có và có RAWG key -> thử RAWG Database
  if (!baseInfo && !appId && !genericWebUrl && getActiveRawgKey()) {
    try {
      const rawgResults = await searchGames(query, 5);
      const bestRawg = (rawgResults || [])
        .map(g => ({ g, score: scoreGameNameMatch(query, g.name || '') }))
        .sort((a, b) => b.score - a.score)[0];
      if (bestRawg && bestRawg.score >= 0.6) {
        const rawgGame = bestRawg.g;
        const screenshots = (rawgGame.short_screenshots || []).map(s => s.image).filter(Boolean);
        const tags = (rawgGame.genres || []).map(g => g.name);
        baseInfo = {
          appId: `rawg-${rawgGame.id}`,
          title: rawgGame.name,
          image: rawgGame.background_image || '',
          description: '',
          developer: '',
          releaseDate: rawgGame.released || '',
          price: 0,
          platforms: {
            pc: true,
            android: (rawgGame.platforms || []).some(p => /android/i.test(p?.platform?.name || ''))
          },
          tags: [...tags, 'PC'],
          systemRequirements: '',
          screenshots,
          source: `https://rawg.io/games/${rawgGame.slug}`
        };
        sourceLabel = 'RAWG';
      }
    } catch (rawgError) {
      console.warn('RAWG database search failed:', rawgError.message);
    }
  }

  // 5. Fallback sang Gemini + Google Search Grounding
  if (!baseInfo) {
    baseInfo = {
      appId: `community-${Date.now()}`,
      title: query,
      image: '',
      description: '',
      developer: '',
      releaseDate: '',
      price: 0,
      platforms: { pc: true, android: false },
      tags: ['PC'],
      systemRequirements: '',
      screenshots: [],
      source: ''
    };
  }

  const tags = [...new Set([...(baseInfo.tags || []), 'PC'])];
  let aiResult = {};
  let aiErrorMsg = '';

  const hasRichBaseDescription = Boolean(baseInfo.description && baseInfo.description.length >= 40 && baseInfo.image);
  try {
    if (genericWebUrl) {
      aiResult = await analyzeWebPageWithGemini(apiKey, {
        pageUrl: genericWebUrl,
        extraNote: extraPromptNote,
        pageData: webPageData || {},
        existingInfo: baseInfo
      });
    } else if (isFromSteam || (sourceLabel && hasRichBaseDescription)) {
      aiResult = await translateGameInfoWithGemini(apiKey, { ...baseInfo, tags }, sourceLabel || 'Web');
    } else {
      aiResult = await generateCommunityGameInfoWithGemini(apiKey, query, { ...baseInfo, tags });
      if (!sourceLabel) {
        sourceLabel = aiResult._usedSearch ? 'Gemini Google Search' : 'Gemini AI';
      }
    }
  } catch (error) {
    aiErrorMsg = error.message || '';
    console.warn('Gemini game info error:', aiErrorMsg);
    if (isFatalKeyError(0, aiErrorMsg)) {
      throw error;
    }
  }

  const translatedTags = Array.isArray(aiResult.tags)
    ? aiResult.tags.map(cleanText).filter(Boolean)
    : tags;
  const finalTags = [...new Set([...(translatedTags.length ? translatedTags : tags), 'PC'])];

  const releaseDate = normalizeReleaseDate(aiResult.releaseDate || baseInfo.releaseDate);
  const finalTitle = cleanText(aiResult.title || baseInfo.title || query);
  const finalDeveloper = cleanText(aiResult.developer || baseInfo.developer) || 'Đang cập nhật';

  const fallbackDescription = buildVietnameseGameSummary({
    gameName: finalTitle,
    tags: finalTags,
    text: aiResult.description || baseInfo.description,
    developer: finalDeveloper === 'Đang cập nhật' ? '' : finalDeveloper,
    releaseDate
  });

  const allImages = [
    baseInfo.image,
    aiResult.image,
    ...(baseInfo.screenshots || []),
    ...(Array.isArray(aiResult.screenshots) ? aiResult.screenshots : [])
  ].filter(Boolean);

  const verifiedImages = await getVerifiedImageUrls(allImages, 8);

  const aiPlatforms = Array.isArray(aiResult.platforms)
    ? aiResult.platforms.map(p => String(p).toLowerCase())
    : [];
  const tagText = finalTags.join(' ').toLowerCase();
  const hasNativeAndroidSignal = Boolean(baseInfo.platforms?.android) ||
    aiPlatforms.some(p => p.includes('android')) ||
    /\bandroid\b|\bapk\b/.test(`${query.toLowerCase()} ${tagText}`);

  const rawAndroidSupport = String(aiResult.androidSupport || '').toLowerCase().trim();
  const androidSupport = ['native', 'emulator', 'pc_only'].includes(rawAndroidSupport)
    ? rawAndroidSupport
    : (hasNativeAndroidSignal ? 'native' : /\bvisual novel|ren'?py|rpg maker\b/i.test(`${tagText} ${aiResult.description || ''}`) ? 'emulator' : 'pc_only');

  const defaultAndroidGuide = androidSupport === 'native'
    ? 'Hỗ trợ chơi trực tiếp trên Android (cài đặt file APK dành cho Android nếu bản tải có kèm).'
    : androidSupport === 'emulator'
      ? 'Không có bản APK riêng nhưng có thể chơi bản PC trên Android thông qua trình giả lập như JoiPlay (kèm plugin Ren\'Py/RPG Maker) hoặc Winlator.'
      : 'Game thiết kế cho PC Windows; trên Android không có bản chính thức (chỉ có thể thử qua Winlator nếu máy Android chip Snapdragon mạnh).';

  const androidGuide = cleanText(aiResult.androidGuide || '') || defaultAndroidGuide;
  const is18Android = androidSupport === 'native' || hasNativeAndroidSignal;
  const is18Pc = Boolean(baseInfo.platforms?.pc ?? true) ||
    aiPlatforms.some(p => p.includes('pc') || p.includes('windows'));

  const is18Plus = hasAdultSignal(query, {
    title: finalTitle,
    description: aiResult.description || baseInfo.description,
    developer: finalDeveloper,
    tags: finalTags
  }) || !isFromSteam;

  const finalSource =
    aiResult.source ||
    baseInfo.source ||
    aiResult._groundingUrls?.[0] ||
    '';

  return {
    ...baseInfo,
    title: finalTitle,
    developer: finalDeveloper,
    image: verifiedImages[0] || baseInfo.image || '',
    screenshots: verifiedImages.length > 1 ? verifiedImages.slice(1) : (baseInfo.screenshots || []),
    description: cleanText(aiResult.description || fallbackDescription),
    systemRequirements: cleanText(aiResult.systemRequirements || baseInfo.systemRequirements || getDefaultSystemRequirements(finalTags)),
    androidSupport,
    androidGuide,
    releaseDate,
    tags: finalTags,
    price: 0,
    rating: 5.0,
    downloads: Math.floor(Math.random() * 500) + 15,
    is18Plus,
    is18Pc,
    is18Android,
    sourceLabel: sourceLabel || 'Gemini AI',
    aiWarning: aiErrorMsg || (!verifiedImages.length ? 'Chưa tìm thấy ảnh bìa tự động, bạn hãy dán hoặc tải ảnh lên thủ công.' : ''),
    sources: [finalSource].filter(Boolean)
  };
};
