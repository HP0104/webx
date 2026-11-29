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

  let lastError = null;
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint.url, {
        method: endpoint.method,
        headers: endpoint.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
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
