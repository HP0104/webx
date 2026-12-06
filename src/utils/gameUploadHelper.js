import { getStaffAuthHeaders } from './workerAuth';

const WORKER_SHORTEN_URL = 'https://web18p-deloy.takarvn.workers.dev/api/shorten-link4m';
const GOFILE_UPLOAD_URL = 'https://upload.gofile.io/uploadfile';

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

/**
 * Upload a file directly from the browser to Gofile using XHR so progress can be tracked.
 */
export function uploadFileToGofile(file, { token = '', folderId = '', onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('Vui lòng chọn file cần tải lên Gofile.'));
      return;
    }

    const xhr = new XMLHttpRequest();
    const startedAt = Date.now();
    let settled = false;

    const cleanup = () => {
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const fail = (message) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };

    const onAbort = () => {
      xhr.abort();
      fail('Đã hủy quá trình tải file lên Gofile.');
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort);
    }

    // Field order matters on Gofile: metadata first, file payload last.
    const formData = new FormData();
    if (token.trim()) {
      formData.append('token', token.trim());
    }
    if (folderId.trim()) {
      formData.append('folderId', folderId.trim());
    }
    if (file.lastModified > 0) {
      formData.append('modTime', String(Math.floor(file.lastModified / 1000)));
    }
    formData.append('file', file, file.name);

    xhr.upload.addEventListener('progress', (event) => {
      if (!event.lengthComputable || typeof onProgress !== 'function') return;
      const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
      const speedBps = event.loaded / elapsedSec;
      const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
      onProgress({
        loaded: event.loaded,
        total: event.total,
        percent,
        speedBps,
        phase: event.loaded >= event.total ? 'processing' : 'uploading'
      });
    });

    xhr.addEventListener('load', () => {
      if (settled) return;
      let parsed = null;
      try {
        parsed = JSON.parse(xhr.responseText);
      } catch {
        /* response was not valid JSON */
      }

      if (xhr.status >= 200 && xhr.status < 300 && parsed?.status === 'ok' && parsed?.data) {
        const data = parsed.data;
        const folderCode = data.parentFolderCode || data.code || data.parentFolder || '';
        const downloadPage = data.downloadPage || (folderCode ? `https://gofile.io/d/${folderCode}` : '');
        if (!downloadPage) {
          fail('Gofile không trả về link tải (downloadPage).');
          return;
        }
        settled = true;
        cleanup();
        resolve({
          downloadPage,
          fileId: data.id || '',
          fileName: data.name || file.name,
          parentFolder: data.parentFolder || '',
          parentFolderCode: folderCode,
          guestToken: data.guestToken || '',
          md5: data.md5 || ''
        });
        return;
      }

      const apiMessage =
        (typeof parsed?.data === 'string' && parsed.data) ||
        parsed?.data?.message ||
        parsed?.status ||
        `HTTP ${xhr.status}`;
      fail(`Lỗi upload Gofile: ${apiMessage}`);
    });

    xhr.addEventListener('error', () => fail('Lỗi kết nối mạng khi tải file lên Gofile.'));
    xhr.addEventListener('abort', () => fail('Đã hủy quá trình tải file lên Gofile.'));

    xhr.open('POST', GOFILE_UPLOAD_URL, true);
    xhr.send(formData);
  });
}

/**
 * Best-effort rename of a Gofile folder (requires account token).
 */
export async function renameGofileFolder(gofileToken, folderId, folderName) {
  const token = String(gofileToken || '').trim();
  const cleanId = String(folderId || '').trim();
  const cleanName = String(folderName || '').trim();
  if (!token || !cleanId || !cleanName) return false;
  try {
    const res = await fetch(`https://api.gofile.io/contents/${encodeURIComponent(cleanId)}/update`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        attribute: 'name',
        attributeValue: cleanName.slice(0, 120)
      })
    });
    const json = await res.json().catch(() => null);
    return Boolean(res.ok && json?.status === 'ok');
  } catch {
    return false;
  }
}

/**
 * Upload 1 or more game build files (e.g. PC and Android) into a single shared Gofile folder.
 */
