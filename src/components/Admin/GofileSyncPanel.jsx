import { useState, useMemo } from 'react';
import { RefreshCw, Link2, Lock, Unlock, Loader2, CheckCircle2, AlertTriangle, PlusCircle } from 'lucide-react';
import {
  listGofileAccountFiles,
  setGofileFolderPublic,
  shortenUrlWithLink4m,
  formatFileSize
} from '../../utils/gameUploadHelper';

const GOFILE_TOKEN_STORAGE_KEY = 'web18p_gofile_api_token';
const LINK4M_TOKEN_STORAGE_KEY = 'web18p_link4m_api_token';

function normalizeGameName(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\.(rar|zip|7z|apk|exe|iso)$/i, '')
    .replace(/\b(vh[-\s]*\d+|v?\d+(?:\.\d+)+|build[\s._-]*\d+|windows|win64|win32|pc|android|18\+|remastered)\b/gi, ' ')
    .replace(/[-_.\s]+/g, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanDisplayTitleFromFilename(filename) {
  return String(filename || '')
    .replace(/\.(rar|zip|7z|apk|exe|iso)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findBestMatchingGame(fileName, games) {
  const fileNorm = normalizeGameName(fileName);
  if (!fileNorm) return null;

  const fileTokens = new Set(fileNorm.split(' ').filter(Boolean));
  let bestGame = null;
  let bestScore = 0;

  for (const game of games) {
    const gameNorm = normalizeGameName(game.title);
    if (!gameNorm) continue;
    if (gameNorm === fileNorm) return game;

    if (fileNorm.includes(gameNorm) || gameNorm.includes(fileNorm)) {
      const score = Math.min(fileNorm.length, gameNorm.length) / Math.max(fileNorm.length, gameNorm.length) + 0.3;
      if (score > bestScore) {
        bestScore = score;
        bestGame = game;
      }
      continue;
    }

    const gameTokens = gameNorm.split(' ').filter(Boolean);
    if (gameTokens.length === 0) continue;
    const overlap = gameTokens.filter(t => fileTokens.has(t)).length;
    const score = overlap / Math.max(gameTokens.length, fileTokens.size);
    if (score >= 0.6 && score > bestScore) {
      bestScore = score;
      bestGame = game;
    }
  }

  return bestGame;
}

function GofileSyncPanel({ games, onUpdateGame, onPrefillNewGame }) {
  const [isScanning, setIsScanning] = useState(false);
  const [isRunningBatch, setIsRunningBatch] = useState(false);
  const [folders, setFolders] = useState([]);
  const [gofileFiles, setGofileFiles] = useState([]);
  const [selectedFileIds, setSelectedFileIds] = useState(new Set());
  const [manualGameMap, setManualGameMap] = useState({});
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [rowResults, setRowResults] = useState({});

  const matchedRows = useMemo(() => {
    return gofileFiles.map((file) => {
      const manualId = manualGameMap[file.id];
      const matchedGame = manualId
        ? games.find((g) => g.id?.toString() === manualId) || null
        : findBestMatchingGame(file.name, games);
      const alreadyShortened = Boolean(matchedGame?.downloadUrl && matchedGame.downloadUrl.includes('link4m'));
      return {
        file,
        matchedGame,
        alreadyShortened
      };
    });
  }, [gofileFiles, games, manualGameMap]);

  const privateFolders = folders.filter((f) => !f.isPublic);

  const handleScanGofile = async () => {
    const gofileToken = localStorage.getItem(GOFILE_TOKEN_STORAGE_KEY) || '';
    if (!gofileToken.trim()) {
      return alert('Vui lòng dán Gofile API Token ở form bên trên trước!');
    }
    setIsScanning(true);
    setErrorMessage('');
    setStatusMessage('Đang quét danh sách file trên Gofile...');
    setRowResults({});

    try {
      const result = await listGofileAccountFiles(gofileToken);
      setFolders(result.folders);
      setGofileFiles(result.files);

      const defaultSelected = new Set();
      for (const file of result.files) {
        const match = findBestMatchingGame(file.name, games);
        if (match && !(match.downloadUrl || '').includes('link4m')) {
          defaultSelected.add(file.id);
        }
      }
      setSelectedFileIds(defaultSelected);
      setStatusMessage(`Tìm thấy ${result.files.length} file trên Gofile (${defaultSelected.size} game khớp chưa dùng Link4M).`);
    } catch (err) {
      setErrorMessage(err.message || 'Không thể quét tài khoản Gofile.');
      setStatusMessage('');
    } finally {
      setIsScanning(false);
    }
  };

  const handleMakeFolderPublic = async (folder) => {
    const gofileToken = localStorage.getItem(GOFILE_TOKEN_STORAGE_KEY) || '';
    if (!gofileToken.trim()) return alert('Thiếu Gofile API Token.');
    try {
      setStatusMessage(`Đang mở Public cho thư mục "${folder.name}"...`);
      await setGofileFolderPublic(gofileToken, folder.id, true);
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? { ...f, isPublic: true } : f)));
      setGofileFiles((prev) => prev.map((file) => (file.folderId === folder.id ? { ...file, folderPublic: true } : file)));
      setStatusMessage(`Đã mở Public cho thư mục "${folder.name}"! Khách và bot giữ file đều có thể tải.`);
    } catch (err) {
      setErrorMessage(err.message);
    }
  };

  const toggleSelectFile = (fileId) => {
    setSelectedFileIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) next.delete(fileId);
      else next.add(fileId);
      return next;
    });
  };

  const handleBatchShortenAndUpdate = async () => {
    const link4mToken = localStorage.getItem(LINK4M_TOKEN_STORAGE_KEY) || '';
    if (!link4mToken.trim()) {
      return alert('Vui lòng dán Link4M API Token ở form bên trên trước!');
    }

    const rowsToProcess = matchedRows.filter((row) => selectedFileIds.has(row.file.id) && row.matchedGame);
    if (rowsToProcess.length === 0) {
      return alert('Chưa có game nào được chọn và khớp để cập nhật!');
    }

    if (privateFolders.length > 0) {
      const proceed = window.confirm(
        `Lưu ý: Thư mục "${privateFolders[0].name}" trên Gofile đang là Riêng tư (Private). Người tải sẽ không tải được nếu chưa bật Public. Bạn vẫn muốn tiếp tục rút gọn & cập nhật chứ?`
      );
      if (!proceed) return;
    }

    setIsRunningBatch(true);
    setErrorMessage('');
    let okCount = 0;
    let failCount = 0;

    for (let i = 0; i < rowsToProcess.length; i += 1) {
      const { file, matchedGame } = rowsToProcess[i];
      setStatusMessage(`Đang xử lý (${i + 1}/${rowsToProcess.length}): ${matchedGame.title}...`);
      try {
        const { shortenedUrl } = await shortenUrlWithLink4m(file.shareUrl, { apiToken: link4mToken });
        await onUpdateGame(matchedGame.id, {
          ...matchedGame,
          downloadUrl: shortenedUrl
        });
        okCount += 1;
        setRowResults((prev) => ({
          ...prev,
          [file.id]: { ok: true, url: shortenedUrl }
        }));
      } catch (err) {
        failCount += 1;
        setRowResults((prev) => ({
          ...prev,
          [file.id]: { ok: false, error: err.message }
        }));
      }
    }

    setIsRunningBatch(false);
    setStatusMessage(`Hoàn tất đồng bộ: ${okCount} thành công, ${failCount} lỗi.`);
  };

  const handlePrefillSingleNewGame = async (file) => {
    const link4mToken = localStorage.getItem(LINK4M_TOKEN_STORAGE_KEY) || '';
    let finalUrl = file.shareUrl;
    if (link4mToken.trim()) {
      try {
        setStatusMessage(`Đang rút gọn Link4M cho "${file.name}"...`);
        const res = await shortenUrlWithLink4m(file.shareUrl, { apiToken: link4mToken });
        finalUrl = res.shortenedUrl;
        setStatusMessage(`Đã rút gọn & nạp "${file.name}" vào Form Thêm Game.`);
      } catch (err) {
        setErrorMessage(`Không rút gọn được ${file.name} (${err.message}), tạm nạp link Gofile gốc.`);
      }
    }
    onPrefillNewGame({
      title: cleanDisplayTitleFromFilename(file.name),
      downloadUrl: finalUrl
    });
  };

  return (
    <div className="card" style={{ border: '1px solid rgba(102, 192, 244, 0.3)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <div>
          <h3 style={{ color: 'var(--color-text-light)', margin: 0, fontSize: '1.05rem' }}>
            Đồng bộ Game có sẵn trên Gofile → Rút gọn Link4M → Đẩy lên Web
          </h3>
          <p style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', margin: '0.3rem 0 0 0' }}>
            Quét các file đã upload sẵn trong tài khoản Gofile của bạn, rút gọn qua Link4M và cập nhật hàng loạt vào web.
          </p>
        </div>
        <button
          type="button"
          onClick={handleScanGofile}
          disabled={isScanning || isRunningBatch}
          className="btn btn-primary"
          style={{ padding: '0.5rem 1rem', fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
        >
          {isScanning ? <Loader2 size={15} className="gs-spinner" /> : <RefreshCw size={15} />}
          {isScanning ? 'Đang quét...' : 'Quét tài khoản Gofile'}
        </button>
      </div>

      {privateFolders.length > 0 && (
        <div style={{ padding: '0.75rem 1rem', borderRadius: '8px', backgroundColor: 'rgba(250, 173, 20, 0.1)', border: '1px solid rgba(250, 173, 20, 0.4)', marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '0.82rem', color: '#ffd666', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Lock size={15} />
            <span>
              Thư mục <strong>{privateFolders.map((f) => f.name).join(', ')}</strong> đang ở chế độ <strong>Riêng tư (Private)</strong> nên khách sẽ không tải được!
            </span>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {privateFolders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => handleMakeFolderPublic(folder)}
                className="btn"
                style={{ padding: '0.35rem 0.8rem', fontSize: '0.78rem', backgroundColor: '#faad14', color: '#111', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
              >
                <Unlock size={13} /> Bật Public cho {folder.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {statusMessage && (
        <div style={{ fontSize: '0.82rem', color: '#66c0f4', marginBottom: '0.8rem' }}>{statusMessage}</div>
      )}
      {errorMessage && (
        <div style={{ fontSize: '0.82rem', color: '#ff7875', marginBottom: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
          <AlertTriangle size={14} /> {errorMessage}
        </div>
      )}

      {matchedRows.length > 0 && (
        <>
          <div style={{ overflowX: 'auto', marginBottom: '1rem' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--color-border)', textAlign: 'left', color: 'var(--color-text-muted)' }}>
                  <th style={{ padding: '0.5rem' }}>Chọn</th>
                  <th style={{ padding: '0.5rem' }}>File trên Gofile</th>
                  <th style={{ padding: '0.5rem' }}>Khớp với Game trên Web</th>
                  <th style={{ padding: '0.5rem' }}>Link hiện tại / Kết quả</th>
                </tr>
              </thead>
              <tbody>
                {matchedRows.map(({ file, matchedGame, alreadyShortened }) => {
                  const res = rowResults[file.id];
                  return (
                    <tr key={file.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{ padding: '0.5rem' }}>
                        {matchedGame ? (
                          <input
                            type="checkbox"
                            checked={selectedFileIds.has(file.id)}
                            onChange={() => toggleSelectFile(file.id)}
                            disabled={isRunningBatch}
                          />
                        ) : (
                          '-'
                        )}
                      </td>
                      <td style={{ padding: '0.5rem' }}>
                        <div style={{ fontWeight: 600, color: 'var(--color-text-light)', display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                          <span>{file.name}</span>
                          {file.isFrozen && (
                            <span style={{ fontSize: '0.68rem', padding: '1px 6px', borderRadius: '4px', backgroundColor: 'rgba(255, 77, 79, 0.18)', color: '#ff7875', border: '1px solid rgba(255, 77, 79, 0.45)', fontWeight: 700 }}>
                              Đang đóng băng (Frozen)
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--color-text-muted)' }}>
                          {formatFileSize(file.size)}
                          {file.createTime > 0 && ` • Tạo: ${new Date(file.createTime * 1000).toLocaleDateString('vi-VN')}`}
                          {` • ${Number(file.downloads || 0).toLocaleString('vi-VN')} lượt tải`}
                          {' • '}
                          <a href={file.shareUrl} target="_blank" rel="noreferrer" style={{ color: '#66c0f4' }}>
                            {file.shareUrl}
                          </a>
                        </div>
                      </td>
                      <td style={{ padding: '0.5rem', minWidth: '220px' }}>
                        <select
                          className="input-field"
                          value={matchedGame?.id?.toString() || ''}
                          onChange={(e) => setManualGameMap((prev) => ({ ...prev, [file.id]: e.target.value }))}
                          disabled={isRunningBatch}
                          style={{ margin: 0, fontSize: '0.78rem', padding: '0.35rem 0.5rem' }}
                        >
                          <option value="">-- Chưa có trên web (Game mới) --</option>
                          {games.map((g) => (
                            <option key={g.id} value={g.id.toString()}>
                              {g.title}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: '0.5rem' }}>
                        {res ? (
                          res.ok ? (
                            <span style={{ color: '#52c41a', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                              <CheckCircle2 size={14} /> {res.url}
                            </span>
                          ) : (
                            <span style={{ color: '#ff7875' }}>{res.error}</span>
                          )
                        ) : matchedGame ? (
                          <span style={{ color: alreadyShortened ? '#52c41a' : 'var(--color-text-muted)', wordBreak: 'break-all' }}>
                            {matchedGame.downloadUrl || '(Trống)'}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handlePrefillSingleNewGame(file)}
                            className="btn"
                            style={{ padding: '0.3rem 0.65rem', fontSize: '0.75rem', background: 'rgba(82, 196, 26, 0.15)', color: '#73d13d', border: '1px solid rgba(82, 196, 26, 0.4)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}
                          >
                            <PlusCircle size={13} /> Rút gọn &amp; Nạp vào Form
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={handleBatchShortenAndUpdate}
              disabled={isRunningBatch || selectedFileIds.size === 0}
              className="btn btn-success"
              style={{ padding: '0.6rem 1.2rem', fontSize: '0.85rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
            >
              {isRunningBatch ? <Loader2 size={15} className="gs-spinner" /> : <Link2 size={15} />}
              {isRunningBatch
                ? 'Đang rút gọn & cập nhật...'
                : `Rút gọn Link4M & Cập nhật ${selectedFileIds.size} game đã chọn`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default GofileSyncPanel;
