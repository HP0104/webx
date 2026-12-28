const SERIES_KEY_PREFIX = 'series_';

function normalizeKey(str = '') {
  return String(str || '')
    .normalize('NFC')
    .replace(/\s*[-–]\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function cleanDisplayBaseTitle(str = '') {
  return String(str || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/[\s\-–:|.]+$/g, '')
    .trim();
}

/**
 * Parse a video title into { groupKey, baseTitle, sortOrder, epLabel } if it looks like an episode/part.
 * Singletons with no sibling episodes stay standalone automatically after grouping.
 */
export function parseVideoSeriesTitle(rawTitle = '') {
  const title = String(rawTitle || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!title) return null;

  // 1. "1.Hậu cung của ta ở Đấu La - Phần ..." / "3.Ta mở hậu cung ở Đấu La - Phần ..."
  const dauLaMatch = title.match(/^(\d+)\s*\.\s*(?:hậu cung của ta ở đấu la|ta mở hậu cung ở đấu la)\s*[-–]\s*(.+)$/i);
  if (dauLaMatch) {
    const epNum = parseInt(dauLaMatch[1], 10);
    return {
      groupKey: normalizeKey('Hậu cung của ta ở Đấu La'),
      baseTitle: 'Hậu cung của ta ở Đấu La',
      sortOrder: epNum,
      epLabel: `Tập ${epNum} - ${dauLaMatch[2].trim()}`
    };
  }

  // 2. Multi-arc "Thiên" series, e.g. "Hỏa Vực Chủ Mẫu Tiêu Huân Nhi NTR Thượng/Trung/Hạ/Chung thiên ... (phần X) ... 01"
  const thienMatch = title.match(/^(.+?)\s+(thượng|trung|hạ|chung)\s+thiên\b(.*)$/i);
  if (thienMatch) {
    const baseTitle = cleanDisplayBaseTitle(thienMatch[1]);
    const stageRaw = thienMatch[2].toLowerCase();
    const tail = thienMatch[3].replace(/\s+/g, ' ').trim();
    const stageMap = { 'thượng': 1000, 'trung': 2000, 'hạ': 3000, 'chung': 4000 };
    let stageScore = stageMap[stageRaw] || 9000;
    if (/nửa sau/i.test(tail)) stageScore += 200;
    else if (/nửa đầu/i.test(tail)) stageScore += 100;

    const epNumMatch = tail.match(/(\d+)\s*$/);
    const epNum = epNumMatch ? parseInt(epNumMatch[1], 10) : 1;

    const partMatch = tail.match(/\(?\s*phần\s*(\d+)\s*\)?/i);
    const halfMatch = tail.match(/\(?\s*(nửa đầu|nửa sau)\s*\)?/i);
    const shortArc = `${thienMatch[2].charAt(0).toUpperCase()}${thienMatch[2].slice(1)} thiên`;
    const partLabel = partMatch ? ` P${partMatch[1]}` : '';
    const halfLabel = halfMatch ? ` (${halfMatch[1].toLowerCase()})` : '';

    return {
      groupKey: normalizeKey(baseTitle),
      baseTitle,
      sortOrder: stageScore + epNum,
      epLabel: `${shortArc}${partLabel}${halfLabel} - Tập ${epNum}`
    };
  }

  // 3. Dual-language title with "phần N | ... N Vietsub", e.g. "Dâng vợ phần 1 | Offering A Wife 1 Vietsub"
  const dualPartMatch = title.match(/^(.+?)\s+phần\s*(\d+)\s*\|\s*(.+?)\s+\2(\s+\S.*)?$/i);
  if (dualPartMatch) {
    const epNum = parseInt(dualPartMatch[2], 10);
    const suffix = dualPartMatch[4] ? dualPartMatch[4].trim() : '';
    const baseTitle = cleanDisplayBaseTitle(`${dualPartMatch[1]} | ${dualPartMatch[3]}${suffix ? ` ${suffix}` : ''}`);
    return {
      groupKey: normalizeKey(baseTitle),
      baseTitle,
      sortOrder: epNum,
      epLabel: `Phần ${epNum}`
    };
  }

  // 4. "(Phần thượng)" / "(Phần hạ) 01"
  const partThuongHaMatch = title.match(/^(.+?)\s*\(\s*phần\s+(thượng|hạ)\s*\)\s*(\d*)\s*$/i);
  if (partThuongHaMatch) {
    const baseTitle = cleanDisplayBaseTitle(partThuongHaMatch[1]);
    const isHa = partThuongHaMatch[2].toLowerCase() === 'hạ';
    const subNum = partThuongHaMatch[3] ? parseInt(partThuongHaMatch[3], 10) : 1;
    return {
      groupKey: normalizeKey(baseTitle),
      baseTitle,
      sortOrder: (isHa ? 100 : 0) + subNum,
      epLabel: isHa ? `Phần hạ ${String(subNum).padStart(2, '0')}` : 'Phần thượng'
    };
  }

  // 5. "Title Mùa 1(1-8)", "Title Mùa 2(1-8)"
  const seasonMatch = title.match(/^(.+?)\s+Mùa\s*(\d+)\s*(.*)$/i);
  if (seasonMatch) {
    const baseTitle = cleanDisplayBaseTitle(seasonMatch[1]);
    const seasonNum = parseInt(seasonMatch[2], 10);
    const extra = seasonMatch[3].trim();
    return {
      groupKey: normalizeKey(baseTitle),
      baseTitle,
      sortOrder: seasonNum,
      epLabel: `Mùa ${seasonNum}${extra ? ` ${extra}` : ''}`
    };
  }

  // 5b. Episode-range compilation: "... 1-10", "... 1-10 1080", "... Tập 11-15", "... 16-20"
  // Singletons with no sibling range/episode remain standalone automatically after grouping.
  const titleNoQuality = title
    .replace(/(?:[\s._-]+(?:1080p?|720p?|2160p?|480p?|360p?|4k|8k|hd|fhd|uhd|hevc|x264|x265|h264|h265))+$/i, '')
    .trim();
  const rangeMatch = titleNoQuality.match(/^(.+?)(?:[\s._-]+(?:tập|tap|phần|phan|part|ep|episode|chương|chuong))?[\s._-]+(\d{1,3})\s*[-–]\s*(\d{1,3})[.\s]*$/i);
  if (rangeMatch && rangeMatch[1].trim().length >= 3) {
    const startNum = parseInt(rangeMatch[2], 10);
    const endNum = parseInt(rangeMatch[3], 10);
    if (startNum >= 1 && startNum < endNum && endNum <= 500) {
      const baseTitle = cleanDisplayBaseTitle(rangeMatch[1]);
      return {
        groupKey: normalizeKey(baseTitle),
        baseTitle,
        sortOrder: startNum + endNum / 10000,
        epLabel: `Tập ${startNum}-${endNum}`
      };
    }
  }

  // 6. Standard explicit marker at end: "... Tập 1", "... Phần 2", "... Chương 3", "... Ep 04"
  const explicitMatch = title.match(/^(.+?)[\s._-]+(?:tập|tap|phần|phan|part|ep|episode|chương|chuong)\s*(\d+)[.\s]*$/i);
  if (explicitMatch && explicitMatch[1].trim().length >= 3) {
    const baseTitle = cleanDisplayBaseTitle(explicitMatch[1]);
    const epNum = parseInt(explicitMatch[2], 10);
    return {
      groupKey: normalizeKey(baseTitle),
      baseTitle,
      sortOrder: epNum,
      epLabel: `Tập ${epNum}`
    };
  }

  // 7. Trailing plain episode number: "... 01", "... 02", "... 1", "... 16"
  const numericMatch = title.match(/^(.+?)\s+(\d{1,3})[.\s]*$/);
  if (numericMatch && numericMatch[1].trim().length >= 3) {
    const baseTitle = cleanDisplayBaseTitle(numericMatch[1]);
    const epNum = parseInt(numericMatch[2], 10);
    if (epNum >= 1 && epNum <= 500) {
      return {
        groupKey: normalizeKey(baseTitle),
        baseTitle,
        sortOrder: epNum,
        epLabel: `Tập ${epNum}`
      };
    }
  }

  return null;
}

function getTimeMs(val) {
  if (!val) return 0;
  const ms = new Date(val).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function parseEpisodeIdTimestampMs(epId) {
  if (!epId) return 0;
  const match = String(epId).match(/(?:^|_)(\d{13})(?:_|$)/);
  if (!match) return 0;
  const ms = Number(match[1]);
  // Plausible epoch ms between 2020-01-01 and 2100-01-01
  return Number.isFinite(ms) && ms >= 1577836800000 && ms <= 4102444800000 ? ms : 0;
}

/**
 * Resolve the publish/update timestamp (ms) of an individual episode.
 * Falls back to epoch-ms encoded in episode ID for legacy episodes before explicit timestamps existed.
 */
export function getEpisodeTimestampMs(ep, fallbackTimeMs = 0) {
  const explicitMs = getTimeMs(ep?.createdAt) || getTimeMs(ep?.updatedAt);
  if (explicitMs > 0) return explicitMs;
  const idMs = parseEpisodeIdTimestampMs(ep?.id || ep?.sourceId);
  if (idMs > 0) return idMs;
  return fallbackTimeMs;
}

/**
 * Resolve the sorting timestamp (ms) for a video or series:
 * only new uploads and newly added episodes bump a video back to Page 1
 * (metadata edits or broken-link repairs updating `updatedAt` alone do not).
 */
export function getVideoBumpTimestampMs(video) {
  if (!video) return 0;
  const createdMs = getTimeMs(video.createdAt);
  const explicitBumpMs = getTimeMs(video.lastEpisodeAt);
  const isSeriesDoc = Boolean(video.isSeries && Array.isArray(video.episodes) && video.episodes.length > 0);
  const latestEpMs = isSeriesDoc
    ? video.episodes.reduce((max, ep) => Math.max(max, getEpisodeTimestampMs(ep)), 0)
    : 0;
  const legacySeriesUpdateMs =
    !explicitBumpMs && isSeriesDoc && video.episodes.length > 1 ? getTimeMs(video.updatedAt) : 0;

  return Math.max(explicitBumpMs, latestEpMs, legacySeriesUpdateMs, createdMs);
}

function pickBestThumbnail(items) {
  for (const item of items) {
    const thumb = item?.thumbnail;
    if (
      thumb &&
      typeof thumb === 'string' &&
      !thumb.trim().toLowerCase().endsWith('.svg') &&
      !/huntrexus\.com/i.test(thumb)
    ) {
      return thumb;
    }
  }
  for (const item of items) {
    const thumb = item?.thumbnail;
    if (thumb && typeof thumb === 'string' && !thumb.trim().toLowerCase().endsWith('.svg')) {
      return thumb;
    }
  }
  return items[0]?.thumbnail || '';
}

/**
 * Group standalone multi-episode video docs into unified series objects while preserving native series.
 */
export function groupVideosIntoSeries(rawVideos = []) {
  if (!Array.isArray(rawVideos) || rawVideos.length === 0) return [];

  const nativeSeries = [];
  const candidates = [];

  for (const v of rawVideos) {
    if (!v) continue;
    if (v.isSeries && Array.isArray(v.episodes) && v.episodes.length > 0) {
      nativeSeries.push(v);
    } else {
      candidates.push(v);
    }
  }

  const parsedEntries = candidates.map((v) => ({
    video: v,
    parsed: parseVideoSeriesTitle(v.title)
  }));

  // Index existing groupKeys so bare episode-1 titles without trailing "01" (e.g. "Title" + "Title 02") also merge
  const candidateKeys = new Set(
    parsedEntries.map((e) => e.parsed?.groupKey).filter(Boolean)
  );

  const buckets = new Map();
  const standalones = [];

  for (const entry of parsedEntries) {
    const { video, parsed } = entry;
    if (parsed) {
      if (!buckets.has(parsed.groupKey)) buckets.set(parsed.groupKey, []);
      buckets.get(parsed.groupKey).push(entry);
      continue;
    }

    const bareKey = normalizeKey(cleanDisplayBaseTitle(video.title));
    if (bareKey && candidateKeys.has(bareKey)) {
      if (!buckets.has(bareKey)) buckets.set(bareKey, []);
      buckets.get(bareKey).push({
        video,
        parsed: {
          groupKey: bareKey,
          baseTitle: cleanDisplayBaseTitle(video.title),
          sortOrder: 1,
          epLabel: 'Tập 1'
        }
      });
    } else {
      standalones.push(video);
    }
  }

  const mergedSeries = [];

  for (const entries of buckets.values()) {
    if (entries.length < 2) {
      standalones.push(entries[0].video);
      continue;
    }

    // Sort episodes in chronological / episode order
    const sorted = [...entries].sort((a, b) => {
      if (a.parsed.sortOrder !== b.parsed.sortOrder) {
        return a.parsed.sortOrder - b.parsed.sortOrder;
      }
      return getTimeMs(a.video.createdAt) - getTimeMs(b.video.createdAt);
    });

    const first = sorted[0].video;
    const latestTimestamp = sorted.reduce((max, e) => {
      const ts = getVideoBumpTimestampMs(e.video);
      return ts > max ? ts : max;
    }, 0);
    const latestUpdateTimestamp = sorted.reduce((max, e) => {
      const ts = Math.max(getTimeMs(e.video.updatedAt), getTimeMs(e.video.createdAt));
      return ts > max ? ts : max;
    }, 0);
    const latestIso = latestTimestamp ? new Date(latestTimestamp).toISOString() : first.createdAt;
    const totalViews = sorted.reduce((sum, e) => sum + (Number(e.video.views) || 0), 0);
    const bestThumb = pickBestThumbnail(sorted.map((e) => e.video));
    const description =
      sorted.map((e) => e.video.description).find((d) => d && d.trim()) || '';

    const episodes = sorted.map((e, idx) => ({
      id: e.video.id?.toString() || `ep-${idx + 1}`,
      sourceId: e.video.id?.toString() || '',
      episodeNumber: idx + 1,
      title: e.parsed.epLabel || `Tập ${idx + 1}`,
      originalTitle: e.video.title || '',
      videoUrl: e.video.videoUrl || e.video.streamtapeUrl || '',
      thumbnail: e.video.thumbnail || bestThumb,
      createdAt: e.video.createdAt || '',
      updatedAt: e.video.updatedAt || e.video.createdAt || ''
    }));

    const sourceVideoIds = sorted
      .map((e) => e.video.id?.toString())
      .filter(Boolean);

    mergedSeries.push({
      ...first,
      id: first.id?.toString(),
      title: sorted[0].parsed.baseTitle,
      thumbnail: bestThumb,
      description,
      views: totalViews,
      createdAt: latestIso,
      lastEpisodeAt: latestIso,
      updatedAt: latestUpdateTimestamp ? new Date(latestUpdateTimestamp).toISOString() : first.updatedAt,
      isSeries: true,
      isAutoGrouped: true,
      seriesGroupKey: `${SERIES_KEY_PREFIX}${sorted[0].parsed.groupKey}`,
      sourceVideoIds,
      episodes,
      totalEpisodes: episodes.length
    });
  }

  return [...nativeSeries, ...mergedSeries, ...standalones];
}

/**
 * Find the video (or auto-grouped series containing it) matching a route videoId,
 * plus the 0-based episode index if videoId pointed to a non-first episode.
 */
export function resolveGroupedVideoById(rawVideos = [], videoId) {
  if (!videoId || !Array.isArray(rawVideos)) {
    return { video: null, matchedEpisodeIndex: 0 };
  }
  const targetId = videoId.toString();
  const grouped = groupVideosIntoSeries(rawVideos);

  const directMatch = grouped.find((v) => v.id?.toString() === targetId);
  if (directMatch) {
    return { video: directMatch, matchedEpisodeIndex: 0 };
  }

  for (const item of grouped) {
    if (Array.isArray(item.episodes) && item.episodes.length > 0) {
      const epIdx = item.episodes.findIndex(
        (ep) => ep.sourceId?.toString() === targetId || ep.id?.toString() === targetId
      );
      if (epIdx !== -1) {
        return { video: item, matchedEpisodeIndex: epIdx };
      }
    }
  }

  return { video: null, matchedEpisodeIndex: 0 };
}
