import { useEffect } from 'react';
import { Wrench, X, Clock } from 'lucide-react';

// Set to false when game download maintenance ends
export const GAME_DOWNLOAD_MAINTENANCE = true;

/**
 * Shared modal shown when users click game download buttons during temporary maintenance.
 */
function GameDownloadMaintenanceModal({ isOpen, onClose, gameTitle = '' }) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="error-report-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-maintenance-title"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(6, 10, 18, 0.78)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
        zIndex: 10000
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '430px',
          backgroundColor: 'var(--color-bg-secondary, #131c2b)',
          border: '1px solid rgba(251, 191, 36, 0.35)',
          borderRadius: '14px',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.55)',
          overflow: 'hidden'
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '1rem 1.25rem',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.14), rgba(234, 88, 12, 0.06))'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '9px',
                backgroundColor: 'rgba(245, 158, 11, 0.18)',
                border: '1px solid rgba(251, 191, 36, 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fbbf24'
              }}
            >
              <Wrench size={18} />
            </div>
            <h3
              id="game-maintenance-title"
              style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#fff' }}
            >
              Thông báo bảo trì
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng thông báo bảo trì"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--color-text-muted)',
              cursor: 'pointer',
              padding: '0.25rem',
              display: 'inline-flex',
              borderRadius: '6px'
            }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: '1.35rem 1.25rem', textAlign: 'center' }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              padding: '0.3rem 0.75rem',
              borderRadius: '999px',
              backgroundColor: 'rgba(251, 191, 36, 0.12)',
              border: '1px solid rgba(251, 191, 36, 0.3)',
              color: '#fbbf24',
              fontSize: '0.78rem',
              fontWeight: 700,
              marginBottom: '0.9rem'
            }}
          >
            <Clock size={14} /> ĐANG BẢO TRÌ HỆ THỐNG TẢI GAME
          </div>

          {gameTitle && (
            <div
              style={{
                color: 'var(--color-text-light)',
                fontWeight: 700,
                fontSize: '0.98rem',
                marginBottom: '0.6rem'
              }}
            >
              {gameTitle}
            </div>
          )}

          <p
            style={{
              color: 'var(--color-text-muted)',
              fontSize: '0.92rem',
              lineHeight: 1.6,
              margin: '0 0 1.25rem'
            }}
          >
            Chức năng tải game hiện đang tạm thời bảo trì để cập nhật và nâng cấp liên kết tải xuống. Mong bạn thông cảm và vui lòng quay lại sau!
          </p>

          <button
            type="button"
            onClick={onClose}
            className="btn btn-primary"
            style={{
              width: '100%',
              justifyContent: 'center',
              padding: '0.75rem 1rem',
              borderRadius: '8px',
              fontWeight: 700
            }}
          >
            Đã hiểu
          </button>
        </div>
      </div>
    </div>
  );
}

export default GameDownloadMaintenanceModal;
