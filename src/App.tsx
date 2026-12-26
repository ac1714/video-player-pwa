/**
 * Main Application Component
 * 
 * Routes:
 * - /player.html -> Dedicated Fullscreen Video Player (New Tab / Window)
 * - /controller.html or / -> Split View (Controller + Embedded Player Preview) or Controller-only
 */

import React, { useEffect, useState, useRef } from 'react';
import { ExternalLink, Sliders, X, Copy, Check } from 'lucide-react';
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
          <div className="flex-1 flex flex-col lg:grid lg:grid-cols-12 min-h-screen">
            {/* Controller Column (Catalog, Playlists, Ingestion) */}
            <div
              className={`border-r border-neutral-200 dark:border-neutral-800 overflow-y-auto ${
                viewMode === 'split'
                  ? 'lg:col-span-7 xl:col-span-7 order-2 lg:order-1'
                  : 'w-full order-1'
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

            {/* Video Player Column (Visible in Split mode) */}
            {viewMode === 'split' && (
              <div className="lg:col-span-5 xl:col-span-5 h-[340px] sm:h-[420px] lg:h-[calc(100vh-5.5rem)] sticky top-0 bg-black p-3 sm:p-4 flex flex-col z-20 order-1 lg:order-2 border-b lg:border-b-0 border-neutral-800">
                <div className="flex items-center justify-between pb-2 text-xs text-neutral-400 gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-neutral-200 truncate">Management Preview</span>
                    {isExternalActive && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[10px] font-semibold">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        Synced with Player Window
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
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
                        className={`px-2 py-1 rounded-md border text-[11px] font-semibold transition cursor-pointer ${
                          mirrorAudioEnabled
                            ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                            : 'border-neutral-700 text-neutral-400 hover:text-white'
                        }`}
                        title="Toggle audio in this Management preview while Player Window is open"
                      >
                        {mirrorAudioEnabled ? 'Preview Sound: On' : 'Preview Muted'}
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
                      className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-black font-semibold transition cursor-pointer flex items-center gap-1.5 shadow-sm active:scale-95 text-xs"
                      title="Open dedicated Cast-ready Player Window in a new tab"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Player Window</span>
                    </a>
                    <button
                      onClick={() => setViewMode('controller')}
                      className="text-neutral-400 hover:text-white font-medium transition cursor-pointer px-2 py-1"
                      title="Hide preview in Management Window"
                    >
                      Hide
                    </button>
                  </div>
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
