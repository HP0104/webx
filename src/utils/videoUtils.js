/**
 * Utility functions for video URLs (VOE, Doodstream/Doobstream, Streamtape, Ok.ru, YouTube, etc.)
 */

export const TRUSTED_EMBED_DOMAINS = [
  'streamtape.com', 'streamtape.to',
  'filemoon.sx', 'filemoon.to', 'filemoon.in', 'fmoonembed.com',
  'streamhg.com', 'hgcloud.to', 'vibuxer.com', 'huntrexus.com',
  'doodstream.com', 'dood.pm', 'dood.to', 'dood.so', 'dood.watch', 'dood.wf', 'ds2play.com', 'd0000d.com', 'doobstream.com', 'playmogo.com',
  'upstream.to',
  'mixdrop.co', 'mixdrop.to', 'mixdrop.sx',
  'vidoza.net',
  'voe.sx', 'voecdn.com', 'voe-sx.com', 'launchreed.com', 'caseyimpactstation.com',
  'vidguard.to', 'vgembed.com', 'vidnest.io',
  'lulustream.com', 'luluembed.com',
  'upload18.net', 'ok.ru',
  'mp4upload.com', 'wishonly.site',
  'player.vimeo.com', 'youtube.com', 'youtube-nocookie.com',
  'iframe.mediadelivery.net'
];

