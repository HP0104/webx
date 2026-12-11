import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Download, ArrowLeft, Monitor, Smartphone, History, Calendar } from 'lucide-react';
import { useAppContext } from '../App';
import { db } from '../firebase';
import { doc, updateDoc, increment } from 'firebase/firestore';
import { findGameByRouteParam, getGamePath, createGameSlug } from '../utils/gameRoutes';
import { getSafeHttpUrl } from '../utils/urlUtils';
import ErrorReportButton from '../components/ErrorReportButton';
import GameDownloadMaintenanceModal, { GAME_DOWNLOAD_MAINTENANCE } from '../components/GameDownloadMaintenanceModal';

function GameDetail() {
  const { gameSlug } = useParams();
  const navigate = useNavigate();
  const { games, loadingGames } = useAppContext();
  const [showMaintenanceModal, setShowMaintenanceModal] = useState(false);
  
  const game = findGameByRouteParam(games, gameSlug);

  useEffect(() => {
    if (!game || gameSlug === createGameSlug(game)) return;
    navigate(getGamePath(game), { replace: true });
  }, [game, gameSlug, navigate]);

  // Tự động tăng lượt xem (views) khi người dùng truy cập trang chi tiết game này
  useEffect(() => {
    if (!game?.id) return;
    try {
      const viewedKey = `game_viewed_${game.id}`;
      if (sessionStorage.getItem(viewedKey)) return;
      sessionStorage.setItem(viewedKey, '1');
    } catch {}

    const incrementViews = async () => {
      try {
        const gameRef = doc(db, 'games', game.id.toString());
        await updateDoc(gameRef, {
          views: increment(1)
        });
      } catch (err) {
        console.warn("Failed to increment views:", err.message);
      }
    };
    incrementViews();
  }, [game?.id]);

  if (!game) {
    if (loadingGames) {
      return (
        <div style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1rem', color: 'var(--color-text-muted)' }}>
          <div className="loading-spinner" />
          <span>Đang nạp dữ liệu trò chơi...</span>
        </div>
      );
    }
    return (
      <div className="container" style={{ padding: '4rem 1.5rem', textAlign: 'center' }}>
        <h2 style={{ color: 'var(--color-text-light)', marginBottom: '0.5rem' }}>Không tìm thấy game!</h2>
        <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem' }}>Trò chơi này không tồn tại hoặc đã được gỡ bỏ.</p>
        <button onClick={() => navigate('/games')} className="btn btn-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
          <ArrowLeft size={16} /> Quay lại kho game
        </button>
      </div>
    );
  }

  return (
    <div className="game-detail-page" style={{ maxWidth: '1000px', margin: '0 auto', paddingBottom: '4rem' }}>
      <button onClick={() => navigate(-1)} className="btn" style={{ background: 'transparent', color: 'var(--color-text-muted)', marginBottom: '1.5rem', padding: '0' }}>
        <ArrowLeft size={20} /> Quay lại
      </button>
      
      <div className="card" style={{ padding: '0', overflow: 'hidden' }}>
        <img
          className="detail-hero-image"
          src={game.image || 'https://placehold.co/640x360/1a1a2e/66c0f4?text=No+Image'}
          alt={game.title}
          style={{ width: '100%', height: '400px', objectFit: 'cover' }}
          onError={(e) => {
            e.currentTarget.src = 'https://placehold.co/640x360/1a1a2e/66c0f4?text=No+Image';
          }}
        />
        
        <div className="detail-body-grid" style={{ padding: '2rem', display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '2rem' }}>
          <div>
            <h1 style={{ color: 'var(--color-text-light)', fontSize: '2.5rem', marginBottom: '1rem' }}>{game.title}</h1>
            
            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
              {game.tags && (Array.isArray(game.tags) ? game.tags : (typeof game.tags === 'string' ? game.tags.split(',') : [])).map((tag, idx) => (
                <span key={idx} style={{ fontSize: '0.9rem', padding: '0.3rem 0.8rem', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: '2px', color: 'var(--color-text-muted)' }}>
                  {typeof tag === 'string' ? tag.trim() : tag}
                </span>
              ))}
            </div>

            <p style={{ color: 'var(--color-text-main)', fontSize: '1.1rem', lineHeight: '1.8', marginBottom: '2rem' }}>
              {game.description}
            </p>

            <div className="detail-info-list" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '1rem', color: 'var(--color-text-muted)', fontSize: '0.9rem', marginBottom: '2rem' }}>
              <span>Nhà phát triển:</span>
              <span style={{ color: 'var(--color-accent)' }}>{game.developer}</span>
              
              <span>Lượt xem:</span>
              <span style={{ color: '#ff6262', fontWeight: 'bold' }}>🔥 {(game.views || 0).toLocaleString('vi-VN')} lượt xem</span>

              <span>Ngày phát hành:</span>
              <span>{game.releaseDate}</span>

              {game.updatedAt && (
                <>
                  <span>Cập nhật mới nhất:</span>
                  <span style={{ color: 'var(--color-success)', fontWeight: 'bold' }}>
                    {new Date(game.updatedAt).toLocaleDateString('vi-VN', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </span>
                </>
              )}
            </div>

            {/* Ảnh Minh Họa Section */}
            <div style={{ marginTop: '3rem' }}>
              <h3 style={{ color: 'var(--color-text-light)', marginBottom: '1.5rem', fontSize: '1.2rem', fontWeight: '600', borderLeft: '4px solid var(--color-accent)', paddingLeft: '1rem' }}>
                Ảnh Minh Họa
              </h3>
              <div className="detail-screenshot-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '1rem' }}>
                {game.screenshots && (Array.isArray(game.screenshots) ? game.screenshots : game.screenshots.split(',')).map((src, i) => {
                  const safeSrc = getSafeHttpUrl(src);
                  if (!safeSrc) return null;
                  return (
                    <div key={i} style={{ borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--color-border)', transition: 'transform 0.3s ease' }} onMouseOver={e => e.currentTarget.style.transform = 'scale(1.02)'} onMouseOut={e => e.currentTarget.style.transform = 'scale(1)'}>
                      <img src={safeSrc} alt={`screenshot-${i}`} style={{ width: '100%', aspectRatio: '16/9', objectFit: 'cover', cursor: 'pointer' }} onClick={() => window.open(safeSrc, '_blank', 'noopener,noreferrer')} />
                    </div>
                  );
                })}
                {!game.screenshots && (
                  <div style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem', fontStyle: 'italic' }}>Chưa có ảnh minh họa cho trò chơi này.</div>
                )}
              </div>
            </div>

            {/* Cấu hình hệ thống */}
            <div style={{ marginTop: '3rem', backgroundColor: 'var(--color-bg-secondary)', padding: '1.5rem', borderRadius: '12px', border: '1px solid var(--color-border)' }}>
              <h3 style={{ color: 'var(--color-text-light)', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Monitor size={20} color="var(--color-accent)" /> Cấu hình Yêu cầu Hệ thống
              </h3>
              <div style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem', lineHeight: '1.8', whiteSpace: 'pre-wrap' }}>
                {game.systemRequirements ? (
                  game.systemRequirements.split('\n').map((line, i) => (
                    <div key={i} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)', padding: '0.3rem 0' }}>{line}</div>
                  ))
                ) : (
                  'Chưa có thông tin cấu hình cho trò chơi này.'
                )}
              </div>

              {(game.androidGuide || game.androidSupport) && (
                <div style={{ marginTop: '1.25rem', paddingTop: '1.1rem', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                    <Smartphone size={18} color={game.androidSupport === 'native' ? '#52c41a' : game.androidSupport === 'emulator' ? '#faad14' : '#8c8c8c'} />
                    <strong style={{ color: 'var(--color-text-light)', fontSize: '0.95rem' }}>Chơi trên Android:</strong>
                    <span style={{
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      padding: '0.15rem 0.55rem',
                      borderRadius: '999px',
                      backgroundColor: game.androidSupport === 'native'
                        ? 'rgba(82, 196, 26, 0.15)'
                        : game.androidSupport === 'emulator'
                          ? 'rgba(250, 173, 20, 0.15)'
                          : 'rgba(255, 255, 255, 0.08)',
                      color: game.androidSupport === 'native'
                        ? '#73d13d'
                        : game.androidSupport === 'emulator'
                          ? '#ffd666'
                          : 'var(--color-text-muted)'
                    }}>
                      {game.androidSupport === 'native'
                        ? 'Có bản Android (APK)'
                        : game.androidSupport === 'emulator'
                          ? 'Chơi qua giả lập'
                          : 'Chỉ hỗ trợ PC'}
                    </span>
                  </div>
                  {game.androidGuide && (
                    <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: '0.88rem', lineHeight: 1.65 }}>
                      {game.androidGuide}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Lịch sử Cập nhật (Timeline) Section */}
            <div style={{ 
              marginTop: '3rem', 
              backgroundColor: 'var(--color-bg-secondary)', 
              padding: '1.5rem', 
              borderRadius: '12px', 
              border: '1px solid var(--color-border)', 
              position: 'relative' 
            }}>
              <h3 style={{ 
                color: 'var(--color-text-light)', 
                marginBottom: '1.5rem', 
                display: 'flex', 
                alignItems: 'center', 
                gap: '0.5rem', 
                borderBottom: '1px solid rgba(255,255,255,0.05)', 
                paddingBottom: '0.8rem' 
              }}>
                <History size={20} color="var(--color-accent)" /> Lịch sử Cập nhật Trò chơi
              </h3>
              
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', position: 'relative', paddingLeft: '1.5rem' }}>
                {/* Timeline vertical track line */}
                <div style={{ 
                  position: 'absolute', 
                  left: '6px', 
                  top: '8px', 
                  bottom: '8px', 
                  width: '2px', 
                  background: 'linear-gradient(to bottom, var(--color-accent) 0%, rgba(102, 192, 244, 0.05) 100%)' 
                }} />

                {((game.updateHistory && Array.isArray(game.updateHistory)) ? game.updateHistory : [
                  { version: 'v1.0', date: game.releaseDate || '15/05/2026', content: 'Phiên bản đầu tiên được phát hành chính thức!' }
                ]).map((log, i) => (
                  <div key={i} style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {/* Bullet circle dot */}
                    <div style={{
                      position: 'absolute',
                      left: '-23px',
                      top: '4px',
                      width: '10px',
                      height: '10px',
                      borderRadius: '50%',
                      backgroundColor: i === 0 ? 'var(--color-accent)' : '#434b57',
                      border: i === 0 ? '2px solid rgba(102, 192, 244, 0.4)' : '2px solid rgba(255,255,255,0.05)',
                      boxShadow: i === 0 ? '0 0 10px var(--color-accent)' : 'none'
                    }} />

                    {/* Version & Date row */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
                      <span style={{
                        fontSize: '0.8rem',
                        fontWeight: 'bold',
                        color: 'white',
                        background: 'linear-gradient(135deg, rgba(102,192,244,0.3) 0%, rgba(102,192,244,0.05) 100%)',
                        border: '1px solid rgba(102, 192, 244, 0.3)',
                        padding: '0.15rem 0.6rem',
                        borderRadius: '12px'
                      }}>
                        {log.version}
                      </span>
                      <span style={{ color: 'var(--color-text-muted)', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                        <Calendar size={12} /> {log.date}
                      </span>
                    </div>

                    {/* Log description */}
                    <div style={{ 
                      color: 'var(--color-text-main)', 
                      fontSize: '0.9rem', 
                      lineHeight: '1.6', 
                      whiteSpace: 'pre-wrap', 
                      backgroundColor: 'rgba(255,255,255,0.01)', 
                      padding: '0.8rem', 
                      borderRadius: '6px', 
                      border: '1px solid rgba(255,255,255,0.02)' 
                    }}>
                      {log.content}
                    </div>
                  </div>
                ))}
              </div>
            </div>

          </div>

          <div className="detail-buy-panel" style={{ position: 'sticky', top: '100px', backgroundColor: 'var(--color-bg-secondary)', padding: '1.5rem', borderRadius: '12px', height: 'fit-content', border: '1px solid var(--color-border)' }}>
            <h2 style={{ color: 'var(--color-text-light)', marginBottom: '1.5rem', fontSize: '1.2rem' }}>Tải {game.title}</h2>
            {(() => {
              const safeDownloadUrl = getSafeHttpUrl(game.downloadUrl);
              const safeAndroidUrl = getSafeHttpUrl(game.androidDownloadUrl);
              const hasBothInSharedFolder = !safeAndroidUrl && Boolean(game.is18Pc) && Boolean(game.is18Android || game.androidSupport === 'native');

              if (safeAndroidUrl) {
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <a
                      href={GAME_DOWNLOAD_MAINTENANCE ? '#' : (safeDownloadUrl || '#')}
                      target={GAME_DOWNLOAD_MAINTENANCE || !safeDownloadUrl ? "_self" : "_blank"}
                      rel="noopener noreferrer"
                      className="btn btn-primary"
                      style={{ display: 'flex', width: '100%', justifyContent: 'center', padding: '0.95rem', borderRadius: '8px', opacity: safeDownloadUrl || GAME_DOWNLOAD_MAINTENANCE ? 1 : 0.6 }}
                      onClick={(e) => {
                        if (GAME_DOWNLOAD_MAINTENANCE) {
                          e.preventDefault();
                          setShowMaintenanceModal(true);
                          return;
                        }
                        if (!safeDownloadUrl) {
                          e.preventDefault();
                          alert('Link tải bản PC hiện chưa được cập nhật hoặc không hợp lệ.');
                        }
                      }}
                    >
                      <Monitor size={19} /> Tải bản PC
                    </a>
                    <a
                      href={GAME_DOWNLOAD_MAINTENANCE ? '#' : safeAndroidUrl}
                      target={GAME_DOWNLOAD_MAINTENANCE ? "_self" : "_blank"}
                      rel="noopener noreferrer"
                      className="btn"
                      style={{ display: 'flex', width: '100%', justifyContent: 'center', padding: '0.95rem', borderRadius: '8px', backgroundColor: 'rgba(82, 196, 26, 0.16)', color: '#73d13d', border: '1px solid rgba(82, 196, 26, 0.45)', fontWeight: 700 }}
                      onClick={(e) => {
                        if (GAME_DOWNLOAD_MAINTENANCE) {
                          e.preventDefault();
                          setShowMaintenanceModal(true);
                        }
                      }}
                    >
                      <Smartphone size={19} /> Tải bản Android
                    </a>
                  </div>
                );
              }

              return (
                <a
                  href={GAME_DOWNLOAD_MAINTENANCE ? '#' : (safeDownloadUrl || '#')}
                  target={GAME_DOWNLOAD_MAINTENANCE || !safeDownloadUrl ? "_self" : "_blank"}
                  rel="noopener noreferrer"
                  className="btn btn-primary"
                  style={{ display: 'flex', width: '100%', justifyContent: 'center', padding: '1rem', borderRadius: '8px', opacity: safeDownloadUrl || GAME_DOWNLOAD_MAINTENANCE ? 1 : 0.6 }}
                  onClick={(e) => {
                    if (GAME_DOWNLOAD_MAINTENANCE) {
                      e.preventDefault();
                      setShowMaintenanceModal(true);
                      return;
                    }
                    if (!safeDownloadUrl) {
                      e.preventDefault();
                      alert('Link tải game hiện chưa được cập nhật hoặc không hợp lệ.');
                    }
                  }}
                >
                  <Download size={20} /> {hasBothInSharedFolder ? 'Tải xuống ngay (PC + Android)' : 'Tải xuống ngay'}
                </a>
              );
            })()}

            <div style={{ marginTop: '1rem', color: 'var(--color-text-light)', fontSize: '0.9rem', textAlign: 'center', lineHeight: 1.5 }}>
              Mật khẩu giải nén là: <strong>web18p.xyz</strong>
            </div>

            {/* Error Report Button */}
            <div style={{ marginTop: '1rem', display: 'flex', justifyContent: 'center' }}>
              <ErrorReportButton type="game" itemId={game.id} itemTitle={game.title} />
            </div>
          </div>
        </div>
      </div>

      <GameDownloadMaintenanceModal
        isOpen={showMaintenanceModal}
        onClose={() => setShowMaintenanceModal(false)}
        gameTitle={game.title}
      />
    </div>
  );
}

export default GameDetail;
