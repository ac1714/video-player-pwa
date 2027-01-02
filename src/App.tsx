/**
 * Main Application Component
 * 
 * Routes:
 * - /player.html -> Dedicated Fullscreen Video Player (New Tab / Window)
 * - /controller.html or / -> Split View (Controller + Embedded Player Preview) or Controller-only
 */

import React, { useEffect, useState, useRef } from 'react';
import { ExternalLink, X, Volume2, VolumeX } from 'lucide-react';
import { ControllerView } from './components/ControllerView';
import { PlayerView } from './components/PlayerView';
import { ThemeProvider } from './lib/theme';
import { syncChannel, getPopoutUrl } from './lib/syncChannel';
import { getActivePlaybackState, saveActivePlaybackState } from './lib/localStorageState';
import { getMemoryFile } from './lib/db';
import { RemoteView } from './components/RemoteView';
import { getDeviceRole, loadPairing } from './lib/remote/remoteClient';

function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || window.innerWidth < 768;
}

function getInitialViewMode(): 'controller' | 'player' | 'split' | 'remote' {
  if (typeof window === 'undefined') return 'split';
  const path = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const viewParam = params.get('view')?.toLowerCase();
  const modeParam = params.get('mode')?.toLowerCase();
  const hash = typeof window !== 'undefined' ? window.location.hash : '';
  const role = getDeviceRole();
  const hasPairing = !!loadPairing();

  if (
    viewParam === 'remote' ||
    path.includes('remote.html') ||
    hash.includes('pair=') ||
    (role === 'remote' && !viewParam && !path.includes('player') && !path.includes('controller')) ||
    (hasPairing && role !== 'full' && !viewParam && !path.includes('player') && !path.includes('controller'))
  ) {
    return 'remote';
  }

  // When installed on a phone as a standalone PWA, default to Remote control unless full mode was chosen
  const isStandalone = typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone === true);
  if (isStandalone && isMobileDevice() && role !== 'full' && !viewParam && !path.includes('player') && !path.includes('controller')) {
    return 'remote';
  }

  if (
    path.includes('player.html') ||
    viewParam === 'player' ||
    modeParam === 'external' ||
    modeParam === 'player' ||
    params.has('popout')
  ) {
    return 'player';
  }
  if (path.includes('controller.html') || viewParam === 'controller' || viewParam === 'manage') {
    return 'controller';
  }
  return 'split';
}

