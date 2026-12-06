import { useState, useEffect, useRef } from 'react';
import { Plus, Upload, X, Link2, CloudUpload, Loader2, Monitor, Smartphone } from 'lucide-react';
import { searchSteamThenTranslateGameInfo } from '../../utils/steamInfoHelper';
import { uploadGameBuildsToGofile, shortenUrlWithLink4m, formatFileSize } from '../../utils/gameUploadHelper';

const GOFILE_TOKEN_STORAGE_KEY = 'web18p_gofile_api_token';
const LINK4M_TOKEN_STORAGE_KEY = 'web18p_link4m_api_token';

function GameForm({
  newGame,
  setNewGame,
  editingGameId,
  geminiApiKey,
  setGeminiApiKey,
  onSaveGame,
  onCancelEdit
}) {
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [aiSearchStatus, setAiSearchStatus] = useState(null);
  const [currentUpdateVersion, setCurrentUpdateVersion] = useState('');
  const [currentUpdateLog, setCurrentUpdateLog] = useState('');
  const [manualScreenshotUrl, setManualScreenshotUrl] = useState('');

  // Gofile + Link4M state
  const [gofileToken, setGofileToken] = useState(() => localStorage.getItem(GOFILE_TOKEN_STORAGE_KEY) || '');
  const [link4mToken, setLink4mToken] = useState(() => localStorage.getItem(LINK4M_TOKEN_STORAGE_KEY) || '');
  const [selectedPcFile, setSelectedPcFile] = useState(null);
  const [selectedAndroidFile, setSelectedAndroidFile] = useState(null);
  const [autoShortenLink4m, setAutoShortenLink4m] = useState(true);
  const [autoPublishAfterUpload, setAutoPublishAfterUpload] = useState(true);
  const [uploadState, setUploadState] = useState({
    status: 'idle', // idle | uploading | shortening | publishing | done | error
    percent: 0,
    loaded: 0,
    total: 0,
    speedBps: 0,
    message: '',
    gofileUrl: ''
  });
  const uploadAbortRef = useRef(null);
  const sharedGofileFolderRef = useRef({ folderId: '', guestToken: '', downloadPage: '' });
  const pcFileInputRef = useRef(null);
  const androidFileInputRef = useRef(null);

  useEffect(() => {
    if (gofileToken.trim()) localStorage.setItem(GOFILE_TOKEN_STORAGE_KEY, gofileToken.trim());
    else localStorage.removeItem(GOFILE_TOKEN_STORAGE_KEY);
  }, [gofileToken]);

  useEffect(() => {
    if (link4mToken.trim()) localStorage.setItem(LINK4M_TOKEN_STORAGE_KEY, link4mToken.trim());
    else localStorage.removeItem(LINK4M_TOKEN_STORAGE_KEY);
  }, [link4mToken]);

  // Clear fields when editingGameId changes (like starting/canceling edit)
  const [prevEditingId, setPrevEditingId] = useState(editingGameId);
  if (prevEditingId !== editingGameId) {
    setPrevEditingId(editingGameId);
    setCurrentUpdateVersion('');
    setCurrentUpdateLog('');
    setSelectedPcFile(null);
    setSelectedAndroidFile(null);
    sharedGofileFolderRef.current = { folderId: '', guestToken: '', downloadPage: '' };
    setUploadState({ status: 'idle', percent: 0, loaded: 0, total: 0, speedBps: 0, message: '', gofileUrl: '' });
  }

  const handleSearchAI = async () => {
    const gameName = searchQuery.trim();
    if (!gameName) return alert('Vui lòng nhập Tên Game hoặc dán Link URL để tìm kiếm!');
    if (!geminiApiKey.trim()) return alert('Vui lòng nhập Gemini API Key để tìm kiếm!');
    
    const hasCustomUrl = /https?:\/\//i.test(gameName) && !/store\.steampowered\.com|steamcommunity\.com|\.itch\.io/i.test(gameName);
    setIsSearching(true);
    setAiSearchStatus({
      type: 'info',
      text: hasCustomUrl
        ? 'Đang đọc nội dung trang web, dịch tiếng Việt và dùng Gemini tìm kiếm bổ sung...'
        : 'Đang tra cứu dữ liệu từ Steam, itch.io và Gemini Google Search...'
    });
    try {
      const webData = await searchSteamThenTranslateGameInfo(geminiApiKey.trim(), gameName);

      setNewGame(prev => ({
        ...prev,
        title: webData.title || (/^https?:\/\//i.test(gameName) ? prev.title : gameName),
        price: webData.price || 0,
        image: webData.image || prev.image || '',
        tags: Array.isArray(webData.tags) ? webData.tags.join(', ') : '',
        description: webData.description || '',
        developer: webData.developer || '',
        releaseDate: webData.releaseDate || '',
        systemRequirements: webData.systemRequirements || '',
        androidSupport: webData.androidSupport || '',
        androidGuide: webData.androidGuide || '',
        screenshots: Array.isArray(webData.screenshots) && webData.screenshots.length ? webData.screenshots : prev.screenshots,
        rating: webData.rating || 5.0,
        downloads: webData.downloads || Math.floor(Math.random() * 500) + 15,
        isNew: true,
        isPopular: true,
        isTopRated: true,
        is18Vn: webData.is18Plus,
        is18Uncensored: webData.is18Plus,
        is18Pc: webData.is18Pc !== undefined ? webData.is18Pc : true,
        is18Android: Boolean(webData.is18Android)
      }));

      const androidBadge =
        webData.androidSupport === 'native'
          ? 'Android: Có bản chơi trực tiếp'
          : webData.androidSupport === 'emulator'
            ? 'Android: Chơi qua giả lập'
            : 'Android: Chỉ PC / Khó chạy';
      const imageCount = (webData.image ? 1 : 0) + (Array.isArray(webData.screenshots) ? webData.screenshots.length : 0);
      setAiSearchStatus({
        type: webData.aiWarning ? 'warn' : 'success',
        text: `Nguồn: ${webData.sourceLabel || 'Gemini AI'} • Ảnh: ${imageCount} • ${androidBadge}${webData.aiWarning ? ` • Lưu ý: ${webData.aiWarning}` : ''}`
      });
    } catch (error) {
      setAiSearchStatus({ type: 'error', text: `Lỗi Gemini: ${error.message}` });
      alert('Lỗi Gemini: ' + error.message);
    } finally {
      setIsSearching(false);
    }
  };

  const handleScreenshotFilesUpload = (e) => {
    const files = Array.from(e.target.files);
    files.forEach(file => {
      if (file.size > 5 * 1024 * 1024) {
        alert("Kích thước file ảnh không được vượt quá 5MB!");
        return;
      }
      const img = new window.Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        let { width, height } = img;
        const maxW = 1024;
        const maxH = 640;
        if (width > maxW || height > maxH) {
          if (width / maxW > height / maxH) {
            height = Math.round((height * maxW) / width);
            width = maxW;
          } else {
            width = Math.round((width * maxH) / height);
            height = maxH;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const compressedDataUrl = canvas.toDataURL('image/webp', 0.78);
        setNewGame(prev => ({
          ...prev,
          screenshots: [...prev.screenshots, compressedDataUrl]
        }));
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        alert(`Không thể đọc ảnh: ${file.name}`);
      };
      img.src = objectUrl;
    });
  };

  const handleAddManualScreenshot = (e) => {
    e.preventDefault();
    if (!manualScreenshotUrl.trim()) return;
    setNewGame(prev => ({
      ...prev,
      screenshots: [...prev.screenshots, manualScreenshotUrl.trim()]
    }));
    setManualScreenshotUrl('');
  };

  const handleRemoveScreenshot = (idxToRemove) => {
    setNewGame(prev => ({
      ...prev,
      screenshots: prev.screenshots.filter((_, idx) => idx !== idxToRemove)
    }));
  };

  const buildGamePayload = (overrides = {}) => {
    const merged = { ...newGame, ...overrides };
    const is18Plus = merged.is18Vn || merged.is18Uncensored || merged.is18Pc || merged.is18Android;

    // Process game update logs
    let updatedHistory = [...(merged.updateHistory || [])];
    let gameUpdatedAt = merged.updatedAt || new Date().toISOString();

    if (currentUpdateVersion.trim() && currentUpdateLog.trim()) {
      const newLogEntry = {
        version: currentUpdateVersion.trim(),
        date: new Date().toLocaleDateString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric'
        }),
        content: currentUpdateLog.trim()
      };
      updatedHistory = [newLogEntry, ...updatedHistory];
      gameUpdatedAt = new Date().toISOString();
    }

    return {
      ...merged,
      price: Number(merged.price) || 0,
      rating: Number(merged.rating) || 5.0,
      downloads: Number(merged.downloads) || 0,
      is18Plus,
      tags: typeof merged.tags === 'string' ? merged.tags.split(',').map(t => t.trim()).filter(Boolean) : merged.tags,
      screenshots: Array.isArray(merged.screenshots) ? merged.screenshots : [],
      updateHistory: updatedHistory,
      updatedAt: gameUpdatedAt,
      views: merged.views || 0
    };
  };

  const clearSelectedBuildFiles = () => {
    setSelectedPcFile(null);
    setSelectedAndroidFile(null);
    if (pcFileInputRef.current) pcFileInputRef.current.value = '';
    if (androidFileInputRef.current) androidFileInputRef.current.value = '';
  };

  const isFormReadyForAutoPublish = () => {
    return Boolean(
      String(newGame.title || '').trim() &&
      String(newGame.image || '').trim() &&
      String(newGame.developer || '').trim() &&
      (Array.isArray(newGame.tags) ? newGame.tags.length > 0 : String(newGame.tags || '').trim()) &&
      String(newGame.description || '').trim()
    );
  };

  const handleUploadGofileAndPublish = async () => {
    const uploadQueue = [
      selectedPcFile ? { platform: 'pc', label: 'bản PC', file: selectedPcFile } : null,
      selectedAndroidFile ? { platform: 'android', label: 'bản Android', file: selectedAndroidFile } : null
    ].filter(Boolean);

    if (uploadQueue.length === 0) {
      return alert('Vui lòng chọn ít nhất 1 file (bản PC hoặc bản Android) trước!');
    }
    if (autoShortenLink4m && !link4mToken.trim()) {
      return alert('Vui lòng nhập Link4M API Token (hoặc bỏ chọn tự động rút gọn)!');
    }

    const totalSize = uploadQueue.reduce((sum, item) => sum + item.file.size, 0);
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setUploadState({
      status: 'uploading',
      percent: 0,
      loaded: 0,
      total: totalSize,
      speedBps: 0,
      message:
        uploadQueue.length > 1
          ? `Đang tải [1/2] bản PC "${uploadQueue[0].file.name}" lên Gofile...`
          : `Đang tải ${uploadQueue[0].label} "${uploadQueue[0].file.name}" lên Gofile...`,
      gofileUrl: sharedGofileFolderRef.current.downloadPage || ''
    });

    try {
      const gofileResult = await uploadGameBuildsToGofile(uploadQueue, {
        token: gofileToken.trim(),
        folderId: sharedGofileFolderRef.current.folderId,
        guestToken: sharedGofileFolderRef.current.guestToken,
        folderName: String(newGame.title || '').trim(),
        signal: controller.signal,
        onProgress: ({ loaded, total, percent, speedBps, phase, currentIndex, totalFiles, currentPlatform, currentFileName }) => {
          const platformLabel = currentPlatform === 'android' ? 'bản Android' : 'bản PC';
          const prefix = totalFiles > 1 ? `[${currentIndex}/${totalFiles}] ` : '';
          setUploadState(prev => ({
            ...prev,
            status: 'uploading',
            percent,
            loaded,
            total,
            speedBps,
            message:
              phase === 'processing'
                ? `${prefix}Đã gửi 100% ${platformLabel}, Gofile đang xử lý...`
                : `${prefix}Đang tải ${platformLabel} (${currentFileName}): ${percent}% (${formatFileSize(loaded)} / ${formatFileSize(total)})`
          }));
        }
      });

      sharedGofileFolderRef.current = {
        folderId: gofileResult.parentFolder || '',
        guestToken: gofileResult.guestToken || '',
        downloadPage: gofileResult.downloadPage
      };

      let finalUrl = gofileResult.downloadPage;

      if (autoShortenLink4m) {
        setUploadState(prev => ({
          ...prev,
          status: 'shortening',
          percent: 100,
          gofileUrl: gofileResult.downloadPage,
          message: 'Đã lên chung 1 thư mục Gofile! Đang rút gọn link qua Link4M...'
        }));
        const shortened = await shortenUrlWithLink4m(gofileResult.downloadPage, {
          apiToken: link4mToken.trim()
        });
        finalUrl = shortened.shortenedUrl;
      }

      const uploadedPc = Boolean(selectedPcFile);
      const uploadedAndroid = Boolean(selectedAndroidFile);
      const nextAndroidSupport = uploadedAndroid && (!newGame.androidSupport || newGame.androidSupport === 'pc_only')
        ? 'native'
        : newGame.androidSupport;

      const gameOverrides = {
        downloadUrl: finalUrl,
        ...(uploadedPc ? { is18Pc: true } : {}),
        ...(uploadedAndroid ? { is18Android: true, androidSupport: nextAndroidSupport } : {})
      };

      setNewGame(prev => ({ ...prev, ...gameOverrides }));

      const summaryLabels = [uploadedPc ? 'PC' : null, uploadedAndroid ? 'Android' : null].filter(Boolean).join(' + ');

      if (autoPublishAfterUpload) {
        if (isFormReadyForAutoPublish()) {
          setUploadState(prev => ({
            ...prev,
            status: 'publishing',
            gofileUrl: gofileResult.downloadPage,
            message: 'Đang đẩy game lên Web...'
          }));
          const payload = buildGamePayload(gameOverrides);
          await onSaveGame(payload);
          setCurrentUpdateVersion('');
          setCurrentUpdateLog('');
          clearSelectedBuildFiles();
          sharedGofileFolderRef.current = { folderId: '', guestToken: '', downloadPage: '' };
          setUploadState({
            status: 'done',
            percent: 100,
            loaded: totalSize,
            total: totalSize,
            speedBps: 0,
            gofileUrl: gofileResult.downloadPage,
            message: `Hoàn tất (${summaryLabels})! Thư mục Gofile chung (${finalUrl}) đã được đẩy lên Web.`
          });
          return;
        }
        clearSelectedBuildFiles();
        setUploadState({
          status: 'done',
          percent: 100,
          loaded: totalSize,
          total: totalSize,
          speedBps: 0,
          gofileUrl: gofileResult.downloadPage,
          message: `Đã upload ${summaryLabels} chung 1 thư mục Gofile & điền Link Tải Game! Hãy điền nốt thông tin bắt buộc rồi bấm Thêm/Cập nhật.`
        });
        return;
      }

      clearSelectedBuildFiles();
      setUploadState({
        status: 'done',
        percent: 100,
        loaded: totalSize,
        total: totalSize,
        speedBps: 0,
        gofileUrl: gofileResult.downloadPage,
        message: `Hoàn tất (${summaryLabels})! Đã tự động điền link thư mục Gofile chung vào ô Link Tải Game.`
      });
    } catch (err) {
      setUploadState(prev => ({
        ...prev,
        status: 'error',
        message: err.message || 'Upload thất bại.'
      }));
    } finally {
      uploadAbortRef.current = null;
    }
  };

  const handleShortenUrlField = async (fieldName) => {
    const currentUrl = String(newGame[fieldName] || '').trim();
    if (!currentUrl) {
      return alert(fieldName === 'androidDownloadUrl' ? 'Chưa có link trong ô Link Android riêng!' : 'Chưa có link trong ô Link Tải Game!');
    }
    if (!link4mToken.trim()) return alert('Vui lòng nhập Link4M API Token trước!');

    setUploadState(prev => ({
      ...prev,
      status: 'shortening',
      message: 'Đang rút gọn link qua Link4M...'
    }));
    try {
      const { shortenedUrl } = await shortenUrlWithLink4m(currentUrl, { apiToken: link4mToken.trim() });
      setNewGame(prev => ({ ...prev, [fieldName]: shortenedUrl }));
      setUploadState(prev => ({
        ...prev,
        status: 'done',
        gofileUrl: fieldName === 'downloadUrl' && currentUrl.includes('gofile.io') ? currentUrl : prev.gofileUrl,
        message: `Đã rút gọn thành công: ${shortenedUrl}`
      }));
    } catch (err) {
      setUploadState(prev => ({
        ...prev,
        status: 'error',
        message: err.message
      }));
    }
  };

  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort();
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const gameData = buildGamePayload();
    onSaveGame(gameData);

    // Reset local log & upload folder states
    setCurrentUpdateVersion('');
    setCurrentUpdateLog('');
    sharedGofileFolderRef.current = { folderId: '', guestToken: '', downloadPage: '' };
  };

  return (
    <div className="card" id="admin-game-form">
      <h2 style={{ color: 'var(--color-text-light)', marginBottom: '1.5rem', fontSize: '1.2rem' }}>
        {editingGameId ? 'Chỉnh sửa Game' : 'Thêm Game Mới'}
      </h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', marginBottom: '1.5rem', padding: '1rem', backgroundColor: 'rgba(255, 255, 255, 0.02)', border: '1px solid var(--color-border)', borderRadius: '8px' }}>
        <label style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem', fontWeight: 600 }}>Tìm dữ liệu game (Tên game / Steam / itch.io / Link web bất kỳ) &amp; Dịch tiếng Việt</label>
        <input
          type="text"
          className="input-field"
          placeholder="Nhập Gemini API Key..."
          value={geminiApiKey}
          onChange={e => setGeminiApiKey(e.target.value)}
          autoComplete="off"
          style={{ fontSize: '0.85rem', WebkitTextSecurity: 'disc' }}
        />
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <input 
            type="text" 
            className="input-field" 
            placeholder="Nhập tên game hoặc dán link trang web bất kỳ (Steam, itch.io, F95Zone, DLsite, VNDB, Patreon...)" 
            value={searchQuery} 
            onChange={e => setSearchQuery(e.target.value)} 
            style={{ flex: 1 }} 
          />
          <button 
            type="button" 
            onClick={handleSearchAI} 
            className="btn" 
            style={{ background: 'var(--color-accent)', color: 'white', padding: '0 1.5rem' }} 
            disabled={isSearching}
          >
            {isSearching ? 'Đang tìm...' : 'Gemini'}
          </button>
        </div>
        <span style={{ color: 'var(--color-text-muted)', fontSize: '0.75rem' }}>
          Hỗ trợ dán link trang web bất kỳ (tiếng Anh, Nhật, Trung...): hệ thống sẽ lấy dữ liệu &amp; ảnh trên trang, dịch sang tiếng Việt và để Gemini tìm kiếm thêm thông tin còn thiếu.
        </span>
        {aiSearchStatus && (
          <div style={{
            fontSize: '0.8rem',
            padding: '0.5rem 0.75rem',
            borderRadius: '6px',
            backgroundColor: aiSearchStatus.type === 'error' ? 'rgba(255, 77, 79, 0.1)' : aiSearchStatus.type === 'warn' ? 'rgba(250, 173, 20, 0.1)' : 'rgba(82, 196, 26, 0.1)',
            color: aiSearchStatus.type === 'error' ? '#ff7875' : aiSearchStatus.type === 'warn' ? '#ffd666' : '#73d13d',
            border: `1px solid ${aiSearchStatus.type === 'error' ? 'rgba(255, 77, 79, 0.35)' : aiSearchStatus.type === 'warn' ? 'rgba(250, 173, 20, 0.35)' : 'rgba(82, 196, 26, 0.35)'}`
          }}>
            {aiSearchStatus.text}
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <input type="text" className="input-field" placeholder="Tên Game" value={newGame.title} onChange={e => setNewGame({...newGame, title: e.target.value})} required />
        <input type="text" className="input-field" placeholder="Link Ảnh Bìa" value={newGame.image} onChange={e => setNewGame({...newGame, image: e.target.value})} required />
        
        {/* Screenshots Gallery Section */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', padding: '1rem', border: '1px solid var(--color-border)', borderRadius: '8px', backgroundColor: 'rgba(255,255,255,0.01)' }}>
          <span style={{ color: 'var(--color-text-light)', fontSize: '0.9rem', fontWeight: 600 }}>Ảnh minh họa (Screenshots)</span>
          
          {/* Screenshots Preview Grid */}
          {newGame.screenshots && newGame.screenshots.length > 0 ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(80px, 1fr))', gap: '0.6rem', maxHeight: '180px', overflowY: 'auto' }}>
              {newGame.screenshots.map((url, idx) => (
                <div key={idx} style={{ position: 'relative', width: '100%', aspectRatio: '16/9', borderRadius: '4px', overflow: 'hidden', border: '1px solid var(--color-border)' }}>
                  <img src={url} alt={`Screenshot ${idx}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  <button 
                    type="button" 
                    onClick={() => handleRemoveScreenshot(idx)} 
                    style={{
                      position: 'absolute',
                      top: '2px',
                      right: '2px',
                      width: '18px',
                      height: '18px',
                      borderRadius: '50%',
                      backgroundColor: 'rgba(255, 77, 79, 0.9)',
                      color: 'white',
                      border: 'none',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '10px',
                      padding: 0
                    }}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', textAlign: 'center', padding: '0.5rem 0' }}>Chưa có ảnh minh họa nào.</div>
          )}

          {/* Upload screenshot from PC */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', borderTop: '1px dashed var(--color-border)', paddingTop: '0.6rem' }}>
            <label style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <Upload size={14} />
              Tải file ảnh minh họa từ máy tính (Nhiều ảnh cùng lúc)
            </label>
            <input 
              type="file" 
              multiple 
              accept="image/*" 
              onChange={handleScreenshotFilesUpload} 
              style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }} 
            />
          </div>

          {/* Enter screenshot URL manually */}
          <div style={{ display: 'flex', gap: '0.4rem', borderTop: '1px dashed var(--color-border)', paddingTop: '0.6rem' }}>
            <input 
              type="text" 
              placeholder="Hoặc dán Link ảnh online..." 
              className="input-field" 
              value={manualScreenshotUrl} 
              onChange={e => setManualScreenshotUrl(e.target.value)} 
              style={{ flex: 1, margin: 0, fontSize: '0.8rem', padding: '0.3rem 0.6rem' }} 
            />
            <button 
              type="button" 
              onClick={handleAddManualScreenshot} 
              className="btn" 
              style={{ fontSize: '0.8rem', padding: '0.3rem 0.8rem', background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)', color: 'var(--color-text-light)' }}
            >
              Thêm
            </button>
          </div>
        </div>
        
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
          <input type="number" className="input-field" placeholder="Giá (VND)" value={newGame.price} onChange={e => setNewGame({...newGame, price: e.target.value})} required />
          <input type="text" className="input-field" placeholder="Ngày phát hành (ví dụ: 15/05/2026 hoặc 2026-05-15)" value={newGame.releaseDate} onChange={e => setNewGame({...newGame, releaseDate: e.target.value})} />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
          <input type="number" className="input-field" placeholder="Đánh giá (ví dụ: 4.9)" min="0" max="5" step="0.1" value={newGame.rating} onChange={e => setNewGame({...newGame, rating: e.target.value})} />
          <input type="number" className="input-field" placeholder="Lượt tải/chơi" value={newGame.downloads} onChange={e => setNewGame({...newGame, downloads: e.target.value})} />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
          <input type="text" className="input-field" placeholder="Nhà phát triển" value={newGame.developer} onChange={e => setNewGame({...newGame, developer: e.target.value})} required />
          <input type="text" className="input-field" placeholder="Thể loại (cách nhau bằng dấu phẩy)" value={newGame.tags} onChange={e => setNewGame({...newGame, tags: e.target.value})} required />
        </div>

        <div style={{ padding: '1rem', backgroundColor: 'rgba(255,255,255,0.02)', border: '1px solid var(--color-border)', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <h3 style={{ color: 'var(--color-text-light)', fontSize: '0.95rem', fontWeight: 600, borderBottom: '1px solid var(--color-border)', paddingBottom: '0.5rem', margin: 0 }}>Hiển thị trong các mục:</h3>
          
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <span style={{ color: 'var(--color-accent)', fontSize: '0.85rem', fontWeight: 700 }}>DANH MỤC GAME HOT</span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', color: 'var(--color-text-light)', fontSize: '0.85rem' }}>
                <input type="checkbox" checked={newGame.isNew} onChange={e => setNewGame({...newGame, isNew: e.target.checked})} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: 'var(--color-accent)' }} />
                Game Mới Nhất
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', color: 'var(--color-text-light)', fontSize: '0.85rem' }}>
                <input type="checkbox" checked={newGame.isPopular} onChange={e => setNewGame({...newGame, isPopular: e.target.checked})} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: 'var(--color-accent)' }} />
                Game Nhiều Người Chơi
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', color: 'var(--color-text-light)', fontSize: '0.85rem' }}>
                <input type="checkbox" checked={newGame.isTopRated} onChange={e => setNewGame({...newGame, isTopRated: e.target.checked})} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: 'var(--color-accent)' }} />
                Game Đánh Giá Cao
              </label>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginTop: '0.5rem' }}>
            <span style={{ color: '#ff4d4f', fontSize: '0.85rem', fontWeight: 700 }}>DANH MỤC GAME 18+</span>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', color: 'var(--color-text-light)', fontSize: '0.85rem' }}>
                <input type="checkbox" checked={newGame.is18Vn} onChange={e => setNewGame({...newGame, is18Vn: e.target.checked})} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#ff4d4f' }} />
                Việt hoá 18
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', color: 'var(--color-text-light)', fontSize: '0.85rem' }}>
                <input type="checkbox" checked={newGame.is18Uncensored} onChange={e => setNewGame({...newGame, is18Uncensored: e.target.checked})} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#ff4d4f' }} />
                Không che
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', color: 'var(--color-text-light)', fontSize: '0.85rem' }}>
                <input type="checkbox" checked={newGame.is18Pc} onChange={e => setNewGame({...newGame, is18Pc: e.target.checked})} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#ff4d4f' }} />
                PC 18+
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', color: 'var(--color-text-light)', fontSize: '0.85rem' }}>
                <input type="checkbox" checked={newGame.is18Android} onChange={e => setNewGame({...newGame, is18Android: e.target.checked})} style={{ width: '16px', height: '16px', cursor: 'pointer', accentColor: '#ff4d4f' }} />
                Android 18+
              </label>
            </div>
          </div>
        </div>

        <textarea className="input-field" placeholder="Mô tả" rows="3" value={newGame.description} onChange={e => setNewGame({...newGame, description: e.target.value})} required />
        <textarea className="input-field" placeholder="Cấu hình hệ thống" rows="2" value={newGame.systemRequirements} onChange={e => setNewGame({...newGame, systemRequirements: e.target.value})} />

        {/* Hỗ trợ & cách chơi trên Android */}
        <div style={{ padding: '0.85rem', border: '1px solid var(--color-border)', borderRadius: '8px', backgroundColor: 'rgba(255,255,255,0.02)', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
            <label style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--color-text-light)' }}>
              Khả năng chơi trên Android &amp; Hướng dẫn
            </label>
            <select
              className="input-field"
              value={newGame.androidSupport || ''}
              onChange={e => setNewGame({ ...newGame, androidSupport: e.target.value })}
              style={{ margin: 0, width: 'auto', minWidth: '220px', fontSize: '0.8rem', padding: '0.35rem 0.6rem' }}
            >
              <option value="">-- Chưa kiểm tra --</option>
              <option value="native">Chơi trực tiếp (Có bản Android / APK)</option>
              <option value="emulator">Chơi qua giả lập (JoiPlay / Winlator)</option>
              <option value="pc_only">Chỉ chơi trên PC</option>
            </select>
          </div>
          <textarea
            className="input-field"
            placeholder="Hướng dẫn cách chơi trên Android (tự điền bởi Gemini hoặc nhập tay)..."
            rows="2"
            value={newGame.androidGuide || ''}
            onChange={e => setNewGame({ ...newGame, androidGuide: e.target.value })}
            style={{ margin: 0, fontSize: '0.84rem' }}
          />
        </div>

        {/* Upload lên Gofile + Rút gọn Link4M + Tự đẩy lên Web */}
        <div style={{ padding: '1rem', border: '1px solid rgba(26, 159, 255, 0.35)', borderRadius: '8px', backgroundColor: 'rgba(26, 159, 255, 0.04)', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
          <span style={{ color: '#66c0f4', fontSize: '0.92rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            <CloudUpload size={17} /> Upload File lên Gofile → Rút gọn Link4M → Đẩy lên Web
          </span>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
              <label style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>Gofile API Token (lưu trong trình duyệt)</label>
              <input
                type="text"
                className="input-field"
                placeholder="Dán Gofile API Token..."
                value={gofileToken}
                onChange={e => setGofileToken(e.target.value)}
                autoComplete="off"
                style={{ margin: 0, fontSize: '0.8rem', WebkitTextSecurity: 'disc' }}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
              <label style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>Link4M API Token (lưu trong trình duyệt)</label>
              <input
                type="text"
                className="input-field"
                placeholder="Dán Link4M API Token..."
                value={link4mToken}
                onChange={e => setLink4mToken(e.target.value)}
                autoComplete="off"
                style={{ margin: 0, fontSize: '0.8rem', WebkitTextSecurity: 'disc' }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', padding: '0.65rem', borderRadius: '6px', border: '1px dashed var(--color-border)', backgroundColor: 'rgba(255,255,255,0.015)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--color-text-light)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Monitor size={14} color="#66c0f4" /> File bản PC (.zip, .rar, .7z...)
                </label>
                {selectedPcFile && !['uploading', 'shortening', 'publishing'].includes(uploadState.status) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPcFile(null);
                      if (pcFileInputRef.current) pcFileInputRef.current.value = '';
                    }}
                    title="Bỏ chọn file PC"
                    style={{ background: 'none', border: 'none', color: '#ff7875', cursor: 'pointer', padding: 0, display: 'inline-flex' }}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <input
                ref={pcFileInputRef}
                type="file"
                onChange={e => setSelectedPcFile(e.target.files?.[0] || null)}
                disabled={['uploading', 'shortening', 'publishing'].includes(uploadState.status)}
                style={{ fontSize: '0.8rem', color: 'var(--color-text-light)' }}
              />
              {selectedPcFile && (
                <span style={{ fontSize: '0.73rem', color: '#66c0f4' }}>
                  {selectedPcFile.name} ({formatFileSize(selectedPcFile.size)})
                </span>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', padding: '0.65rem', borderRadius: '6px', border: '1px dashed var(--color-border)', backgroundColor: 'rgba(255,255,255,0.015)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--color-text-light)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Smartphone size={14} color="#73d13d" /> File bản Android (.apk, .zip, .rar...)
                </label>
                {selectedAndroidFile && !['uploading', 'shortening', 'publishing'].includes(uploadState.status) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedAndroidFile(null);
                      if (androidFileInputRef.current) androidFileInputRef.current.value = '';
                    }}
                    title="Bỏ chọn file Android"
                    style={{ background: 'none', border: 'none', color: '#ff7875', cursor: 'pointer', padding: 0, display: 'inline-flex' }}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <input
                ref={androidFileInputRef}
                type="file"
                onChange={e => setSelectedAndroidFile(e.target.files?.[0] || null)}
                disabled={['uploading', 'shortening', 'publishing'].includes(uploadState.status)}
                style={{ fontSize: '0.8rem', color: 'var(--color-text-light)' }}
              />
              {selectedAndroidFile && (
                <span style={{ fontSize: '0.73rem', color: '#73d13d' }}>
                  {selectedAndroidFile.name} ({formatFileSize(selectedAndroidFile.size)})
                </span>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', flex: 1, minWidth: '220px' }}>
              Có thể chọn 1 hoặc cả 2 bản (PC &amp; Android). Nếu tải cả 2 lên Gofile, hệ thống sẽ tự cho vào <strong>chung 1 thư mục Gofile</strong>.
            </span>
            {['uploading', 'shortening', 'publishing'].includes(uploadState.status) ? (
              <button
                type="button"
                onClick={handleCancelUpload}
                className="btn"
                style={{ backgroundColor: 'rgba(255, 77, 79, 0.15)', color: '#ff7875', border: '1px solid #ff4d4f', padding: '0.45rem 0.9rem', fontSize: '0.82rem' }}
              >
                Hủy upload
              </button>
            ) : (
              <button
                type="button"
                onClick={handleUploadGofileAndPublish}
                disabled={!selectedPcFile && !selectedAndroidFile}
                className="btn btn-primary"
                style={{ padding: '0.45rem 1rem', fontSize: '0.82rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '0.4rem', opacity: (selectedPcFile || selectedAndroidFile) ? 1 : 0.6 }}
              >
                <CloudUpload size={15} /> Upload &amp; Rút gọn ngay
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: '1.2rem', flexWrap: 'wrap', fontSize: '0.8rem', color: 'var(--color-text-light)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoShortenLink4m}
                onChange={e => setAutoShortenLink4m(e.target.checked)}
                style={{ accentColor: 'var(--color-accent)' }}
              />
              Tự rút gọn qua Link4M
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoPublishAfterUpload}
                onChange={e => setAutoPublishAfterUpload(e.target.checked)}
                style={{ accentColor: 'var(--color-success)' }}
              />
              Tự đẩy game lên Web ngay sau khi xong (nếu đủ thông tin)
            </label>
          </div>

          {uploadState.status !== 'idle' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', padding: '0.6rem 0.75rem', borderRadius: '6px', backgroundColor: 'rgba(0, 0, 0, 0.25)', border: '1px solid var(--color-border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', color: uploadState.status === 'error' ? '#ff7875' : uploadState.status === 'done' ? '#52c41a' : '#66c0f4' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  {['uploading', 'shortening', 'publishing'].includes(uploadState.status) && <Loader2 size={14} className="gs-spinner" />}
                  {uploadState.message}
                </span>
                {uploadState.status === 'uploading' && uploadState.speedBps > 0 && (
                  <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                    {formatFileSize(uploadState.speedBps)}/s
                  </span>
                )}
              </div>
              {['uploading', 'shortening', 'publishing'].includes(uploadState.status) && (
                <div style={{ width: '100%', height: '6px', backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: '999px', overflow: 'hidden' }}>
                  <div style={{ width: `${uploadState.percent}%`, height: '100%', backgroundColor: '#1a9fff', transition: 'width 0.2s ease' }} />
                </div>
              )}
              {uploadState.gofileUrl && (
                <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                  Link Gofile gốc: <a href={uploadState.gofileUrl} target="_blank" rel="noreferrer" style={{ color: '#66c0f4' }}>{uploadState.gofileUrl}</a>
                </div>
              )}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <input
            type="text"
            className="input-field"
            placeholder="Link Tải Game chính / Thư mục chung PC + Android (link4m / gofile / drive...)"
            value={newGame.downloadUrl}
            onChange={e => setNewGame({...newGame, downloadUrl: e.target.value})}
            style={{ flex: 1, margin: 0 }}
            required={!String(newGame.androidDownloadUrl || '').trim()}
          />
          <button
            type="button"
            onClick={() => handleShortenUrlField('downloadUrl')}
            disabled={['uploading', 'shortening', 'publishing'].includes(uploadState.status)}
            className="btn"
            title="Rút gọn link đang có trong ô bằng Link4M"
            style={{ padding: '0.55rem 0.9rem', fontSize: '0.8rem', background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)', color: 'var(--color-text-light)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem', whiteSpace: 'nowrap' }}
          >
            <Link2 size={14} /> Rút gọn Link4M
          </button>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <input
            type="text"
            className="input-field"
            placeholder="Link Tải Bản Android riêng (Không bắt buộc — bỏ trống nếu đã dùng chung thư mục Gofile phía trên)"
            value={newGame.androidDownloadUrl || ''}
            onChange={e => setNewGame({...newGame, androidDownloadUrl: e.target.value})}
            style={{ flex: 1, margin: 0 }}
          />
          <button
            type="button"
            onClick={() => handleShortenUrlField('androidDownloadUrl')}
            disabled={['uploading', 'shortening', 'publishing'].includes(uploadState.status)}
            className="btn"
            title="Rút gọn link Android riêng bằng Link4M"
            style={{ padding: '0.55rem 0.9rem', fontSize: '0.8rem', background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)', color: 'var(--color-text-light)', display: 'inline-flex', alignItems: 'center', gap: '0.35rem', whiteSpace: 'nowrap' }}
          >
            <Link2 size={14} /> Rút gọn Link4M
          </button>
        </div>
        
        {/* Nhật ký cập nhật Game mới (Tùy chọn) */}
        <div style={{ padding: '1rem', border: '1px solid var(--color-border)', borderRadius: '8px', backgroundColor: 'rgba(255,255,255,0.01)', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
          <span style={{ color: 'var(--color-accent)', fontSize: '0.9rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Plus size={16} /> Nhập Nhật ký Cập nhật Mới (Không bắt buộc)
          </span>
          
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '0.8rem' }}>
            <input 
              type="text" 
              className="input-field" 
              placeholder="Phiên bản (Ví dụ: v1.1)" 
              value={currentUpdateVersion} 
              onChange={e => setCurrentUpdateVersion(e.target.value)} 
              style={{ margin: 0, fontSize: '0.85rem' }}
            />
            <span style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', alignSelf: 'center' }}>
              * Để trống nếu không đổi phiên bản.
            </span>
          </div>
          
          <textarea 
            className="input-field" 
            placeholder="Nội dung cập nhật (Ví dụ: - Sửa lỗi crash game trên Windows 11\n- Cập nhật bản dịch Việt Hóa mới nhất)" 
            rows="3" 
            value={currentUpdateLog} 
            onChange={e => setCurrentUpdateLog(e.target.value)}
            style={{ margin: 0, fontSize: '0.85rem' }}
          />

          {/* Lịch sử cập nhật hiện tại */}
          {editingGameId && newGame.updateHistory && newGame.updateHistory.length > 0 && (
            <div style={{ marginTop: '0.5rem', borderTop: '1px dashed var(--color-border)', paddingTop: '0.5rem' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--color-text-light)', fontWeight: 600, display: 'block', marginBottom: '0.4rem' }}>Lịch sử cập nhật hiện tại:</span>
              <div style={{ maxHeight: '100px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                {newGame.updateHistory.map((hist, idx) => (
                  <div key={idx} style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', display: 'flex', justifyContent: 'space-between', padding: '0.2rem', backgroundColor: 'rgba(255,255,255,0.02)', borderRadius: '4px' }}>
                    <span><strong>{hist.version}</strong> ({hist.date})</span>
                    <span style={{ textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', maxWidth: '200px' }}>{hist.content}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '1rem' }}>
          <button type="submit" className="btn btn-success" style={{ flex: 1, backgroundColor: 'var(--color-success)', color: 'white' }}>{editingGameId ? 'Cập nhật' : 'Thêm Game'}</button>
          {editingGameId && <button type="button" className="btn btn-outline" onClick={onCancelEdit}>Hủy</button>}
        </div>
      </form>
    </div>
  );
}

export default GameForm;
