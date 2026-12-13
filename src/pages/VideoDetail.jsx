import { useEffect, useState, useRef, useMemo } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAppContext } from '../App';
import { Play, Eye, Calendar, Tag, Film, ArrowLeft, ChevronRight, Download, Loader2, Maximize, Minimize, RotateCcw, Server, Smartphone, Layers } from 'lucide-react';
import { toEmbedUrl, getVideoThumbnail as getVideoThumbnailFromUtils, getDownloadUrl, isDirectVideo, getAlternateEmbedUrl, isTrustedEmbedUrl, extractStreamHGCode, resolveStreamHGBackupHls } from '../utils/videoUtils';
import { groupVideosIntoSeries, resolveGroupedVideoById, getEpisodeTimestampMs, getVideoBumpTimestampMs } from '../utils/videoSeriesGrouping';
import { getSafeHttpUrl } from '../utils/urlUtils';
import { getVideoCategoryBadgeLabel } from '../constants/videoCategories';
import ErrorReportButton from '../components/ErrorReportButton';
import { doc, updateDoc, increment, collection, query, where, onSnapshot, addDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import VideoCardItem from '../components/VideoCardItem';
import NativeVideoPlayer from '../components/NativeVideoPlayer';
import SeamlessSeriesPlayer from '../components/SeamlessSeriesPlayer';
import PreRollVideoAd from '../components/PreRollVideoAd';
import { ADS_CONFIG } from '../config/ads';

/**
 * Get thumbnail from video URL.
 */
function getVideoThumbnail(url) {
  return getVideoThumbnailFromUtils(url);
}

function VideoDetailContent() {
  const { videoId } = useParams();
  const { videos = [], loadingVideos, user } = useAppContext();
  const navigate = useNavigate();
  const [isPlaying, setIsPlaying] = useState(false);
  const [showPreRoll, setShowPreRoll] = useState(false);
  const [hasWatchedPreRoll, setHasWatchedPreRoll] = useState(false);
  const [iframeLoading, setIframeLoading] = useState(false);
  const [comments, setComments] = useState([]);
  const [newComment, setNewComment] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);

  // Server selection & Fullscreen controls
  const playerWrapperRef = useRef(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [currentServer, setCurrentServer] = useState('server1');
  const [reloadKey, setReloadKey] = useState(0);
  const [server3Hls, setServer3Hls] = useState({ code: '', url: '', loading: false, error: '' });

  const toggleFullscreen = () => {
    const el = playerWrapperRef.current;
    if (!el) return;

    const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    if (!isFs) {
      if (el.requestFullscreen) {
        el.requestFullscreen().catch(err => console.warn('requestFullscreen failed:', err));
      } else if (el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
      } else if (el.msRequestFullscreen) {
        el.msRequestFullscreen();
      }
      // On mobile Android devices, try locking orientation to landscape
      if (window.screen?.orientation?.lock) {
        window.screen.orientation.lock('landscape').catch(() => {});
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(err => console.warn('exitFullscreen failed:', err));
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
      if (window.screen?.orientation?.unlock) {
        window.screen.orientation.unlock();
      }
    }
  };

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const switchServer = (srv) => {
    if (srv === currentServer) return;
    setCurrentServer(srv);
    setIframeLoading(true);
    setReloadKey(prev => prev + 1);
  };

  const reloadPlayer = () => {
    setIframeLoading(true);
    setReloadKey(prev => prev + 1);
  };

  const { video, matchedEpisodeIndex } = useMemo(
    () => resolveGroupedVideoById(videos, videoId),
    [videos, videoId]
  );
  const [searchParams, setSearchParams] = useSearchParams();

  // Series / Episode state
  const [mountedTime] = useState(() => Date.now());
  const isSeries = Boolean(video?.isSeries && Array.isArray(video?.episodes) && video.episodes.length > 0);
  const TWO_DAYS_MS = 48 * 3600 * 1000;
  const createdTimeMs = video?.createdAt ? new Date(video.createdAt).getTime() : 0;
  const bumpTimeMs = getVideoBumpTimestampMs(video);
  const isRecentlyUpdated = bumpTimeMs > 0 && (mountedTime - bumpTimeMs) <= TWO_DAYS_MS;
  const episodes = useMemo(() => (video?.isSeries && Array.isArray(video?.episodes)) ? video.episodes : [], [video]);
  const getEpTimeMs = (ep, idx) => getEpisodeTimestampMs(
    ep,
    idx === episodes.length - 1 && bumpTimeMs > createdTimeMs ? bumpTimeMs : createdTimeMs
  );

  const [userEpisodeSelection, setUserEpisodeSelection] = useState(null);
  const selectedEpisodeIndex = userEpisodeSelection?.videoId === videoId ? userEpisodeSelection.index : null;

  const epParam = searchParams.get('ep');
  const currentEpisodeIndex = useMemo(() => {
    if (!isSeries || !episodes.length) return 0;
    if (epParam) {
      const parsedNum = parseInt(epParam, 10);
      const foundIdx = episodes.findIndex(e => e.episodeNumber === parsedNum);
      if (foundIdx !== -1) return foundIdx;
      if (parsedNum >= 1 && parsedNum <= episodes.length) return parsedNum - 1;
    }
    if (selectedEpisodeIndex !== null) {
      return selectedEpisodeIndex < episodes.length ? selectedEpisodeIndex : 0;
    }
    // Nếu mở trực tiếp link URL của 1 tập lẻ thuộc bộ tự động gom, mở đúng tập đó
    if (matchedEpisodeIndex > 0 && matchedEpisodeIndex < episodes.length) {
      return matchedEpisodeIndex;
    }
    // Tự động khôi phục tập dở từ localStorage nếu chưa chọn tập cụ thể
    if (video?.id) {
      try {
        const saved = localStorage.getItem(`web18p_last_ep_${video.id}`);
        if (saved) {
          const parsedSaved = parseInt(saved, 10);
          const foundSaved = episodes.findIndex(e => e.episodeNumber === parsedSaved);
          if (foundSaved !== -1) return foundSaved;
        }
      } catch {}
    }
    return 0;
  }, [epParam, isSeries, episodes, selectedEpisodeIndex, matchedEpisodeIndex, video]);

  const handleEpisodeChange = (newIndex) => {
    if (newIndex < 0 || newIndex >= episodes.length) return;
    setUserEpisodeSelection({ videoId, index: newIndex });
    const targetEp = episodes[newIndex];
    const epNum = targetEp?.episodeNumber || (newIndex + 1);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('ep', String(epNum));
      return next;
    }, { replace: true });
    try {
      localStorage.setItem(`web18p_last_ep_${video?.id}`, String(epNum));
    } catch {}
  };

  // Lắng nghe bình luận realtime
  useEffect(() => {
    if (!video?.id) return;
    const qComments = query(collection(db, 'video_comments'), where('videoId', '==', video.id.toString()));
    const unsubscribe = onSnapshot(qComments, (snapshot) => {
      const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      list.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)); // Sắp xếp cũ -> mới
      setComments(list);
    }, (err) => {
      console.warn("Lỗi tải bình luận video:", err);
    });
    return () => unsubscribe();
  }, [video?.id]);

  // Logic đề xuất video
  const recommendedVideos = useMemo(() => {
    if (!video || !videos.length) return [];

    // Lọc bỏ bộ/video hiện tại và gom sẵn các bộ nhiều tập
    const groupedVideos = groupVideosIntoSeries(videos);
    const currentId = video.id?.toString();
    const otherVideos = groupedVideos.filter(v => v.id?.toString() !== currentId && v.id?.toString() !== videoId);

    // Hàm lấy tên gốc và số tập ở cuối
    const extractInfo = (title) => {
      if (!title || typeof title !== 'string') return { baseName: '', epNumber: null };
      const match = title.match(/^(.*?)(?:\s*(?:tập|phần|part|ep|t)?\s*(\d+))\s*$/i);
      if (match) {
        return {
          baseName: match[1].trim().toLowerCase(),
          epNumber: parseInt(match[2], 10)
        };
      }
      return { baseName: title.trim().toLowerCase(), epNumber: null };
    };

    const { baseName: currentBaseName, epNumber: currentEpNumber } = extractInfo(video.title);

    // Tách các từ trong tiêu đề video hiện tại (độ dài > 2 để bỏ qua từ nối ngắn)
    const currentTitleWords = (typeof video.title === 'string' ? video.title : '').toLowerCase().match(/[\p{L}\d]+/gu) || [];
    const significantWords = currentTitleWords.filter(w => w.length > 2);

    // Tính điểm cho các video khác dựa trên số từ trùng khớp và cùng series
    const scoredVideos = otherVideos.map(v => {
      let score = 0;
      if (v.category === video.category) score += 1; // Cùng thể loại cộng 1 điểm

      const { baseName: vBaseName, epNumber: vEpNumber } = extractInfo(v.title);
      
      // Nếu cùng series (tên gốc giống nhau) thì điểm cực cao để luôn lên đầu
      if (vBaseName === currentBaseName && currentBaseName.length > 0) {
        score += 1000;

        // Xử lý ưu tiên tập tiếp theo
        if (currentEpNumber !== null && vEpNumber !== null) {
          const diff = vEpNumber - currentEpNumber;
          if (diff === 1) {
            score += 500; // Tập ngay sau đó (đang xem tập 8 -> ưu tiên tập 9 lên đầu tiên)
          } else if (diff > 1) {
            score += 200 - diff; // Các tập sau nữa (10, 11) - càng gần càng ưu tiên
          } else if (diff < 0) {
            score += 100 + diff; // Các tập trước đó (diff âm, càng xa càng ít điểm)
          }
        }
      }

      const vTitleWords = (typeof v.title === 'string' ? v.title : '').toLowerCase().match(/[\p{L}\d]+/gu) || [];
      const vSignificantWords = vTitleWords.filter(w => w.length > 2);

      // Đếm số từ trùng lặp (dùng làm điểm phụ nếu không phải cùng series)
      const overlap = significantWords.filter(word => vSignificantWords.includes(word)).length;
      score += overlap * 10; // Trùng từ khóa cộng điểm

      return { ...v, score };
    });

    // Sắp xếp theo điểm giảm dần, nếu điểm bằng nhau thì sắp xếp ổn định theo id
    scoredVideos.sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return String(b.id || '').localeCompare(String(a.id || ''));
    });

    // Lấy 6 video cao điểm nhất (hoặc ngẫu nhiên nếu không có điểm cao)
    return scoredVideos.slice(0, 6);
  }, [video, videos, videoId]);

  const handleAddComment = async (e) => {
    e.preventDefault();
    if (!user) {
      alert("Vui lòng đăng nhập để bình luận!");
      return;
    }
    if (!newComment.trim() || submittingComment) return;

    setSubmittingComment(true);
    const commentText = newComment.trim();

    try {
      // 1. Thêm bình luận
      await addDoc(collection(db, 'video_comments'), {
        videoId: video.id.toString(),
        userId: user.id || user.uid,
        authorName: user.username || user.email,
        authorAvatar: user.photoURL || null,
        text: commentText,
        createdAt: new Date().toISOString()
      });

      // 2. Bot kiểm tra từ khóa "lỗi"
      if (commentText.toLowerCase().includes('lỗi')) {
        await addDoc(collection(db, 'error_reports'), {
          type: 'video',
          itemId: video.id.toString(),
          itemTitle: video.title,
          message: `[AUTO-BOT] Người dùng báo lỗi qua bình luận: "${commentText}"`,
          senderName: user.username || user.email,
          senderId: user.id || user.uid,
          status: 'pending',
          createdAt: serverTimestamp()
        });
      }

      setNewComment('');
    } catch (err) {
      console.error("Lỗi gửi bình luận:", err);
      alert("Gửi bình luận thất bại!");
    } finally {
      setSubmittingComment(false);
    }
  };


  useEffect(() => {
    if (video?.id) {
      try {
        const viewedKey = `video_viewed_${video.id}`;
        if (sessionStorage.getItem(viewedKey)) return;
        sessionStorage.setItem(viewedKey, '1');
      } catch {}

      const videoRef = doc(db, 'videos', video.id.toString());
      updateDoc(videoRef, {
        views: increment(1)
      }).catch(err => {
        console.warn("Failed to increment video views:", err.message);
      });
    }
  }, [video?.id]);

  // Auto-hide iframe loading spinner after 3.5 seconds to prevent permanent block
  useEffect(() => {
    let timer;
    if (iframeLoading) {
      timer = setTimeout(() => {
        setIframeLoading(false);
      }, 3500);
    }
    return () => clearTimeout(timer);
  }, [iframeLoading]);

  // Tự động Preconnect & DNS-Prefetch tới máy chủ video để tối ưu tốc độ kết nối luồng
  useEffect(() => {
    const raw = video?.videoUrl || video?.streamtapeUrl;
    if (!raw) return;
    try {
      let hostOrigin = '';
      if (raw.trim().toLowerCase().startsWith('<iframe')) {
        const match = raw.match(/src\s*=\s*["']([^"']+)["']/i);
        if (match) hostOrigin = new URL(match[1]).origin;
      } else {
        const embed = toEmbedUrl(raw);
        if (embed) {
          hostOrigin = new URL(embed.startsWith('http') ? embed : `https://${embed}`).origin;
        }
      }
      if (hostOrigin && hostOrigin.startsWith('http')) {
        const linkDns = document.createElement('link');
        linkDns.rel = 'dns-prefetch';
        linkDns.href = hostOrigin;
        document.head.appendChild(linkDns);

        const linkPre = document.createElement('link');
        linkPre.rel = 'preconnect';
        linkPre.href = hostOrigin;
        linkPre.crossOrigin = 'anonymous';
        document.head.appendChild(linkPre);

        return () => {
          try {
            document.head.removeChild(linkDns);
            document.head.removeChild(linkPre);
          } catch {}
        };
      }
    } catch {
      // Ignore parse error
    }
  }, [video?.videoUrl, video?.streamtapeUrl]);

  const singleRawUrl = !isSeries && video ? (video.videoUrl || video.streamtapeUrl) : '';
  const singleStreamHgCode = useMemo(() => extractStreamHGCode(singleRawUrl), [singleRawUrl]);

  useEffect(() => {
    if (!isPlaying || currentServer !== 'server3' || isSeries || !singleStreamHgCode || isDirectVideo(singleRawUrl)) {
      return;
    }
    let cancelled = false;
    setServer3Hls({ code: singleStreamHgCode, url: '', loading: true, error: '' });
    resolveStreamHGBackupHls(singleStreamHgCode, reloadKey > 0)
      .then((hlsUrl) => {
        if (!cancelled) {
          setServer3Hls({ code: singleStreamHgCode, url: hlsUrl, loading: false, error: '' });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setServer3Hls({
            code: singleStreamHgCode,
            url: '',
            loading: false,
            error: err?.message || 'Không thể nạp luồng HLS dự phòng.'
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isPlaying, currentServer, isSeries, singleStreamHgCode, singleRawUrl, reloadKey]);

  if (!video) {
    if (loadingVideos) {
      return (
        <div style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1rem', color: 'var(--color-text-muted)' }}>
          <Loader2 size={36} style={{ animation: 'spin 1s linear infinite', color: 'var(--color-accent)' }} />
          <span>Đang nạp dữ liệu phim...</span>
        </div>
      );
    }
    return (
      <div className="container" style={{ padding: '4rem 1.5rem', textAlign: 'center' }}>
        <Film size={64} style={{ color: 'var(--color-text-muted)', marginBottom: '1rem' }} />
        <h2 style={{ color: 'var(--color-text-light)', marginBottom: '0.5rem' }}>Không tìm thấy video</h2>
        <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem' }}>Video này không tồn tại hoặc đã bị xóa.</p>
        <Link to="/videos/all" className="btn btn-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
          <ArrowLeft size={16} /> Quay lại danh sách phim
        </Link>
      </div>
    );
  }

  // Support both new field name (videoUrl) and legacy (streamtapeUrl)
  const currentEp = isSeries ? (episodes[currentEpisodeIndex] || episodes[0]) : null;
  const rawUrl = isSeries
    ? (currentEp?.videoUrl || video.videoUrl)
    : (video.videoUrl || video.streamtapeUrl);
  const embedUrl = getAlternateEmbedUrl(rawUrl, currentServer);
  const downloadUrl = getSafeHttpUrl(getDownloadUrl(rawUrl));
  let thumbnail = (isSeries && currentEp?.thumbnail) || video.thumbnail || getVideoThumbnail(rawUrl);
  if (thumbnail && thumbnail.match(/_t\.(jpg|jpeg|png|webp)$/i)) {
    thumbnail = thumbnail.replace(/_t\.(jpg|jpeg|png|webp)$/i, '.$1');
  }

  // Calculate effective iframe src for embed code or URL
  let effectiveIframeSrc = '';
  if (rawUrl && rawUrl.trim().toLowerCase().startsWith('<iframe')) {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(rawUrl, 'text/html');
      const iframe = doc.querySelector('iframe');
      if (iframe && iframe.src) {
        let src = iframe.src;
        if (currentServer === 'server2') {
          src = src.replace('hgcloud.to', 'vibuxer.com').replace('streamhg.com', 'vibuxer.com').replace('huntrexus.com', 'vibuxer.com');
        } else if (currentServer === 'server1') {
          src = src.replace('vibuxer.com', 'hgcloud.to').replace('streamhg.com', 'hgcloud.to').replace('huntrexus.com', 'hgcloud.to');
        }
        effectiveIframeSrc = src;
      }
    } catch {
      effectiveIframeSrc = '';
    }
  } else {
    effectiveIframeSrc = embedUrl;
  }

  return (
    <div className="container video-detail-page">
      {/* Breadcrumb */}
      <div className="video-detail-breadcrumb">
        <Link to="/videos/all">Phim</Link>
        <ChevronRight size={14} />
        <Link to={`/videos/${video.category || 'all'}`}>
          {getVideoCategoryBadgeLabel(video.category || 'all')}
        </Link>
        <ChevronRight size={14} />
        <span>{video.title}</span>
      </div>

      {/* Video Player: Phim Bộ (SeamlessSeriesPlayer với Double-Buffering) hoặc Phim Lẻ */}
      {isSeries ? (
        <SeamlessSeriesPlayer
          key={video.id}
          episodes={episodes}
          currentEpisodeIndex={currentEpisodeIndex}
          onEpisodeChange={handleEpisodeChange}
          title={video.title}
          poster={thumbnail}
          currentServer={currentServer}
          onServerChange={switchServer}
        />
      ) : (
        <>
          <div ref={playerWrapperRef} className="video-detail-player-wrapper">
            {/* Floating exit fullscreen button for mobile/desktop */}
            {isFullscreen && (
              <button
                type="button"
                className="video-floating-fs-btn"
                onClick={toggleFullscreen}
                title="Thoát toàn màn hình"
              >
                <Minimize size={16} /> Thoát toàn màn hình
              </button>
            )}

            <div className="video-detail-player" style={{ position: 'relative', overflow: 'hidden' }}>
              {showPreRoll && ADS_CONFIG.preroll_video?.enabled ? (
                <PreRollVideoAd
                  config={ADS_CONFIG.preroll_video}
                  onComplete={() => {
                    setShowPreRoll(false);
                    setHasWatchedPreRoll(true);
                    setIsPlaying(true);
                    setIframeLoading(true);
                  }}
                />
              ) : !isPlaying ? (
                <div 
                  className="video-player-overlay" 
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    backgroundImage: thumbnail ? `url(${thumbnail})` : 'none',
                    backgroundSize: 'contain',
                    backgroundRepeat: 'no-repeat',
                    backgroundPosition: 'center',
                    backgroundColor: '#0a0d14',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 2
                  }}
                  onClick={() => {
                    if (!hasWatchedPreRoll && ADS_CONFIG.preroll_video?.enabled) {
                      setShowPreRoll(true);
                    } else {
                      setIsPlaying(true);
                      setIframeLoading(true);
                    }
                  }}
                >
                  <div style={{
                    position: 'absolute',
                    top: 0, left: 0, right: 0, bottom: 0,
                    backgroundColor: 'rgba(0,0,0,0.5)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}>
                    <div style={{
                      width: '64px',
                      height: '64px',
                      borderRadius: '50%',
                      backgroundColor: 'var(--color-accent)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 4px 20px rgba(0,0,0,0.6)',
                      transition: 'transform 0.2s ease',
                      cursor: 'pointer'
                    }}>
                      <Play size={32} color="white" style={{ marginLeft: '4px' }} />
                    </div>
                  </div>
                </div>
              ) : isDirectVideo(rawUrl) ? (
                <NativeVideoPlayer
                  src={rawUrl}
                  poster={thumbnail}
                  title={video.title}
                  autoPlay={true}
                  onEnded={() => {}}
                />
              ) : currentServer === 'server3' && singleStreamHgCode ? (
                server3Hls.loading ? (
                  <div style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    backgroundColor: 'rgba(13, 17, 23, 0.85)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.8rem',
                    color: 'var(--color-text-light)'
                  }}>
                    <Loader2 size={36} style={{ animation: 'spin 1s linear infinite', color: 'var(--color-accent)' }} />
                    <span style={{ fontSize: '0.9rem' }}>Đang nạp luồng HLS dự phòng (Server 3)...</span>
                  </div>
                ) : server3Hls.url && server3Hls.code === singleStreamHgCode ? (
                  <NativeVideoPlayer
                    src={server3Hls.url}
                    poster={thumbnail}
                    title={video.title}
                    autoPlay={true}
                    onEnded={() => {}}
                  />
                ) : (
                  <div style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: '#0d1117',
                    color: '#ff6b6b',
                    fontSize: '0.9rem',
                    textAlign: 'center',
                    padding: '1.5rem',
                    gap: '0.8rem'
                  }}>
                    <span>{server3Hls.error || 'Không thể nạp luồng HLS dự phòng.'}</span>
                    <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                      <button type="button" onClick={reloadPlayer} className="btn btn-outline" style={{ fontSize: '0.82rem', padding: '0.4rem 0.8rem' }}>
                        Thử lại
                      </button>
                      <button type="button" onClick={() => switchServer('server1')} className="btn btn-primary" style={{ fontSize: '0.82rem', padding: '0.4rem 0.8rem' }}>
                        Chuyển về Server 1
                      </button>
                    </div>
                  </div>
                )
              ) : isTrustedEmbedUrl(effectiveIframeSrc) ? (
                <>
                  {iframeLoading && (
                    <div style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: '100%',
                      backgroundColor: 'rgba(13, 17, 23, 0.6)',
                      pointerEvents: 'none',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      zIndex: 1,
                      gap: '0.8rem',
                      color: 'var(--color-text-light)'
                    }}>
                      <Loader2 size={36} style={{ animation: 'spin 1s linear infinite', color: 'var(--color-accent)' }} />
                      <span style={{ fontSize: '0.9rem', color: 'var(--color-text-light)', textShadow: '0 2px 4px rgba(0,0,0,0.8)' }}>Đang tải luồng phát video...</span>
                    </div>
                  )}
                  <iframe
                    key={`${effectiveIframeSrc}-${reloadKey}`}
                    src={effectiveIframeSrc.includes('?') ? `${effectiveIframeSrc}&autoplay=1` : `${effectiveIframeSrc}?autoplay=1`}
                    width="100%"
                    height="100%"
                    allowFullScreen
                    webkitallowfullscreen="true"
                    mozallowfullscreen="true"
                    frameBorder="0"
                    scrolling="no"
                    loading="eager"
                    referrerPolicy="no-referrer-when-downgrade"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen *"
                    onLoad={() => setIframeLoading(false)}
                    style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', border: 'none' }}
                  />
                </>
              ) : (
                <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#0d1117', color: 'var(--color-text-muted)', fontSize: '0.9rem', textAlign: 'center', padding: '2rem' }}>
                  ⚠️ Link hoặc mã nhúng không hợp lệ / thuộc domain không được tin cậy. Vui lòng liên hệ Admin.
                </div>
              )}
            </div>
          </div>

          {/* Video Player Toolbar */}
          <div className="video-player-toolbar">
            {/* Server Switcher */}
            <div className="video-server-group">
              <span className="video-server-label">
                <Server size={14} color="var(--color-accent)" /> Máy chủ:
              </span>
              <button
                type="button"
                className={`video-server-btn ${currentServer === 'server1' ? 'active' : ''}`}
                onClick={() => switchServer('server1')}
                title="Máy chủ chính HGCloud"
              >
                <span>Server 1 (HGCloud)</span>
              </button>
              <button
                type="button"
                className={`video-server-btn ${currentServer === 'server2' ? 'active' : ''}`}
                onClick={() => switchServer('server2')}
                title="Máy chủ dự phòng Vibuxer - Dùng khi Server 1 quay mãi hoặc bị chặn mạng"
              >
                <span>Server 2 (Vibuxer)</span>
              </button>
              {singleStreamHgCode && (
                <button
                  type="button"
                  className={`video-server-btn ${currentServer === 'server3' ? 'active' : ''}`}
                  onClick={() => switchServer('server3')}
                  title="Server 3 (HLS Dự phòng): Phát thẳng luồng gốc HLS không quảng cáo — dùng khi Server 1/2 gặp lỗi 232011"
                >
                  <span>Server 3 (HLS)</span>
                </button>
              )}
            </div>

            {/* Action Buttons */}
            <div className="video-player-actions">
              <button
                type="button"
                className="video-action-btn btn-fullscreen"
                onClick={toggleFullscreen}
                title="Xem toàn màn hình (Tối ưu cho Android & xoay ngang)"
              >
                {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
                <span>{isFullscreen ? 'Thu Nhỏ' : 'Toàn Màn Hình'}</span>
              </button>

              <button
                type="button"
                className="video-action-btn"
                onClick={reloadPlayer}
                title="Tải lại trình phát nếu video bị đứng hoặc đơ"
              >
                <RotateCcw size={14} />
                <span>Làm Mới</span>
              </button>

              {downloadUrl && (
                <a
                  href={downloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="video-action-btn"
                  title="Tải video này về máy"
                >
                  <Download size={14} />
                  <span>Tải Video</span>
                </a>
              )}
            </div>
          </div>
        </>
      )}

      {/* DANH SÁCH TẬP PHIM (NẾU LÀ PHIM BỘ) */}
      {isSeries && episodes.length > 0 && (
        <div className="video-episodes-section" style={{
          marginTop: '1.25rem',
          padding: '1.25rem',
          borderRadius: '10px',
          backgroundColor: 'rgba(255, 255, 255, 0.03)',
          border: '1px solid rgba(168, 85, 247, 0.25)',
          boxShadow: '0 4px 20px rgba(0,0,0,0.3)'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.8rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <Layers size={20} color="#c084fc" />
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: 'var(--color-text-light)' }}>
                Danh Sách Tập Phim
              </h3>
              <span style={{ fontSize: '0.78rem', backgroundColor: 'rgba(168, 85, 247, 0.15)', color: '#c084fc', padding: '0.2rem 0.6rem', borderRadius: '4px', fontWeight: 700 }}>
                {episodes.length} Tập
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>
                Đang phát: <strong style={{ color: '#00d2d3' }}>{currentEp?.title || `Tập ${currentEpisodeIndex + 1}`}</strong>
              </span>
            </div>
          </div>

          {/* Grid nút tập phim */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: episodes.some(ep => (ep.title || '').length > 10 && !/^tập\s*\d+$/i.test((ep.title || '').trim()))
              ? 'repeat(auto-fill, minmax(135px, 1fr))'
              : 'repeat(auto-fill, minmax(92px, 1fr))',
            gap: '0.6rem',
            maxHeight: '320px',
            overflowY: 'auto',
            paddingRight: '4px'
          }}>
            {episodes.map((ep, idx) => {
              const isActive = idx === currentEpisodeIndex;
              const epButtonLabel = ep.title || `Tập ${ep.episodeNumber || idx + 1}`;
              const epTimeMs = getEpTimeMs(ep, idx);
              const isEpRecent = epTimeMs > 0 && (mountedTime - epTimeMs) <= TWO_DAYS_MS;
              const isEpNew = episodes.length > 1 && (
                epTimeMs - createdTimeMs > 120000
                  ? isEpRecent
                  : (idx === episodes.length - 1 && isRecentlyUpdated)
              );
              return (
                <button
                  key={ep.id || idx}
                  type="button"
                  onClick={() => handleEpisodeChange(idx)}
                  style={{
                    padding: '0.65rem 0.5rem',
                    borderRadius: '6px',
                    border: isActive ? '2px solid #00d2d3' : '1px solid rgba(255, 255, 255, 0.1)',
                    backgroundColor: isActive ? 'rgba(0, 210, 211, 0.18)' : 'rgba(255, 255, 255, 0.04)',
                    color: isActive ? '#00d2d3' : 'var(--color-text-light)',
                    fontWeight: isActive ? 800 : 600,
                    fontSize: '0.85rem',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.2rem',
                    boxShadow: isActive ? '0 0 12px rgba(0, 210, 211, 0.35)' : 'none',
                    transition: 'all 0.15s ease'
                  }}
                  title={epTimeMs > 0 ? `${epButtonLabel} (${new Date(epTimeMs).toLocaleDateString('vi-VN')})` : epButtonLabel}
                >
                  <span style={{ fontSize: '0.8rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.25rem', textAlign: 'center', lineHeight: 1.25 }}>
                    {isActive && <Play size={10} fill="#00d2d3" style={{ flexShrink: 0 }} />}
                    {epButtonLabel}
                  </span>
                  {epTimeMs > 0 && (
                    <span style={{
                      fontSize: '0.65rem',
                      color: isActive ? 'rgba(0, 210, 211, 0.85)' : 'var(--color-text-muted)',
                      fontWeight: 500,
                      lineHeight: 1.15
                    }}>
                      {new Date(epTimeMs).toLocaleDateString('vi-VN')}
                    </span>
                  )}
                  {isEpNew && (
                    <span style={{
                      fontSize: '0.58rem',
                      background: 'linear-gradient(135deg, #ef4444 0%, #f97316 100%)',
                      color: '#fff',
                      padding: '1px 5px',
                      borderRadius: '3px',
                      fontWeight: 800,
                      letterSpacing: '0.3px',
                      marginTop: '2px',
                      boxShadow: '0 0 6px rgba(239, 68, 68, 0.6)'
                    }}>
                      🔥 MỚI
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Android and Mobile network guidance */}
      <div className="video-detail-vpn-notice" style={{ border: '1px solid rgba(102, 192, 244, 0.25)', backgroundColor: 'rgba(102, 192, 244, 0.05)' }}>
        <span className="vpn-notice-status" style={{ color: 'var(--color-accent)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
          <Smartphone size={15} /> Mẹo xem trên Android & 4G:
        </span>
        <span className="vpn-notice-text">
          Nhấn nút <strong>"Toàn Màn Hình"</strong> ở trên để phóng to chuẩn không chạm nhầm quảng cáo. Nếu video quay mãi không tải, hãy bấm đổi sang <strong>Server 2 (Vibuxer)</strong> hoặc bật <strong>1.1.1.1 (WARP)</strong> do một số mạng 4G/Wifi chặn máy chủ phát.
        </span>
      </div>



      {/* Video Info */}
      <div className="video-detail-info">
        <div className="video-detail-info-header">
          <h1 className="video-detail-title">
            {video.title} {isSeries && currentEp?.title ? `- ${currentEp.title}` : ''}
          </h1>
          <span className="video-detail-badge" style={isSeries ? { background: 'linear-gradient(135deg, #9333ea, #c084fc)', color: '#fff' } : {}}>
            {isSeries ? `Phim Bộ (${episodes.length} Tập)` : (video.category === 'vam' ? 'VAM' : (video.category === '3d' ? '3D Anime' : (video.category === 'cosplay' ? 'Cosplay' : (video.category === 'jav' || video.category === 'vietsub' ? 'JAV Vietsub' : (video.category === 'hentai' ? 'Hentai' : 'Phim')))))}
          </span>
        </div>

        <div className="video-detail-meta">
          {video.views > 0 && (
            <span className="video-detail-meta-item">
              <Eye size={15} /> {video.views.toLocaleString()} lượt xem
            </span>
          )}
          {(() => {
            const activeEpTimeMs = isSeries && currentEp ? getEpTimeMs(currentEp, currentEpisodeIndex) : 0;
            const displayMetaTimeMs = activeEpTimeMs || bumpTimeMs || createdTimeMs;
            if (!displayMetaTimeMs) return null;
            return (
              <span className="video-detail-meta-item">
                <Calendar size={15} />
                {isSeries && activeEpTimeMs > 0
                  ? `Cập nhật ${currentEp?.title || `Tập ${currentEpisodeIndex + 1}`}: ${new Date(activeEpTimeMs).toLocaleDateString('vi-VN')}`
                  : new Date(displayMetaTimeMs).toLocaleDateString('vi-VN')}
              </span>
            );
          })()}
        </div>

        {(() => {
          const tagsList = Array.isArray(video.tags)
            ? video.tags
            : (typeof video.tags === 'string'
                ? video.tags.split(',').map(t => t.trim()).filter(Boolean)
                : []);
          return tagsList.length > 0 ? (
            <div className="video-detail-tags">
              {tagsList.map((tag, idx) => (
                <span key={idx} className="video-card-tag">
                  <Tag size={11} /> {tag}
                </span>
              ))}
            </div>
          ) : null;
        })()}

        {video.description && (
          <div className="video-detail-description">
            <p>{video.description}</p>
          </div>
        )}

        {/* Action Buttons */}
        <div style={{ marginTop: '1.5rem', display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <ErrorReportButton type="video" itemId={video.id} itemTitle={video.title} />
          
          {downloadUrl && (
            <a 
              href={downloadUrl} 
              target="_blank" 
              rel="noopener noreferrer" 
              className="btn btn-outline"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', borderColor: 'var(--color-accent)', color: 'var(--color-accent)' }}
            >
              <Download size={16} /> Tải Video Này
            </a>
          )}
        </div>

        {/* ĐỀ XUẤT VIDEO NGẪU NHIÊN / CÙNG BỘ */}
        {recommendedVideos.length > 0 && (
          <div className="recommended-videos-section" style={{ marginTop: '3rem', borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '2rem' }}>
            <h3 style={{ marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--color-text-light)' }}>
              <Film size={20} color="var(--color-accent)" />
              Có thể bạn muốn xem
            </h3>
            <div className="videos-grid">
              {recommendedVideos.map(recVideo => (
                <VideoCardItem key={recVideo.id} video={recVideo} />
              ))}
            </div>
          </div>
        )}

        {/* BÌNH LUẬN VIDEO */}
        <div className="video-comments-section" style={{ marginTop: '3rem', borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: '2rem' }}>
          <h3 style={{ marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            Bình luận ({comments.length})
          </h3>
          
          {/* Form write comment */}
          <div style={{ marginBottom: '2rem' }}>
            {!user ? (
              <div style={{ padding: '1.5rem', backgroundColor: 'rgba(255,255,255,0.02)', borderRadius: '8px', textAlign: 'center' }}>
                <p style={{ color: 'var(--color-text-muted)', marginBottom: '1rem' }}>Vui lòng đăng nhập để tham gia bình luận.</p>
                <Link to="/auth" className="btn btn-primary btn-sm">Đăng nhập ngay</Link>
              </div>
            ) : (
              <form onSubmit={handleAddComment} style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
                <div style={{ width: '45px', height: '45px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0, backgroundColor: 'rgba(255,255,255,0.1)' }}>
                  {user.photoURL ? (
                    <img src={user.photoURL} alt="avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-text-light)', fontWeight: 'bold', fontSize: '1.2rem' }}>
                      {(user.username || user.email || 'U')[0].toUpperCase()}
                    </div>
                  )}
                </div>
                <div style={{ flex: 1 }}>
                  <textarea
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    placeholder="Nhập bình luận của bạn (nếu báo lỗi phim, hãy gõ từ 'lỗi' để bot ghi nhận nhé)..."
                    style={{ width: '100%', padding: '1rem', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', backgroundColor: 'rgba(0,0,0,0.2)', color: 'white', minHeight: '80px', resize: 'vertical' }}
                    disabled={submittingComment}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
                    <button type="submit" className="btn btn-primary" disabled={!newComment.trim() || submittingComment}>
                      {submittingComment ? 'Đang gửi...' : 'Gửi bình luận'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>

          {/* Comment list */}
          <div className="video-comments-list" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {comments.length === 0 ? (
              <p style={{ color: 'var(--color-text-muted)', textAlign: 'center', fontStyle: 'italic' }}>Chưa có bình luận nào. Hãy là người đầu tiên!</p>
            ) : (
              comments.map(comment => (
                <div key={comment.id} style={{ display: 'flex', gap: '1rem', padding: '1rem', backgroundColor: 'rgba(255,255,255,0.02)', borderRadius: '8px' }}>
                  <div style={{ width: '40px', height: '40px', borderRadius: '50%', overflow: 'hidden', flexShrink: 0, backgroundColor: 'rgba(255,255,255,0.1)' }}>
                    {comment.authorAvatar ? (
                      <img src={comment.authorAvatar} alt="avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-text-light)', fontWeight: 'bold' }}>
                        {(comment.authorName || 'U')[0].toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.3rem' }}>
                      <span style={{ color: 'var(--color-text-light)', fontWeight: 'bold', fontSize: '0.95rem' }}>{comment.authorName}</span>
                      <span style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem' }}>
                        {comment.createdAt ? new Date(comment.createdAt).toLocaleDateString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </div>
                    <p style={{ color: 'rgba(255,255,255,0.85)', fontSize: '0.95rem', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                      {comment.text}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Back button */}
      <div style={{ marginTop: '2rem' }}>
        <button
          onClick={() => navigate(-1)}
          className="btn btn-outline"
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
        >
          <ArrowLeft size={16} /> Quay lại
        </button>
      </div>
    </div>
  );
}

export default function VideoDetail() {
  const { videoId } = useParams();
  return <VideoDetailContent key={videoId} />;
}
