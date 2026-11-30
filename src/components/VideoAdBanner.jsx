import { useState, useEffect, useRef } from 'react';
import { useNetworkQuality } from '../utils/networkUtils';
import { Wifi } from 'lucide-react';

/**
 * Component Quảng cáo Video Outstream (In-Page Video)
 * Chỉ chạy khi config.enabled !== false và không tự động lặp VAST vô hạn.
 */
export default function VideoAdBanner({ config }) {
  const networkStatus = useNetworkQuality();
  const videoPlayerRef = useRef(null);
  const fluidPlayerInstance = useRef(null);
  const [hasError, setHasError] = useState(false);
  const [isCompleted, setIsCompleted] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() => (
    typeof window !== 'undefined' && window.innerWidth > 1024
  ));

  useEffect(() => {
    const handleResize = () => {
      setIsDesktop(window.innerWidth > 1024);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isEnabled = config?.enabled !== false && Boolean(config?.vastUrl || config?.zoneId);
  const shouldPlayVideo = isEnabled && networkStatus.canStreamVideo && isDesktop && !isCompleted;

  useEffect(() => {
    if (!shouldPlayVideo) {
      if (fluidPlayerInstance.current) {
        try {
          fluidPlayerInstance.current.destroy();
        } catch {
          // ignore
        }
        fluidPlayerInstance.current = null;
      }
      return;
    }

    if (!videoPlayerRef.current) return;

    const videoEl = videoPlayerRef.current;
    let isCancelled = false;

    const finishPlayback = () => {
      if (!isCancelled) {
        setIsCompleted(true);
      }
    };

    if (fluidPlayerInstance.current) {
      try {
        fluidPlayerInstance.current.destroy();
      } catch {
        // ignore
      }
      fluidPlayerInstance.current = null;
    }

    const initPlayer = async () => {
      try {
        const [{ default: fluidPlayer }] = await Promise.all([
          import('fluid-player'),
          import('fluid-player/src/css/fluidplayer.css')
        ]);

        if (isCancelled || !videoPlayerRef.current) return;

        const vastUrl = config?.vastUrl || `https://s.magsrv.com/v1/vast.php?idz=${config?.zoneId}`;

        fluidPlayerInstance.current = fluidPlayer(videoPlayerRef.current, {
          layoutControls: {
            controlsBarText: 'Video tài trợ',
            allowTheatre: false,
            playPauseAnimation: false,
            playButtonShowing: true,
            fillToContainer: true,
            autoPlay: true,
            mute: true,
            keyboardControl: false,
          },
          vastOptions: {
            allowVPAID: true,
            adList: [
              {
                roll: 'preRoll',
                vastTag: vastUrl,
              },
            ],
            vastAdvanced: {
              vastVideoEndedCallback: finishPlayback,
              vastVideoSkippedCallback: finishPlayback,
              noVastVideoCallback: finishPlayback,
            },
          },
        });

        videoEl?.addEventListener('ended', finishPlayback);

        setHasError((prev) => (prev ? false : prev));
      } catch (err) {
        console.warn('Không thể khởi tạo Fluid Player cho Video Ad:', err);
        setHasError(true);
      }
    };

    initPlayer();

    return () => {
      isCancelled = true;
      videoEl?.removeEventListener('ended', finishPlayback);
      if (fluidPlayerInstance.current) {
        try {
          fluidPlayerInstance.current.destroy();
        } catch {
          // ignore
        }
        fluidPlayerInstance.current = null;
      }
    };
  }, [shouldPlayVideo, config?.vastUrl, config?.zoneId]);

  if (!isEnabled || !isDesktop || !networkStatus.canStreamVideo || hasError || isCompleted) {
    return null;
  }

  return (
    <div
      style={{
        width: '100%',
        position: 'relative',
        borderRadius: '12px',
        overflow: 'hidden',
        backgroundColor: '#0a0a0c',
        border: '1px solid var(--color-border)',
        boxShadow: '0 4px 20px rgba(0, 0, 0, 0.35)',
      }}
    >
      {/* Header bar nhỏ gọn trên video */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          zIndex: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '4px 8px',
          background: 'linear-gradient(to bottom, rgba(0,0,0,0.7) 0%, rgba(0,0,0,0) 100%)',
          pointerEvents: 'none',
        }}
      >
        {/* Huy hiệu tình trạng mạng */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            fontSize: '0.65rem',
            color: '#4ade80',
            fontWeight: 500,
            textShadow: '0 1px 2px rgba(0,0,0,0.8)',
          }}
        >
          <Wifi size={11} />
          <span>Video tài trợ</span>
        </div>

        {/* Nhãn Tài trợ */}
        <span
          style={{
            background: 'rgba(0, 0, 0, 0.6)',
            color: 'rgba(255, 255, 255, 0.6)',
            fontSize: '0.6rem',
            padding: '2px 5px',
            borderRadius: '4px',
            lineHeight: 1,
            border: '1px solid rgba(255, 255, 255, 0.1)',
          }}
        >
          Tài trợ
        </span>
      </div>

      {/* Container video player */}
      <div
        style={{
          width: '100%',
          aspectRatio: config?.aspectRatio || '16/9',
          minHeight: config?.minHeight || '230px',
          backgroundColor: '#000',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <video
          ref={videoPlayerRef}
          style={{ width: '100%', height: '100%', display: 'block' }}
          playsInline
          muted
        />
      </div>
    </div>
  );
}