export default function App() {
  const [viewMode, setViewMode] = useState<'controller' | 'player' | 'split' | 'remote'>(getInitialViewMode);
  const [activeTrackId, setActiveTrackId] = useState<string>(() => getActivePlaybackState().trackId || '');
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);
  const [isExternalActive, setIsExternalActive] = useState<boolean>(false);
  const [mirrorAudioEnabled, setMirrorAudioEnabled] = useState<boolean>(false);

  const latestTrackIdRef = useRef<string>(getActivePlaybackState().trackId || '');
  const latestTimeRef = useRef<number>(getActivePlaybackState().lastTime || 0);

  // Detect route based on URL path or search query parameter
  useEffect(() => {
    const handlePopState = () => {
      setViewMode(getInitialViewMode());
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Listen to track load and state changes to update active track and popout state
  useEffect(() => {
    const unsub = syncChannel.subscribe((msg) => {
      if (msg.type === 'LOAD_TRACK' && msg.payload.trackId) {
        setActiveTrackId(msg.payload.trackId);
        latestTrackIdRef.current = msg.payload.trackId;
        if (msg.payload.currentTime !== undefined) {
          latestTimeRef.current = msg.payload.currentTime;
        }
      } else if (msg.type === 'PROVIDE_TRACK_DATA' && msg.payload.trackId) {
        setActiveTrackId(msg.payload.trackId);
        latestTrackIdRef.current = msg.payload.trackId;
      } else if (msg.type === 'TIME_UPDATE' && msg.payload?.trackId) {
        setActiveTrackId(msg.payload.trackId);
        latestTrackIdRef.current = msg.payload.trackId;
        if (msg.payload.currentTime !== undefined) {
          latestTimeRef.current = msg.payload.currentTime;
        }
        if (msg.payload?.isPopout && viewMode !== 'player') {
          setIsExternalActive(true);
          const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
          if (videoEl && !mirrorAudioEnabled) {
            try {
              videoEl.muted = true;
            } catch {}
          }
        }
      } else if (msg.type === 'SYNC_PONG' && msg.payload?.trackId) {
        setActiveTrackId(msg.payload.trackId);
        latestTrackIdRef.current = msg.payload.trackId;
        if (msg.payload.currentTime !== undefined) {
          latestTimeRef.current = msg.payload.currentTime;
        }
        if (msg.payload?.isPopout && viewMode !== 'player') {
          setIsExternalActive(true);
          const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
          if (videoEl && !mirrorAudioEnabled) {
            try {
              videoEl.muted = true;
            } catch {}
          }
        }
      } else if (msg.type === 'PLAYER_CONNECTED' && msg.payload?.isPopout) {
        if (viewMode !== 'player') {
          setIsExternalActive(true);
          const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
          if (videoEl && !mirrorAudioEnabled) {
            try {
              videoEl.muted = true;
            } catch {}
          }
        }
      } else if (msg.type === 'PLAYER_DISCONNECTED' && msg.payload?.isPopout) {
        setIsExternalActive(false);
        // Automatically switch to split view so the video player is visible and mounted
        setViewMode('split');
        const state = getActivePlaybackState();
        const targetTrackId = msg.payload?.trackId || latestTrackIdRef.current || state.trackId || activeTrackId;
        const resumeTime = (msg.payload?.currentTime !== undefined && msg.payload.currentTime > 0)
          ? msg.payload.currentTime
          : (latestTimeRef.current > 0 ? latestTimeRef.current : (state.lastTime || state.currentTime || 0));
        if (targetTrackId) {
          saveActivePlaybackState({ trackId: targetTrackId, isPlaying: true, lastTime: resumeTime });
          setTimeout(() => {
            syncChannel.post({
              type: 'LOAD_TRACK',
              payload: {
                trackId: targetTrackId,
                autoPlay: true,
                currentTime: resumeTime,
              },
            });
          }, 80);
        }
      } else if (msg.type === 'BRING_PLAYBACK_HERE') {
        setIsExternalActive(false);
        setViewMode('split');
        const state = getActivePlaybackState();
        const targetTrackId = msg.payload?.trackId || latestTrackIdRef.current || state.trackId || activeTrackId;
        const resumeTime = (msg.payload?.currentTime !== undefined && msg.payload.currentTime > 0)
          ? msg.payload.currentTime
          : (latestTimeRef.current > 0 ? latestTimeRef.current : (state.lastTime || state.currentTime || 0));
        if (targetTrackId) {
          saveActivePlaybackState({ trackId: targetTrackId, isPlaying: true, lastTime: resumeTime });
        }
      }
    });

    return () => {
      unsub();
    };
  }, [activeTrackId]);

  const handleOpenPopout = (trackIdToOpen?: string, timeToOpen?: number) => {
    const videoEl = typeof document !== 'undefined'
      ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null)
      : null;
    const liveTime =
      timeToOpen !== undefined && timeToOpen > 0
        ? timeToOpen
        : videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0
        ? videoEl.currentTime
        : latestTimeRef.current > 0
        ? latestTimeRef.current
        : (window as any).__PWA_ACTIVE_TRACK_TIME__ || getActivePlaybackState().lastTime || 0;

    const targetId = trackIdToOpen || activeTrackId || latestTrackIdRef.current || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId;
    const mem = targetId ? getMemoryFile(targetId) : undefined;
    const activeBlob = mem?.file || (window as any).__PWA_ACTIVE_MEDIA_BLOB__;

    // 1. Open new tab FIRST while user click gesture token is guaranteed active (avoids popup blockers)
    const res = syncChannel.openPopoutWindow(targetId, liveTime, activeBlob);
    if (res.win) {
      syncChannel.registerPopoutWindow(res.win);
    }

    // 2. Keep Management preview playing in sync, muted by default to avoid double-audio echo
    if (videoEl && !mirrorAudioEnabled) {
      try {
        videoEl.muted = true;
      } catch {}
    }

    if (targetId) {
      saveActivePlaybackState({ trackId: targetId, isPlaying: true, lastTime: liveTime, currentTime: liveTime });
      (window as any).__PWA_ACTIVE_TRACK_ID__ = targetId;
      (window as any).__PWA_ACTIVE_TRACK_TIME__ = liveTime;
      syncChannel.post({ type: 'LOAD_TRACK', payload: { trackId: targetId, autoPlay: true, currentTime: liveTime, blob: activeBlob } });
    }
    setIsExternalActive(true);
  };

  const handleCopyPlayerUrl = () => {
    const url = getPopoutUrl(activeTrackId || undefined);
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    }
  };

  return (
    <ThemeProvider>
      {viewMode === 'remote' ? (
        <RemoteView />
      ) : viewMode === 'player' ? (
        <PlayerView />
      ) : (
        <div className="flex flex-col min-h-screen bg-neutral-100 dark:bg-black text-neutral-900 dark:text-neutral-100 transition-colors">
          <div
            className={`flex-1 flex flex-col min-h-screen ${
              viewMode === 'split' ? 'lg:grid lg:grid-cols-12' : ''
            }`}
          >
            {/* Controller Column (Catalog, Playlists, Ingestion) */}
            <div
              className={`overflow-y-auto ${
                viewMode === 'split'
                  ? 'lg:col-span-7 xl:col-span-7 border-r border-neutral-200 dark:border-neutral-800 order-2 lg:order-1'
                  : 'flex-1 w-full order-1'
              }`}
            >
              <ControllerView
                onOpenPlayerInNewTab={handleOpenPopout}
                onToggleSplitMode={() =>
                  setViewMode(viewMode === 'split' ? 'controller' : 'split')
                }
                isSplitMode={viewMode === 'split'}
                viewMode={viewMode}
                onSetViewMode={setViewMode}
              />
            </div>

            {/* Video Player Column (Frameless pure-black preview with hover-only corner controls) */}
            {viewMode === 'split' && (
              <div className="group lg:col-span-5 xl:col-span-5 h-[280px] sm:h-[360px] lg:h-[calc(100vh-4.75rem)] sticky top-0 bg-black flex flex-col z-20 order-1 lg:order-2">
                {/* Hover-only floating icon controls */}
                <div className="absolute top-3 right-3 z-30 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
                  {isExternalActive && (
                    <button
                      id="split-mirror-audio-btn"
                      onClick={() => {
                        setMirrorAudioEnabled((prev) => {
                          const next = !prev;
                          const videoEl = document.getElementById('pwa-main-video-element') as HTMLVideoElement | null;
                          if (videoEl) {
                            videoEl.muted = !next;
                          }
                          return next;
                        });
                      }}
                      className={`p-2 rounded-full backdrop-blur-md transition cursor-pointer ${
                        mirrorAudioEnabled
                          ? 'bg-amber-500 text-black'
                          : 'bg-black/70 text-white/80 hover:text-white hover:bg-black/90'
                      }`}
                      title={mirrorAudioEnabled ? 'Mute preview' : 'Unmute preview'}
                      aria-label={mirrorAudioEnabled ? 'Mute preview' : 'Unmute preview'}
                    >
                      {mirrorAudioEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  <a
                    id="split-pop-out-btn"
                    href={getPopoutUrl(activeTrackId || undefined)}
                    target="_blank"
                    rel="opener"
                    onMouseEnter={(e) => {
                      const videoEl = document.getElementById('pwa-main-video-element') as HTMLVideoElement | null;
                      const cur = videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : undefined;
                      const tid = activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId;
                      e.currentTarget.href = getPopoutUrl(tid, cur);
                    }}
                    onMouseDown={(e) => {
                      const videoEl = document.getElementById('pwa-main-video-element') as HTMLVideoElement | null;
                      const cur = videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : undefined;
                      const tid = activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId;
                      e.currentTarget.href = getPopoutUrl(tid, cur);
                    }}
                    onClick={(e) => {
                      const videoEl = document.getElementById('pwa-main-video-element') as HTMLVideoElement | null;
                      const cur = videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : undefined;
                      const tid = activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId;
                      e.currentTarget.href = getPopoutUrl(tid, cur);
                      if (tid) {
                        saveActivePlaybackState({ trackId: tid, isPlaying: true, lastTime: cur, currentTime: cur });
                        (window as any).__PWA_ACTIVE_TRACK_ID__ = tid;
                        (window as any).__PWA_ACTIVE_TRACK_TIME__ = cur || 0;
                      }
                      if (videoEl && !mirrorAudioEnabled) {
                        try {
                          videoEl.muted = true;
                        } catch {}
                      }
                      setIsExternalActive(true);
                    }}
                    className="p-2 rounded-full bg-black/70 hover:bg-black/90 text-white/80 hover:text-amber-400 backdrop-blur-md transition cursor-pointer"
                    title="Open Player Window"
                    aria-label="Open Player Window"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <button
                    onClick={() => setViewMode('controller')}
                    className="p-2 rounded-full bg-black/70 hover:bg-black/90 text-white/80 hover:text-white backdrop-blur-md transition cursor-pointer"
                    title="Hide preview"
                    aria-label="Hide preview"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex-1 min-h-0 relative">
                  <PlayerView
                    embedded={true}
                    isExternalActive={isExternalActive}
                    mirrorPlayback={true}
                    mirrorAudioEnabled={mirrorAudioEnabled}
                    onOpenPopout={() => handleOpenPopout()}
                    onBringBack={() => {
                      setIsExternalActive(false);
                      setViewMode('split');
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </ThemeProvider>
  );
}