export async function uploadGameBuildsToGofile(
  entries,
  { token = '', folderId = '', guestToken = '', folderName = '', onProgress, signal } = {}
) {
  const queue = (Array.isArray(entries) ? entries : []).filter((item) => item && item.file);
  if (queue.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 1 file (bản PC hoặc bản Android) để tải lên Gofile.');
  }

  const totalBytes = queue.reduce((sum, item) => sum + (Number(item.file.size) || 0), 0);
  let completedBytes = 0;
  let activeFolderId = String(folderId || '').trim();
  let activeToken = String(token || '').trim() || String(guestToken || '').trim();
  let sharedDownloadPage = '';
  let sharedFolderCode = '';
  const uploadedFiles = [];

  for (let i = 0; i < queue.length; i += 1) {
    const { platform, file } = queue[i];
    if (i > 0 && !activeFolderId) {
      throw new Error('Gofile không trả về folderId sau file đầu tiên nên không thể gộp chung thư mục.');
    }

    const result = await uploadFileToGofile(file, {
      token: activeToken,
      folderId: activeFolderId,
      signal,
      onProgress: ({ loaded, total, speedBps, phase }) => {
        if (typeof onProgress !== 'function') return;
        const overallLoaded = completedBytes + loaded;
        const overallPercent = totalBytes > 0 ? Math.min(100, Math.round((overallLoaded / totalBytes) * 100)) : 0;
        onProgress({
          loaded: overallLoaded,
          total: totalBytes || total,
          percent: overallPercent,
          fileLoaded: loaded,
          fileTotal: total,
          speedBps,
          phase,
          currentIndex: i + 1,
          totalFiles: queue.length,
          currentPlatform: platform,
          currentFileName: file.name
        });
      }
    });

    completedBytes += Number(file.size) || 0;
    if (!activeFolderId) {
      activeFolderId = result.parentFolder || '';
    }
    if (!activeToken && result.guestToken) {
      activeToken = result.guestToken;
    }
    if (!sharedDownloadPage) {
      sharedDownloadPage = result.downloadPage;
    }
    if (!sharedFolderCode) {
      sharedFolderCode = result.parentFolderCode || '';
    }

    uploadedFiles.push({
      platform,
      ...result
    });
  }

  if (String(token || '').trim() && activeFolderId && String(folderName || '').trim() && !String(folderId || '').trim()) {
    await renameGofileFolder(token, activeFolderId, folderName);
  }

  return {
    downloadPage: sharedDownloadPage,
    parentFolder: activeFolderId,
    parentFolderCode: sharedFolderCode,
    guestToken: activeToken,
    uploadedFiles
  };
}

/**
 * Shorten a URL via Link4M API using local dev proxy (localhost) or Cloudflare Worker proxy.
 */