export function isTrustedEmbedUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const hostname = parsed.hostname.toLowerCase();
    return TRUSTED_EMBED_DOMAINS.some(domain => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

/**
 * Identify provider and get normalized info from a URL string or iframe embed HTML.
 */
export function parseVideoUrl(input) {
  if (!input || typeof input !== 'string') {
    return { provider: 'unknown', id: null, rawUrl: '', embedUrl: '' };
  }

  let url = input.trim();

  // If input is an iframe string or HTML code, extract the src or href URL
  const iframeSrcMatch = url.match(/<iframe[^>]*src\s*=\s*["']([^"']+)["']/i);
  if (iframeSrcMatch) {
    url = iframeSrcMatch[1];
  } else {
    const hrefMatch = url.match(/href\s*=\s*["']([^"']+)["']/i);
    if (hrefMatch && !url.match(/^https?:\/\//i)) {
      url = hrefMatch[1];
    } else {
      const srcMatch = url.match(/src\s*=\s*["']([^"']+)["']/i);
      if (srcMatch && !srcMatch[1].match(/\.(jpg|jpeg|png|webp|gif)$/i)) {
        url = srcMatch[1];
      }
    }
  }

  // 0. Direct HLS (.m3u8) or Direct MP4 / WebM / OGG stream
  const isDirectHls = url.match(/\.m3u8(?:\?.*)?$/i);
  const isDirectVideoFile = url.match(/\.(mp4|webm|ogg|mkv|mov)(?:\?.*)?$/i);
  if (isDirectHls || isDirectVideoFile) {
    try {
      const parsedUrl = new URL(url.startsWith('http') ? url : `https://${url}`);
      return {
        provider: isDirectHls ? 'hls' : 'direct',
        domain: parsedUrl.hostname,
        id: null,
        rawUrl: url,
        embedUrl: url,
        isDirect: true
      };
    } catch {
      return {
        provider: isDirectHls ? 'hls' : 'direct',
        domain: null,
        id: null,
        rawUrl: url,
        embedUrl: url,
        isDirect: true
      };
    }
  }

  // 1. VOE variants (voe.sx, voecdn, etc.)
  const voeMatch = url.match(/(?:https?:\/\/)?(?:www\.)?(voe\.sx|voecdn\.com|voe-sx\.com|launchreed\.com|caseyimpactstation\.com)\/(?:e\/)?([a-zA-Z0-9]+)/i);
  if (voeMatch && !['cache', 'embed', 'api'].includes(voeMatch[2])) {
    const domain = voeMatch[1];
    const id = voeMatch[2];
    return {
      provider: 'voe',
      domain,
      id,
      rawUrl: url,
      embedUrl: `https://${domain}/${id}`
    };
  }

  // 2. Doodstream / Doobstream / ds2play / dood / playmogo variants
  // e.g. doodstream.com, doobstream.com, dood.re, dood.to, dood.so, dood.la, ds2play.com, d0000d.com, playmogo.com
  const doodMatch = url.match(/(?:https?:\/\/)?(?:www\.)?([a-zA-Z0-9.-]*(?:dood|doob|ds2play|d0000d|d000d|playmogo|mogo)[a-zA-Z0-9.-]*)\/(?:d|e)\/([a-zA-Z0-9]+)/i);
  if (doodMatch) {
    const domain = doodMatch[1];
    const id = doodMatch[2];
    return {
      provider: 'doodstream',
      domain,
      id,
      rawUrl: url,
      embedUrl: `https://${domain}/e/${id}`
    };
  }

  // 3. Filemoon / StreamHG variants (filemoon.sx, filemoon.to, fmoonembed.com, hgcloud.to, streamhg.com, vibuxer.com, etc.)
  const fmMatch = url.match(/(?:https?:\/\/)?(?:www\.)?([a-zA-Z0-9.-]*(?:filemoon|fmoonembed|fmoon|hgcloud|vibuxer|streamhg|hgstream|huntrexus)[a-zA-Z0-9.-]*)\/(?:(?:d|e|v|download)\/)?([a-zA-Z0-9_-]+)/i);
  if (fmMatch) {
    let domain = fmMatch[1];
    const id = fmMatch[2];
    // StreamHG blocks /e/ embeds on streamhg.com and huntrexus.com with 403 Forbidden.
    // The active, working player embed domain for StreamHG is hgcloud.to.
    if (domain.includes('streamhg') || domain.includes('huntrexus') || domain.includes('hgstream')) {
      domain = 'hgcloud.to';
    }
    return {
      provider: 'filemoon',
      domain,
      id,
      rawUrl: url,
      embedUrl: `https://${domain}/e/${id}`
    };
  }

  // 4. Streamtape
  const stMatch = url.match(/(?:https?:\/\/)?(?:www\.)?([a-zA-Z0-9.-]*streamtape[a-zA-Z0-9.-]*)\/(?:v|e)\/([a-zA-Z0-9]+)/i);
  if (stMatch) {
    const domain = stMatch[1];
    const id = stMatch[2];
    return {
      provider: 'streamtape',
      domain,
      id,
      rawUrl: url,
      embedUrl: `https://${domain}/e/${id}`
    };
  }

  // 5. Vidguard / Vguard / VGembed variants
  const vgMatch = url.match(/(?:https?:\/\/)?(?:www\.)?([a-zA-Z0-9.-]*(?:vidguard|vguard|vgembed|vidnest|vidspeed)[a-zA-Z0-9.-]*)\/(?:d|e|v)\/([a-zA-Z0-9_-]+)/i);
  if (vgMatch) {
    const domain = vgMatch[1];
    const id = vgMatch[2];
    return {
      provider: 'vidguard',
      domain,
      id,
      rawUrl: url,
      embedUrl: `https://${domain}/e/${id}`
    };
  }

  // 6. Lulustream variants
  const luluMatch = url.match(/(?:https?:\/\/)?(?:www\.)?([a-zA-Z0-9.-]*(?:lulustream|luluembed)[a-zA-Z0-9.-]*)\/(?:d|e|v)\/([a-zA-Z0-9_-]+)/i);
  if (luluMatch) {
    const domain = luluMatch[1];
    const id = luluMatch[2];
    return {
      provider: 'lulustream',
      domain,
      id,
      rawUrl: url,
      embedUrl: `https://${domain}/e/${id}`
    };
  }

  // 7. Mixdrop variants
  const mdMatch = url.match(/(?:https?:\/\/)?(?:www\.)?([a-zA-Z0-9.-]*(?:mixdrop|mdrop)[a-zA-Z0-9.-]*)\/(?:f|e)\/([a-zA-Z0-9_-]+)/i);
  if (mdMatch) {
    const domain = mdMatch[1];
    const id = mdMatch[2];
    return {
      provider: 'mixdrop',
      domain,
      id,
      rawUrl: url,
      embedUrl: `https://${domain}/e/${id}`
    };
  }

  // 8. Upload18
  const u18Match = url.match(/(?:https?:\/\/)?(?:www\.)?upload18\.net\/(?:play\/index\/|e\/|v\/)([a-zA-Z0-9_-]+)/i);
  if (u18Match) {
    const id = u18Match[1];
    return {
      provider: 'upload18',
      domain: 'upload18.net',
      id,
      rawUrl: url,
      embedUrl: `https://upload18.net/play/index/${id}`
    };
  }

  // 4. Ok.ru
  const okMatch = url.match(/(?:https?:\/\/)?(?:www\.)?ok\.ru\/(?:video|videoembed)\/(\d+)/i);
  if (okMatch) {
    const id = okMatch[1];
    return {
      provider: 'okru',
      domain: 'ok.ru',
      id,
      rawUrl: url,
      embedUrl: `https://ok.ru/videoembed/${id}`
    };
  }

  // 5. YouTube
  const ytMatch = url.match(/(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]+)/i);
  if (ytMatch) {
    const id = ytMatch[1];
    return {
      provider: 'youtube',
      domain: 'youtube.com',
      id,
      rawUrl: url,
      embedUrl: `https://www.youtube.com/embed/${id}`
    };
  }

  // Fallback / Unknown
  return {
    provider: 'unknown',
    domain: null,
    id: null,
    rawUrl: url,
    embedUrl: url
  };
}

/**
 * Convert any video URL to an embeddable iframe URL (`/e/` format etc.)
 */
export function toEmbedUrl(url) {
  if (!url) return '';
  const parsed = parseVideoUrl(url);
  return parsed.embedUrl || url;
}

/**
 * Get alternate embed URL (Server 1: Primary e.g. hgcloud.to, Server 2: Backup e.g. vibuxer.com)
 */
export function getAlternateEmbedUrl(url, server = 'server1') {
  if (!url) return '';
  const parsed = parseVideoUrl(url);

  if (parsed.provider === 'filemoon' && parsed.id) {
    if (server === 'server2') {
      return `https://vibuxer.com/e/${parsed.id}`;
    }
    // Default Server 1 (HGCloud): Always use hgcloud.to as primary embed server
    // (streamhg.com and huntrexus.com reject embeds with 403 Forbidden)
    return `https://hgcloud.to/e/${parsed.id}`;
  }

  return parsed.embedUrl || url;
}

/**
 * Get video thumbnail URL from video URL where possible.
 */
export function getVideoThumbnail(url) {
  if (!url) return null;
  const parsed = parseVideoUrl(url);
  
  if (parsed.provider === 'voe' && parsed.id) {
    return `https://voe.sx/cache/${parsed.id}_storyboard_L1.jpg`;
  }
  
  if (parsed.provider === 'youtube' && parsed.id) {
    return `https://img.youtube.com/vi/${parsed.id}/hqdefault.jpg`;
  }

  if (parsed.provider === 'filemoon' && parsed.id) {
    // StreamHG (hgcloud.to) stores thumbnails on huntrexus.com using the same ID
    return `https://huntrexus.com/${parsed.id}.jpg`;
  }

  return null;
}

/**
 * Check if a URL or input string is a direct video link (.m3u8, .mp4, etc.)
 */
export function isDirectVideo(input) {
  if (!input || typeof input !== 'string') return false;
  const trimmed = input.trim();
  if (trimmed.startsWith('<iframe')) return false;
  return /\.m3u8|\.mp4|\.webm|\.ogg|\.mkv/i.test(trimmed);
}

/**
 * Get display provider name
 */
export function getVideoProviderName(url) {
  const parsed = parseVideoUrl(url);
  switch (parsed.provider) {
    case 'hls': return 'HLS Live/Stream (Tua Siêu Tốc)';
    case 'direct': return 'Link Trực Tiếp (Tua Siêu Tốc)';
    case 'voe': return 'VOE.sx';
    case 'doodstream': return 'Doodstream / Doobstream';
    case 'filemoon':
      if (parsed.domain && (parsed.domain.includes('streamhg') || parsed.domain.includes('hgcloud') || parsed.domain.includes('huntrexus') || parsed.domain.includes('hgstream'))) {
        return 'StreamHG';
      }
      return 'Filemoon';
    case 'streamtape': return 'Streamtape';
    case 'vidguard': return 'Vidguard';
    case 'lulustream': return 'Lulustream';
    case 'mixdrop': return 'Mixdrop';
    case 'okru': return 'OK.ru';
    case 'upload18': return 'Upload18';
    case 'youtube': return 'YouTube';
    default: return 'Link Trực Tiếp / Khác';
  }
}

/**
 * Extract URL and thumbnail from pasted text (supports VOE & Doodstream HTML export code)
 */
export function extractVideoInfoFromPaste(pastedText) {
  if (!pastedText) return { videoUrl: null, thumbnail: null, title: null };

  let videoUrl = null;
  let thumbnail = null;
  let title = null;

  // Support for new format: "Filename.mp4 | https://url | <iframe...>"
  if (pastedText.includes(' | ')) {
    const parts = pastedText.split(' | ');
    if (parts.length >= 2) {
      title = parts[0].trim().replace(/\.(mp4|mkv|avi|webm)$/i, '');
      for (let i = 1; i < parts.length; i++) {
        const urlMatch = parts[i].match(/(https?:\/\/[^\s"'<>]+)/i);
        if (urlMatch) {
          videoUrl = urlMatch[1];
          break;
        }
      }
    }
  }

  // Check VOE HTML + Thumbnail code: <a href="https://voe.sx/ID"><img src="https://voe.sx/cache/ID_storyboard_L1.jpg"/></a>
  const voeHrefMatch = pastedText.match(/href\s*=\s*["']([^"']*(?:voe\.sx|voecdn\.com|caseyimpactstation\.com|launchreed\.com)[^"']*)["']/i);
  const voeImgMatch = pastedText.match(/src\s*=\s*["']([^"']*(?:voe\.sx|voecdn\.com|caseyimpactstation\.com|launchreed\.com)\/cache\/[^"']*)["']/i);
  if (voeHrefMatch && voeImgMatch) {
    return { videoUrl: voeHrefMatch[1], thumbnail: voeImgMatch[1] };
  }

  // Check generic HTML + Thumbnail code: <a href="URL"><img src="THUMB_URL"...>
  const aHrefMatch = pastedText.match(/<a[^>]*href\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*>/i);
  const imgSrcMatch = pastedText.match(/<img[^>]*src\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*>/i);
  if (aHrefMatch && imgSrcMatch) {
    let thumbUrl = imgSrcMatch[1];
    // Upgrade Filemoon/Streamtape low-res thumbnails (_t.jpg) to high-res (.jpg)
    if (thumbUrl.match(/_t\.(jpg|jpeg|png|webp)$/i)) {
      thumbUrl = thumbUrl.replace(/_t\.(jpg|jpeg|png|webp)$/i, '.$1');
    }
    return { videoUrl: aHrefMatch[1], thumbnail: thumbUrl };
  }

  // Check iframe src inside pasted text
  if (!videoUrl) {
    const iframeSrcMatch = pastedText.match(/<iframe[^>]*src\s*=\s*["'](https?:\/\/[^"']+)["']/i);
    if (iframeSrcMatch) {
      videoUrl = iframeSrcMatch[1];
    } else if (pastedText.trim().match(/^https?:\/\/[^\s]+$/i)) {
      videoUrl = pastedText.trim();
    } else {
      // Check if it has a simple src="..." as a fallback if not iframe
      const srcMatch = pastedText.match(/src\s*=\s*["'](https?:\/\/[^"']+)["']/i);
      if (srcMatch && !srcMatch[1].match(/\.(jpg|jpeg|png|webp|gif)$/i)) {
        videoUrl = srcMatch[1];
      } else {
        const anyLinkMatch = pastedText.match(/(https?:\/\/[^\s"'<>]+)/i);
        if (anyLinkMatch) {
          videoUrl = anyLinkMatch[1];
        }
      }
    }
  }

  // Try extracting image if present
  if (!thumbnail && videoUrl) {
    const anyImgMatch = pastedText.match(/src\s*=\s*["'](https?:\/\/[^"']+(?:\.jpg|\.jpeg|\.png|\.webp)[^"']*)["']/i);
    if (anyImgMatch) {
      thumbnail = anyImgMatch[1];
    } else {
      thumbnail = getVideoThumbnail(videoUrl);
    }
  }

  return { videoUrl, thumbnail, title };
}

/**
 * Get download page URL from video URL where possible.
 */
export function getDownloadUrl(url) {
  if (!url) return '';
  const parsed = parseVideoUrl(url);
  
  if (parsed.provider === 'filemoon') {
    let dlDomain = parsed.domain || 'streamhg.com';
    if (dlDomain.includes('fmoonembed')) dlDomain = 'filemoon.sx';
    if (dlDomain.includes('huntrexus')) dlDomain = 'streamhg.com';
    return `https://${dlDomain}/d/${parsed.id}`;
  }
  if (parsed.provider === 'streamtape') {
    return `https://${parsed.domain}/v/${parsed.id}`;
  }
  if (parsed.provider === 'doodstream') {
    return `https://${parsed.domain}/d/${parsed.id}`;
  }
  if (parsed.provider === 'vidguard' || parsed.provider === 'lulustream') {
    return `https://${parsed.domain}/d/${parsed.id}`;
  }
  if (parsed.provider === 'mixdrop') {
    return `https://${parsed.domain}/f/${parsed.id}`;
  }
  
  // Fallback: If it's an embed URL, try to guess the download or view page
  let dlUrl = parsed.rawUrl;
  if (typeof dlUrl === 'string' && dlUrl.includes('/e/')) {
    dlUrl = dlUrl.replace('/e/', '/d/');
  }
  return dlUrl;
}

const STREAMHG_HLS_WORKER_URL = 'https://web18p-deloy.takarvn.workers.dev/api/streamhg-hls';
const STREAMHG_HLS_CACHE_TTL_MS = 10 * 60 * 1000;
const streamHgHlsCache = new Map();

/**
 * Extract StreamHG/HGCloud/Vibuxer filecode from a URL or iframe snippet.
 */
export function extractStreamHGCode(url) {
  if (!url || typeof url !== 'string') return '';
  if (!/(?:hgcloud|vibuxer|streamhg|hgstream|huntrexus)/i.test(url)) return '';
  const parsed = parseVideoUrl(url);
  if (parsed.provider === 'filemoon' && parsed.id) {
    return parsed.id;
  }
  return '';
}

/**
 * Resolve clean backup HLS (hls2) stream URL for a StreamHG filecode via Worker.
 */
export async function resolveStreamHGBackupHls(fileCode, forceRefresh = false) {
  const code = String(fileCode || '').trim();
  if (!code) {
    throw new Error('Không tìm thấy mã video StreamHG.');
  }

  const cached = streamHgHlsCache.get(code);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < STREAMHG_HLS_CACHE_TTL_MS) {
    return cached.hlsUrl;
  }

  const res = await fetch(`${STREAMHG_HLS_WORKER_URL}?code=${encodeURIComponent(code)}`);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok || !data?.ok || !data?.hlsUrl) {
    throw new Error(data?.error || `Worker trả về HTTP ${res.status}`);
  }

  streamHgHlsCache.set(code, { hlsUrl: data.hlsUrl, fetchedAt: Date.now() });
  return data.hlsUrl;
}
