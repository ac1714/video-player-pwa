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

  // Cast / multitasking playback protection: shields active playback from browser/OS
  // MediaSession or audio-focus pauses triggered when another browser tab plays media.
  const castProtectionRef = useRef<boolean>(getCastProtectionSetting());
  const intentionalPauseRef = useRef<boolean>(false);
  const shouldBePlayingRef = useRef<boolean>(false);
  const autoResumeTimerRef = useRef<number | null>(null);
  const autoResumeAttemptsRef = useRef<number>(0);
  const lastUnintendedPauseAtRef = useRef<number>(0);

  const clearAutoResumeTimer = useCallback(() => {
    if (autoResumeTimerRef.current !== null) {
      window.clearTimeout(autoResumeTimerRef.current);
      autoResumeTimerRef.current = null;
    }
  }, []);

  const pauseIntentionally = useCallback(() => {
    intentionalPauseRef.current = true;
    shouldBePlayingRef.current = false;
    autoResumeAttemptsRef.current = 0;
    clearAutoResumeTimer();
    if (videoRef.current) {
      videoRef.current.dataset.intentionalPause = '1';
      if (!videoRef.current.paused) {
        videoRef.current.pause();
      }
    }
  }, [clearAutoResumeTimer]);

  useEffect(() => {
    return () => {
      clearAutoResumeTimer();
    };
  }, [clearAutoResumeTimer]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!castProtectionRef.current) return;
      if (embedded && isExternalActiveRef.current) return;
      if (!shouldBePlayingRef.current || intentionalPauseRef.current) return;
      const video = videoRef.current;
      if (!video || !video.paused || video.ended || video.readyState < 2) return;
      if (document.pictureInPictureElement === video) return;
      video.play().catch(() => {});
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
      if (embedded && mirrorPlaybackRef.current) {
        // Dual playback: keep Management preview playing in sync, muted by default to avoid double audio
        videoRef.current.muted = !mirrorAudioRef.current;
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
    const q = getStoredQueue();
    if (q.length > 0 || hasStoredQueue) {
      setQueueIds(q);
      refreshQueueFiles(q);
    } else {
      getAllMediaFiles().then((all) => {
        if (all.length > 0) {
          const defaultQueue = all.map((f) => f.id);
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
    if (index <= 0) return;
    const copy = [...queueIds];
    const [item] = copy.splice(index, 1);
    copy.unshift(item);
    setQueueIds(copy);
    setStoredQueue(copy);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: copy } });
    refreshQueueFiles(copy);
  };

  const handleRemoveQueueItem = (index: number) => {
    const copy = [...queueIds];
    copy.splice(index, 1);
    setQueueIds(copy);
    setStoredQueue(copy);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: copy } });
    refreshQueueFiles(copy);
  };

  const handleClearEntireQueue = () => {
    setQueueIds([]);
    setStoredQueue([]);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: [] } });
    setQueueFiles([]);
  };

  const handlePlayQueueTrack = (trackId: string) => {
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

  // Update Media Session API
  const updateMediaSession = useCallback((file: MediaFile) => {
    if (typeof window === 'undefined' || !('mediaSession' in navigator)) return;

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
        // Shield casting / multitasking playback from browser/OS MediaSession pause signals
        // triggered when another webpage plays a video and steals audio focus.
        if (castProtectionRef.current) {
          return;
        }
        pauseIntentionally();
      });
      try {
        navigator.mediaSession.setActionHandler('stop', () => {
          if (castProtectionRef.current) {
            return;
          }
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
  }, [embedded, pauseIntentionally]);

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

      if (videoRef.current) {
        clearAutoResumeTimer();
        shouldBePlayingRef.current = false;
        intentionalPauseRef.current = !autoPlay;
        videoRef.current.src = blobUrl;
        videoRef.current.load();

        if (!embedded || !isExternalActiveRef.current) {
          videoRef.current.volume = targetVolume;
          videoRef.current.muted = targetMuted;
          setVolume(targetVolume);
          setIsMuted(targetMuted);
          wasAutoplayMutedRef.current = false;
          setShowAutoplayUnmutePrompt(false);
        } else {
          videoRef.current.muted = true;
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
            if (!embedded || !isExternalActiveRef.current) {
              videoRef.current.volume = targetVolume;
              videoRef.current.muted = targetMuted;
            }
            const playPromise = videoRef.current.play();
            if (playPromise !== undefined) {
              playPromise
                .then(() => {
                  setIsPlaying(true);
                  if (videoRef.current && (!embedded || !isExternalActiveRef.current)) {
                    videoRef.current.volume = targetVolume;
                    videoRef.current.muted = targetMuted;
                    setIsMuted(targetMuted);
                    setVolume(targetVolume);
                    wasAutoplayMutedRef.current = false;
                    setShowAutoplayUnmutePrompt(false);
                  }
                  syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'playing', isPopout: !embedded } });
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
                        syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'playing', isPopout: !embedded } });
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
                        syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'paused', isPopout: !embedded } });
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

    let queue = getStoredQueue();
    if (queue.length === 0 && queueIds.length > 0) {
      queue = queueIds;
    }

    if (queue.length > 0) {
      const curIdx = currentId ? queue.indexOf(currentId) : -1;
      if (curIdx >= 0) {
        if (queue.length > 1) {
          const prevIdx = (curIdx - 1 + queue.length) % queue.length;
          prevId = queue[prevIdx] || null;
        }
      } else {
        prevId = queue[queue.length - 1] || null;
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

    let queue = getStoredQueue();
    if (queue.length === 0 && queueIds.length > 0) {
      queue = queueIds;
    }

    if (queue.length > 0) {
      const curIdx = currentId ? queue.indexOf(currentId) : -1;
      if (curIdx >= 0) {
        if (queue.length > 1) {
          const nextIdx = (curIdx + 1) % queue.length;
          nextId = queue[nextIdx] || null;
        }
      } else {
        nextId = queue[0] || null;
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
            if (videoRef.current.paused) {
              intentionalPauseRef.current = false;
              shouldBePlayingRef.current = !embedded || !isExternalActiveRef.current;
              delete videoRef.current.dataset.intentionalPause;
              videoRef.current.play().catch(() => {});
            } else {
              pauseIntentionally();
            }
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
            if (embedded && isExternalActiveRef.current) {
              videoRef.current.muted = !mirrorAudioRef.current;
            }
            if (!videoRef.current.src || videoRef.current.src === window.location.href || videoRef.current.src === '') {
              const state = getActivePlaybackState();
              if (state.trackId) {
                loadTrackById(state.trackId, true);
              }
            } else {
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
          break;

        case 'SET_CAST_PROTECTION':
          castProtectionRef.current = Boolean(msg.payload.enabled);
          setCastMode(Boolean(msg.payload.enabled));
          setCastProtectionSetting(Boolean(msg.payload.enabled));
          break;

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
            if (videoRef.current) {
              if (mirrorPlaybackRef.current) {
                videoRef.current.muted = !mirrorAudioRef.current;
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
              if (videoRef.current.paused && videoRef.current.src && videoRef.current.src !== window.location.href) {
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
                loadTrackById(msg.payload.trackId, true, undefined, msg.payload.currentTime, undefined, !mirrorAudioRef.current);
              } else if (videoRef.current && videoRef.current.readyState >= 1) {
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
                loadTrackById(msg.payload.trackId, msg.payload.state === 'playing', undefined, msg.payload.currentTime, undefined, !mirrorAudioRef.current);
              } else if (videoRef.current) {
                videoRef.current.muted = !mirrorAudioRef.current;
                if (msg.payload.state === 'playing' && videoRef.current.paused && !intentionalPauseRef.current) {
                  videoRef.current.play().catch(() => {});
                } else if (msg.payload.state === 'paused' && !videoRef.current.paused) {
                  pauseIntentionally();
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
          }
          intentionalPauseRef.current = false;
          shouldBePlayingRef.current = true;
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

      if ('mediaSession' in navigator && 'setPositionState' in (navigator.mediaSession as any) && dur > 0) {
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
    clearAutoResumeTimer();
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
    clearAutoResumeTimer();
    if (Date.now() - lastUnintendedPauseAtRef.current > 2000) {
      autoResumeAttemptsRef.current = 0;
    }
    if (videoRef.current) {
      delete videoRef.current.dataset.intentionalPause;
    }
    setIsPlaying(true);
    setIsBuffering(false);
    syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'playing', isPopout: !embedded } });
    if ('mediaSession' in navigator) {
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
      if ('mediaSession' in navigator) {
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
    const video = videoRef.current;
    if (!video) return;

    const isNearEnd =
      video.ended ||
      (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime >= video.duration - 0.25);
    const wasIntentional =
      intentionalPauseRef.current ||
      video.dataset.intentionalPause === '1' ||
      isNearEnd ||
      video.readyState < 2 ||
      document.pictureInPictureElement === video;

    if (castProtectionRef.current && shouldBePlayingRef.current && !wasIntentional) {
      const now = Date.now();
      if (now - lastUnintendedPauseAtRef.current > 5000) {
        autoResumeAttemptsRef.current = 0;
      }
      lastUnintendedPauseAtRef.current = now;

      const maxAttempts = 6;
      const retryDelays = [0, 150, 350, 700, 1200, 2000];
      if (autoResumeAttemptsRef.current < maxAttempts) {
        autoResumeAttemptsRef.current += 1;
        const delay = retryDelays[autoResumeAttemptsRef.current - 1] ?? 1000;

        clearAutoResumeTimer();
        const tryResume = () => {
          autoResumeTimerRef.current = null;
          const v = videoRef.current;
          if (!v || !v.paused || intentionalPauseRef.current || !shouldBePlayingRef.current || v.ended) {
            return;
          }
          if (embedded && isExternalActiveRef.current) return;
          const playPromise = v.play();
          if (playPromise !== undefined) {
            playPromise.catch(() => {
              if (
                !intentionalPauseRef.current &&
                shouldBePlayingRef.current &&
                videoRef.current?.paused &&
                !videoRef.current.ended
              ) {
                if (autoResumeAttemptsRef.current < maxAttempts) {
                  autoResumeAttemptsRef.current += 1;
                  const nextDelay = retryDelays[autoResumeAttemptsRef.current - 1] ?? 1000;
                  autoResumeTimerRef.current = window.setTimeout(tryResume, nextDelay);
                } else {
                  shouldBePlayingRef.current = false;
                  finalizePauseState();
                }
              }
            });
          }
        };

        if (delay === 0) {
          tryResume();
        } else {
          autoResumeTimerRef.current = window.setTimeout(tryResume, delay);
        }
        return;
      }
    }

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
    clearAutoResumeTimer();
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
      }
    }
  };

  // Mouse idle HUD auto-hide with controls hover and scrubbing protection
  const resetHudTimeout = useCallback(() => {
    setShowHud(true);
    if (hudTimeoutRef.current) {
      window.clearTimeout(hudTimeoutRef.current);
    }
    hudTimeoutRef.current = window.setTimeout(() => {
      if (isPlaying && !isHoveringControlsRef.current && !isScrubbingRef.current) {
        setShowHud(false);
      }
    }, 3500);
  }, [isPlaying]);

  const handleMouseMove = () => {
    resetHudTimeout();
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
        disableRemotePlayback={false}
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
            if (videoRef.current.paused) {
              intentionalPauseRef.current = false;
              shouldBePlayingRef.current = !embedded || !isExternalActiveRef.current;
              delete videoRef.current.dataset.intentionalPause;
              videoRef.current.play().catch((err) => {
                console.error('Click play failed:', err);
              });
            } else {
              pauseIntentionally();
            }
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

      {/* Floating Minimal HUD Overlay (Dedicated Player Window only — embedded preview stays completely frameless) */}
      {!embedded && (
      <div
        className={`absolute inset-0 pointer-events-none flex flex-col justify-between p-4 md:p-6 transition-opacity duration-300 z-20 ${
          showHud || !isPlaying
            ? 'opacity-100 pointer-events-none visible'
            : 'opacity-0 pointer-events-none invisible'
        }`}
      >
        {/* Top Header Bar */}
        <div
          onMouseEnter={() => {
            isHoveringControlsRef.current = true;
            if (hudTimeoutRef.current) window.clearTimeout(hudTimeoutRef.current);
          }}
          onMouseLeave={() => {
            isHoveringControlsRef.current = false;
            resetHudTimeout();
          }}
          className={`flex items-center justify-between transition-opacity duration-200 ${
            showHud || !isPlaying ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div className="flex items-center gap-2 bg-black/80 backdrop-blur-md border border-neutral-800 px-3 py-1.5 rounded-xl text-xs">
            <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-semibold text-white">{embedded ? 'Preview' : 'Player Window'}</span>
            {displayTrack && (
              <>
                <span className="text-neutral-600">•</span>
                <span className="text-neutral-300 font-medium text-xs truncate max-w-[220px]">
                  {displayTrack.name}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Chromecast Optimization Toggle (Wake Lock + Audio-Focus Shield + Clean Canvas) */}
            {!embedded && (
              <button
                id="player-cast-mode-btn"
                onClick={toggleCastMode}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border transition cursor-pointer text-xs font-semibold ${
                  castMode
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-md'
                    : 'bg-black/80 hover:bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-white'
                }`}
                title={
                  castMode
                    ? `Cast Mode On: Screen stays awake${wakeLockActive ? ' (Wake Lock active)' : ''} & playback is shielded from background tab pauses`
                    : 'Enable Cast Mode (Screen Wake Lock + background pause protection for Chromecast)'
                }
              >
                <Cast className="w-3.5 h-3.5" />
                <span>{castMode ? (wakeLockActive ? 'Cast Ready' : 'Cast Mode') : 'Cast Off'}</span>
              </button>
            )}

            {/* Aspect Ratio / Fit Mode Button */}
            <button
              id="player-fit-mode-btn"
              onClick={cycleFitMode}
              className={`p-2 rounded-xl bg-black/80 hover:bg-neutral-900 border transition cursor-pointer ${
                fitMode !== 'contain'
                  ? 'border-amber-400 text-amber-400'
                  : 'border-neutral-800 text-neutral-300 hover:text-white'
              }`}
              title={`Aspect Ratio: ${fitMode.toUpperCase()} (Click to cycle Fit, Fill, Stretch)`}
            >
              <Expand className="w-4 h-4" />
            </button>

            {/* Picture-in-Picture Control */}
            {pipSupported && (
              <button
                id="player-pip-btn"
                onClick={togglePiP}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border transition cursor-pointer text-xs font-semibold ${
                  isPiP
                    ? 'bg-amber-500 text-black border-amber-400 shadow-md'
                    : 'bg-black/80 hover:bg-neutral-900 border-neutral-800 text-neutral-300 hover:text-white'
                }`}
                title={isPiP ? 'Exit Picture-in-Picture (I)' : 'Enter Picture-in-Picture (I)'}
              >
                <PictureInPicture2 className="w-4 h-4 text-amber-400" />
                <span>{isPiP ? 'Exit PiP' : 'PiP'}</span>
              </button>
            )}

            {/* Queue Overlay Toggle Button (New tab / Standalone player) */}
            {!embedded && (
              <button
                id="player-queue-btn"
                onClick={() => setShowQueueOverlay((prev) => !prev)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border transition cursor-pointer text-xs font-semibold ${
                  showQueueOverlay
                    ? 'bg-amber-500 text-black border-amber-400 shadow-md'
                    : 'bg-black/80 hover:bg-neutral-900 border-neutral-800 text-neutral-300 hover:text-white'
                }`}
                title={showQueueOverlay ? 'Hide Queue Overlay (Q)' : 'Show Queue Overlay (Q)'}
              >
                <ListVideo className="w-4 h-4 text-amber-400" />
                <span>Queue{queueIds.length > 0 ? ` (${queueIds.length})` : ''}</span>
              </button>
            )}

            <button
              onClick={toggleFullscreen}
              className="p-2 rounded-xl bg-black/80 hover:bg-neutral-900 border border-neutral-800 text-neutral-300 hover:text-white transition cursor-pointer"
              title="Toggle Fullscreen"
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Center Big Play Trigger (Standalone mode only) */}
        {!isPlaying && displayTrack && !needsPermission && !embedded && (
          <div className="self-center pointer-events-auto">
            <button
              id="player-center-play-btn"
              onClick={() => {
                videoRef.current?.play().catch((err) => {
                  console.error('Central play failed:', err);
                });
              }}
              className="w-14 h-14 rounded-full bg-white text-black flex items-center justify-center shadow-2xl transition transform hover:scale-105 active:scale-95 cursor-pointer"
              title="Play"
            >
              <Play className="w-7 h-7 ml-0.5" fill="currentColor" />
            </button>
          </div>
        )}

        {/* Bottom Scrubber Overlay (Standalone mode only; preview window is controlled from the Controller) */}
        {displayTrack && !embedded && (
          <div
            onMouseEnter={() => {
              isHoveringControlsRef.current = true;
              if (hudTimeoutRef.current) window.clearTimeout(hudTimeoutRef.current);
            }}
            onMouseLeave={() => {
              isHoveringControlsRef.current = false;
              resetHudTimeout();
            }}
            className={`bg-black/85 backdrop-blur-md border border-neutral-800 rounded-2xl shadow-2xl p-4 space-y-3 transition-opacity duration-200 ${
              showHud || !isPlaying ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="min-w-0 pr-3">
                <h4 className="text-xs font-bold text-white truncate max-w-[220px]">{displayTrack.name}</h4>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2">
                {/* Previous Track Button */}
                <button
                  id="player-prev-track-btn"
                  onClick={handlePlayPrev}
                  className="p-1.5 sm:p-2 rounded-xl bg-neutral-800/90 hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer active:scale-95"
                  title="Previous Video (P)"
                >
                  <SkipBack className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" />
                </button>

                {/* Rewind 1m Button */}
                <button
                  id="player-rewind-1m-btn"
                  onClick={() => handleSkip(-60)}
                  className="px-2 py-1.5 sm:py-2 rounded-xl bg-neutral-800/90 hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer active:scale-95 flex items-center gap-0.5 text-[10px] font-bold"
                  title="Back 1 Minute (-60s)"
                >
                  <Rewind className="w-3.5 h-3.5 fill-current" />
                  <span className="hidden sm:inline">1m</span>
                </button>

                {/* Back 10s Button */}
                <button
                  id="player-back-10s-btn"
                  onClick={() => handleSkip(-10)}
                  className="p-1.5 sm:p-2 rounded-xl bg-neutral-800/90 hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer active:scale-95 relative flex items-center justify-center"
                  title="Back 10 Seconds (-10s)"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span className="absolute text-[7px] font-bold pt-0.5">10</span>
                </button>

                {/* Play/Pause Button */}
                <button
                  id="player-play-pause-btn"
                  onClick={() => {
                    if (videoRef.current) {
                      if (isPlaying) {
                        pauseIntentionally();
                      } else {
                        intentionalPauseRef.current = false;
                        shouldBePlayingRef.current = !embedded || !isExternalActiveRef.current;
                        delete videoRef.current.dataset.intentionalPause;
                        videoRef.current.play().catch((err) => {
                          console.error('Manual play failed:', err);
                        });
                      }
                    }
                  }}
                  className="p-1.5 sm:p-2 rounded-xl bg-white text-black hover:bg-neutral-200 transition cursor-pointer active:scale-95 shadow-md"
                  title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" fill="currentColor" />}
                </button>

                {/* Forward 10s Button */}
                <button
                  id="player-fwd-10s-btn"
                  onClick={() => handleSkip(10)}
                  className="p-1.5 sm:p-2 rounded-xl bg-neutral-800/90 hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer active:scale-95 relative flex items-center justify-center"
                  title="Forward 10 Seconds (+10s)"
                >
                  <RotateCw className="w-4 h-4" />
                  <span className="absolute text-[7px] font-bold pt-0.5">10</span>
                </button>

                {/* Fast Forward 1m Button */}
                <button
                  id="player-forward-1m-btn"
                  onClick={() => handleSkip(60)}
                  className="px-2 py-1.5 sm:py-2 rounded-xl bg-neutral-800/90 hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer active:scale-95 flex items-center gap-0.5 text-[10px] font-bold"
                  title="Forward 1 Minute (+60s)"
                >
                  <span className="hidden sm:inline">1m</span>
                  <FastForward className="w-3.5 h-3.5 fill-current" />
                </button>

                {/* Next Track Button */}
                <button
                  id="player-next-track-btn"
                  onClick={handlePlayNext}
                  className="p-1.5 sm:p-2 rounded-xl bg-neutral-800/90 hover:bg-neutral-700 text-neutral-300 hover:text-white transition cursor-pointer active:scale-95"
                  title="Next Video (N)"
                >
                  <SkipForward className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" />
                </button>
              </div>

              <div className="flex items-center gap-2 sm:gap-2.5">
                {/* Loop Button */}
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
                  className={`p-1.5 rounded-lg border transition cursor-pointer ${
                    isLooping
                      ? 'bg-white text-black border-transparent'
                      : 'border-neutral-800 text-neutral-400 hover:text-white'
                  }`}
                  title={isLooping ? 'Disable Loop' : 'Enable Loop'}
                >
                  <Repeat className="w-3.5 h-3.5" />
                </button>

                {/* Picture-in-Picture Button */}
                {pipSupported && (
                  <button
                    id="player-bottom-pip-btn"
                    onClick={togglePiP}
                    className={`p-1.5 rounded-lg border transition cursor-pointer flex items-center gap-1 ${
                      isPiP
                        ? 'bg-amber-500 text-black border-amber-400 shadow-sm'
                        : 'border-neutral-800 text-neutral-300 hover:text-white hover:border-neutral-700 bg-neutral-900/80'
                    }`}
                    title={isPiP ? 'Exit Picture-in-Picture (I)' : 'Picture-in-Picture (I)'}
                  >
                    <PictureInPicture2 className="w-3.5 h-3.5" />
                    <span className="text-[11px] font-medium hidden md:inline">PiP</span>
                  </button>
                )}

                {/* Bottom Queue Toggle Button */}
                {!embedded && (
                  <button
                    id="player-bottom-queue-btn"
                    onClick={() => setShowQueueOverlay((prev) => !prev)}
                    className={`p-1.5 rounded-lg border transition cursor-pointer flex items-center gap-1 ${
                      showQueueOverlay
                        ? 'bg-amber-500 text-black border-amber-400 shadow-sm'
                        : 'border-neutral-800 text-neutral-300 hover:text-white hover:border-neutral-700 bg-neutral-900/80'
                    }`}
                    title={showQueueOverlay ? 'Hide Queue Overlay (Q)' : 'Show Queue Overlay (Q)'}
                  >
                    <ListVideo className="w-3.5 h-3.5" />
                    <span className="text-[11px] font-medium hidden md:inline">
                      Queue{queueIds.length > 0 ? ` (${queueIds.length})` : ''}
                    </span>
                  </button>
                )}

                {/* Volume slider (Full view only) */}
                {!embedded && (
                  <div className="flex items-center gap-2">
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
                      className="text-neutral-400 hover:text-white"
                      title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
                    >
                      {isMuted || volume === 0 ? (
                        <VolumeX className="w-4 h-4 text-rose-400" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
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
                      className="w-16 h-1 accent-white bg-neutral-800 rounded-lg cursor-pointer"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Scrubber */}
            <div className="space-y-1">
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
                className="w-full h-1 accent-white bg-neutral-800 rounded-lg cursor-pointer"
              />
              <div className="flex justify-between text-xs font-sans font-medium tabular-nums text-neutral-400">
                <span>{formatTime(isScrubbing ? scrubTime : currentTime)}</span>
                <span>{formatTime(duration)}</span>
              </div>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Playback Queue Overlay (in new tab / standalone player mode) */}
      {!embedded && showQueueOverlay && (
        <div
          id="player-queue-overlay-backdrop"
          onClick={() => setShowQueueOverlay(false)}
          className="absolute inset-0 z-40 bg-black/50 backdrop-blur-xs flex justify-end animate-in fade-in duration-200"
        >
          <div
            id="player-queue-overlay-panel"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:w-96 md:w-[420px] max-w-full h-full bg-neutral-950/95 backdrop-blur-2xl border-l border-neutral-800 shadow-2xl flex flex-col pointer-events-auto text-neutral-100 animate-in slide-in-from-right duration-250"
          >
            {/* Overlay Header */}
            <div className="p-4 border-b border-neutral-800/80 flex items-center justify-between bg-neutral-900/40">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                  <ListVideo className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white tracking-tight flex items-center gap-2">
                    <span>Playback Queue</span>
                    <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-300 border border-neutral-700">
                      {queueIds.length}
                    </span>
                  </h3>
                  <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                    {queueIds.length === 1 ? '1 video queued' : `${queueIds.length} videos queued`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {queueIds.length > 0 && (
                  <button
                    onClick={handleClearEntireQueue}
                    className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                    title="Clear entire queue"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={() => setShowQueueOverlay(false)}
                  className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition cursor-pointer"
                  title="Close Queue (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Auto-play Next Sub-bar */}
            <div className="px-4 py-2 border-b border-neutral-800/60 bg-neutral-900/30 flex items-center justify-between">
              <span className="text-[11px] text-neutral-400">Play next video in queue automatically</span>
              <label className="flex items-center gap-1.5 text-xs text-neutral-300 hover:text-white cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoPlayNext}
                  onChange={(e) => {
                    const val = e.target.checked;
                    setAutoPlayNext(val);
                    setAutoPlaySetting(val);
                    syncChannel.post({ type: 'AUTOPLAY_CHANGE', payload: { autoPlay: val } });
                  }}
                  className="w-3.5 h-3.5 rounded text-amber-500 focus:ring-amber-400 cursor-pointer"
                />
                <span className="font-medium text-[11px]">Auto-play next</span>
              </label>
            </div>

            {/* Queue Item List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {queueFiles.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center p-6 text-neutral-500">
                  <ListVideo className="w-12 h-12 mb-3 stroke-[1.2] text-neutral-600" />
                  <p className="text-sm font-semibold text-neutral-300">Your queue is empty</p>
                  <p className="text-xs text-neutral-500 mt-1 max-w-[240px]">
                    Add videos to your queue from the library or playlists tab in the controller window.
                  </p>
                </div>
              ) : (
                queueFiles.map((file, idx) => {
                  const isPlayingThis = currentTrack?.id === file.id;
                  return (
                    <div
                      key={`${file.id}-${idx}`}
                      className={`flex items-center justify-between p-2.5 rounded-xl border transition ${
                        isPlayingThis
                          ? 'bg-amber-500/10 border-amber-500/40 text-white shadow-xs'
                          : 'bg-neutral-900/60 border-neutral-800/80 hover:bg-neutral-800/70 text-neutral-200'
                      }`}
                    >
                      {/* Play Button & Info */}
                      <div className="flex items-center gap-2.5 min-w-0 flex-1 pr-2">
                        <button
                          onClick={() => handlePlayQueueTrack(file.id)}
                          className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition cursor-pointer ${
                            isPlayingThis
                              ? 'bg-amber-500 text-black shadow'
                              : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300'
                          }`}
                          title="Play this track"
                        >
                          <Play className="w-3 h-3 fill-current ml-0.5" />
                        </button>

                        <div className="min-w-0 flex-1">
                          <p
                            onClick={() => handlePlayQueueTrack(file.id)}
                            className="text-xs font-semibold truncate cursor-pointer hover:underline"
                            title={file.name}
                          >
                            {file.name}
                          </p>
                          <div className="flex items-center gap-2 text-[11px] font-sans font-medium tabular-nums text-neutral-400 mt-0.5">
                            {file.duration && file.duration > 0 ? (
                              <>
                                <span className="font-semibold text-neutral-300">
                                  {formatTime(file.duration)}
                                </span>
                                <span>•</span>
                              </>
                            ) : null}
                            <span>{(file.size / (1024 * 1024)).toFixed(1)} MB</span>
                            {isPlayingThis && (
                              <span className="text-[10px] font-bold text-amber-400 bg-amber-500/20 px-1.5 py-0.2 rounded border border-amber-500/30 ml-1">
                                Now Playing
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-1 shrink-0">
                        {/* Move to Top */}
                        <button
                          disabled={idx === 0}
                          onClick={() => handleMoveQueueToTop(idx)}
                          className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 disabled:opacity-20 disabled:pointer-events-none transition cursor-pointer"
                          title="Move to Top of Queue"
                        >
                          <ChevronsUp className="w-3.5 h-3.5" />
                        </button>

                        {/* Remove */}
                        <button
                          onClick={() => handleRemoveQueueItem(idx)}
                          className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                          title="Remove from Queue"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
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