export async function shortenUrlWithLink4m(targetUrl, { apiToken = '' } = {}) {
  const cleanUrl = String(targetUrl || '').trim();
  const cleanToken = String(apiToken || '').trim();

  if (!/^https?:\/\/.+/i.test(cleanUrl)) {
    throw new Error('Link cần rút gọn phải bắt đầu bằng http:// hoặc https://');
  }
  if (!cleanToken) {
    throw new Error('Vui lòng nhập Link4M API Token.');
  }

  const isLocalhost =
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1'].includes(window.location.hostname);

  const endpoints = isLocalhost
    ? [
        {
          url: `/api/shorten-link4m?api=${encodeURIComponent(cleanToken)}&url=${encodeURIComponent(cleanUrl)}`,
          method: 'GET'
        },
        {
          url: WORKER_SHORTEN_URL,
          method: 'POST',
          body: JSON.stringify({ url: cleanUrl, apiToken: cleanToken })
        }
      ]
    : [
        {
          url: WORKER_SHORTEN_URL,
          method: 'POST',
          body: JSON.stringify({ url: cleanUrl, apiToken: cleanToken })
        }
      ];

  const authHeaders = await getStaffAuthHeaders();
  let lastError = null;
  for (const endpoint of endpoints) {
    try {
      const headers = endpoint.method === 'POST'
        ? { 'Content-Type': 'application/json', ...authHeaders }
        : authHeaders;
      const res = await fetch(endpoint.url, {
        method: endpoint.method,
        headers: Object.keys(headers).length ? headers : undefined,
        body: endpoint.body
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.status === 'success' && data?.shortenedUrl) {
        return {
          shortenedUrl: data.shortenedUrl.replace(/\\\//g, '/'),
          originalUrl: cleanUrl
        };
      }
      const msg = data?.message || data?.error || `HTTP ${res.status}`;
      lastError = new Error(
        res.status === 404
          ? 'Cloudflare Worker chưa có route /api/shorten-link4m (cần cập nhật file cloudflare_worker.js lên Worker web18p-deloy).'
          : `Link4M lỗi: ${msg}`
      );
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error('Không thể kết nối máy chủ rút gọn Link4M.');
}

let wtLoaderPromise = null;

function ensureGofileWtGenerator() {
  if (typeof globalThis.generateWT === 'function') {
    return Promise.resolve(globalThis.generateWT);
  }
  if (wtLoaderPromise) return wtLoaderPromise;

  wtLoaderPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://gofile.io/js/wt.obf.js';
    script.async = true;
    script.onload = () => {
      if (typeof globalThis.generateWT === 'function') {
        resolve(globalThis.generateWT);
      } else {
        wtLoaderPromise = null;
        reject(new Error('Không khởi tạo được bộ tạo X-Website-Token của Gofile.'));
      }
    };
    script.onerror = () => {
      wtLoaderPromise = null;
      reject(new Error('Không tải được script xác thực từ gofile.io.'));
    };
    document.head.appendChild(script);
  });

  return wtLoaderPromise;
}

/**
 * Scan folders and files in the owner's Gofile account.
 */
export async function listGofileAccountFiles(gofileToken) {
  const token = String(gofileToken || '').trim();
  if (!token) {
    throw new Error('Vui lòng nhập Gofile API Token.');
  }

  const generateWT = await ensureGofileWtGenerator();

  const rootCacheKey = `web18p_gofile_root_${token.slice(0, 8)}`;
  let rootFolderId = localStorage.getItem(rootCacheKey) || '';

  if (!rootFolderId) {
    const accRes = await fetch('https://api.gofile.io/accounts/website', {
      headers: { Authorization: `Bearer ${token}` }
    });
    const accJson = await accRes.json().catch(() => null);
    if (!accRes.ok || accJson?.status !== 'ok' || !accJson?.data?.rootFolder) {
      const apiStatus = accJson?.status || accRes.status;
      if (apiStatus === 'error-rateLimit' || accRes.status === 429) {
        throw new Error('Gofile đang tạm giới hạn tần suất từ IP hiện tại (error-rateLimit). Hãy đợi 5–15 phút hoặc đổi IP/4G rồi bấm Quét lại.');
      }
      throw new Error(`Không lấy được thông tin tài khoản Gofile (${apiStatus}).`);
    }
    rootFolderId = accJson.data.rootFolder;
    localStorage.setItem(rootCacheKey, rootFolderId);
  }
  const folders = [];
  const files = [];
  const visited = new Set();

  const walk = async (folderId, folderLabel = '') => {
    if (!folderId || visited.has(folderId)) return;
    visited.add(folderId);

    let page = 1;
    let hasMore = true;
    while (hasMore) {
      const wt = await Promise.resolve(generateWT(token));
      const query = new URLSearchParams({
        page: String(page),
        pageSize: '100',
        sortField: 'createTime',
        sortDirection: '-1'
      });
      const res = await fetch(`https://api.gofile.io/contents/${encodeURIComponent(folderId)}?${query}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Website-Token': wt,
          'X-BL': navigator.language || ''
        }
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.status !== 'ok' || !json?.data) {
        const apiStatus = json?.status || res.status;
        if (apiStatus === 'error-rateLimit' || res.status === 429) {
          throw new Error('Gofile đang tạm giới hạn tần suất từ IP hiện tại (error-rateLimit). Hãy đợi 5–15 phút hoặc đổi IP/4G rồi bấm Quét lại.');
        }
        throw new Error(`Lỗi đọc thư mục Gofile (${apiStatus}).`);
      }

      const data = json.data;
      const currentName = folderLabel || (data.name && data.name !== 'root' ? data.name : 'root');
      if (page === 1 && !data.isRoot && data.name !== 'root') {
        folders.push({
          id: data.id || folderId,
          code: data.code || '',
          name: currentName,
          isPublic: data.public !== false
        });
      }

      const children = Object.values(data.children || {});
      for (const item of children) {
        if (item.type === 'folder') {
          const nextName = folderLabel ? `${folderLabel}/${item.name}` : item.name;
          await walk(item.id, nextName);
        } else if (item.type === 'file') {
          const shareCode = item.code || data.code || folderId;
          files.push({
            id: item.id,
            code: shareCode,
            name: item.name || item.id,
            size: Number(item.size) || 0,
            createTime: Number(item.createTime) || 0,
            modTime: Number(item.modTime) || 0,
            downloads: Number(item.downloadCount ?? item.downloads) || 0,
            isFrozen: Boolean(item.isFrozen),
            folderId: data.id || folderId,
            folderName: currentName,
            folderPublic: data.public !== false,
            shareUrl: `https://gofile.io/d/${shareCode}`
          });
        }
      }

      hasMore = Boolean(json.metadata?.hasNextPage);
      page += 1;
    }
  };

  await walk(rootFolderId, '');
  return { rootFolderId, folders, files };
}

/**
 * Toggle Gofile folder public access so visitors & guest keeper bot can download files inside.
 */
export async function setGofileFolderPublic(gofileToken, folderId, isPublic = true) {
  const token = String(gofileToken || '').trim();
  if (!token) throw new Error('Thiếu Gofile API Token.');
  const res = await fetch(`https://api.gofile.io/contents/${encodeURIComponent(folderId)}/update`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      attribute: 'public',
      attributeValue: Boolean(isPublic)
    })
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.status !== 'ok') {
    throw new Error(`Không đổi được trạng thái Public (${json?.status || res.status}).`);
  }
  return true;
}
