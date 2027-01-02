/**
 * Player Page Component (player.html)
 * 
 * - Fullscreen edge-to-edge HTML5 <video> canvas
 * - Autonomous FileSystemFileHandle resolution from IndexedDB
 * - Native Picture-in-Picture controls & inter-tab PiP synchronization
 * - Pure deep pitch-black styling (no blue/slate tints)
 * - Clean minimal HUD without promotional branding or unnecessary text
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Radio,
  Lock,
  ExternalLink,
  Film,
  AlertCircle,
  RefreshCw,
  PictureInPicture2,
  Repeat,
  FolderOpen,
  Expand,
  SkipBack,
  SkipForward,
  Rewind,
  FastForward,
  RotateCcw,
  RotateCw,
  ListVideo,
  ChevronsUp,
  Trash2,
  X,
  Cast,
} from 'lucide-react';
import { MediaFile, SyncMessage } from '../types';
import { getMediaFile, getMemoryFile, registerMemoryFile, getAllDirectoryHandles, getAllMediaFiles, getAllPlaylists, retrieveBinaryBlob, saveMediaFile, incrementPlayCount } from '../lib/db';
import { relinkFolderHandles, resolveFileFromDirectory, generateUUID, isInsideIframe, pickFolderToRelink, pickFilesToRelink, relinkFilesFromList } from '../lib/fileIngestion';
import { syncChannel, getPopoutUrl } from '../lib/syncChannel';
import {
  openPipControls,
  closePipControls,
  isPipControlsActive,
  updatePipControlsState,
} from '../lib/pipControls';
import {
  getActivePlaybackState,
  saveActivePlaybackState,
  setActiveTrack,
  setVolumeState,
  setLastPlaybackTime,
  setLoopSetting,
  getStoredQueue,
  setStoredQueue,
  getAutoPlaySetting,
  setAutoPlaySetting,
  getCastProtectionSetting,
  setCastProtectionSetting,
} from '../lib/localStorageState';
import {
  pinActiveTrackToTop,
  advanceQueueAfterTrack,
  dropPlayedTrackToBottom,
  rewindQueueToPrevTrack,
  activateTrackInQueue,
  getFirstMovableIndex,
} from '../lib/queueOrder';

interface PlayerViewProps {
  embedded?: boolean;
  isExternalActive?: boolean;
  mirrorPlayback?: boolean;
  mirrorAudioEnabled?: boolean;
  onOpenPopout?: () => void;
  onBringBack?: () => void;
}

export const PlayerView: React.FC<PlayerViewProps> = ({
  embedded = false,
  isExternalActive = false,
  mirrorPlayback = false,
  mirrorAudioEnabled = false,
  onOpenPopout,
  onBringBack,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [internalExternalActive, setInternalExternalActive] = useState<boolean>(isExternalActive);
  const activeExternal = isExternalActive || internalExternalActive;
  const isExternalActiveRef = useRef<boolean>(activeExternal);
  const mirrorPlaybackRef = useRef<boolean>(mirrorPlayback);
  const mirrorAudioRef = useRef<boolean>(mirrorAudioEnabled);
  mirrorPlaybackRef.current = mirrorPlayback;
  mirrorAudioRef.current = mirrorAudioEnabled;
  const prevIsExternalRef = useRef<boolean>(activeExternal);
  const wasAutoplayMutedRef = useRef<boolean>(false);
  const [showAutoplayUnmutePrompt, setShowAutoplayUnmutePrompt] = useState<boolean>(false);
  const [castMode, setCastMode] = useState<boolean>(() => getCastProtectionSetting());
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false);
  const wakeLockRef = useRef<any>(null);
  const currentTrackRef = useRef<MediaFile | null>(null);
  const lastLoadedTrackIdRef = useRef<string | null>(null);
  const isLoadingTrackRef = useRef<boolean>(false);
  const hasMountedRef = useRef<boolean>(false);
  const handlePlayPrevRef = useRef<() => void>(() => {});
  const handlePlayNextRef = useRef<() => void>(() => {});
  const loadTrackByIdRef = useRef<(trackId: string, autoPlay?: boolean, directBlob?: Blob, startTime?: number, optVolume?: number, optMuted?: boolean) => void>(() => {});

  // Cast / multitasking isolation: when Cast Mode is enabled, keep this tab and the synced
  // Management tab completely out of navigator.mediaSession and background playback loops so
  // other browser tabs never have their autoplay or playback behavior altered.
  const castProtectionRef = useRef<boolean>(getCastProtectionSetting());
  const intentionalPauseRef = useRef<boolean>(false);
  const shouldBePlayingRef = useRef<boolean>(false);

  const clearMediaSession = useCallback(() => {
    if (typeof window === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
      if ('setPositionState' in (navigator.mediaSession as any)) {
        try {
          (navigator.mediaSession as any).setPositionState(undefined);
        } catch {
          try {
            (navigator.mediaSession as any).setPositionState();
          } catch {}
        }
      }
      const actions: MediaSessionAction[] = [
        'play',
        'pause',
        'stop',
        'seekto',
        'previoustrack',
        'nexttrack',
        'seekbackward',
        'seekforward',
      ];
      for (const action of actions) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {}
      }
    } catch {}
  }, []);

  const pauseIntentionally = useCallback(() => {
    intentionalPauseRef.current = true;
    shouldBePlayingRef.current = false;
    if (videoRef.current) {
      videoRef.current.dataset.intentionalPause = '1';
      if (!videoRef.current.paused) {
        videoRef.current.pause();
      }
    }
  }, []);

  useEffect(() => {
    if (castProtectionRef.current || (embedded && isExternalActiveRef.current)) {
      clearMediaSession();
    }
    return () => {
      clearMediaSession();
    };
  }, [embedded, clearMediaSession]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      // For the synced Management preview tab: pause mirrored decoding while the tab is hidden
      // so it never interferes with other tabs, and re-sync when the user returns to this tab.
      if (embedded && isExternalActiveRef.current && mirrorPlaybackRef.current) {
        const video = videoRef.current;
        if (!video) return;
        if (document.hidden) {
          if (!video.paused) {
            video.pause();
          }
        } else if (!intentionalPauseRef.current && video.src && video.src !== window.location.href) {
          if (latestExternalTimeRef.current > 0 && video.readyState >= 1) {
            try {
              const drift = Math.abs(video.currentTime - latestExternalTimeRef.current);
              if (drift > 0.85) {
                video.currentTime = latestExternalTimeRef.current;
              }
            } catch {}
          }
          video.muted = !mirrorAudioRef.current;
          if (video.paused) {
            video.play().catch(() => {});
          }
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [embedded]);

  // Play session tracking to enforce minimum duration threshold before counting a play
  const playSessionRef = useRef<{
    trackId: string | null;
    accumulatedSeconds: number;
    lastMediaTime: number;
    counted: boolean;
  }>({
    trackId: null,
    accumulatedSeconds: 0,
    lastMediaTime: 0,
    counted: false,
  });

  useEffect(() => {
    setInternalExternalActive(isExternalActive);
  }, [isExternalActive]);

  // If autoplay was muted by browser policy on new tab load, unmute on first user interaction in this tab
  useEffect(() => {
    if (embedded) return;
    const tryUnmute = () => {
      if (wasAutoplayMutedRef.current && videoRef.current) {
        const state = getActivePlaybackState();
        const savedMuted = state.muted ?? false;
        const savedVolume = state.volume ?? 1;
        videoRef.current.muted = savedMuted;
        videoRef.current.volume = savedVolume;
        setIsMuted(savedMuted);
        setVolume(savedVolume);
        wasAutoplayMutedRef.current = false;
        setShowAutoplayUnmutePrompt(false);
      }
    };

    window.addEventListener('pointerdown', tryUnmute, { capture: true });
    window.addEventListener('keydown', tryUnmute, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', tryUnmute, { capture: true });
      window.removeEventListener('keydown', tryUnmute, { capture: true });
    };
  }, [embedded]);

  useEffect(() => {
    const wasExternal = prevIsExternalRef.current;
    prevIsExternalRef.current = activeExternal;
    isExternalActiveRef.current = activeExternal;

    if (activeExternal && videoRef.current) {
      if (embedded) {
        clearMediaSession();
      }
      if (embedded && mirrorPlaybackRef.current) {
        // Dual playback: keep Management preview playing in sync (only while visible), muted by default
        videoRef.current.muted = !mirrorAudioRef.current;
        if (document.hidden && !videoRef.current.paused) {
          videoRef.current.pause();
        }
      } else {
        pauseIntentionally();
        videoRef.current.muted = true;
      }
    } else if (wasExternal && !activeExternal && embedded) {
      // Pop-out tab closed: automatically resume playback in this window with unmuted audio
      const state = getActivePlaybackState();
      const targetTrackId = state.trackId || currentTrackRef.current?.id;
      const resumeTime = state.lastTime ?? state.currentTime ?? 0;
      if (videoRef.current) {
        videoRef.current.muted = state.muted ?? false;
        videoRef.current.volume = state.volume ?? 1;
        setIsMuted(state.muted ?? false);
        setVolume(state.volume ?? 1);
      }
      if (targetTrackId) {
        loadTrackByIdRef.current(targetTrackId, true, undefined, resumeTime);
      }
    }
  }, [activeExternal, embedded]);

  // Viewport Fit mode: contain (fit uncropped), cover (fill edge-to-edge), fill (stretch)
  const [fitMode, setFitMode] = useState<'contain' | 'cover' | 'fill'>(() => {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('pwa_player_fit_mode');
      if (saved === 'contain' || saved === 'cover' || saved === 'fill') return saved;
    }
    return 'contain';
  });
  const [fitModeNotice, setFitModeNotice] = useState<string | null>(null);

  const cycleFitMode = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setFitMode((prev) => {
      const next = prev === 'contain' ? 'cover' : prev === 'cover' ? 'fill' : 'contain';
      try {
        localStorage.setItem('pwa_player_fit_mode', next);
      } catch {}
      const label =
        next === 'contain'
          ? 'Fit: Full frame (uncropped)'
          : next === 'cover'
          ? 'Fill: Edge-to-edge (crop)'
          : 'Stretch: Fill frame';
      setFitModeNotice(label);
      setTimeout(() => setFitModeNotice(null), 2500);
      syncChannel.post({ type: 'SET_FIT_MODE', payload: { fitMode: next } });
      return next;
    });
  };

  // Playback state
  const [currentTrack, setCurrentTrack] = useState<MediaFile | null>(null);

  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isBuffering, setIsBuffering] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [volume, setVolume] = useState<number>(1);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isPiP, setIsPiP] = useState<boolean>(false);
  const [pipSupported, setPipSupported] = useState<boolean>(false);
  const [isLooping, setIsLooping] = useState<boolean>(() => getActivePlaybackState().loop ?? false);

  // Permission recovery state
  const [needsPermission, setNeedsPermission] = useState<boolean>(false);
  const [pendingTrack, setPendingTrack] = useState<{ trackId: string; autoPlay?: boolean; startTime?: number } | null>(null);
  const pendingTrackRef = useRef<{ trackId: string; autoPlay?: boolean; startTime?: number } | null>(null);
  useEffect(() => {
    pendingTrackRef.current = pendingTrack;
  }, [pendingTrack]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);

  // HUD visibility and controls interaction tracking
  const [showHud, setShowHud] = useState<boolean>(true);
  const hudTimeoutRef = useRef<number | null>(null);
  const isHoveringControlsRef = useRef<boolean>(false);
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);
  const isScrubbingRef = useRef<boolean>(false);
  const [scrubTime, setScrubTime] = useState<number>(0);

  // Object URL tracking for revocation
  const currentObjectUrlRef = useRef<string | null>(null);
  const lastTimeSentRef = useRef<number>(0);
  const pipWindowRef = useRef<any>(null);
  const latestExternalTrackIdRef = useRef<string | null>(null);
  const latestExternalTimeRef = useRef<number>(0);

  // Queue Overlay in dedicated / new tab mode
  const [showQueueOverlay, setShowQueueOverlay] = useState<boolean>(false);
  const [queueIds, setQueueIds] = useState<string[]>(() => getStoredQueue());
  const [queueFiles, setQueueFiles] = useState<MediaFile[]>([]);
  const [autoPlayNext, setAutoPlayNext] = useState<boolean>(() => getAutoPlaySetting());

  const refreshQueueFiles = useCallback(async (ids?: string[]) => {
    const targetIds = ids !== undefined ? ids : getStoredQueue();
    try {
      const all = await getAllMediaFiles();
      const map = new Map<string, MediaFile>(all.map((f) => [f.id, f]));
      const resolved: MediaFile[] = [];
      for (const id of targetIds) {
        const found = map.get(id);
        if (found) {
          resolved.push(found);
        } else {
          const mem = getMemoryFile(id);
          if (mem?.file) {
            resolved.push({
              id,
              name: (mem.file as any).name || 'Video Track',
              mimeType: mem.file.type || 'video/mp4',
              size: mem.file.size,
              duration: 0,
              lastModified: Date.now(),
              createdAt: Date.now(),
            });
          }
        }
      }
      setQueueFiles(resolved);
    } catch {}
  }, []);

  // Sync queue files on mount and whenever queueIds changes
  useEffect(() => {
    refreshQueueFiles(queueIds);
  }, [queueIds, refreshQueueFiles]);

  useEffect(() => {
    const hasStoredQueue = typeof localStorage !== 'undefined' && localStorage.getItem('pwa_video_playback_queue') !== null;
    const savedActiveId = getActivePlaybackState().trackId;
    const q = getStoredQueue();
    if (q.length > 0 || hasStoredQueue) {
      const normalized = pinActiveTrackToTop(q, savedActiveId);
      if (normalized.some((id, idx) => id !== q[idx])) {
        setStoredQueue(normalized);
      }
      setQueueIds(normalized);
      refreshQueueFiles(normalized);
    } else {
      getAllMediaFiles().then((all) => {
        if (all.length > 0) {
          const defaultQueue = pinActiveTrackToTop(all.map((f) => f.id), savedActiveId);
          setQueueIds(defaultQueue);
          setStoredQueue(defaultQueue);
          refreshQueueFiles(defaultQueue);
        }
      }).catch(() => {});
    }
  }, [refreshQueueFiles]);

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'pwa_video_playback_queue') {
        const q = getStoredQueue();
        setQueueIds(q);
        refreshQueueFiles(q);
      } else if (e.key === 'pwa_video_autoplay') {
        setAutoPlayNext(getAutoPlaySetting());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [refreshQueueFiles]);

  const handleMoveQueueToTop = (index: number) => {
    const minIdx = getFirstMovableIndex(queueIds, currentTrackRef.current?.id || null);
    if (index <= minIdx || index >= queueIds.length) return;
    const copy = [...queueIds];
    const [item] = copy.splice(index, 1);
    copy.splice(minIdx, 0, item);
    setQueueIds(copy);
    setStoredQueue(copy);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: copy } });
    refreshQueueFiles(copy);
  };

  const handleRemoveQueueItem = (index: number) => {
    const copy = [...queueIds];
    const [removedId] = copy.splice(index, 1);
    setQueueIds(copy);
    setStoredQueue(copy);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: copy } });
    refreshQueueFiles(copy);
    if (currentTrackRef.current?.id === removedId && copy.length > 0) {
      const nextId = copy[index] || copy[copy.length - 1];
      loadTrackById(nextId, true, undefined, 0);
      syncChannel.post({
        type: 'LOAD_TRACK',
        payload: { trackId: nextId, autoPlay: true, currentTime: 0 },
      });
    }
  };

  const handleClearEntireQueue = () => {
    setQueueIds([]);
    setStoredQueue([]);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: [] } });
    setQueueFiles([]);
  };

  const handlePlayQueueTrack = (trackId: string) => {
    const currentId = currentTrackRef.current?.id || null;
    const nextQueue = activateTrackInQueue(queueIds, trackId, currentId, false);
    setQueueIds(nextQueue);
    setStoredQueue(nextQueue);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: nextQueue } });
    refreshQueueFiles(nextQueue);
    loadTrackById(trackId, true, undefined, 0);
    syncChannel.post({
      type: 'LOAD_TRACK',
      payload: { trackId, autoPlay: true, currentTime: 0 },
    });
    syncChannel.post({
      type: 'STATE_CHANGE',
      payload: { state: 'playing', isPopout: !embedded },
    });
  };

  // Screen Wake Lock for Chromecast tab casting: prevents host display sleep from interrupting cast
  useEffect(() => {
    if (embedded) return;
    let cancelled = false;

    const releaseWakeLock = async () => {
      if (wakeLockRef.current) {
        try {
          await wakeLockRef.current.release();
        } catch {}
        wakeLockRef.current = null;
      }
      if (!cancelled) setWakeLockActive(false);
    };

    const requestWakeLock = async () => {
      if (!castMode || !isPlaying) {
        await releaseWakeLock();
        return;
      }
      const wl = (navigator as any).wakeLock;
      if (!wl?.request) return;
      try {
        if (wakeLockRef.current && !wakeLockRef.current.released) return;
        const sentinel = await wl.request('screen');
        if (cancelled) {
          sentinel.release().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeLockActive(true);
        sentinel.addEventListener('release', () => {
          if (!cancelled) setWakeLockActive(false);
        });
      } catch {
        // Wake Lock may be unavailable or require visible tab
      }
    };

    requestWakeLock();

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      releaseWakeLock();
    };
  }, [embedded, castMode, isPlaying]);

  const toggleCastMode = () => {
    const next = !castMode;
    setCastMode(next);
    castProtectionRef.current = next;
    setCastProtectionSetting(next);
    if (next) {
      clearMediaSession();
    } else if (currentTrackRef.current && !(embedded && isExternalActiveRef.current)) {
      updateMediaSession(currentTrackRef.current);
    }
    syncChannel.post({ type: 'SET_CAST_PROTECTION', payload: { enabled: next } });
  };

  // Check Picture in Picture support
  useEffect(() => {
    if (typeof document !== 'undefined') {
      setPipSupported(Boolean(document.pictureInPictureEnabled || ('documentPictureInPicture' in window)));
    }
  }, []);

  // Safely revoke object URL to prevent memory leaks
  const revokeCurrentUrl = useCallback(() => {
    if (currentObjectUrlRef.current) {
      URL.revokeObjectURL(currentObjectUrlRef.current);
      currentObjectUrlRef.current = null;
    }
  }, []);

  // Update Media Session API (completely bypassed while Cast Mode is on or in synced embedded preview)
  const updateMediaSession = useCallback((file: MediaFile) => {
    if (typeof window === 'undefined' || !('mediaSession' in navigator)) return;
    if (castProtectionRef.current || (embedded && isExternalActiveRef.current)) {
      clearMediaSession();
      return;
    }

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: file.name.replace(/\.[^/.]+$/, ''),
        artist: 'Local Media',
        album: 'Video Player',
        artwork: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
      });

      navigator.mediaSession.setActionHandler('play', () => {
        if (videoRef.current) {
          intentionalPauseRef.current = false;
          shouldBePlayingRef.current = !embedded || !isExternalActiveRef.current;
          delete videoRef.current.dataset.intentionalPause;
          videoRef.current.play().catch(() => {});
        }
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        pauseIntentionally();
      });
      try {
        navigator.mediaSession.setActionHandler('stop', () => {
          pauseIntentionally();
        });
      } catch {}
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (videoRef.current && details.seekTime !== undefined) {
          videoRef.current.currentTime = details.seekTime;
        }
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        handlePlayPrevRef.current();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        handlePlayNextRef.current();
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        if (videoRef.current) {
          const skip = details.seekOffset || 10;
          videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - skip);
        }
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        if (videoRef.current) {
          const skip = details.seekOffset || 10;
          videoRef.current.currentTime = Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + skip);
        }
      });
    } catch (e) {
      console.warn('MediaSession setup warning:', e);
    }
  }, [embedded, pauseIntentionally, clearMediaSession]);

  // Play Media Blob directly
  const playMediaBlob = useCallback(
    (
      fileRecord: MediaFile,
      mediaBlob: Blob,
      autoPlay: boolean = true,
      startTime?: number,
      optVolume?: number,
      optMuted?: boolean
    ) => {
      setErrorMessage(null);
      setNeedsPermission(false);
      setPendingTrack(null);

      const targetTime =
        startTime !== undefined && startTime >= 0
          ? startTime
          : 0;

      const state = getActivePlaybackState();
      const targetVolume = typeof optVolume === 'number' ? optVolume : (state.volume ?? volume);
      const targetMuted = typeof optMuted === 'boolean' ? optMuted : (state.muted ?? isMuted);

      // If this exact track is already loaded in the video element, do NOT recreate URL or reset currentTime to 0!
      if (
        currentTrackRef.current?.id === fileRecord.id &&
        videoRef.current?.src &&
        videoRef.current.src !== '' &&
        videoRef.current.src !== window.location.href &&
        !videoRef.current.ended
      ) {
        if (videoRef.current) {
          try {
            videoRef.current.currentTime = targetTime;
            setCurrentTime(targetTime);
          } catch {}
          if (!embedded || !isExternalActiveRef.current) {
            videoRef.current.volume = targetVolume;
            videoRef.current.muted = targetMuted;
            setVolume(targetVolume);
            setIsMuted(targetMuted);
          }
        }
        if (autoPlay && videoRef.current.paused) {
          const p = videoRef.current.play();
          if (p !== undefined) {
            p.catch(() => {
              if (videoRef.current) {
                videoRef.current.muted = true;
                if (!embedded) {
                  wasAutoplayMutedRef.current = true;
                  setShowAutoplayUnmutePrompt(true);
                }
                videoRef.current.play().catch(() => {});
              }
            });
          }
        }
        return;
      }

      revokeCurrentUrl();
      const blobUrl = URL.createObjectURL(mediaBlob);
      currentObjectUrlRef.current = blobUrl;

      lastLoadedTrackIdRef.current = fileRecord.id;
      currentTrackRef.current = fileRecord;
      setCurrentTrack(fileRecord);
      setActiveTrack(fileRecord.id);
      setCurrentTime(targetTime);
      setDuration(fileRecord.duration || 0);
      updateMediaSession(fileRecord);

      const isEmbeddedMirror = embedded && isExternalActiveRef.current;

      if (!isEmbeddedMirror) {
        saveActivePlaybackState({
          trackId: fileRecord.id,
          isPlaying: autoPlay,
          lastTime: targetTime,
          currentTime: targetTime,
          volume: targetVolume,
          muted: targetMuted,
        });

        // Report active track to controller via SYNC_PONG with accurate initial duration
        syncChannel.post({
          type: 'SYNC_PONG',
          payload: {
            trackId: fileRecord.id,
            state: autoPlay ? 'playing' : 'paused',
            currentTime: targetTime,
            duration: fileRecord.duration || 0,
            volume: targetVolume,
            muted: targetMuted,
            loop: isLooping,
            isPopout: !embedded,
          },
        });

        updatePipControlsState(
          targetTime,
          fileRecord.duration || 0,
          autoPlay,
          fileRecord.name,
          targetMuted
        );
      }

      if (videoRef.current) {
        shouldBePlayingRef.current = false;
        intentionalPauseRef.current = !autoPlay;
        videoRef.current.src = blobUrl;
        videoRef.current.load();

        if (!isEmbeddedMirror) {
          videoRef.current.volume = targetVolume;
          videoRef.current.muted = targetMuted;
          setVolume(targetVolume);
          setIsMuted(targetMuted);
          wasAutoplayMutedRef.current = false;
          setShowAutoplayUnmutePrompt(false);
        } else {
          videoRef.current.muted = !mirrorAudioRef.current;
        }

        const seekAndPlay = () => {
          if (!videoRef.current) return;
          if (targetTime > 0) {
            try {
              videoRef.current.currentTime = targetTime;
              setCurrentTime(targetTime);
            } catch {}
            // Second-pass safeguard: re-verify once canplay fires to ensure browser didn't reset to 0
            const onCanPlayOnce = () => {
              if (videoRef.current && targetTime > 0 && Math.abs(videoRef.current.currentTime - targetTime) > 2) {
                try {
                  videoRef.current.currentTime = targetTime;
                  setCurrentTime(targetTime);
                } catch {}
              }
            };
            videoRef.current.addEventListener('canplay', onCanPlayOnce, { once: true });
          }
          if (autoPlay) {
            // Do not start mirrored preview playback while the Management tab is hidden in the background
            if (isEmbeddedMirror && document.hidden) {
              return;
            }
            if (!isEmbeddedMirror) {
              videoRef.current.volume = targetVolume;
              videoRef.current.muted = targetMuted;
            }
            const playPromise = videoRef.current.play();
            if (playPromise !== undefined) {
              playPromise
                .then(() => {
                  setIsPlaying(true);
                  if (videoRef.current && !isEmbeddedMirror) {
                    videoRef.current.volume = targetVolume;
                    videoRef.current.muted = targetMuted;
                    setIsMuted(targetMuted);
                    setVolume(targetVolume);
                    wasAutoplayMutedRef.current = false;
                    setShowAutoplayUnmutePrompt(false);
                    syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'playing', isPopout: !embedded } });
                  }
                })
                .catch((playErr) => {
                  console.warn('Autoplay prevented, attempting muted fallback:', playErr);
                  if (videoRef.current) {
                    videoRef.current.muted = true;
                    if (!embedded) {
                      wasAutoplayMutedRef.current = true;
                      setShowAutoplayUnmutePrompt(true);
                    }
                    videoRef.current
                      .play()
                      .then(() => {
                        setIsPlaying(true);
                        if (!isEmbeddedMirror) {
                          syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'playing', isPopout: !embedded } });
                        }
                        if (!targetMuted && !embedded) {
                          setTimeout(() => {
                            if (videoRef.current && wasAutoplayMutedRef.current) {
                              videoRef.current.muted = false;
                              videoRef.current.volume = targetVolume;
                              setIsMuted(false);
                              setVolume(targetVolume);
                              wasAutoplayMutedRef.current = false;
                              setShowAutoplayUnmutePrompt(false);
                            }
                          }, 100);
                        }
                      })
                      .catch(() => {
                        setIsPlaying(false);
                        if (!isEmbeddedMirror) {
                          syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'paused', isPopout: !embedded } });
                        }
                      });
                  }
                });
            }
          }
        };

        if (videoRef.current.readyState >= 1) {
          seekAndPlay();
        } else {
          videoRef.current.addEventListener('loadedmetadata', seekAndPlay, { once: true });
        }
      }
    },
    [revokeCurrentUrl, updateMediaSession, volume, isMuted, isLooping, embedded]
  );

  // Load track by ID from IndexedDB or memory
  const loadTrackById = useCallback(
    async (
      trackId: string,
      autoPlay: boolean = true,
      directBlob?: Blob,
      startTime?: number,
      optVolume?: number,
      optMuted?: boolean
    ) => {
      // 1. If this exact track is already loaded in the video element, do NOT reload or restart
      if (
        currentTrackRef.current?.id === trackId &&
        videoRef.current?.src &&
        videoRef.current.src !== '' &&
        videoRef.current.src !== window.location.href
      ) {
        if (startTime !== undefined && startTime >= 0 && videoRef.current) {
          const seekTarget = startTime;
          const performSeek = () => {
            if (!videoRef.current) return;
            try {
              videoRef.current.currentTime = seekTarget;
              setCurrentTime(seekTarget);
            } catch {}
          };
          if (videoRef.current.readyState >= 1) {
            performSeek();
          } else {
            videoRef.current.addEventListener('loadedmetadata', performSeek, { once: true });
          }
          videoRef.current.addEventListener('canplay', performSeek, { once: true });
        }
        if (autoPlay && videoRef.current.paused) {
          const p = videoRef.current.play();
          if (p !== undefined) {
            p.catch(() => {
              if (videoRef.current) {
                videoRef.current.muted = true;
                if (!embedded) {
                  wasAutoplayMutedRef.current = true;
                  setShowAutoplayUnmutePrompt(true);
                }
                videoRef.current.play().catch(() => {});
              }
            });
          }
        }
        return;
      }

      // 2. Prevent concurrent duplicate load calls for the same track (unless directBlob is supplied)
      if (!directBlob && isLoadingTrackRef.current && lastLoadedTrackIdRef.current === trackId) {
        return;
      }

      isLoadingTrackRef.current = true;
      lastLoadedTrackIdRef.current = trackId;
      setErrorMessage(null);
      setNeedsPermission(false);

      try {
        let fileRecord = await getMediaFile(trackId);
        let mediaBlob: Blob | null = directBlob || null;

        // 1. Direct blob fallback or local memory registry (instant <1ms)
        if (!mediaBlob) {
          const localMem = getMemoryFile(trackId);
          if (localMem?.file) {
            mediaBlob = localMem.file;
          }
        }

        // 2. Synchronous opener / parent window lookup (INSTANT cross-window memory sharing, <1ms)
        if (!mediaBlob && typeof window !== 'undefined') {
          try {
            const hostWin =
              window.opener && !window.opener.closed
                ? window.opener
                : window.parent !== window
                ? window.parent
                : null;
            if (hostWin) {
              const hostGet = (hostWin as any).__PWA_GET_MEMORY_FILE__;
              const hostEntry = hostGet ? hostGet(trackId) : null;
              if (hostEntry?.file) {
                const foundBlob: Blob = hostEntry.file;
                mediaBlob = foundBlob;
                registerMemoryFile(trackId, foundBlob, hostEntry.handle);
              } else {
                const activeBlob = (hostWin as any).__PWA_ACTIVE_MEDIA_BLOB__;
                const activeTrackId = (hostWin as any).__PWA_ACTIVE_TRACK_ID__;
                if (activeBlob && (!trackId || activeTrackId === trackId)) {
                  const foundBlob: Blob = activeBlob;
                  mediaBlob = foundBlob;
                  registerMemoryFile(trackId, foundBlob);
                } else {
                  const hostRegistry = (hostWin as any).__PWA_MEMORY_REGISTRY__;
                  if (hostRegistry && hostRegistry.get) {
                    const regEntry = hostRegistry.get(trackId);
                    if (regEntry?.file) {
                      const foundBlob: Blob = regEntry.file;
                      mediaBlob = foundBlob;
                      registerMemoryFile(trackId, foundBlob, regEntry.handle);
                    }
                  }
                }
              }
            }
          } catch (openerErr) {
            console.warn('Could not read file from opener window:', openerErr);
          }
        }

        // 3. FileSystemFileHandle: Check direct file handle from fileRecord (<5ms)
        if (!mediaBlob && fileRecord?.handle) {
          try {
            // @ts-expect-error queryPermission mode check
            let permStatus = await fileRecord.handle.queryPermission({ mode: 'read' });
            if (permStatus !== 'granted' && (fileRecord.handle as any).requestPermission) {
              try {
                permStatus = await (fileRecord.handle as any).requestPermission({ mode: 'read' });
              } catch {}
            }
            if (permStatus === 'granted') {
              mediaBlob = await fileRecord.handle.getFile();
              registerMemoryFile(trackId, mediaBlob, fileRecord.handle);
            }
          } catch (permErr: unknown) {
            console.warn('File handle query failed:', permErr);
          }
        }

        // 4. Stored directory handles: Resolve target file directly from folder handle (<10ms)
        if (!mediaBlob && fileRecord) {
          const dirHandles = await getAllDirectoryHandles();
          for (const dirHandle of dirHandles) {
            try {
              // @ts-expect-error queryPermission mode check
              let dirPerm = await dirHandle.queryPermission({ mode: 'read' });
              if (dirPerm !== 'granted' && (dirHandle as any).requestPermission) {
                try {
                  dirPerm = await (dirHandle as any).requestPermission({ mode: 'read' });
                } catch {}
              }
              if (dirPerm === 'granted') {
                const resolved = await resolveFileFromDirectory(dirHandle, fileRecord.relativePath || '', fileRecord.name);
                if (resolved?.file) {
                  mediaBlob = resolved.file;
                  registerMemoryFile(trackId, mediaBlob, resolved.handle);
                  relinkFolderHandles(dirHandle).catch(() => {});
                  break;
                }
              }
            } catch {}
          }
        }

        // If mediaBlob found, play immediately!
        if (mediaBlob) {
          if (!fileRecord) {
            fileRecord = {
              id: trackId,
              name: 'Media Track',
              mimeType: mediaBlob.type || 'video/mp4',
              size: mediaBlob.size,
              lastModified: Date.now(),
              createdAt: Date.now(),
            };
          }
          registerMemoryFile(trackId, mediaBlob);

          playMediaBlob(fileRecord, mediaBlob, autoPlay, startTime, optVolume, optMuted);
          isLoadingTrackRef.current = false;
          return;
        }

        // 5. If not found in memory, opener, or disk handles, request from controller tab via BroadcastChannel
        setPendingTrack({ trackId, autoPlay, startTime });
        syncChannel.post({
          type: 'REQUEST_TRACK_DATA',
          payload: { trackId },
        });
        if (typeof window !== 'undefined' && window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage({
              type: 'REQUEST_TRACK_DATA',
              payload: { trackId },
            }, '*');
          } catch {}
        }

        // Wait up to 1000ms for controller tab to respond with blob
        for (let i = 0; i < 10; i++) {
          if (
            currentTrackRef.current?.id === trackId &&
            videoRef.current?.src &&
            videoRef.current.src !== '' &&
            videoRef.current.src !== window.location.href &&
            !videoRef.current.ended
          ) {
            return;
          }

          await new Promise((resolve) => setTimeout(resolve, 100));

          // Check opener during wait
          if (typeof window !== 'undefined') {
            try {
              const hostWin =
                window.opener && !window.opener.closed
                  ? window.opener
                  : window.parent !== window
                  ? window.parent
                  : null;
              if (hostWin) {
                const hostGet = (hostWin as any).__PWA_GET_MEMORY_FILE__;
                const hostEntry = hostGet ? hostGet(trackId) : null;
                if (hostEntry?.file) {
                  registerMemoryFile(trackId, hostEntry.file, hostEntry.handle);
                } else {
                  const activeBlob = (hostWin as any).__PWA_ACTIVE_MEDIA_BLOB__;
                  const activeId = (hostWin as any).__PWA_ACTIVE_TRACK_ID__;
                  if (activeBlob && (!trackId || activeId === trackId)) {
                    registerMemoryFile(trackId, activeBlob);
                  }
                }
              }
            } catch {}
          }

          const checkMem = getMemoryFile(trackId);
          if (checkMem?.file) {
            setNeedsPermission(false);
            playMediaBlob(
              fileRecord || {
                id: trackId,
                name: 'Media Track',
                mimeType: checkMem.file.type || 'video/mp4',
                size: checkMem.file.size,
                lastModified: Date.now(),
                createdAt: Date.now(),
              },
              checkMem.file,
              autoPlay,
              startTime
            );
            return;
          }
        }

        // If still no blob after grace window, prompt user for gesture authorization
        setPendingTrack({ trackId, autoPlay, startTime });
        setNeedsPermission(true);
        setIsPlaying(false);
      } catch (err: unknown) {
        console.error('Error loading track:', err);
        setIsPlaying(false);
        setErrorMessage(err instanceof Error ? err.message : 'Failed to load video file.');
        syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'idle' } });
      } finally {
        isLoadingTrackRef.current = false;
      }
    },
    [playMediaBlob]
  );

  useEffect(() => {
    loadTrackByIdRef.current = loadTrackById;
    if (typeof window !== 'undefined') {
      (window as any).__PWA_DIRECT_LOAD_TRACK__ = (
        id: string,
        auto: boolean,
        blob?: Blob,
        time?: number,
        vol?: number,
        mut?: boolean
      ) => {
        loadTrackById(id, auto, blob, time, vol, mut);
      };
    }
    return () => {
      if (typeof window !== 'undefined') {
        delete (window as any).__PWA_DIRECT_LOAD_TRACK__;
      }
    };
  }, [loadTrackById]);

  // Handle direct file input fallback for environments where directory picker is restricted
  const handleRelinkChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    let trackToLoad = pendingTrack || (currentTrack ? { trackId: currentTrack.id, autoPlay: true } : null);
    if (!trackToLoad) {
      const initial = getActivePlaybackState();
      if (initial.trackId) {
        trackToLoad = { trackId: initial.trackId, autoPlay: true };
      }
    }

    const allFiles = Array.from(files);
    const existingFiles = await getAllMediaFiles();
    const existingByName = new Map<string, MediaFile>();
    for (const ef of existingFiles) {
      existingByName.set(ef.name.toLowerCase(), ef);
      if (ef.relativePath) {
        existingByName.set(ef.relativePath.toLowerCase(), ef);
      }
    }

    let matchedFile: File | null = null;
    let targetRec: MediaFile | null = null;

    for (const f of allFiles) {
      const relPath = (f as any).webkitRelativePath || f.name;
      const matched = existingByName.get(relPath.toLowerCase()) || existingByName.get(f.name.toLowerCase());

      if (matched) {
        matched.blobFallback = f;
        matched.size = f.size;
        matched.lastModified = f.lastModified;
        registerMemoryFile(matched.id, f);
        await saveMediaFile(matched);

        if (trackToLoad && matched.id === trackToLoad.trackId) {
          matchedFile = f;
          targetRec = matched;
        }
      } else {
        const id = generateUUID();
        registerMemoryFile(id, f);
        const newRec: MediaFile = {
          id,
          name: f.name,
          relativePath: relPath,
          mimeType: f.type || 'video/mp4',
          size: f.size,
          lastModified: f.lastModified,
          createdAt: Date.now(),
          blobFallback: f,
        };
        await saveMediaFile(newRec);

        if (!targetRec) {
          targetRec = newRec;
          matchedFile = f;
        }
      }
    }

    // If single file selected and no specific name matched, associate with pending track
    if (!matchedFile && allFiles.length === 1 && trackToLoad) {
      const singleFile = allFiles[0];
      const rec = await getMediaFile(trackToLoad.trackId);
      if (rec) {
        rec.blobFallback = singleFile;
        registerMemoryFile(rec.id, singleFile);
        await saveMediaFile(rec);
        matchedFile = singleFile;
        targetRec = rec;
      }
    }

    if (matchedFile && targetRec) {
      setNeedsPermission(false);
      setPendingTrack(null);
      setErrorMessage(null);
      playMediaBlob(targetRec, matchedFile, trackToLoad?.autoPlay ?? true);
    }
  };

  // Authorize Disk Access on user gesture
  const handleAuthorizeDiskAccess = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    
    // Prioritize pendingTrack if it exists, otherwise use currentTrack or localStorage
    let trackToLoad = pendingTrack || (currentTrack ? { trackId: currentTrack.id, autoPlay: true } : null);
    if (!trackToLoad) {
      const initial = getActivePlaybackState();
      if (initial.trackId) {
        trackToLoad = { trackId: initial.trackId, autoPlay: true };
      }
    }

    // Send inter-tab request immediately if we have a track
    if (trackToLoad?.trackId) {
      syncChannel.post({
        type: 'REQUEST_TRACK_DATA',
        payload: { trackId: trackToLoad.trackId },
      });
    }
    
    try {
      // 1. Check stored directory handles to authorize entire folder access at once (covers ALL videos)
      const dirHandles = await getAllDirectoryHandles();
      for (const dirHandle of dirHandles) {
        try {
          // @ts-expect-error requestPermission mode check
          const dirStatus = await dirHandle.requestPermission({ mode: 'read' });
          if (dirStatus === 'granted') {
            setNeedsPermission(false);
            setPendingTrack(null);
            setErrorMessage(null);
            if (trackToLoad?.trackId) {
              const fileRec = await getMediaFile(trackToLoad.trackId);
              if (fileRec) {
                const resolved = await resolveFileFromDirectory(dirHandle, fileRec.relativePath || '', fileRec.name);
                if (resolved?.file) {
                  registerMemoryFile(trackToLoad.trackId, resolved.file, resolved.handle);
                  playMediaBlob(fileRec, resolved.file, trackToLoad.autoPlay ?? true);
                  relinkFolderHandles(dirHandle).catch(() => {});
                  return;
                }
              }
              await loadTrackById(trackToLoad.trackId, trackToLoad.autoPlay ?? true);
            }
            relinkFolderHandles(dirHandle).catch(() => {});
            return;
          }
        } catch (dirPermErr) {
          console.warn('Directory permission request error:', dirPermErr);
        }
      }

      // 2. Check direct file handle fallback if no directory handle was stored
      if (trackToLoad?.trackId) {
        const fileRecord = await getMediaFile(trackToLoad.trackId);
        if (fileRecord?.handle) {
          try {
            // @ts-expect-error requestPermission mode check
            const res = await fileRecord.handle.requestPermission({ mode: 'read' });
            if (res === 'granted') {
              const file = await fileRecord.handle.getFile();
              registerMemoryFile(fileRecord.id, file, fileRecord.handle);
              setNeedsPermission(false);
              setPendingTrack(null);
              setErrorMessage(null);
              await loadTrackById(trackToLoad.trackId, trackToLoad.autoPlay ?? true, file);
              return;
            }
          } catch (handlePermErr) {
            console.warn('Direct handle requestPermission failed:', handlePermErr);
          }
        }
      }

      // 3. Fallback: prompt the browser's native folder picker to re-link and authorize the media library
      if ('showDirectoryPicker' in window && !isInsideIframe()) {
        try {
          // @ts-expect-error showDirectoryPicker
          const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
          if (dirHandle) {
            setNeedsPermission(false);
            setPendingTrack(null);
            setErrorMessage(null);
            if (trackToLoad?.trackId) {
              const fileRec = await getMediaFile(trackToLoad.trackId);
              if (fileRec) {
                const resolved = await resolveFileFromDirectory(dirHandle, fileRec.relativePath || '', fileRec.name);
                if (resolved?.file) {
                  registerMemoryFile(trackToLoad.trackId, resolved.file, resolved.handle);
                  playMediaBlob(fileRec, resolved.file, trackToLoad.autoPlay ?? true);
                  relinkFolderHandles(dirHandle).catch(() => {});
                  return;
                }
              }
              await loadTrackById(trackToLoad.trackId, trackToLoad.autoPlay ?? true);
            }
            relinkFolderHandles(dirHandle).catch(() => {});
            return;
          }
        } catch (dirErr: any) {
          if (dirErr?.name === 'AbortError') {
            return;
          }
          console.warn('showDirectoryPicker fallback error:', dirErr);
        }
      }

      // 4. Universal folder re-link picker (works 100% in all iframes and all browsers!)
      const relinkRes = await pickFolderToRelink();
      if (relinkRes.matched > 0) {
        setNeedsPermission(false);
        setPendingTrack(null);
        setErrorMessage(null);
        if (trackToLoad?.trackId) {
          const matched = relinkRes.matchedFiles.find((m) => m.id === trackToLoad!.trackId);
          if (matched && matched.blobFallback) {
            playMediaBlob(matched, matched.blobFallback, trackToLoad.autoPlay ?? true);
          } else {
            await loadTrackById(trackToLoad.trackId, trackToLoad.autoPlay ?? true);
          }
        } else if (relinkRes.matchedFiles.length > 0 && relinkRes.matchedFiles[0].blobFallback) {
          playMediaBlob(relinkRes.matchedFiles[0], relinkRes.matchedFiles[0].blobFallback, true);
        }
        return;
      } else if (relinkRes.total > 0) {
        setErrorMessage(`Selected folder had no filenames matching the catalog. Try picking individual video files.`);
        return;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      console.warn('Permission request error:', err);
      setErrorMessage('Authorization was not completed. Click "Select Videos Folder" to try again.');
    }
  };

  // Direct video file re-link on user gesture
  const handleAuthorizeFileDirect = async () => {
    let trackToLoad = pendingTrack || (currentTrack ? { trackId: currentTrack.id, autoPlay: true } : null);
    if (!trackToLoad) {
      const initial = getActivePlaybackState();
      if (initial.trackId) {
        trackToLoad = { trackId: initial.trackId, autoPlay: true };
      }
    }
    const targetId = trackToLoad?.trackId;

    try {
      const res = await pickFilesToRelink();
      if (res.matched > 0) {
        setNeedsPermission(false);
        setPendingTrack(null);
        setErrorMessage(null);
        if (targetId) {
          const matched = res.matchedFiles.find((m) => m.id === targetId);
          if (matched && matched.blobFallback) {
            playMediaBlob(matched, matched.blobFallback, trackToLoad?.autoPlay ?? true);
          } else {
            loadTrackById(targetId, trackToLoad?.autoPlay ?? true);
          }
        } else if (res.matchedFiles.length > 0 && res.matchedFiles[0].blobFallback) {
          playMediaBlob(res.matchedFiles[0], res.matchedFiles[0].blobFallback, true);
        }
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        console.warn('File re-link error:', e);
      }
    }
  };

  // Picture-in-Picture toggle: Floating Video Controls Window or Native HTML5 Video PiP
  const togglePiP = useCallback(async () => {
    // 1. If floating controls window is open, close it
    if (isPipControlsActive()) {
      closePipControls();
      setIsPiP(false);
      syncChannel.post({ type: 'PIP_CHANGE', payload: { active: false } });
      return;
    }
    // 2. If native HTML5 video PiP is active, exit it
    if (typeof document !== 'undefined' && document.pictureInPictureElement) {
      try {
        await document.exitPictureInPicture();
        setIsPiP(false);
        syncChannel.post({ type: 'PIP_CHANGE', payload: { active: false } });
        return;
      } catch {}
    }

    // 3. Try Document PiP floating window
    try {
      const opened = await openPipControls({
        getTitle: () => currentTrackRef.current?.name || 'Video Player',
        getCurrentTime: () => videoRef.current?.currentTime || currentTime,
        getDuration: () => videoRef.current?.duration || duration,
        getIsPlaying: () => Boolean(videoRef.current && !videoRef.current.paused),
        getIsMuted: () => Boolean(videoRef.current?.muted),
        onPlayPause: () => {
          if (videoRef.current) {
            if (videoRef.current.paused) {
              intentionalPauseRef.current = false;
              shouldBePlayingRef.current = !embedded || !isExternalActiveRef.current;
              delete videoRef.current.dataset.intentionalPause;
              videoRef.current.play().catch(() => {});
            } else {
              pauseIntentionally();
            }
          }
        },
        onPrev: () => handlePlayPrevRef.current(),
        onNext: () => handlePlayNextRef.current(),
        onSeek: (targetTime: number) => {
          if (videoRef.current) {
            videoRef.current.currentTime = targetTime;
          }
          setCurrentTime(targetTime);
          syncChannel.post({ type: 'SEEK_TO', payload: { time: targetTime } });
        },
        onSkip: (delta: number) => {
          if (videoRef.current) {
            const newT = Math.max(0, Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + delta));
            videoRef.current.currentTime = newT;
            setCurrentTime(newT);
            syncChannel.post({ type: 'SEEK_TO', payload: { time: newT } });
          }
        },
        onToggleMute: () => {
          if (videoRef.current) {
            videoRef.current.muted = !videoRef.current.muted;
            setIsMuted(videoRef.current.muted);
            syncChannel.post({
              type: 'SET_VOLUME',
              payload: { volume, muted: videoRef.current.muted },
            });
          }
        },
        onClose: () => {
          setIsPiP(false);
          syncChannel.post({ type: 'PIP_CHANGE', payload: { active: false } });
        },
      });

      if (opened) {
        setIsPiP(true);
        syncChannel.post({ type: 'PIP_CHANGE', payload: { active: true } });
        return;
      }
    } catch {}

    // 4. Fallback to native HTML5 video Picture-in-Picture
    if (videoRef.current && typeof videoRef.current.requestPictureInPicture === 'function') {
      try {
        await videoRef.current.requestPictureInPicture();
        setIsPiP(true);
        syncChannel.post({ type: 'PIP_CHANGE', payload: { active: true } });
      } catch (nativeErr) {
        console.warn('Native Picture-in-Picture failed:', nativeErr);
      }
    }
  }, [currentTime, duration, volume, isMuted]);

  // Previous and Next Track Handlers for pop-out tab - Always start at beginning (0s)
  const handlePlayPrev = useCallback(async () => {
    // 1. Rewind if past 3 seconds
    if (videoRef.current && videoRef.current.currentTime > 3) {
      videoRef.current.currentTime = 0;
      setCurrentTime(0);
      syncChannel.post({ type: 'SEEK_TO', payload: { time: 0 } });
      return;
    }

    // 2. Direct synchronous call to opener window (instant & authoritative, has full in-memory file handles & catalog order)
    if (typeof window !== 'undefined' && window.opener && !window.opener.closed) {
      try {
        if (typeof (window.opener as any).__PWA_PLAY_PREV__ === 'function') {
          (window.opener as any).__PWA_PLAY_PREV__();
          return;
        }
      } catch {}
    }

    // 3. Fallback for standalone / disconnected player:
    const currentId = currentTrackRef.current?.id || lastLoadedTrackIdRef.current;
    let prevId: string | null = null;
    let rotatedQueue: string[] | null = null;

    let queue = getStoredQueue();
    if (queue.length === 0 && queueIds.length > 0) {
      queue = queueIds;
    }

    if (queue.length > 0) {
      const rewound = rewindQueueToPrevTrack(queue, currentId || null);
      if (rewound.prevTrackId) {
        prevId = rewound.prevTrackId;
        rotatedQueue = rewound.nextQueue;
      }
    }

    // Check active playlist if not found in queue
    if (!prevId || prevId === currentId) {
      try {
        const playbackState = getActivePlaybackState();
        if (playbackState.playlistId) {
          const allPlaylists = await getAllPlaylists();
          const pl = allPlaylists.find((p) => p.id === playbackState.playlistId);
          if (pl && pl.fileIds.length > 0) {
            const curIdx = currentId ? pl.fileIds.indexOf(currentId) : -1;
            if (curIdx >= 0) {
              if (pl.fileIds.length > 1) {
                const prevIdx = (curIdx - 1 + pl.fileIds.length) % pl.fileIds.length;
                prevId = pl.fileIds[prevIdx];
              }
            } else {
              prevId = pl.fileIds[pl.fileIds.length - 1];
            }
          }
        }
      } catch {}
    }

    // Check all media files if not found in playlist
    if (!prevId || prevId === currentId) {
      try {
        const allFiles = await getAllMediaFiles();
        if (allFiles.length > 1) {
          const curIdx = currentId ? allFiles.findIndex((f) => f.id === currentId) : -1;
          if (curIdx >= 0) {
            const prevIdx = (curIdx - 1 + allFiles.length) % allFiles.length;
            prevId = allFiles[prevIdx].id;
          } else {
            prevId = allFiles[allFiles.length - 1].id;
          }
        }
      } catch {}
    }

    if (prevId && prevId !== currentId) {
      if (rotatedQueue) {
        setQueueIds(rotatedQueue);
        setStoredQueue(rotatedQueue);
        syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: rotatedQueue } });
        refreshQueueFiles(rotatedQueue);
      }
      syncChannel.post({
        type: 'PREV_TRACK',
        payload: { currentTrackId: currentId || undefined, targetTrackId: prevId },
      });
      loadTrackById(prevId, true, undefined, 0);
    } else if (videoRef.current) {
      videoRef.current.currentTime = 0;
      setCurrentTime(0);
      syncChannel.post({ type: 'SEEK_TO', payload: { time: 0 } });
    }
  }, [loadTrackById, queueIds]);

  const handlePlayNext = useCallback(async () => {
    // 1. Direct synchronous call to opener window (instant & authoritative, has full in-memory file handles & catalog order)
    if (typeof window !== 'undefined' && window.opener && !window.opener.closed) {
      try {
        if (typeof (window.opener as any).__PWA_PLAY_NEXT__ === 'function') {
          (window.opener as any).__PWA_PLAY_NEXT__();
          return;
        }
      } catch {}
    }

    // 2. Fallback for standalone / disconnected player:
    const currentId = currentTrackRef.current?.id || lastLoadedTrackIdRef.current;
    let nextId: string | null = null;
    let rotatedQueue: string[] | null = null;

    let queue = getStoredQueue();
    if (queue.length === 0 && queueIds.length > 0) {
      queue = queueIds;
    }

    if (queue.length > 0) {
      const advanced = advanceQueueAfterTrack(queue, currentId || null);
      if (advanced.nextTrackId) {
        nextId = advanced.nextTrackId;
        rotatedQueue = advanced.nextQueue;
      }
    }

    // Check active playlist if not found in queue
    if (!nextId || nextId === currentId) {
      try {
        const playbackState = getActivePlaybackState();
        if (playbackState.playlistId) {
          const allPlaylists = await getAllPlaylists();
          const pl = allPlaylists.find((p) => p.id === playbackState.playlistId);
          if (pl && pl.fileIds.length > 0) {
            const curIdx = currentId ? pl.fileIds.indexOf(currentId) : -1;
            if (curIdx >= 0) {
              if (pl.fileIds.length > 1) {
                const nextIdx = (curIdx + 1) % pl.fileIds.length;
                nextId = pl.fileIds[nextIdx];
              }
            } else {
              nextId = pl.fileIds[0];
            }
          }
        }
      } catch {}
    }

    // Check all media files if not found in playlist
    if (!nextId || nextId === currentId) {
      try {
        const allFiles = await getAllMediaFiles();
        if (allFiles.length > 1) {
          const curIdx = currentId ? allFiles.findIndex((f) => f.id === currentId) : -1;
          if (curIdx >= 0) {
            const nextIdx = (curIdx + 1) % allFiles.length;
            nextId = allFiles[nextIdx].id;
          } else {
            nextId = allFiles[0].id;
          }
        }
      } catch {}
    }

    if (nextId && nextId !== currentId) {
      if (rotatedQueue) {
        setQueueIds(rotatedQueue);
        setStoredQueue(rotatedQueue);
        syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: rotatedQueue } });
        refreshQueueFiles(rotatedQueue);
      }
      syncChannel.post({
        type: 'NEXT_TRACK',
        payload: { currentTrackId: currentId || undefined, targetTrackId: nextId },
      });
      loadTrackById(nextId, true, undefined, 0);
    } else if (videoRef.current) {
      videoRef.current.currentTime = 0;
      setCurrentTime(0);
      syncChannel.post({ type: 'SEEK_TO', payload: { time: 0 } });
    }
  }, [loadTrackById, queueIds]);

  useEffect(() => {
    handlePlayPrevRef.current = handlePlayPrev;
    handlePlayNextRef.current = handlePlayNext;
  }, [handlePlayPrev, handlePlayNext]);

  const handleSkip = useCallback((delta: number) => {
    if (videoRef.current) {
      const newT = Math.max(0, Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + delta));
      videoRef.current.currentTime = newT;
      setCurrentTime(newT);
      syncChannel.post({ type: 'SEEK_TO', payload: { time: newT } });
    }
  }, []);

  // Fullscreen Toggle
  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  // Global Keyboard Shortcuts (Space, J, L, P, N, I, F, M)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || (e.target as HTMLElement)?.isContentEditable) {
        return;
      }

      switch (e.key) {
        case ' ':
        case 'k':
        case 'K':
          e.preventDefault();
          if (videoRef.current) {
            syncChannel.post({ type: videoRef.current.paused ? 'PLAY' : 'PAUSE' });
          }
          break;

        case 'ArrowLeft':
        case 'j':
        case 'J':
          e.preventDefault();
          if (videoRef.current) {
            const newTime = Math.max(0, videoRef.current.currentTime - 5);
            videoRef.current.currentTime = newTime;
            syncChannel.post({ type: 'SEEK_TO', payload: { time: newTime } });
          }
          break;

        case 'ArrowRight':
        case 'l':
        case 'L':
          e.preventDefault();
          if (videoRef.current) {
            const newTime = Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + 5);
            videoRef.current.currentTime = newTime;
            syncChannel.post({ type: 'SEEK_TO', payload: { time: newTime } });
          }
          break;

        case 'p':
        case 'P':
        case '<':
          e.preventDefault();
          handlePlayPrev();
          break;

        case 'n':
        case 'N':
        case '>':
          e.preventDefault();
          handlePlayNext();
          break;

        case 'i':
        case 'I':
          e.preventDefault();
          togglePiP();
          break;

        case 'f':
        case 'F':
          e.preventDefault();
          toggleFullscreen();
          break;

        case 'm':
        case 'M':
          e.preventDefault();
          if (videoRef.current) {
            const newMuted = !isMuted;
            videoRef.current.muted = newMuted;
            setIsMuted(newMuted);
            setVolumeState(volume, newMuted);
            syncChannel.post({ type: 'SET_VOLUME', payload: { volume, muted: newMuted } });
          }
          break;

        case 'q':
        case 'Q':
          e.preventDefault();
          setShowQueueOverlay((prev) => !prev);
          break;

        case 'Escape':
          setShowQueueOverlay(false);
          break;

        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handlePlayPrev, handlePlayNext, togglePiP, toggleFullscreen, isMuted, volume]);

  // Initialize playback state from localStorage on mount (run exactly once)
  useEffect(() => {
    if (hasMountedRef.current) return;
    hasMountedRef.current = true;

    const initial = getActivePlaybackState();
    const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    let targetTrackId = urlParams?.get('trackId') || initial.trackId;

    if (!targetTrackId && typeof window !== 'undefined' && window.opener && !window.opener.closed) {
      try {
        targetTrackId = (window.opener as any).__PWA_ACTIVE_TRACK_ID__;
      } catch {}
    }

    const timeParam = urlParams?.get('time');
    const parsedTimeParam = timeParam ? parseFloat(timeParam) : NaN;

    let initialStart = 0;
    if (Number.isFinite(parsedTimeParam) && parsedTimeParam > 0) {
      initialStart = parsedTimeParam;
    } else if (typeof window !== 'undefined' && window.opener && !window.opener.closed) {
      try {
        const openerTime = (window.opener as any).__PWA_ACTIVE_TRACK_TIME__;
        if (Number.isFinite(openerTime) && openerTime > 0) {
          initialStart = openerTime;
        }
      } catch {}
    }

    if (initialStart <= 0) {
      const state = getActivePlaybackState();
      if (state.lastTime && state.lastTime > 0) {
        initialStart = state.lastTime;
      } else if (state.currentTime && state.currentTime > 0) {
        initialStart = state.currentTime;
      }
    }

    setVolume(initial.volume);
    setIsMuted(initial.muted);

    if (videoRef.current) {
      videoRef.current.volume = initial.volume;
      videoRef.current.muted = initial.muted;
    }

    const initLoad = async () => {
      // Never auto-play on startup and never randomly pick a file to load
      if (targetTrackId && !embedded) {
        loadTrackById(targetTrackId, true, undefined, initialStart);
        syncChannel.post({
          type: 'REQUEST_TRACK_DATA',
          payload: { trackId: targetTrackId },
        });
        if (typeof window !== 'undefined' && window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage(
              {
                type: 'REQUEST_TRACK_DATA',
                payload: { trackId: targetTrackId },
              },
              '*'
            );
          } catch {}
        }
      } else {
        syncChannel.post({
          type: 'SYNC_PING',
        });
      }
    };

    initLoad();

    // Broadcast readiness and connection to controller
    syncChannel.post({ type: 'PLAYER_CONNECTED', payload: { isPopout: !embedded } });
    if (typeof window !== 'undefined' && window.opener && !window.opener.closed) {
      try {
        window.opener.postMessage({ type: 'PLAYER_CONNECTED', payload: { isPopout: !embedded } }, '*');
      } catch {}
    }

    syncChannel.post({
      type: 'SYNC_PONG',
      payload: {
        trackId: targetTrackId || initial.trackId,
        state: 'idle',
        currentTime: 0,
        duration: 0,
        volume: initial.volume,
        muted: initial.muted,
        loop: initial.loop ?? false,
        isPopout: !embedded,
      },
    });

    const videoEl = videoRef.current;
    const handleEnterPiP = () => {
      setIsPiP(true);
      syncChannel.post({ type: 'PIP_CHANGE', payload: { active: true } });
    };
    const handleLeavePiP = () => {
      setIsPiP(false);
      syncChannel.post({ type: 'PIP_CHANGE', payload: { active: false } });
    };

    if (videoEl) {
      videoEl.addEventListener('enterpictureinpicture', handleEnterPiP);
      videoEl.addEventListener('leavepictureinpicture', handleLeavePiP);
    }

    // Capture popout tab closing and notify other window to automatically resume playback
    const handlePopoutClosing = () => {
      if (embedded) return;
      const curVid = videoRef.current;
      const targetTrack = currentTrackRef.current;
      const cTime = curVid ? curVid.currentTime : 0;
      const playing = curVid ? !curVid.paused : true;
      const tId = targetTrack?.id || getActivePlaybackState().trackId;

      if (tId) {
        saveActivePlaybackState({
          trackId: tId,
          isPlaying: playing,
          lastTime: cTime,
        });
      }

      const disconnectPayload = {
        isPopout: true,
        trackId: tId,
        currentTime: cTime,
        autoResume: true,
        isPlaying: playing,
      };

      try {
        syncChannel.post({ type: 'PLAYER_DISCONNECTED', payload: disconnectPayload });
      } catch {}

      if (typeof window !== 'undefined' && window.opener && !window.opener.closed) {
        try {
          window.opener.postMessage({ type: 'PLAYER_DISCONNECTED', payload: disconnectPayload }, '*');
        } catch {}
      }

      try {
        localStorage.setItem(
          'pwa_popout_closed_event',
          JSON.stringify({ ...disconnectPayload, ts: Date.now() })
        );
      } catch {}
    };

    if (!embedded && typeof window !== 'undefined') {
      window.addEventListener('beforeunload', handlePopoutClosing);
      window.addEventListener('pagehide', handlePopoutClosing);
    }

    return () => {
      if (!embedded && typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handlePopoutClosing);
        window.removeEventListener('pagehide', handlePopoutClosing);
        handlePopoutClosing();
      } else {
        syncChannel.post({ type: 'PLAYER_DISCONNECTED', payload: { isPopout: !embedded } });
        if (typeof window !== 'undefined' && window.opener && !window.opener.closed) {
          try {
            window.opener.postMessage({ type: 'PLAYER_DISCONNECTED', payload: { isPopout: !embedded } }, '*');
          } catch {}
        }
      }
      if (videoEl) {
        videoEl.removeEventListener('enterpictureinpicture', handleEnterPiP);
        videoEl.removeEventListener('leavepictureinpicture', handleLeavePiP);
      }
      revokeCurrentUrl();
    };
  }, []);

  // BroadcastChannel message router
  useEffect(() => {
    const unsubscribe = syncChannel.subscribe((msg: SyncMessage) => {
      switch (msg.type) {
        case 'QUEUE_UPDATED':
          if (Array.isArray(msg.payload?.queue)) {
            setQueueIds(msg.payload.queue);
            setStoredQueue(msg.payload.queue);
            refreshQueueFiles(msg.payload.queue);
          }
          break;

        case 'AUTOPLAY_CHANGE':
          setAutoPlayNext(msg.payload.autoPlay);
          break;

        case 'LOAD_TRACK':
          if (embedded && isExternalActiveRef.current && !mirrorPlaybackRef.current) {
            if (videoRef.current) {
              if (!videoRef.current.paused) videoRef.current.pause();
              videoRef.current.muted = true;
            }
            return;
          }
          const seekTime = (msg.payload.currentTime !== undefined && msg.payload.currentTime > 0)
            ? msg.payload.currentTime
            : undefined;
          loadTrackById(
            msg.payload.trackId,
            msg.payload.autoPlay ?? true,
            msg.payload.blob,
            seekTime,
            msg.payload.volume,
            embedded && isExternalActiveRef.current ? !mirrorAudioRef.current : msg.payload.muted
          );
          break;

        case 'PROVIDE_TRACK_DATA': {
          const { trackId, blob, mimeType, name } = msg.payload;
          if (blob) {
            setNeedsPermission(false);
            setErrorMessage(null);
            registerMemoryFile(trackId, blob);
            const fileRec: MediaFile = {
              id: trackId,
              name: name || 'Media Track',
              mimeType: mimeType || blob.type || 'video/mp4',
              size: blob.size,
              lastModified: Date.now(),
              createdAt: Date.now(),
            };

            const isAlreadyLoaded =
              currentTrackRef.current?.id === trackId &&
              videoRef.current?.src &&
              videoRef.current.src !== '' &&
              videoRef.current.src !== window.location.href;

            if (!isAlreadyLoaded) {
              if (!embedded || !isExternalActiveRef.current || mirrorPlaybackRef.current) {
                playMediaBlob(fileRec, blob, pendingTrackRef.current?.autoPlay ?? true, pendingTrackRef.current?.startTime);
              }
            }
          }
          break;
        }

        case 'PLAY':
          if (embedded && isExternalActiveRef.current && !mirrorPlaybackRef.current) {
            if (videoRef.current) {
              if (!videoRef.current.paused) videoRef.current.pause();
              videoRef.current.muted = true;
            }
            return;
          }
          if (videoRef.current) {
            intentionalPauseRef.current = false;
            shouldBePlayingRef.current = !embedded || !isExternalActiveRef.current;
            delete videoRef.current.dataset.intentionalPause;
            if (embedded && isExternalActiveRef.current) {
              videoRef.current.muted = !mirrorAudioRef.current;
              if (document.hidden) {
                return;
              }
            }
            if (!videoRef.current.src || videoRef.current.src === window.location.href || videoRef.current.src === '') {
              const state = getActivePlaybackState();
              if (state.trackId) {
                loadTrackById(state.trackId, true);
              }
            } else if (videoRef.current.paused) {
              videoRef.current.play().catch((err) => {
                console.warn('Play triggered failed, attempting muted playback:', err);
                if (videoRef.current) {
                  videoRef.current.muted = true;
                  if (!embedded) {
                    wasAutoplayMutedRef.current = true;
                    setShowAutoplayUnmutePrompt(true);
                  }
                  videoRef.current
                    .play()
                    .then(() => {
                      setIsPlaying(true);
                      if (!embedded || !isExternalActiveRef.current) {
                        syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'playing', isPopout: !embedded } });
                      }
                    })
                    .catch(() => {});
                }
              });
            }
          }
          break;

        case 'PAUSE':
          pauseIntentionally();
          setIsPlaying(false);
          break;

        case 'SET_CAST_PROTECTION': {
          const enabled = Boolean(msg.payload.enabled);
          castProtectionRef.current = enabled;
          setCastMode(enabled);
          setCastProtectionSetting(enabled);
          if (enabled) {
            clearMediaSession();
          } else if (currentTrackRef.current && !(embedded && isExternalActiveRef.current)) {
            updateMediaSession(currentTrackRef.current);
          }
          break;
        }

        case 'SEEK_TO':
          if (videoRef.current && Number.isFinite(msg.payload.time)) {
            videoRef.current.currentTime = msg.payload.time;
          }
          if (Number.isFinite(msg.payload.time)) {
            setCurrentTime(msg.payload.time);
            updatePipControlsState(
              msg.payload.time,
              videoRef.current?.duration || duration,
              Boolean(videoRef.current && !videoRef.current.paused),
              currentTrackRef.current?.name,
              videoRef.current?.muted
            );
          }
          break;

        case 'SET_VOLUME':
          setVolume(msg.payload.volume);
          setIsMuted(msg.payload.muted);
          setVolumeState(msg.payload.volume, msg.payload.muted);
          if (videoRef.current) {
            videoRef.current.volume = msg.payload.volume;
            if (!embedded || !isExternalActiveRef.current) {
              videoRef.current.muted = msg.payload.muted;
              if (wasAutoplayMutedRef.current) {
                wasAutoplayMutedRef.current = false;
                setShowAutoplayUnmutePrompt(false);
              }
            } else if (mirrorPlaybackRef.current) {
              // Dual playback: keep playing in sync; follow mirror audio toggle
              videoRef.current.volume = msg.payload.volume;
              videoRef.current.muted = !mirrorAudioRef.current || msg.payload.muted;
            } else {
              // Non-mirrored embedded preview stays muted and paused while dedicated tab is playing
              videoRef.current.muted = true;
              if (!videoRef.current.paused) videoRef.current.pause();
            }
          }
          break;

        case 'TOGGLE_PIP':
          togglePiP();
          break;

        case 'SET_LOOP':
          setIsLooping(msg.payload.loop);
          setLoopSetting(msg.payload.loop);
          break;

        case 'SET_FIT_MODE':
          if (msg.payload.fitMode) {
            setFitMode(msg.payload.fitMode);
          }
          break;

        case 'PLAYER_CONNECTED':
          if (embedded && msg.payload?.isPopout) {
            isExternalActiveRef.current = true;
            setInternalExternalActive(true);
            clearMediaSession();
            if (videoRef.current) {
              if (mirrorPlaybackRef.current) {
                videoRef.current.muted = !mirrorAudioRef.current;
                if (document.hidden && !videoRef.current.paused) {
                  videoRef.current.pause();
                }
              } else {
                if (!videoRef.current.paused) videoRef.current.pause();
                videoRef.current.muted = true;
              }
            }
          }
          break;

        case 'STATE_CHANGE':
          if (embedded && isExternalActiveRef.current && mirrorPlaybackRef.current && msg.payload?.isPopout && videoRef.current) {
            if (msg.payload.state === 'playing') {
              intentionalPauseRef.current = false;
              delete videoRef.current.dataset.intentionalPause;
              videoRef.current.muted = !mirrorAudioRef.current;
              if (!document.hidden && videoRef.current.paused && videoRef.current.src && videoRef.current.src !== window.location.href) {
                videoRef.current.play().catch(() => {});
              }
            } else if (msg.payload.state === 'paused') {
              pauseIntentionally();
            }
          }
          break;

        case 'TIME_UPDATE':
          if (embedded && msg.payload?.isPopout) {
            isExternalActiveRef.current = true;
            setInternalExternalActive(true);
            if (mirrorPlaybackRef.current) {
              if (msg.payload.trackId && currentTrackRef.current?.id !== msg.payload.trackId) {
                loadTrackById(msg.payload.trackId, !document.hidden, undefined, msg.payload.currentTime, undefined, !mirrorAudioRef.current);
              } else if (videoRef.current && videoRef.current.readyState >= 1) {
                if (!document.hidden) {
                  const drift = Math.abs(videoRef.current.currentTime - msg.payload.currentTime);
                  if (drift > 0.85) {
                    try {
                      videoRef.current.currentTime = msg.payload.currentTime;
                    } catch {}
                  }
                  videoRef.current.muted = !mirrorAudioRef.current;
                  if (videoRef.current.paused && !intentionalPauseRef.current) {
                    videoRef.current.play().catch(() => {});
                  }
                } else if (!videoRef.current.paused) {
                  videoRef.current.pause();
                }
              }
            } else if (videoRef.current) {
              if (!videoRef.current.paused) videoRef.current.pause();
              videoRef.current.muted = true;
            }
          }
          if (msg.payload?.trackId) {
            latestExternalTrackIdRef.current = msg.payload.trackId;
            if (msg.payload.currentTime !== undefined) {
              latestExternalTimeRef.current = msg.payload.currentTime;
            }
          }
          break;

        case 'SYNC_PONG':
          if (embedded && msg.payload?.isPopout) {
            isExternalActiveRef.current = true;
            setInternalExternalActive(true);
            if (mirrorPlaybackRef.current) {
              if (msg.payload.trackId && currentTrackRef.current?.id !== msg.payload.trackId) {
                loadTrackById(msg.payload.trackId, msg.payload.state === 'playing' && !document.hidden, undefined, msg.payload.currentTime, undefined, !mirrorAudioRef.current);
              } else if (videoRef.current) {
                videoRef.current.muted = !mirrorAudioRef.current;
                if (msg.payload.state === 'playing' && !document.hidden && videoRef.current.paused && !intentionalPauseRef.current) {
                  videoRef.current.play().catch(() => {});
                } else if ((msg.payload.state === 'paused' || document.hidden) && !videoRef.current.paused) {
                  if (msg.payload.state === 'paused') {
                    pauseIntentionally();
                  } else {
                    videoRef.current.pause();
                  }
                }
              }
            } else if (videoRef.current) {
              if (!videoRef.current.paused) videoRef.current.pause();
              videoRef.current.muted = true;
            }
          }
          if (msg.payload?.trackId) {
            latestExternalTrackIdRef.current = msg.payload.trackId;
            if (msg.payload.currentTime !== undefined) {
              latestExternalTimeRef.current = msg.payload.currentTime;
            }
          }
          break;

        case 'BRING_PLAYBACK_HERE':
          if (!embedded) {
            pauseIntentionally();
            if (videoRef.current) {
              videoRef.current.muted = true;
            }
            setIsPlaying(false);
            syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'paused', isPopout: !embedded } });
          } else {
            isExternalActiveRef.current = false;
            setInternalExternalActive(false);
            if (videoRef.current) {
              const state = getActivePlaybackState();
              videoRef.current.muted = state.muted ?? false;
              videoRef.current.volume = state.volume ?? 1;
              setIsMuted(state.muted ?? false);
              setVolume(state.volume ?? 1);
            }
            const state = getActivePlaybackState();
            const targetId = msg.payload?.trackId || latestExternalTrackIdRef.current || state.trackId || currentTrackRef.current?.id;
            const resumeTime = (msg.payload?.currentTime !== undefined && msg.payload.currentTime > 0)
              ? msg.payload.currentTime
              : (latestExternalTimeRef.current > 0 ? latestExternalTimeRef.current : (state.lastTime || state.currentTime || 0));
            if (targetId) {
              loadTrackById(targetId, true, undefined, resumeTime);
            }
          }
          break;

        case 'PLAYER_DISCONNECTED':
          if (embedded && msg.payload?.isPopout) {
            isExternalActiveRef.current = false;
            setInternalExternalActive(false);
            if (videoRef.current) {
              const state = getActivePlaybackState();
              videoRef.current.muted = state.muted ?? false;
              videoRef.current.volume = state.volume ?? 1;
              setIsMuted(state.muted ?? false);
              setVolume(state.volume ?? 1);
            }
            const state = getActivePlaybackState();
            const targetId = msg.payload.trackId || state.trackId || currentTrackRef.current?.id;
            const resumeTime = (msg.payload.currentTime !== undefined && msg.payload.currentTime > 0)
              ? msg.payload.currentTime
              : (state.lastTime || state.currentTime || 0);
            if (targetId) {
              loadTrackById(targetId, true, undefined, resumeTime);
            }
          }
          break;

        case 'SYNC_PING':
          if (embedded && isExternalActiveRef.current) return;
          if (videoRef.current) {
            const hasSource = Boolean(videoRef.current.src && videoRef.current.src !== window.location.href);
            const isTrulyPlaying = Boolean(
              hasSource &&
              !videoRef.current.paused &&
              !videoRef.current.ended &&
              videoRef.current.readyState >= 2
            );
            const reportedState = isTrulyPlaying
              ? 'playing'
              : (hasSource && !videoRef.current.ended ? 'paused' : 'idle');

            syncChannel.post({
              type: 'SYNC_PONG',
              payload: {
                trackId: currentTrackRef.current?.id || null,
                state: reportedState,
                currentTime: videoRef.current.currentTime || 0,
                duration: videoRef.current.duration || 0,
                volume: videoRef.current.volume,
                muted: videoRef.current.muted,
                loop: isLooping,
                isPopout: !embedded,
              },
            });
          }
          break;

        default:
          break;
      }
    });

    return () => {
      unsubscribe();
    };
  }, [loadTrackById, togglePiP, embedded]);

  // Direct postMessage bridge for window.opener <-> popout window communication
  useEffect(() => {
    const handleDirectMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      if (data.type === 'LOAD_TRACK' && data.payload?.trackId) {
        if (embedded && isExternalActiveRef.current) return;
        loadTrackById(data.payload.trackId, data.payload.autoPlay ?? true, data.payload.blob);
      } else if (data.type === 'PROVIDE_TRACK_DATA' && data.payload?.blob) {
        const { trackId, blob, mimeType, name } = data.payload;
        registerMemoryFile(trackId, blob);
        setNeedsPermission(false);
        setErrorMessage(null);

        const fileRec: MediaFile = {
          id: trackId,
          name: name || 'Media Track',
          mimeType: mimeType || blob.type || 'video/mp4',
          size: blob.size,
          lastModified: Date.now(),
          createdAt: Date.now(),
        };

        const isAlreadyLoaded =
          currentTrackRef.current?.id === trackId &&
          videoRef.current?.src &&
          videoRef.current.src !== '' &&
          videoRef.current.src !== window.location.href;

        if (!isAlreadyLoaded) {
          if (!embedded || !isExternalActiveRef.current || mirrorPlaybackRef.current) {
            playMediaBlob(fileRec, blob, true);
          }
        }
      } else if (data.type === 'PLAY') {
        if (embedded && isExternalActiveRef.current && !mirrorPlaybackRef.current) return;
        if (videoRef.current) {
          if (embedded && isExternalActiveRef.current) {
            videoRef.current.muted = !mirrorAudioRef.current;
            if (document.hidden) return;
          }
          intentionalPauseRef.current = false;
          shouldBePlayingRef.current = !embedded || !isExternalActiveRef.current;
          delete videoRef.current.dataset.intentionalPause;
          videoRef.current.play().catch(() => {});
        }
      } else if (data.type === 'PAUSE') {
        pauseIntentionally();
      } else if (data.type === 'SEEK_TO' && Number.isFinite(data.payload?.time)) {
        if (videoRef.current) videoRef.current.currentTime = data.payload.time;
      } else if (data.type === 'SET_VOLUME') {
        if (videoRef.current) {
          videoRef.current.volume = data.payload.volume;
          videoRef.current.muted = data.payload.muted;
        }
      }
    };

    window.addEventListener('message', handleDirectMessage);
    return () => {
      window.removeEventListener('message', handleDirectMessage);
    };
  }, [loadTrackById, playMediaBlob, embedded]);

  const handleDurationUpdate = (dur: number) => {
    if (!dur || isNaN(dur) || !isFinite(dur) || dur <= 0) return;
    setDuration(dur);
    const activeTrack = currentTrackRef.current;
    if (activeTrack) {
      activeTrack.duration = dur;
      try {
        localStorage.setItem(`pwa_video_duration_${activeTrack.id}`, String(dur));
      } catch {}
      getMediaFile(activeTrack.id).then((record) => {
        if (record && record.duration !== dur) {
          record.duration = dur;
          saveMediaFile(record).catch(() => {});
        }
      });
    }

    // Always broadcast TIME_UPDATE so ControllerView timeline is 100% accurate
    syncChannel.post({
      type: 'TIME_UPDATE',
      payload: {
        trackId: activeTrack?.id,
        currentTime: videoRef.current?.currentTime || 0,
        duration: dur,
        isPopout: !embedded,
      },
    });

    updatePipControlsState(
      videoRef.current?.currentTime || 0,
      dur,
      Boolean(videoRef.current && !videoRef.current.paused),
      activeTrack?.name,
      videoRef.current?.muted
    );
  };

  const onLoadedMetadata = () => {
    if (videoRef.current) {
      const dur = videoRef.current.duration;
      if (dur && isFinite(dur) && dur > 0) {
        handleDurationUpdate(dur);
      }
    }
  };

  const onDurationChange = () => {
    if (videoRef.current) {
      const dur = videoRef.current.duration;
      if (dur && isFinite(dur) && dur > 0) {
        handleDurationUpdate(dur);
      }
    }
  };

  // Video HTML5 event bindings
  const onTimeUpdate = () => {
    if (embedded && isExternalActiveRef.current) return;
    if (!videoRef.current) return;
    const cur = videoRef.current.currentTime;
    const dur = videoRef.current.duration || 0;
    if (!isScrubbingRef.current) {
      setCurrentTime(cur);
    }
    if (dur > 0 && dur !== duration) {
      setDuration(dur);
      if (currentTrackRef.current) {
        currentTrackRef.current.duration = dur;
      }
    }

    // Play Qualification: Require 15 seconds of actual playback (or 50% for clips under 30s)
    const activeTrackId = currentTrackRef.current?.id;
    if (activeTrackId) {
      if (playSessionRef.current.trackId !== activeTrackId) {
        playSessionRef.current = {
          trackId: activeTrackId,
          accumulatedSeconds: 0,
          lastMediaTime: cur,
          counted: false,
        };
      } else if (!videoRef.current.paused && !videoRef.current.seeking) {
        const delta = cur - playSessionRef.current.lastMediaTime;
        // Only count forward progress between 0 and 1.5 seconds to prevent scrubbing from faking watch time
        if (delta > 0 && delta < 1.5) {
          playSessionRef.current.accumulatedSeconds += delta;
        }
        playSessionRef.current.lastMediaTime = cur;

        const threshold = dur > 0 && dur < 120 ? dur : 120;
        if (!playSessionRef.current.counted && playSessionRef.current.accumulatedSeconds >= threshold) {
          playSessionRef.current.counted = true;
          incrementPlayCount(activeTrackId).then((newCount) => {
            syncChannel.post({
              type: 'PLAY_COUNT_UPDATED',
              payload: { trackId: activeTrackId, playCount: newCount, lastPlayedAt: Date.now() },
            });
          }).catch(() => {});
        }
      } else {
        playSessionRef.current.lastMediaTime = cur;
      }
    }

    const now = performance.now();
    if (now - lastTimeSentRef.current > 250) {
      lastTimeSentRef.current = now;
      syncChannel.post({
        type: 'TIME_UPDATE',
        payload: {
          trackId: currentTrackRef.current?.id,
          currentTime: cur,
          duration: dur,
          isPopout: !embedded,
        },
      });
      setLastPlaybackTime(cur);
      saveActivePlaybackState({
        trackId: currentTrackRef.current?.id,
        isPlaying: !videoRef.current.paused,
        lastTime: cur,
        currentTime: cur,
      });
      if (typeof window !== 'undefined') {
        (window as any).__PWA_ACTIVE_TRACK_TIME__ = cur;
      }

      if (
        !castProtectionRef.current &&
        !(embedded && isExternalActiveRef.current) &&
        'mediaSession' in navigator &&
        'setPositionState' in (navigator.mediaSession as any) &&
        dur > 0
      ) {
        try {
          (navigator.mediaSession as any).setPositionState({
            duration: dur,
            playbackRate: videoRef.current.playbackRate || 1,
            position: Math.min(cur, dur),
          });
        } catch {}
      }
    }

    updatePipControlsState(
      cur,
      dur,
      !videoRef.current.paused,
      currentTrackRef.current?.name,
      videoRef.current.muted
    );
  };

  const onPlay = () => {
    if (embedded && isExternalActiveRef.current) {
      if (mirrorPlaybackRef.current) {
        if (videoRef.current) videoRef.current.muted = !mirrorAudioRef.current;
        setIsPlaying(true);
        return;
      }
      pauseIntentionally();
      if (videoRef.current) {
        videoRef.current.muted = true;
      }
      return;
    }
    intentionalPauseRef.current = false;
    shouldBePlayingRef.current = true;
    if (videoRef.current) {
      delete videoRef.current.dataset.intentionalPause;
    }
    setIsPlaying(true);
    updatePipControlsState(
      videoRef.current?.currentTime || 0,
      videoRef.current?.duration || duration,
      true,
      currentTrackRef.current?.name,
      videoRef.current?.muted
    );
  };

  const onPlaying = () => {
    if (embedded && isExternalActiveRef.current) {
      if (mirrorPlaybackRef.current) {
        if (videoRef.current) videoRef.current.muted = !mirrorAudioRef.current;
        setIsPlaying(true);
        setIsBuffering(false);
        return;
      }
      pauseIntentionally();
      if (videoRef.current) {
        videoRef.current.muted = true;
      }
      return;
    }
    intentionalPauseRef.current = false;
    shouldBePlayingRef.current = true;
    if (videoRef.current) {
      delete videoRef.current.dataset.intentionalPause;
    }
    setIsPlaying(true);
    setIsBuffering(false);
    syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'playing', isPopout: !embedded } });
    if (!castProtectionRef.current && !(embedded && isExternalActiveRef.current) && 'mediaSession' in navigator) {
      navigator.mediaSession.playbackState = 'playing';
    }
    updatePipControlsState(
      videoRef.current?.currentTime || 0,
      videoRef.current?.duration || duration,
      true,
      currentTrackRef.current?.name,
      videoRef.current?.muted
    );
  };

  const finalizePauseState = () => {
    if (!videoRef.current || videoRef.current.paused) {
      setIsPlaying(false);
      setIsBuffering(false);
      const cur = videoRef.current?.currentTime || 0;
      const dur = videoRef.current?.duration || duration;
      syncChannel.post({
        type: 'TIME_UPDATE',
        payload: {
          trackId: currentTrackRef.current?.id,
          currentTime: cur,
          duration: dur,
          isPopout: !embedded,
        },
      });
      syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'paused', isPopout: !embedded } });
      if (currentTrackRef.current?.id) {
        saveActivePlaybackState({
          trackId: currentTrackRef.current.id,
          isPlaying: false,
          lastTime: cur,
          currentTime: cur,
        });
      }
      if (!castProtectionRef.current && !(embedded && isExternalActiveRef.current) && 'mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
      updatePipControlsState(
        videoRef.current?.currentTime || 0,
        videoRef.current?.duration || duration,
        false,
        currentTrackRef.current?.name,
        videoRef.current?.muted
      );
    }
  };

  const onPause = () => {
    if (embedded && isExternalActiveRef.current) return;
    if (!videoRef.current) return;
    shouldBePlayingRef.current = false;
    finalizePauseState();
  };

  const onSeeked = () => {
    if (embedded && isExternalActiveRef.current) return;
    if (!videoRef.current) return;
    const cur = videoRef.current.currentTime;
    const dur = videoRef.current.duration || duration;
    setCurrentTime(cur);
    syncChannel.post({
      type: 'TIME_UPDATE',
      payload: {
        trackId: currentTrackRef.current?.id,
        currentTime: cur,
        duration: dur,
      },
    });
    if (currentTrackRef.current?.id) {
      saveActivePlaybackState({
        trackId: currentTrackRef.current.id,
        lastTime: cur,
        currentTime: cur,
      });
    }
  };

  const onWaiting = () => {
    setIsBuffering(true);
    syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'buffering' } });
  };

  const onEnded = () => {
    if (isLooping) {
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
        videoRef.current.play().catch(() => {});
      }
      return;
    }
    shouldBePlayingRef.current = false;
    intentionalPauseRef.current = true;
    setIsPlaying(false);
    syncChannel.post({
      type: 'STATE_CHANGE',
      payload: { state: 'idle' },
    });

    if (currentTrack) {
      const dur = duration || videoRef.current?.duration || currentTrack.duration || 0;
      const threshold = dur > 0 && dur < 120 ? dur : 120;
      // Only qualify if the required duration threshold (120s or full duration for clips <120s) was actually watched
      if (
        !playSessionRef.current.counted &&
        playSessionRef.current.trackId === currentTrack.id &&
        playSessionRef.current.accumulatedSeconds >= threshold
      ) {
        playSessionRef.current.counted = true;
        incrementPlayCount(currentTrack.id).then((newCount) => {
          syncChannel.post({
            type: 'PLAY_COUNT_UPDATED',
            payload: { trackId: currentTrack.id, playCount: newCount, lastPlayedAt: Date.now() },
          });
        }).catch(() => {});
      }

      if (embedded && isExternalActiveRef.current) {
        // Player Window owns play counts and queue advancement during dual playback
        return;
      }
      syncChannel.post({
        type: 'TRACK_ENDED',
        payload: { trackId: currentTrack.id },
      });

      // Autonomous queue advancement in player
      if (!isLooping && autoPlayNext) {
        handlePlayNext();
      } else if (!isLooping) {
        // Even with auto-play off, drop the finished video to the bottom of the queue
        const stored = getStoredQueue();
        const sourceQueue = stored.length > 0 ? stored : queueIds;
        const rotated = dropPlayedTrackToBottom(sourceQueue, currentTrack.id);
        if (rotated !== sourceQueue) {
          setQueueIds(rotated);
          setStoredQueue(rotated);
          syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: rotated } });
          refreshQueueFiles(rotated);
        }
      }
    }
  };

  // Mouse idle HUD auto-hide (fast 1.2s hide for distraction-free viewing & casting)
  const resetHudTimeout = useCallback(() => {
    setShowHud(true);
    if (hudTimeoutRef.current) {
      window.clearTimeout(hudTimeoutRef.current);
    }
    hudTimeoutRef.current = window.setTimeout(() => {
      if (isPlaying && !isHoveringControlsRef.current && !isScrubbingRef.current) {
        setShowHud(false);
      }
    }, 1200);
  }, [isPlaying]);

  useEffect(() => {
    if (isPlaying && !embedded) {
      resetHudTimeout();
    }
  }, [isPlaying, embedded, resetHudTimeout]);

  const handleMouseMove = () => {
    resetHudTimeout();
  };

  const handleMouseLeaveContainer = () => {
    if (isPlaying && !isScrubbingRef.current && !showQueueOverlay) {
      if (hudTimeoutRef.current) window.clearTimeout(hudTimeoutRef.current);
      setShowHud(false);
    }
  };

  const formatTime = (secs: number) => {
    if (!Number.isFinite(secs) || secs < 0) return '00:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const displayTrack = currentTrack || (currentTrackRef.current) || (videoRef.current?.src ? {
    id: lastLoadedTrackIdRef.current || 'active-video',
    name: 'Playing Video',
    mimeType: 'video/mp4',
    size: 0,
    lastModified: Date.now(),
    createdAt: Date.now(),
  } : null);

  return (
    <div
      ref={containerRef}
      id="pwa-player-container"
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeaveContainer}
      onPointerDown={handleMouseMove}
      onTouchStart={handleMouseMove}
      className={`w-full h-full bg-black overflow-hidden flex items-center justify-center select-none ${
        embedded ? 'relative' : 'fixed inset-0 z-40'
      } ${!embedded && !showHud && isPlaying ? 'cursor-none' : ''}`}
    >
      {/* If embedded and external window active (and mirroring is off), display overlay */}
      {embedded && activeExternal && !mirrorPlayback && (
        <div
          id="pwa-player-container-external"
          className="absolute inset-0 z-30 bg-neutral-950 flex flex-col items-center justify-center p-6 text-center select-none"
        >
          <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3 shadow-xl">
            <ExternalLink className="w-7 h-7 animate-pulse" />
          </div>
          <h3 className="text-sm font-bold text-white tracking-tight">Playing in Dedicated Tab</h3>
          <p className="mt-1 text-xs text-neutral-400 max-w-xs truncate font-medium">
            {currentTrack ? currentTrack.name : 'Popout Player Active'}
          </p>
          <p className="mt-2 text-[11px] text-neutral-500 max-w-xs">
            Playback and audio are running exclusively in your dedicated video tab.
          </p>
          <div className="flex items-center gap-2.5 mt-5">
            <button
              onClick={() => syncChannel.focusPopoutWindow()}
              className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs transition cursor-pointer shadow flex items-center gap-1.5 active:scale-95"
              title="Focus the popout window"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Focus Tab</span>
            </button>
            {onBringBack && (
              <button
                onClick={() => {
                  let targetId = latestExternalTrackIdRef.current || currentTrackRef.current?.id;
                  let targetTime = 0;

                  // 1. Direct window inspection if popout is open (instant exact millisecond accuracy)
                  const popout = syncChannel.getPopoutWindow();
                  if (popout && !popout.closed) {
                    try {
                      const popoutVid = popout.document?.getElementById('pwa-main-video-element') as HTMLVideoElement | null;
                      if (popoutVid && Number.isFinite(popoutVid.currentTime) && popoutVid.currentTime > 0) {
                        targetTime = popoutVid.currentTime;
                      }
                      const popoutTrackId = (popout as any).__PWA_ACTIVE_TRACK_ID__;
                      if (popoutTrackId) {
                        targetId = popoutTrackId;
                      }
                    } catch {}
                  }

                  // 2. Fallback to latest external time ref from TIME_UPDATE broadcasts
                  if (targetTime <= 0 && latestExternalTimeRef.current && latestExternalTimeRef.current > 0) {
                    targetTime = latestExternalTimeRef.current;
                  }

                  // 3. Fallback to persisted state in localStorage
                  const state = getActivePlaybackState();
                  if (targetTime <= 0) {
                    if (state.lastTime && state.lastTime > 0) {
                      targetTime = state.lastTime;
                    } else if (state.currentTime && state.currentTime > 0) {
                      targetTime = state.currentTime;
                    }
                  }
                  if (!targetId) {
                    targetId = state.trackId || currentTrackRef.current?.id;
                  }

                  // Pause and close external popout if open
                  if (popout && !popout.closed) {
                    try {
                      const popoutVid = popout.document?.getElementById('pwa-main-video-element') as HTMLVideoElement | null;
                      if (popoutVid) {
                        popoutVid.dataset.intentionalPause = '1';
                        popoutVid.pause();
                        popoutVid.muted = true;
                      }
                      popout.close();
                    } catch {}
                  }
                  syncChannel.registerPopoutWindow(null);

                  // Update global active playback state
                  if (targetId) {
                    saveActivePlaybackState({
                      trackId: targetId,
                      isPlaying: true,
                      lastTime: targetTime,
                      currentTime: targetTime,
                    });
                    if (typeof window !== 'undefined') {
                      (window as any).__PWA_ACTIVE_TRACK_TIME__ = targetTime;
                      (window as any).__PWA_ACTIVE_TRACK_ID__ = targetId;
                    }
                  }

                  isExternalActiveRef.current = false;
                  setInternalExternalActive(false);

                  syncChannel.post({
                    type: 'BRING_PLAYBACK_HERE',
                    payload: { trackId: targetId, currentTime: targetTime },
                  });

                  if (targetId) {
                    if (videoRef.current) {
                      const st = getActivePlaybackState();
                      videoRef.current.muted = st.muted ?? false;
                      videoRef.current.volume = st.volume ?? 1;
                      setIsMuted(st.muted ?? false);
                      setVolume(st.volume ?? 1);
                    }
                    loadTrackById(targetId, true, undefined, targetTime);
                  }
                  onBringBack();
                }}
                className="px-3.5 py-1.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 font-semibold text-xs transition cursor-pointer flex items-center gap-1.5 active:scale-95"
                title="Return playback to this split preview"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Play Here</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Click-to-Unmute prompt for dedicated tab when browser policy forced muted autoplay */}
      {showAutoplayUnmutePrompt && !embedded && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-40 animate-pulse">
          <button
            onClick={() => {
              if (videoRef.current) {
                const state = getActivePlaybackState();
                const savedMuted = state.muted ?? false;
                const savedVolume = state.volume ?? 1;
                videoRef.current.muted = savedMuted;
                videoRef.current.volume = savedVolume;
                setIsMuted(savedMuted);
                setVolume(savedVolume);
                wasAutoplayMutedRef.current = false;
                setShowAutoplayUnmutePrompt(false);
              }
            }}
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs shadow-xl transition cursor-pointer active:scale-95"
            title="Click to enable sound"
          >
            <VolumeX className="w-4 h-4 text-black" />
            <span>Click to Enable Sound</span>
          </button>
        </div>
      )}
      {/* Native HTML5 Video Element (GPU-composited for smooth Chromecast tab casting) */}
      <video
        ref={videoRef}
        id="pwa-main-video-element"
        playsInline
        preload="auto"
        disableRemotePlayback={embedded && activeExternal}
        loop={isLooping}
        style={{ transform: 'translateZ(0)', willChange: 'transform' }}
        onLoadedMetadata={onLoadedMetadata}
        onDurationChange={onDurationChange}
        onTimeUpdate={onTimeUpdate}
        onSeeked={onSeeked}
        onPlay={onPlay}
        onPause={onPause}
        onWaiting={onWaiting}
        onPlaying={onPlaying}
        onEnded={onEnded}
        onError={(e) => {
          console.warn('Video element playback error:', e);
          setIsPlaying(false);
          setIsBuffering(false);
          syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'idle' } });
        }}
        onClick={() => {
          resetHudTimeout();
          if (videoRef.current) {
            syncChannel.post({ type: videoRef.current.paused ? 'PLAY' : 'PAUSE' });
          }
        }}
        className={`w-full h-full ${
          fitMode === 'cover' ? 'object-cover' : fitMode === 'fill' ? 'object-fill' : 'object-contain'
        } cursor-pointer transition-all duration-200`}
      />


      {/* Fit Mode Notice Badge */}
      {fitModeNotice && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 bg-neutral-900/95 border border-amber-500/40 text-amber-300 text-xs font-semibold px-4 py-1.5 rounded-full shadow-2xl flex items-center gap-1.5 pointer-events-none transition">
          <Expand className="w-3.5 h-3.5" />
          <span>{fitModeNotice}</span>
        </div>
      )}

      {/* Buffering Spinner */}
      {isBuffering && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50 pointer-events-none z-10">
          <RefreshCw className="w-10 h-10 text-white animate-spin" />
        </div>
      )}

      {/* Minimal Standby State (Clean, no useless branding) */}
      {!displayTrack && !videoRef.current?.src && !needsPermission && !errorMessage && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-10 pointer-events-none">
          <div className="w-14 h-14 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-neutral-400 mb-3 shadow-xl">
            <Film className="w-7 h-7" />
          </div>
          <h2 className="text-base font-bold text-white tracking-tight">Standby</h2>
          <p className="mt-1 text-xs text-neutral-400">Select a video from the controller to start playback</p>
        </div>
      )}

      {/* Hidden File Input for Universal Fallback */}
      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*"
        multiple
        onChange={handleRelinkChange}
        className="sr-only"
        style={{ position: 'fixed', top: '-9999px', left: '-9999px', opacity: 0 }}
      />

      {/* Disk Permission Recovery Prompt */}
      {needsPermission && (
        <div
          id="permission-recovery-prompt"
          className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/95 p-6 text-center"
        >
          <div className="w-14 h-14 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-amber-400 mb-3 shadow-xl">
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold text-white">Browser Permission Required</h2>
          <p className="mt-1 text-xs text-neutral-400 max-w-md">
            Browser security requires direct user confirmation to access your video files. Select your videos folder or file once to restore playback across your entire catalog — without re-importing or losing playlists.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 mt-5">
            <button
              id="authorize-folder-access-btn"
              onClick={(e) => handleAuthorizeDiskAccess(e)}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs transition active:scale-95 cursor-pointer shadow-lg flex items-center gap-2"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Select Videos Folder</span>
            </button>
            <button
              id="authorize-file-access-btn"
              onClick={handleAuthorizeFileDirect}
              className="px-4 py-2.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-200 font-semibold text-xs transition active:scale-95 cursor-pointer flex items-center gap-2"
            >
              <Film className="w-4 h-4" />
              <span>Select Video File</span>
            </button>
          </div>
        </div>
      )}

      {/* Playback Error */}
      {errorMessage && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/95 p-6 text-center">
          <AlertCircle className="w-10 h-10 text-rose-500 mb-2" />
          <h3 className="text-sm font-semibold text-white">Playback Error</h3>
          <p className="mt-1 text-xs text-neutral-400 max-w-sm">{errorMessage}</p>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
            <button
              onClick={() => {
                setErrorMessage(null);
                if (pendingTrack) {
                  loadTrackById(pendingTrack.trackId, pendingTrack.autoPlay ?? true);
                } else if (currentTrack) {
                  loadTrackById(currentTrack.id, true);
                }
              }}
              className="px-4 py-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-xs font-semibold text-white cursor-pointer"
            >
              Retry
            </button>
            <button
              onClick={(e) => handleAuthorizeDiskAccess(e)}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-xs font-semibold cursor-pointer shadow flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Re-link Folder</span>
            </button>
            <button
              onClick={handleAuthorizeFileDirect}
              className="px-4 py-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-semibold cursor-pointer border border-neutral-700 flex items-center gap-1.5"
            >
              <Film className="w-3.5 h-3.5" />
              <span>Re-link File</span>
            </button>
          </div>
        </div>
      )}

      {/* Cinema HUD Overlay (Dedicated Player Window only — embedded preview stays completely frameless) */}
      {!embedded && (
      <div
        className={`absolute inset-0 pointer-events-none flex flex-col justify-between transition-opacity duration-200 z-20 ${
          showHud || !isPlaying
            ? 'opacity-100 visible'
            : 'opacity-0 invisible'
        }`}
      >
        {/* Top Gradient: Title on left, utility options on top right */}
        <div
          onMouseEnter={() => {
            isHoveringControlsRef.current = true;
            if (hudTimeoutRef.current) window.clearTimeout(hudTimeoutRef.current);
          }}
          onMouseLeave={() => {
            isHoveringControlsRef.current = false;
            resetHudTimeout();
          }}
          className={`bg-gradient-to-b from-black/80 via-black/35 to-transparent px-6 pt-5 pb-12 flex items-center justify-between gap-4 transition-opacity duration-150 ${
            showHud || !isPlaying ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div className="min-w-0 flex-1">
            {displayTrack && (
              <h1 className="text-base sm:text-lg font-medium text-white/95 truncate drop-shadow">
                {displayTrack.name}
              </h1>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={() => {
                const nextLoop = !isLooping;
                setIsLooping(nextLoop);
                setLoopSetting(nextLoop);
                syncChannel.post({
                  type: 'SET_LOOP',
                  payload: { loop: nextLoop },
                });
              }}
              className={`p-2.5 rounded-full transition cursor-pointer active:scale-90 ${
                isLooping
                  ? 'text-amber-400 bg-white/15'
                  : 'text-white/80 hover:text-white hover:bg-white/15'
              }`}
              title={isLooping ? 'Loop On' : 'Loop Off'}
              aria-label="Toggle Loop"
            >
              <Repeat className="w-5 h-5" />
            </button>

            <button
              id="player-cast-mode-btn"
              onClick={toggleCastMode}
              className={`relative p-2.5 rounded-full transition cursor-pointer active:scale-90 ${
                castMode
                  ? 'text-emerald-400 hover:bg-white/15'
                  : 'text-white/60 hover:text-white hover:bg-white/15'
              }`}
              title={
                castMode
                  ? `Cast Mode On${wakeLockActive ? ' (Screen Wake Lock active)' : ''}`
                  : 'Cast Mode Off'
              }
              aria-label="Toggle Cast Mode"
            >
              <Cast className="w-5 h-5" />
              {castMode && wakeLockActive && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-emerald-400" />
              )}
            </button>

            <button
              id="player-fit-mode-btn"
              onClick={cycleFitMode}
              className={`p-2.5 rounded-full transition cursor-pointer active:scale-90 ${
                fitMode !== 'contain'
                  ? 'text-amber-400 bg-white/15'
                  : 'text-white/80 hover:text-white hover:bg-white/15'
              }`}
              title={`Fit: ${fitMode}`}
              aria-label="Cycle video fit"
            >
              <Expand className="w-5 h-5" />
            </button>

            {pipSupported && (
              <button
                id="player-pip-btn"
                onClick={togglePiP}
                className={`p-2.5 rounded-full transition cursor-pointer active:scale-90 ${
                  isPiP
                    ? 'text-amber-400 bg-white/15'
                    : 'text-white/80 hover:text-white hover:bg-white/15'
                }`}
                title={isPiP ? 'Exit PiP (I)' : 'Picture-in-Picture (I)'}
                aria-label="Picture-in-Picture"
              >
                <PictureInPicture2 className="w-5 h-5" />
              </button>
            )}

            <button
              id="player-queue-btn"
              onClick={() => setShowQueueOverlay((prev) => !prev)}
              className={`relative p-2.5 rounded-full transition cursor-pointer active:scale-90 ${
                showQueueOverlay
                  ? 'text-amber-400 bg-white/15'
                  : 'text-white/80 hover:text-white hover:bg-white/15'
              }`}
              title="Queue (Q)"
              aria-label="Queue"
            >
              <ListVideo className="w-5 h-5" />
              {queueIds.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-white text-black text-[11px] font-bold flex items-center justify-center tabular-nums">
                  {queueIds.length}
                </span>
              )}
            </button>

            <button
              onClick={toggleFullscreen}
              className="p-2.5 rounded-full text-white/80 hover:text-white hover:bg-white/15 transition cursor-pointer active:scale-90"
              title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
              aria-label="Fullscreen"
            >
              {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Center Large Play Trigger when paused */}
        {!isPlaying && displayTrack && !needsPermission && (
          <div className="self-center pointer-events-auto">
            <button
              id="player-center-play-btn"
              onClick={() => syncChannel.post({ type: 'PLAY' })}
              className="w-24 h-24 rounded-full bg-white/95 hover:bg-white text-black flex items-center justify-center shadow-2xl transition transform hover:scale-105 active:scale-95 cursor-pointer"
              title="Play"
              aria-label="Play"
            >
              <Play className="w-11 h-11 ml-1.5" fill="currentColor" />
            </button>
          </div>
        )}

        {/* Bottom Gradient: Single horizontal row — large transport buttons, inline timeline, and volume */}
        {displayTrack && (
          <div
            onMouseEnter={() => {
              isHoveringControlsRef.current = true;
              if (hudTimeoutRef.current) window.clearTimeout(hudTimeoutRef.current);
            }}
            onMouseLeave={() => {
              isHoveringControlsRef.current = false;
              resetHudTimeout();
            }}
            className={`bg-gradient-to-t from-black/90 via-black/60 to-transparent px-5 sm:px-8 pt-14 pb-6 transition-opacity duration-150 ${
              showHud || !isPlaying ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <div className="flex items-center gap-4 sm:gap-6">
              {/* Left: Large Transport Controls (Prev, Rewind, Play/Pause, Forward, Next) */}
              <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                <button
                  id="player-prev-track-btn"
                  onClick={handlePlayPrev}
                  className="w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15 transition cursor-pointer active:scale-90"
                  title="Previous (P)"
                  aria-label="Previous"
                >
                  <SkipBack className="w-7 h-7 sm:w-8 sm:h-8 fill-current" />
                </button>

                <button
                  id="player-rewind-1m-btn"
                  onClick={() => handleSkip(-60)}
                  className="w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15 transition cursor-pointer active:scale-90"
                  title="Back 1 Minute"
                  aria-label="Back 1 Minute"
                >
                  <Rewind className="w-7 h-7 sm:w-8 sm:h-8 fill-current" />
                </button>

                <button
                  id="player-play-pause-btn"
                  onClick={() => syncChannel.post({ type: isPlaying ? 'PAUSE' : 'PLAY' })}
                  className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-white text-black hover:bg-neutral-200 flex items-center justify-center shadow-xl transition cursor-pointer active:scale-90"
                  title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                >
                  {isPlaying ? <Pause className="w-8 h-8 sm:w-9 sm:h-9 fill-current" /> : <Play className="w-8 h-8 sm:w-9 sm:h-9 fill-current ml-1" />}
                </button>

                <button
                  id="player-forward-1m-btn"
                  onClick={() => handleSkip(60)}
                  className="w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15 transition cursor-pointer active:scale-90"
                  title="Forward 1 Minute"
                  aria-label="Forward 1 Minute"
                >
                  <FastForward className="w-7 h-7 sm:w-8 sm:h-8 fill-current" />
                </button>

                <button
                  id="player-next-track-btn"
                  onClick={handlePlayNext}
                  className="w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-white/90 hover:text-white hover:bg-white/15 transition cursor-pointer active:scale-90"
                  title="Next (N)"
                  aria-label="Next"
                >
                  <SkipForward className="w-7 h-7 sm:w-8 sm:h-8 fill-current" />
                </button>
              </div>

              {/* Center: Inline Timeline Scrubber */}
              <div className="flex-1 min-w-0 flex items-center gap-3">
                <span className="font-heading text-sm font-medium text-white/90 min-w-[42px] text-right select-none">
                  {formatTime(isScrubbing ? scrubTime : currentTime)}
                </span>
                <input
                  id="player-scrubber-slider"
                  type="range"
                  min="0"
                  max={duration > 0 ? duration : 100}
                  step="0.1"
                  value={isScrubbing ? scrubTime : currentTime}
                  onMouseDown={() => {
                    isScrubbingRef.current = true;
                    setIsScrubbing(true);
                    setScrubTime(currentTime);
                  }}
                  onTouchStart={() => {
                    isScrubbingRef.current = true;
                    setIsScrubbing(true);
                    setScrubTime(currentTime);
                  }}
                  onChange={(e) => {
                    const targetSec = parseFloat(e.target.value);
                    setScrubTime(targetSec);
                    if (!isScrubbingRef.current) {
                      setCurrentTime(targetSec);
                      if (videoRef.current) {
                        videoRef.current.currentTime = targetSec;
                      }
                      syncChannel.post({
                        type: 'SEEK_TO',
                        payload: { time: targetSec },
                      });
                    }
                  }}
                  onMouseUp={() => {
                    isScrubbingRef.current = false;
                    setIsScrubbing(false);
                    setCurrentTime(scrubTime);
                    if (videoRef.current) {
                      videoRef.current.currentTime = scrubTime;
                    }
                    syncChannel.post({
                      type: 'SEEK_TO',
                      payload: { time: scrubTime },
                    });
                    resetHudTimeout();
                  }}
                  onTouchEnd={() => {
                    isScrubbingRef.current = false;
                    setIsScrubbing(false);
                    setCurrentTime(scrubTime);
                    if (videoRef.current) {
                      videoRef.current.currentTime = scrubTime;
                    }
                    syncChannel.post({
                      type: 'SEEK_TO',
                      payload: { time: scrubTime },
                    });
                    resetHudTimeout();
                  }}
                  onPointerUp={() => {
                    if (isScrubbingRef.current) {
                      isScrubbingRef.current = false;
                      setIsScrubbing(false);
                      setCurrentTime(scrubTime);
                      if (videoRef.current) {
                        videoRef.current.currentTime = scrubTime;
                      }
                      syncChannel.post({
                        type: 'SEEK_TO',
                        payload: { time: scrubTime },
                      });
                      resetHudTimeout();
                    }
                  }}
                  className="flex-1 h-1.5 hover:h-2 accent-white bg-white/25 rounded-full cursor-pointer transition-all"
                />
                <span className="font-heading text-sm font-medium text-white/70 min-w-[42px] select-none">
                  {formatTime(duration)}
                </span>
              </div>

              {/* Right: Volume */}
              <div className="hidden md:flex items-center gap-2.5 shrink-0">
                <button
                  onClick={() => {
                    if (videoRef.current) {
                      videoRef.current.muted = !isMuted;
                      setIsMuted(!isMuted);
                      setVolumeState(volume, !isMuted);
                      syncChannel.post({
                        type: 'SET_VOLUME',
                        payload: { volume, muted: !isMuted },
                      });
                    }
                  }}
                  className="p-2 rounded-full text-white/85 hover:text-white hover:bg-white/15 transition cursor-pointer"
                  title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
                  aria-label={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-6 h-6 text-rose-400" />
                  ) : (
                    <Volume2 className="w-6 h-6" />
                  )}
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={isMuted ? 0 : volume}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setVolume(val);
                    setIsMuted(false);
                    if (videoRef.current) {
                      videoRef.current.volume = val;
                      videoRef.current.muted = false;
                    }
                    setVolumeState(val, false);
                    syncChannel.post({
                      type: 'SET_VOLUME',
                      payload: { volume: val, muted: false },
                    });
                  }}
                  className="w-24 h-1.5 accent-white bg-white/25 rounded-full cursor-pointer"
                  aria-label="Volume"
                />
              </div>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Clean Queue Drawer (matches main page flat single-line list) */}
      {!embedded && showQueueOverlay && (
        <div
          id="player-queue-overlay-backdrop"
          onClick={() => setShowQueueOverlay(false)}
          className="absolute inset-0 z-40 bg-black/50 backdrop-blur-xs flex justify-end"
        >
          <div
            id="player-queue-overlay-panel"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:w-96 md:w-[420px] max-w-full h-full bg-black/95 backdrop-blur-2xl border-l border-neutral-800 shadow-2xl flex flex-col pointer-events-auto text-neutral-100"
          >
            {/* Slim Drawer Header */}
            <div className="px-5 py-4 border-b border-neutral-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-white">Queue</h3>
                <span className="text-sm tabular-nums text-neutral-500">{queueIds.length}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const val = !autoPlayNext;
                    setAutoPlayNext(val);
                    setAutoPlaySetting(val);
                    syncChannel.post({ type: 'AUTOPLAY_CHANGE', payload: { autoPlay: val } });
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-sm font-medium transition cursor-pointer ${
                    autoPlayNext ? 'text-white' : 'text-neutral-500 hover:text-neutral-300'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${autoPlayNext ? 'bg-amber-500' : 'bg-neutral-600'}`} />
                  <span>Autoplay</span>
                </button>
                {queueIds.length > 0 && (
                  <button
                    onClick={handleClearEntireQueue}
                    className="p-2 rounded-lg text-neutral-400 hover:text-rose-400 transition cursor-pointer"
                    title="Clear queue"
                    aria-label="Clear queue"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={() => setShowQueueOverlay(false)}
                  className="p-2 rounded-lg text-neutral-400 hover:text-white transition cursor-pointer"
                  title="Close (Esc)"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Single-line Flat Queue List */}
            <div className="flex-1 overflow-y-auto px-4 py-2 divide-y divide-neutral-900">
              {queueFiles.length === 0 ? (
                <div className="h-full flex items-center justify-center text-sm text-neutral-500">
                  Queue is empty
                </div>
              ) : (
                queueFiles.map((file, idx) => {
                  const isPlayingThis = currentTrack?.id === file.id;
                  const minMovableIdx = getFirstMovableIndex(queueIds, currentTrack?.id || null);
                  return (
                    <div
                      key={`${file.id}-${idx}`}
                      className={`group flex items-center justify-between gap-2.5 py-3 px-2 -mx-2 rounded-lg transition ${
                        isPlayingThis ? 'bg-neutral-900' : 'hover:bg-neutral-900/60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <button
                          onClick={() => handlePlayQueueTrack(file.id)}
                          className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 transition cursor-pointer ${
                            isPlayingThis
                              ? 'bg-amber-500 text-black'
                              : 'text-neutral-400 hover:text-white'
                          }`}
                          title="Play"
                        >
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        </button>
                        <p
                          onClick={() => handlePlayQueueTrack(file.id)}
                          className={`text-sm truncate cursor-pointer ${
                            isPlayingThis ? 'font-semibold text-amber-400' : 'font-medium text-neutral-100'
                          }`}
                          title={file.name}
                        >
                          {file.name}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {file.duration && file.duration > 0 ? (
                          <span className="text-sm tabular-nums text-neutral-500 min-w-[3rem] text-right">
                            {formatTime(file.duration)}
                          </span>
                        ) : null}
                        <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 transition-opacity">
                          <button
                            disabled={idx <= minMovableIdx}
                            onClick={() => handleMoveQueueToTop(idx)}
                            className="p-1.5 rounded-md text-neutral-400 hover:text-white disabled:opacity-20 cursor-pointer"
                            title={minMovableIdx === 1 ? 'Play next' : 'Move to top'}
                          >
                            <ChevronsUp className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleRemoveQueueItem(idx)}
                            className="p-1.5 rounded-md text-neutral-400 hover:text-rose-400 cursor-pointer"
                            title="Remove"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
