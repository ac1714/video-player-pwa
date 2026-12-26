/**
 * Controller Page Component (controller.html)
 * 
 * - Library & Folder Manager (Directory Picker, File Picker, Playlist Manager)
 * - Playlist Hub (Create, Rename, Delete, Reorder track sequence)
 * - Remote Control Bar with Picture-in-Picture controls, transport controls, and scrub bar
 * - Light / Pitch-Black Dark middle toggle with zero blue tinting
 * - Minimalist clean UI stripped of extra branding and verbose text elements
 */

import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  FolderPlus,
  FilePlus,
  Film,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Rewind,
  FastForward,
  Volume2,
  VolumeX,
  ListPlus,
  Trash2,
  Edit2,
  Check,
  X,
  Radio,
  ExternalLink,
  ChevronUp,
  ChevronDown,
  ChevronsUp,
  Info,
  Sliders,
  CheckSquare,
  Square,
  Search,
  PictureInPicture2,
  Repeat,
  Database,
  HardDrive,
  AlertTriangle,
  RotateCcw,
  RotateCw,
  Download,
  Upload,
  Lock,
  Monitor,
  Folder,
  FolderOpen,
  FolderHeart,
  MinusSquare,
  ListOrdered,
  GripVertical,
  Plus,
  ListVideo,
  PlusCircle,
  Clock,
  Shuffle,
  Smartphone,
  Eye,
  ArrowUpDown,
  Tag,
  MoreVertical,
} from 'lucide-react';
import { MediaFile, Playlist, SyncMessage } from '../types';
import {
  getAllMediaFiles,
  getMediaFile,
  getMemoryFile,
  getAllPlaylists,
  createPlaylist,
  updatePlaylist,
  deletePlaylist,
  deleteMediaFile,
  addFileToPlaylist,
  removeFileFromPlaylist,
  addFilesToPlaylist,
  removeFilesFromPlaylist,
  getPlaylistsForFile,
  clearVideoCache,
  fullSystemReset,
  registerMemoryFile,
  memoryFileRegistry,
  getAllDirectoryHandles,
  saveDirectoryHandle,
  retrieveBinaryBlob,
  saveMediaFile,
  getStoredPlayCount,
  renameMediaFile,
  getPendingDiskRenames,
  commitPendingDiskRenames,
  clearPendingDiskRenames,
  type PendingDiskRename,
} from '../lib/db';
import { syncChannel, getPopoutUrl } from '../lib/syncChannel';
import {
  pickFolderAndIngest,
  pickFilesAndIngest,
  ingestFileList,
  ingestDroppedItems,
  relinkFolderHandles,
  resolveFileFromDirectory,
  pickFolderToRelink,
  pickFilesToRelink,
  relinkFilesFromList,
  isInsideIframe,
} from '../lib/fileIngestion';
import {
  getActivePlaybackState,
  saveActivePlaybackState,
  setActivePlaylistId,
  setActiveTrack,
  setVolumeState,
  getAutoPlaySetting,
  setAutoPlaySetting,
  getLoopSetting,
  setLoopSetting,
  getStoredQueue,
  setStoredQueue,
  setLastPlaybackTime,
} from '../lib/localStorageState';
import {
  openPipControls,
  closePipControls,
  isPipControlsActive,
  updatePipControlsState,
} from '../lib/pipControls';
import { PWAInstallButton } from './PWAInstallButton';
import { OfflineIndicator } from './OfflineIndicator';
import { ThemeToggle } from './ThemeToggle';
import { APP_VERSION } from '../version';
import { useRemoteHostBridge } from '../hooks/useRemoteHostBridge';
import { RemotePairingModal, RemoteStatusDot } from './RemotePairingModal';
import { RenameModal } from './RenameModal';
import type { RemoteCommand } from '../lib/remote/protocol';
import { setDeviceRole } from '../lib/remote/remoteClient';

interface ControllerViewProps {
  onOpenPlayerInNewTab?: (trackId?: string, currentTime?: number) => void;
  onToggleSplitMode?: () => void;
  isSplitMode?: boolean;
  viewMode?: 'split' | 'controller' | 'player';
  onSetViewMode?: (mode: 'split' | 'controller') => void;
}

export const ControllerView: React.FC<ControllerViewProps> = ({
  onOpenPlayerInNewTab,
  onToggleSplitMode,
  isSplitMode = false,
  viewMode = 'split',
  onSetViewMode,
}) => {
  // Master lists from IndexedDB
  const [mediaFiles, setMediaFiles] = useState<MediaFile[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Active Playlist & Active Track
  const [activePlaylistId, setActivePlaylistIdState] = useState<string | null>(null);
  const [activeTrackId, setActiveTrackIdState] = useState<string | null>(null);

  // Playback Telemetry from Player
  const [playerState, setPlayerState] = useState<'playing' | 'paused' | 'buffering' | 'idle'>('idle');
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [volume, setVolume] = useState<number>(1);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isPlayerConnected, setIsPlayerConnected] = useState<boolean>(false);
  const [isPiPActive, setIsPiPActive] = useState<boolean>(false);
  const [autoPlayNext, setAutoPlayNext] = useState<boolean>(true);
  const [isLooping, setIsLooping] = useState<boolean>(() => getLoopSetting());

  // Scrubber dragging state to prevent telemetry jitter while scrubbing
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);
  const [scrubTime, setScrubTime] = useState<number>(0);
  const isScrubbingRef = useRef<boolean>(false);

  // Navigation Tabs: 'catalog' | 'playlists' | 'queue'
  const [activeTab, setActiveTab] = useState<'catalog' | 'playlists' | 'queue'>('catalog');

  // Dedicated Playback Queue
  const [queue, setQueue] = useState<string[]>(() => getStoredQueue());
  const queueRef = useRef<string[]>(queue);
  const [draggedQueueIndex, setDraggedQueueIndex] = useState<number | null>(null);

  // Expanded Playlist in Playlists Tab
  const [expandedPlaylistId, setExpandedPlaylistId] = useState<string | null>(null);

  // Quick Add-to-Playlist modals
  const [fileToAddToPlaylist, setFileToAddToPlaylist] = useState<MediaFile | null>(null);
  const [showAddTracksToPlaylist, setShowAddTracksToPlaylist] = useState<Playlist | null>(null);
  const [fileToRename, setFileToRename] = useState<MediaFile | null>(null);
  const [inlineEditingFileId, setInlineEditingFileId] = useState<string | null>(null);
  const [inlineEditName, setInlineEditName] = useState<string>('');
  const [inlineSaving, setInlineSaving] = useState<boolean>(false);
  const [openFileMenuId, setOpenFileMenuId] = useState<string | null>(null);
  const [pendingDiskRenames, setPendingDiskRenames] = useState<PendingDiskRename[]>(() => getPendingDiskRenames());
  const [committingDiskRenames, setCommittingDiskRenames] = useState<boolean>(false);
  const [sortBy, setSortBy] = useState<'name' | 'playCount' | 'recent' | 'duration'>('name');
  const [overlaySearchQuery, setOverlaySearchQuery] = useState<string>('');
  const [overlayTab, setOverlayTab] = useState<'videos' | 'folders'>('videos');
  const [expandedFolderPaths, setExpandedFolderPaths] = useState<Set<string>>(new Set());
  const folderTargetPlaylistIdRef = useRef<string | null>(null);

  // Refs for stable inter-tab sync callbacks
  const activeTrackIdRef = useRef<string | null>(activeTrackId);
  const activePlaylistIdRef = useRef<string | null>(activePlaylistId);
  const isLoopingRef = useRef<boolean>(isLooping);
  const autoPlayNextRef = useRef<boolean>(autoPlayNext);
  const playlistsRef = useRef<Playlist[]>(playlists);
  const mediaFilesRef = useRef<MediaFile[]>(mediaFiles);
  const handlePlayNextRef = useRef<() => void>(() => {});
  const handlePlayPrevRef = useRef<() => void>(() => {});
  const playerStateRef = useRef<'playing' | 'paused' | 'buffering' | 'idle'>(playerState);
  const currentTimeRef = useRef<number>(currentTime);
  const durationRef = useRef<number>(duration);
  const isMutedRef = useRef<boolean>(isMuted);
  const volumeRef = useRef<number>(volume);

  useEffect(() => {
    playerStateRef.current = playerState;
  }, [playerState]);

  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);

  useEffect(() => {
    queueRef.current = queue;
    setStoredQueue(queue);
  }, [queue]);

  useEffect(() => {
    activeTrackIdRef.current = activeTrackId;
  }, [activeTrackId]);

  useEffect(() => {
    activePlaylistIdRef.current = activePlaylistId;
  }, [activePlaylistId]);

  useEffect(() => {
    isLoopingRef.current = isLooping;
  }, [isLooping]);

  useEffect(() => {
    autoPlayNextRef.current = autoPlayNext;
  }, [autoPlayNext]);

  useEffect(() => {
    playlistsRef.current = playlists;
  }, [playlists]);

  useEffect(() => {
    mediaFilesRef.current = mediaFiles;
  }, [mediaFiles]);

  // Global safety listener to release scrubbing if mouse/touch ends anywhere on window
  useEffect(() => {
    const handleGlobalPointerUp = () => {
      if (isScrubbingRef.current) {
        isScrubbingRef.current = false;
        setIsScrubbing(false);
      }
    };
    window.addEventListener('pointerup', handleGlobalPointerUp);
    window.addEventListener('touchend', handleGlobalPointerUp);
    return () => {
      window.removeEventListener('pointerup', handleGlobalPointerUp);
      window.removeEventListener('touchend', handleGlobalPointerUp);
    };
  }, []);

  // Playlist management UI states
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);
  const [newPlaylistName, setNewPlaylistName] = useState<string>('');
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null);
  const [editingPlaylistName, setEditingPlaylistName] = useState<string>('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Storage and cache management
  const [showStorageModal, setShowStorageModal] = useState<boolean>(false);
  const [storageStats, setStorageStats] = useState<{ usedMB: string; quotaMB: string } | null>(null);
  const [showPopoutMenu, setShowPopoutMenu] = useState<boolean>(false);
  const [popoutBlockedUrl, setPopoutBlockedUrl] = useState<string | null>(null);
  const [showRemoteModal, setShowRemoteModal] = useState<boolean>(false);

  useEffect(() => {
    if (!showPopoutMenu && !openFileMenuId) return;
    const handleOutside = () => {
      setShowPopoutMenu(false);
      setOpenFileMenuId(null);
    };
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, [showPopoutMenu, openFileMenuId]);

  const splitFileName = (name: string): { base: string; ext: string } => {
    const dot = name.lastIndexOf('.');
    if (dot <= 0) return { base: name, ext: '' };
    return { base: name.slice(0, dot), ext: name.slice(dot) };
  };

  const startInlineRename = (file: MediaFile) => {
    const { base } = splitFileName(file.name);
    setInlineEditingFileId(file.id);
    setInlineEditName(base);
    setOpenFileMenuId(null);
  };

  const cancelInlineRename = () => {
    setInlineEditingFileId(null);
    setInlineEditName('');
  };

  const commitInlineRename = async (file: MediaFile) => {
    if (inlineSaving) return;
    const trimmed = inlineEditName.trim();
    const { base } = splitFileName(file.name);
    if (!trimmed || trimmed === base || trimmed === file.name) {
      cancelInlineRename();
      return;
    }
    setInlineSaving(true);
    try {
      const res = await renameMediaFile(file.id, trimmed);
      if (res.success) {
        setMediaFiles((prev) =>
          prev.map((f) => (f.id === file.id ? { ...f, name: res.finalName } : f))
        );
        syncChannel.post({
          type: 'FILE_RENAMED',
          payload: {
            trackId: file.id,
            newName: res.finalName,
            renamedOnDisk: res.renamedOnDisk,
          },
        });
        setPendingDiskRenames(getPendingDiskRenames());
        setStatusNotice(res.message);
      } else {
        setStatusNotice(res.message);
      }
    } catch (err) {
      console.error('Inline rename failed:', err);
      setStatusNotice('Rename failed.');
    } finally {
      setInlineSaving(false);
      setInlineEditingFileId(null);
      setInlineEditName('');
    }
  };

  const handleCommitPendingDiskRenames = async (forcePickFolder: boolean = false) => {
    if (committingDiskRenames) return;
    setCommittingDiskRenames(true);
    try {
      let explicitDir: FileSystemDirectoryHandle | undefined;
      if (forcePickFolder && 'showDirectoryPicker' in window) {
        try {
          // @ts-expect-error showDirectoryPicker mode readwrite
          explicitDir = await window.showDirectoryPicker({ mode: 'readwrite' });
        } catch (err: any) {
          if (err?.name === 'AbortError') {
            setCommittingDiskRenames(false);
            return;
          }
        }
      }
      const res = await commitPendingDiskRenames(explicitDir);
      setPendingDiskRenames(getPendingDiskRenames());
      setStatusNotice(res.message);
    } catch (err) {
      console.error('Commit disk renames failed:', err);
      setStatusNotice('Could not commit renames to disk.');
    } finally {
      setCommittingDiskRenames(false);
    }
  };

  // Directory reauthorization state (eliminates forced re-imports!)
  const [needsDirectoryReauth, setNeedsDirectoryReauth] = useState<boolean>(false);
  const [reauthDirectoryName, setReauthDirectoryName] = useState<string>('');

  const checkDirectoryPermissions = useCallback(async () => {
    try {
      const dirHandles = await getAllDirectoryHandles();
      if (dirHandles.length > 0) {
        for (const dh of dirHandles) {
          const anyDh = dh as any;
          if (anyDh.queryPermission) {
            const perm = await anyDh.queryPermission({ mode: 'read' });
            if (perm !== 'granted') {
              setNeedsDirectoryReauth(true);
              setReauthDirectoryName(dh.name);
              return;
            }
          }
        }
        setNeedsDirectoryReauth(false);
      }
    } catch (e) {
      console.warn('Permission query check error:', e);
    }
  }, []);

  const handleReauthorizeFolder = async () => {
    try {
      const dirHandles = await getAllDirectoryHandles();
      if (dirHandles.length > 0) {
        for (const dh of dirHandles) {
          const anyDh = dh as any;
          if (anyDh.requestPermission) {
            try {
              const res = await anyDh.requestPermission({ mode: 'read' });
              if (res === 'granted') {
                setStatusNotice(`Re-linking "${dh.name}"...`);
                const relinkRes = await relinkFolderHandles(dh);
                await loadDatabase();
                setNeedsDirectoryReauth(false);
                setStatusNotice(`Successfully reauthorized "${dh.name}" (${relinkRes.matched} files reconnected)!`);
                return;
              }
            } catch (permErr) {
              console.warn('Directory requestPermission failed, falling back:', permErr);
            }
          }
        }
      }

      // If stored handle prompt was dismissed, lost, or running inside restricted iframe:
      if ('showDirectoryPicker' in window && !isInsideIframe()) {
        try {
          // @ts-expect-error showDirectoryPicker
          const dh: FileSystemDirectoryHandle = await window.showDirectoryPicker({ mode: 'read' });
          if (dh) {
            await saveDirectoryHandle(dh.name, dh);
            setStatusNotice(`Re-linking "${dh.name}"...`);
            const relinkRes = await relinkFolderHandles(dh);
            await loadDatabase();
            setNeedsDirectoryReauth(false);
            setStatusNotice(`Successfully reauthorized "${dh.name}" (${relinkRes.matched} files reconnected)!`);
            return;
          }
        } catch (pickerErr: any) {
          if (pickerErr?.name === 'AbortError') return;
          console.warn('showDirectoryPicker failed, falling back to universal input:', pickerErr);
        }
      }

      // Universal HTML5 webkitdirectory re-link fallback (works 100% in all iframes and browsers!)
      setStatusNotice('Select your videos folder to reconnect catalog...');
      const relinkRes = await pickFolderToRelink((matched) => {
        setStatusNotice(`Scanning folder: ${matched} files reconnected...`);
      });

      if (relinkRes.matched > 0) {
        await loadDatabase();
        setNeedsDirectoryReauth(false);
        setStatusNotice(`Successfully reconnected ${relinkRes.matched} videos! Playback restored.`);
      } else if (relinkRes.total > 0) {
        setStatusNotice(`Selected folder contained ${relinkRes.total} files, but none matched catalog filenames.`);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error('Reauthorization error:', err);
        setStatusNotice('Could not reauthorize folder.');
      }
    }
  };

  const handleReauthorizeFiles = async () => {
    try {
      setStatusNotice('Select video file(s) to reconnect...');
      const relinkRes = await pickFilesToRelink((matched) => {
        setStatusNotice(`Reconnecting: ${matched} files re-linked...`);
      });
      if (relinkRes.matched > 0) {
        await loadDatabase();
        setNeedsDirectoryReauth(false);
        setStatusNotice(`Successfully reconnected ${relinkRes.matched} videos! Playback restored.`);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        console.error('File re-link error:', err);
      }
    }
  };

  const loadStorageStats = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
      try {
        const est = await navigator.storage.estimate();
        const used = (((est.usage || 0) / (1024 * 1024))).toFixed(1);
        const quota = (((est.quota || 0) / (1024 * 1024))).toFixed(1);
        setStorageStats({ usedMB: used, quotaMB: quota });
      } catch {
        setStorageStats(null);
      }
    }
  }, []);

  // Load database state
  const loadDatabase = useCallback(async () => {
    try {
      const [filesRaw, lists] = await Promise.all([getAllMediaFiles(), getAllPlaylists()]);

      // Hydrate duration from localStorage cache if not in IndexedDB record
      let files = filesRaw.map((f) => {
        if (!f.duration) {
          try {
            const cached = localStorage.getItem(`pwa_video_duration_${f.id}`);
            if (cached) {
              const parsed = parseFloat(cached);
              if (parsed > 0) return { ...f, duration: parsed };
            }
          } catch {}
        }
        return f;
      });

      setMediaFiles(files);
      setPlaylists(lists);

      // Keep the user's queue intact: only prune IDs of deleted files.
      // Never dump the entire library back into the queue on reload or playlist edits.
      setQueue((prevQueue) => {
        const hasStoredQueue = typeof localStorage !== 'undefined' && localStorage.getItem('pwa_video_playback_queue') !== null;
        if (prevQueue.length > 0 || hasStoredQueue) {
          const valid = prevQueue.filter((id) => files.some((f) => f.id === id));
          if (valid.length !== prevQueue.length) {
            setStoredQueue(valid);
          }
          return valid;
        }
        const initialQueue = files.map((f) => f.id);
        setStoredQueue(initialQueue);
        return initialQueue;
      });

      const localState = getActivePlaybackState();
      setActivePlaylistIdState(localState.playlistId);
      // Only retain targetId if it exists in the currently loaded files; never auto-select files[0]
      const targetId = localState.trackId && files.some((f) => f.id === localState.trackId) ? localState.trackId : null;
      setActiveTrackIdState(targetId);
      if (targetId) {
        const target = files.find((f) => f.id === targetId);
        if (target?.blobFallback) {
          registerMemoryFile(target.id, target.blobFallback);
        }
      }
      setVolume(localState.volume);
      setIsMuted(localState.muted);
      setAutoPlayNext(getAutoPlaySetting());
      setIsLooping(getLoopSetting());
    } catch (err) {
      console.error('Error loading database in Controller:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDatabase();
    loadStorageStats();
    checkDirectoryPermissions();
  }, [loadDatabase, loadStorageStats, checkDirectoryPermissions]);

  // Ping player tab on mount and periodically check connectivity
  useEffect(() => {
    let pingInterval: number;

    const checkConnection = () => {
      syncChannel.post({ type: 'SYNC_PING' });
    };

    checkConnection();
    pingInterval = window.setInterval(checkConnection, 4000);

    return () => {
      window.clearInterval(pingInterval);
    };
  }, []);

  // Notice toast auto-dismiss
  useEffect(() => {
    if (statusNotice) {
      const timer = setTimeout(() => setStatusNotice(null), 3500);
      return () => clearTimeout(timer);
    }
  }, [statusNotice]);

  // Listen to Inter-Tab Telemetry & Events
  useEffect(() => {
    const unsubscribe = syncChannel.subscribe((msg: SyncMessage) => {
      switch (msg.type) {
        case 'PLAYER_CONNECTED': {
          setIsPlayerConnected(true);
          // Sync current queue immediately to connected player
          syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: queueRef.current } });

          // Only send track payload to dedicated external popout window to avoid loops with embedded player
          if (msg.payload?.isPopout) {
            const currentId = activeTrackIdRef.current || activeTrackId || (mediaFilesRef.current?.[0]?.id);
            if (currentId) {
              const sendTrack = (blob?: Blob, mime?: string, name?: string) => {
                syncChannel.post({
                  type: 'LOAD_TRACK',
                  payload: {
                    trackId: currentId,
                    autoPlay: true,
                    blob,
                    currentTime: currentTime || 0,
                  },
                });
                if (blob) {
                  syncChannel.post({
                    type: 'PROVIDE_TRACK_DATA',
                    payload: {
                      trackId: currentId,
                      blob,
                      mimeType: mime,
                      name,
                    },
                  });
                }
              };

              const mem = getMemoryFile(currentId);
              const targetRec = mediaFilesRef.current?.find((f) => f.id === currentId);
              if (mem?.file) {
                sendTrack(mem.file, targetRec?.mimeType, targetRec?.name);
              } else if (targetRec?.blobFallback) {
                registerMemoryFile(currentId, targetRec.blobFallback);
                sendTrack(targetRec.blobFallback, targetRec.mimeType, targetRec.name);
              } else {
                getMediaFile(currentId)
                  .then(async (rec) => {
                    let blob = rec?.blobFallback;
                    if (!blob) blob = await retrieveBinaryBlob(currentId);
                    if (blob) registerMemoryFile(currentId, blob);
                    sendTrack(blob, rec?.mimeType, rec?.name);
                  })
                  .catch(() => {});
              }
            }
          }
          break;
        }

        case 'LOAD_TRACK': {
          setIsPlayerConnected(true);
          if (msg.payload.trackId) {
            setActiveTrackIdState(msg.payload.trackId);
            activeTrackIdRef.current = msg.payload.trackId;
            setActiveTrack(msg.payload.trackId);
          }
          if (msg.payload.currentTime !== undefined && !isScrubbingRef.current) {
            setCurrentTime(msg.payload.currentTime);
          }
          break;
        }

        case 'SYNC_PONG':
          setIsPlayerConnected(true);
          if (msg.payload.state === 'playing' || msg.payload.state === 'paused' || msg.payload.state === 'buffering' || msg.payload.state === 'idle') {
            setPlayerState(msg.payload.state);
          }
          if (msg.payload.trackId) {
            setActiveTrackIdState(msg.payload.trackId);
            activeTrackIdRef.current = msg.payload.trackId;
            setActiveTrack(msg.payload.trackId);
          }
          if (msg.payload.currentTime !== undefined && !isScrubbingRef.current) {
            setCurrentTime(msg.payload.currentTime);
          }
          if (msg.payload.duration !== undefined && msg.payload.duration > 0) {
            setDuration(msg.payload.duration);
            const targetId = msg.payload.trackId || activeTrackIdRef.current;
            if (targetId) {
              try {
                localStorage.setItem(`pwa_video_duration_${targetId}`, String(msg.payload.duration));
              } catch {}
              setMediaFiles((prev) =>
                prev.map((f) => {
                  if (f.id === targetId && f.duration !== msg.payload.duration) {
                    const updated = { ...f, duration: msg.payload.duration };
                    saveMediaFile(updated).catch(() => {});
                    return updated;
                  }
                  return f;
                })
              );
            }
          }
          if (msg.payload.volume !== undefined) {
            setVolume(msg.payload.volume);
            setIsMuted(msg.payload.muted);
          }
          if (typeof msg.payload.loop === 'boolean') {
            setIsLooping(msg.payload.loop);
          }
          break;

        case 'QUEUE_UPDATED':
          if (Array.isArray(msg.payload?.queue)) {
            setQueue(msg.payload.queue);
          }
          break;

        case 'STATE_CHANGE': {
          setIsPlayerConnected(true);
          setPlayerState(msg.payload.state);
          playerStateRef.current = msg.payload.state;
          const currTrack = mediaFilesRef.current.find((f) => f.id === activeTrackIdRef.current);
          updatePipControlsState(
            currentTimeRef.current,
            durationRef.current,
            msg.payload.state === 'playing',
            currTrack?.name,
            isMutedRef.current
          );
          break;
        }

        case 'TIME_UPDATE':
          setIsPlayerConnected(true);
          // If the player changed tracks (e.g. popout next/prev/autoplay), synchronize active track
          if (msg.payload.trackId && msg.payload.trackId !== activeTrackIdRef.current) {
            setActiveTrackIdState(msg.payload.trackId);
            activeTrackIdRef.current = msg.payload.trackId;
            setActiveTrack(msg.payload.trackId);
          }
          if (!isScrubbingRef.current && Number.isFinite(msg.payload.currentTime)) {
            setCurrentTime(msg.payload.currentTime);
          }
          if (msg.payload.duration > 0 && Number.isFinite(msg.payload.duration)) {
            setDuration(msg.payload.duration);
            const targetId = msg.payload.trackId || activeTrackIdRef.current;
            if (targetId) {
              try {
                localStorage.setItem(`pwa_video_duration_${targetId}`, String(msg.payload.duration));
              } catch {}
              setMediaFiles((prev) =>
                prev.map((f) => {
                  if (f.id === targetId && f.duration !== msg.payload.duration) {
                    const updated = { ...f, duration: msg.payload.duration };
                    saveMediaFile(updated).catch(() => {});
                    return updated;
                  }
                  return f;
                })
              );
            }
          }
          updatePipControlsState(
            msg.payload.currentTime,
            msg.payload.duration > 0 ? msg.payload.duration : duration,
            playerState === 'playing',
            activeTrack?.name,
            isMuted
          );
          break;

        case 'SET_VOLUME':
          setVolume(msg.payload.volume);
          setIsMuted(msg.payload.muted);
          break;

        case 'SET_LOOP':
          setIsLooping(msg.payload.loop);
          break;

        case 'PIP_CHANGE':
          setIsPiPActive(msg.payload.active);
          break;

        case 'SYNC_PING': {
          setIsPlayerConnected(true);
          break;
        }

        case 'AUTOPLAY_CHANGE': {
          setAutoPlayNext(msg.payload.autoPlay);
          break;
        }

        case 'REQUEST_TRACK_DATA': {
          const reqTrackId = msg.payload.trackId || activeTrackIdRef.current || activeTrackId;
          if (!reqTrackId) break;
          const mem = getMemoryFile(reqTrackId);
          if (mem?.file) {
            syncChannel.post({
              type: 'PROVIDE_TRACK_DATA',
              payload: { trackId: reqTrackId, blob: mem.file },
            });
          } else {
            getMediaFile(reqTrackId).then(async (rec) => {
              let blob = rec?.blobFallback;
              if (!blob) {
                blob = await retrieveBinaryBlob(reqTrackId);
              }
              if (!blob && rec?.handle) {
                try {
                  blob = await rec.handle.getFile();
                  registerMemoryFile(reqTrackId, blob, rec.handle);
                } catch (e) {
                  console.warn('Could not read file from handle for popout window:', e);
                }
              }
              if (!blob) {
                try {
                  const dirHandles = await getAllDirectoryHandles();
                  for (const dh of dirHandles) {
                    const resolved = await resolveFileFromDirectory(dh, rec?.relativePath || '', rec?.name || '');
                    if (resolved?.file) {
                      blob = resolved.file;
                      registerMemoryFile(reqTrackId, resolved.file, resolved.handle);
                      relinkFolderHandles(dh).catch(() => {});
                      break;
                    }
                  }
                } catch {}
              }
              if (blob) {
                syncChannel.post({
                  type: 'PROVIDE_TRACK_DATA',
                  payload: {
                    trackId: reqTrackId,
                    blob: blob,
                    mimeType: rec?.mimeType,
                    name: rec?.name,
                  },
                });
              }
            });
          }
          break;
        }

        case 'TRACK_ENDED': {
          setIsPlayerConnected(true);
          // PlayerView handles autonomous queue advancement and broadcasts LOAD_TRACK
          break;
        }

        case 'NEXT_TRACK': {
          if (msg.payload?.targetTrackId && msg.payload.targetTrackId !== activeTrackIdRef.current) {
            dispatchLoadTrack(msg.payload.targetTrackId, true, 0);
          } else {
            handlePlayNextRef.current();
          }
          break;
        }

        case 'PREV_TRACK': {
          if (msg.payload?.targetTrackId && msg.payload.targetTrackId !== activeTrackIdRef.current) {
            dispatchLoadTrack(msg.payload.targetTrackId, true, 0);
          } else {
            handlePlayPrevRef.current();
          }
          break;
        }

        case 'PLAY_COUNT_UPDATED': {
          setMediaFiles((prev) =>
            prev.map((f) =>
              f.id === msg.payload.trackId
                ? { ...f, playCount: msg.payload.playCount, lastPlayedAt: msg.payload.lastPlayedAt }
                : f
            )
          );
          break;
        }

        case 'FILE_RENAMED': {
          setMediaFiles((prev) =>
            prev.map((f) =>
              f.id === msg.payload.trackId
                ? { ...f, name: msg.payload.newName }
                : f
            )
          );
          break;
        }

        default:
          break;
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  // Active playlist and its ordered tracks
  const activePlaylist = useMemo(() => {
    if (!activePlaylistId) return null;
    return playlists.find((p) => p.id === activePlaylistId) || null;
  }, [playlists, activePlaylistId]);

  const activePlaylistFiles = useMemo(() => {
    if (!activePlaylist) return [];
    const fileMap = new Map(mediaFiles.map((f) => [f.id, f]));
    return activePlaylist.fileIds
      .map((id) => fileMap.get(id))
      .filter((f): f is MediaFile => Boolean(f));
  }, [activePlaylist, mediaFiles]);

  const queueFiles = useMemo(() => {
    const fileMap = new Map(mediaFiles.map((f) => [f.id, f]));
    return queue
      .map((id) => fileMap.get(id))
      .filter((f): f is MediaFile => Boolean(f));
  }, [queue, mediaFiles]);

  const activeTrack = useMemo(() => {
    if (!activeTrackId) return null;
    return mediaFiles.find((f) => f.id === activeTrackId) || null;
  }, [mediaFiles, activeTrackId]);

  const currentQueueIndex = useMemo(() => {
    if (!activeTrackId) return -1;
    return queue.indexOf(activeTrackId);
  }, [queue, activeTrackId]);

  // Command Dispatches & Direct Permission Elevation
  const dispatchLoadTrack = async (trackId: string, autoPlay: boolean = true, startTime: number = 0) => {
    setActiveTrackIdState(trackId);
    setActiveTrack(trackId);
    activeTrackIdRef.current = trackId;

    // Reset saved playback position to 0 so fresh loads never resume old positions
    setLastPlaybackTime(startTime);
    saveActivePlaybackState({ trackId, isPlaying: autoPlay, lastTime: startTime, currentTime: startTime });

    const mem = getMemoryFile(trackId);
    const targetFile = mediaFiles.find((f) => f.id === trackId);
    let availableBlob: Blob | undefined = mem?.file || targetFile?.blobFallback;

    // Reset timeline immediately on track switch
    let initDur = targetFile?.duration || 0;
    if (initDur <= 0) {
      try {
        const storedDur = parseFloat(localStorage.getItem(`pwa_video_duration_${trackId}`) || '0');
        if (storedDur > 0) initDur = storedDur;
      } catch {}
    }
    setCurrentTime(startTime);
    setScrubTime(startTime);
    setDuration(initDur);
    isScrubbingRef.current = false;
    setIsScrubbing(false);
    updatePipControlsState(startTime, initDur, autoPlay, targetFile?.name, isMuted);

    // 1. Direct File Handle: check and elevate permission synchronously during active user click gesture
    if (!availableBlob && targetFile?.handle) {
      try {
        const handle = targetFile.handle as any;
        let perm = handle.queryPermission ? await handle.queryPermission({ mode: 'read' }) : 'granted';
        if (perm !== 'granted' && handle.requestPermission) {
          try {
            perm = await handle.requestPermission({ mode: 'read' });
          } catch (permErr) {
            console.warn('Direct file handle requestPermission error:', permErr);
          }
        }
        if (perm === 'granted' && handle.getFile) {
          try {
            availableBlob = await handle.getFile();
            if (availableBlob && availableBlob.size > 0) {
              targetFile.blobFallback = availableBlob;
              registerMemoryFile(trackId, availableBlob, handle);
              setNeedsDirectoryReauth(false);
            }
          } catch (e) {
            console.warn('Could not read file from targetFile.handle directly:', e);
          }
        }
      } catch (err) {
        console.warn('Direct handle check error:', err);
      }
    }

    // 2. Stored Directory Handles: Elevate permission and resolve target file instantly in <10ms
    if (!availableBlob) {
      try {
        const dirHandles = await getAllDirectoryHandles();
        for (const dh of dirHandles) {
          try {
            const anyDh = dh as any;
            let perm = anyDh.queryPermission ? await anyDh.queryPermission({ mode: 'read' }) : 'granted';
            if (perm !== 'granted' && anyDh.requestPermission) {
              try {
                perm = await anyDh.requestPermission({ mode: 'read' });
              } catch (permErr) {
                console.warn('Directory requestPermission error:', permErr);
              }
            }
            if (perm === 'granted') {
              setNeedsDirectoryReauth(false);
              const resolved = await resolveFileFromDirectory(dh, targetFile?.relativePath || '', targetFile?.name || '');
              if (resolved?.file) {
                availableBlob = resolved.file;
                if (targetFile) {
                  targetFile.blobFallback = resolved.file;
                  if (resolved.handle) targetFile.handle = resolved.handle;
                }
                registerMemoryFile(trackId, resolved.file, resolved.handle);
                // Background relink of remaining files without blocking current playback
                relinkFolderHandles(dh).catch(() => {});
                break;
              }
            }
          } catch (dhErr) {
            console.warn('Directory handle query error:', dhErr);
          }
        }
      } catch (err) {
        console.warn('Directory handles check error:', err);
      }
    }

    // 3. Fallback to cached binary blob (OPFS, CacheStorage, IndexedDB media_blobs)
    if (!availableBlob) {
      availableBlob = await retrieveBinaryBlob(trackId);
      if (availableBlob && targetFile) {
        targetFile.blobFallback = availableBlob;
      }
    }

    if (availableBlob) {
      setNeedsDirectoryReauth(false);
      if (typeof window !== 'undefined') {
        (window as any).__PWA_ACTIVE_TRACK_ID__ = trackId;
        (window as any).__PWA_ACTIVE_MEDIA_BLOB__ = availableBlob;
        (window as any).__PWA_MEMORY_REGISTRY__ = memoryFileRegistry;
        (window as any).__PWA_GET_MEMORY_FILE__ = (id: string) => getMemoryFile(id);
      }
    } else {
      setNeedsDirectoryReauth(true);
      setStatusNotice(`Select folder or file to re-link disk access for "${targetFile?.name || 'video'}".`);
    }

    const currentVol = volumeRef.current;
    const currentMute = isMutedRef.current;

    // Synchronous cross-window audio & track assignment while user click gesture is active
    const popout = syncChannel.getPopoutWindow();
    if (popout && !popout.closed) {
      try {
        (popout as any).__PWA_ACTIVE_TRACK_ID__ = trackId;
        (popout as any).__PWA_ACTIVE_TRACK_TIME__ = startTime;
        if (availableBlob) {
          (popout as any).__PWA_ACTIVE_MEDIA_BLOB__ = availableBlob;
        }
        const popoutVid = popout.document?.getElementById('pwa-main-video-element') as HTMLVideoElement | null;
        if (popoutVid) {
          popoutVid.volume = currentVol;
          popoutVid.muted = currentMute;
        }
        if (typeof (popout as any).__PWA_DIRECT_LOAD_TRACK__ === 'function') {
          (popout as any).__PWA_DIRECT_LOAD_TRACK__(trackId, autoPlay, availableBlob, startTime, currentVol, currentMute);
        }
      } catch (e) {
        console.warn('Direct popout window sync error:', e);
      }
    }

    syncChannel.post({
      type: 'LOAD_TRACK',
      payload: {
        trackId,
        autoPlay,
        currentTime: startTime,
        playlistId: activePlaylistId || undefined,
        blob: availableBlob,
        volume: currentVol,
        muted: currentMute,
      },
    });

    syncChannel.post({
      type: 'SET_VOLUME',
      payload: { volume: currentVol, muted: currentMute },
    });

    if (availableBlob) {
      syncChannel.post({
        type: 'PROVIDE_TRACK_DATA',
        payload: {
          trackId,
          blob: availableBlob,
          mimeType: targetFile?.mimeType,
          name: targetFile?.name,
        },
      });
    }
  };

  const handleOpenPopoutWindow = (trackIdToOpen?: string) => {
    const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
    const targetTime = (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0)
      ? videoEl.currentTime
      : (currentTimeRef.current || currentTime || 0);
    const targetId = trackIdToOpen || activeTrackIdRef.current || activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId || (mediaFiles.length > 0 ? mediaFiles[0].id : undefined);

    const mem = targetId ? getMemoryFile(targetId) : undefined;
    const fileObj = mediaFiles.find((f) => f.id === targetId);
    const blob = mem?.file || fileObj?.blobFallback;
    const res = syncChannel.openPopoutWindow(targetId, targetTime, blob);
    if (res.win) {
      syncChannel.registerPopoutWindow(res.win);
      setStatusNotice('Opened video player in new tab');
      setPopoutBlockedUrl(null);
    } else {
      setPopoutBlockedUrl(res.url);
      setStatusNotice('Check browser prompt or click banner below to open tab');
    }
  };

  const handleClearVideoCache = async (keepPlaylists: boolean = true) => {
    try {
      await clearVideoCache(keepPlaylists);
      await loadDatabase();
      await loadStorageStats();
      setStatusNotice(keepPlaylists ? 'Video cache cleared. Playlist structure preserved.' : 'Library reset.');
      setShowStorageModal(false);
      syncChannel.post({ type: 'STATE_CHANGE', payload: { state: 'idle' } });
    } catch (err) {
      console.error('Error clearing video cache:', err);
      setStatusNotice('Failed to clear video cache.');
    }
  };

  const handleFullSystemReset = async () => {
    if (!window.confirm('This will permanently delete all playlists, video references, and settings. Are you sure?')) {
      return;
    }
    try {
      await fullSystemReset();
      window.location.reload();
    } catch (err) {
      console.error('Reset error:', err);
    }
  };

  const dispatchPlay = () => {
    const targetId = activeTrackIdRef.current || activeTrackId || (queueRef.current?.[0]) || (mediaFilesRef.current?.[0]?.id);
    if (!targetId) return;
    if (!activeTrackIdRef.current) {
      dispatchLoadTrack(targetId, true);
      return;
    }
    syncChannel.post({ type: 'PLAY' });
    setPlayerState('playing');
    playerStateRef.current = 'playing';
    const currTrack = mediaFilesRef.current.find((f) => f.id === targetId);
    updatePipControlsState(currentTimeRef.current, durationRef.current, true, currTrack?.name, isMutedRef.current);
  };

  const dispatchPause = () => {
    syncChannel.post({ type: 'PAUSE' });
    setPlayerState('paused');
    playerStateRef.current = 'paused';
    const targetId = activeTrackIdRef.current || activeTrackId;
    const currTrack = mediaFilesRef.current.find((f) => f.id === targetId);
    updatePipControlsState(currentTimeRef.current, durationRef.current, false, currTrack?.name, isMutedRef.current);
  };

  const dispatchSeek = (time: number) => {
    setCurrentTime(time);
    currentTimeRef.current = time;
    syncChannel.post({
      type: 'SEEK_TO',
      payload: { time },
    });
    const currTrack = mediaFilesRef.current.find((f) => f.id === activeTrackIdRef.current);
    updatePipControlsState(time, durationRef.current, playerStateRef.current === 'playing', currTrack?.name, isMutedRef.current);
  };

  const dispatchVolume = (vol: number, muted: boolean) => {
    setVolume(vol);
    setIsMuted(muted);
    volumeRef.current = vol;
    isMutedRef.current = muted;
    setVolumeState(vol, muted);
    syncChannel.post({
      type: 'SET_VOLUME',
      payload: { volume: vol, muted },
    });
    const currTrack = mediaFilesRef.current.find((f) => f.id === activeTrackIdRef.current);
    updatePipControlsState(currentTimeRef.current, durationRef.current, playerStateRef.current === 'playing', currTrack?.name, muted);
  };

  // Picture-in-Picture Floating Video Controls Window (Only controls, video stays on main screen)
  const dispatchTogglePiP = async () => {
    if (isPipControlsActive()) {
      closePipControls();
      setIsPiPActive(false);
      syncChannel.post({ type: 'PIP_CHANGE', payload: { active: false } });
      return;
    }

    const opened = await openPipControls({
      getTitle: () => {
        const id = activeTrackIdRef.current;
        const track = mediaFilesRef.current.find((f) => f.id === id);
        return track?.name || 'Local Media Video';
      },
      getCurrentTime: () => currentTimeRef.current,
      getDuration: () => durationRef.current,
      getIsPlaying: () => playerStateRef.current === 'playing',
      getIsMuted: () => isMutedRef.current,
      onPlayPause: () => {
        if (playerStateRef.current === 'playing') {
          dispatchPause();
        } else {
          dispatchPlay();
        }
      },
      onPrev: () => handlePlayPrevRef.current(),
      onNext: () => handlePlayNextRef.current(),
      onSeek: (targetTime: number) => {
        dispatchSeek(targetTime);
      },
      onSkip: (delta: number) => {
        const dur = durationRef.current || 0;
        const cur = currentTimeRef.current || 0;
        const newT = Math.max(0, Math.min(dur, cur + delta));
        dispatchSeek(newT);
      },
      onToggleMute: () => {
        dispatchVolume(volumeRef.current, !isMutedRef.current);
      },
      onClose: () => {
        setIsPiPActive(false);
        syncChannel.post({ type: 'PIP_CHANGE', payload: { active: false } });
      },
    });

    if (opened) {
      setIsPiPActive(true);
      syncChannel.post({ type: 'PIP_CHANGE', payload: { active: true } });
    }
  };

  const handleToggleLoop = (targetVal?: boolean) => {
    const nextLoop = targetVal !== undefined ? targetVal : !isLooping;
    setIsLooping(nextLoop);
    setLoopSetting(nextLoop);
    syncChannel.post({
      type: 'SET_LOOP',
      payload: { loop: nextLoop },
    });
  };

  // Next / Previous Navigation using Queue, Playlist, and Catalog
  const handlePlayNext = useCallback(() => {
    const currentQueue = queueRef.current;
    const currentId = activeTrackIdRef.current || '';
    const files = mediaFilesRef.current.length > 0 ? mediaFilesRef.current : mediaFiles;
    const allPlaylists = playlistsRef.current.length > 0 ? playlistsRef.current : playlists;
    const currentPlId = activePlaylistIdRef.current || activePlaylistId;

    let targetNextId: string | null = null;

    // 1. If queue has items:
    if (currentQueue.length > 0) {
      const curIdx = currentId ? currentQueue.indexOf(currentId) : -1;
      if (curIdx >= 0) {
        if (currentQueue.length > 1) {
          const nextIdx = (curIdx + 1) % currentQueue.length;
          targetNextId = currentQueue[nextIdx];
        }
        // If queue only has 1 item and it is currentId, do not pick currentId; fall through!
      } else {
        // Current track is not in queue; play the first item in queue
        targetNextId = currentQueue[0];
      }
    }

    // 2. Active playlist fallback: If currently playing in a playlist
    if (!targetNextId && currentPlId) {
      const pl = allPlaylists.find((p) => p.id === currentPlId);
      if (pl && pl.fileIds.length > 0) {
        const curIdx = currentId ? pl.fileIds.indexOf(currentId) : -1;
        if (curIdx >= 0) {
          if (pl.fileIds.length > 1) {
            const nextIdx = (curIdx + 1) % pl.fileIds.length;
            targetNextId = pl.fileIds[nextIdx];
          }
        } else {
          targetNextId = pl.fileIds[0];
        }
      }
    }

    // 3. Fallback to Catalog (files):
    if (!targetNextId && files.length > 0) {
      const curIdx = currentId ? files.findIndex((f) => f.id === currentId) : -1;
      if (curIdx >= 0) {
        if (files.length > 1) {
          const nextIdx = (curIdx + 1) % files.length;
          targetNextId = files[nextIdx].id;
        }
      } else {
        targetNextId = files[0].id;
      }
    }

    if (targetNextId && targetNextId !== currentId) {
      dispatchLoadTrack(targetNextId, true, 0);
    } else {
      // If only 1 file exists in the whole library, seek to 0
      dispatchSeek(0);
    }
  }, [mediaFiles, playlists, activePlaylistId, dispatchLoadTrack, dispatchSeek]);

  const handlePlayPrev = useCallback(() => {
    const curTime = currentTimeRef.current || 0;
    // Standard media player UX: If past 3s, first click rewinds to beginning of current track
    if (curTime > 3) {
      dispatchSeek(0);
      return;
    }

    const currentQueue = queueRef.current;
    const currentId = activeTrackIdRef.current || '';
    const files = mediaFilesRef.current.length > 0 ? mediaFilesRef.current : mediaFiles;
    const allPlaylists = playlistsRef.current.length > 0 ? playlistsRef.current : playlists;
    const currentPlId = activePlaylistIdRef.current || activePlaylistId;

    let targetPrevId: string | null = null;

    // 1. Check queue:
    if (currentQueue.length > 0) {
      const curIdx = currentId ? currentQueue.indexOf(currentId) : -1;
      if (curIdx >= 0) {
        if (currentQueue.length > 1) {
          const prevIdx = (curIdx - 1 + currentQueue.length) % currentQueue.length;
          targetPrevId = currentQueue[prevIdx];
        }
      } else {
        targetPrevId = currentQueue[currentQueue.length - 1];
      }
    }

    // 2. Active playlist fallback:
    if (!targetPrevId && currentPlId) {
      const pl = allPlaylists.find((p) => p.id === currentPlId);
      if (pl && pl.fileIds.length > 0) {
        const curIdx = currentId ? pl.fileIds.indexOf(currentId) : -1;
        if (curIdx >= 0) {
          if (pl.fileIds.length > 1) {
            const prevIdx = (curIdx - 1 + pl.fileIds.length) % pl.fileIds.length;
            targetPrevId = pl.fileIds[prevIdx];
          }
        } else {
          targetPrevId = pl.fileIds[pl.fileIds.length - 1];
        }
      }
    }

    // 3. Fallback to Catalog (files):
    if (!targetPrevId && files.length > 0) {
      const curIdx = currentId ? files.findIndex((f) => f.id === currentId) : -1;
      if (curIdx >= 0) {
        if (files.length > 1) {
          const prevIdx = (curIdx - 1 + files.length) % files.length;
          targetPrevId = files[prevIdx].id;
        }
      } else {
        targetPrevId = files[files.length - 1].id;
      }
    }

    if (targetPrevId && targetPrevId !== currentId) {
      dispatchLoadTrack(targetPrevId, true, 0);
    } else {
      dispatchSeek(0);
    }
  }, [mediaFiles, playlists, activePlaylistId, dispatchLoadTrack, dispatchSeek]);

  useEffect(() => {
    handlePlayNextRef.current = handlePlayNext;
    handlePlayPrevRef.current = handlePlayPrev;
    if (typeof window !== 'undefined') {
      (window as any).__PWA_PLAY_NEXT__ = () => handlePlayNext();
      (window as any).__PWA_PLAY_PREV__ = () => handlePlayPrev();
      (window as any).__PWA_DISPATCH_LOAD_TRACK__ = (id: string, auto?: boolean, time?: number) => dispatchLoadTrack(id, auto ?? true, time ?? 0);
    }
    return () => {
      if (typeof window !== 'undefined') {
        delete (window as any).__PWA_PLAY_NEXT__;
        delete (window as any).__PWA_PLAY_PREV__;
        delete (window as any).__PWA_DISPATCH_LOAD_TRACK__;
      }
    };
  }, [handlePlayNext, handlePlayPrev, dispatchLoadTrack]);

  const handleSkip = (delta: number) => {
    const dur = durationRef.current || duration || 0;
    const cur = currentTimeRef.current || currentTime || 0;
    const newT = Math.max(0, Math.min(dur, cur + delta));
    dispatchSeek(newT);
  };

  // Queue Operations (ref-safe & trackId-safe so concurrent host + remote edits never collide)
  const resolveQueueIndex = (list: string[], index: number, trackId?: string): number => {
    if (trackId) {
      if (index >= 0 && index < list.length && list[index] === trackId) return index;
      const found = list.indexOf(trackId);
      if (found !== -1) return found;
    }
    return index >= 0 && index < list.length ? index : -1;
  };

  const handleAddToQueue = (trackId: string, playNow: boolean = false, playNext: boolean = false) => {
    const file = mediaFilesRef.current.find((f) => f.id === trackId);
    const curActiveId = activeTrackIdRef.current || '';
    setQueue((prev) => {
      let next: string[];
      if (playNext) {
        const activeIdx = curActiveId ? prev.indexOf(curActiveId) : -1;
        if (activeIdx !== -1) {
          const filtered = prev.filter((id) => id !== trackId);
          const insertIdx = filtered.indexOf(curActiveId) + 1;
          next = [...filtered.slice(0, insertIdx), trackId, ...filtered.slice(insertIdx)];
        } else {
          next = [trackId, ...prev.filter((id) => id !== trackId)];
        }
      } else {
        if (prev.includes(trackId)) {
          next = [...prev.filter((id) => id !== trackId), trackId];
        } else {
          next = [...prev, trackId];
        }
      }
      queueRef.current = next;
      setStoredQueue(next);
      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: next } });
      return next;
    });

    if (file) {
      setStatusNotice(
        playNext
          ? `"${file.name}" will play next`
          : `Added "${file.name}" to queue`
      );
    }

    if (playNow) {
      dispatchLoadTrack(trackId, true);
    }
  };

  const handleAddAllToQueue = () => {
    const allIds = mediaFilesRef.current.map((f) => f.id);
    setActivePlaylistIdState(null);
    setActivePlaylistId(null);
    setQueue(allIds);
    queueRef.current = allIds;
    setStoredQueue(allIds);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: allIds } });
    setStatusNotice(`Added all ${allIds.length} videos to queue`);
  };

  const handleClearQueue = () => {
    setActivePlaylistIdState(null);
    setActivePlaylistId(null);
    setQueue([]);
    queueRef.current = [];
    setStoredQueue([]);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: [] } });
    setStatusNotice('Playback queue cleared');
  };

  const handleShuffleQueue = () => {
    setQueue((prev) => {
      if (prev.length < 2) return prev;
      const curId = activeTrackIdRef.current;
      const copy = [...prev];
      // Keep currently playing track at the front if it's in the queue
      let head: string | null = null;
      if (curId) {
        const idx = copy.indexOf(curId);
        if (idx !== -1) {
          head = copy.splice(idx, 1)[0];
        }
      }
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      const next = head ? [head, ...copy] : copy;
      queueRef.current = next;
      setStoredQueue(next);
      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: next } });
      return next;
    });
    setStatusNotice('Queue shuffled');
  };

  const handleRemoveFromQueue = (index: number, trackId?: string) => {
    setQueue((prev) => {
      const targetIdx = resolveQueueIndex(prev, index, trackId);
      if (targetIdx === -1) return prev;
      const removedId = prev[targetIdx];
      const next = prev.filter((_, i) => i !== targetIdx);
      queueRef.current = next;
      setStoredQueue(next);
      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: next } });
      if (activeTrackIdRef.current === removedId && next.length > 0) {
        const nextId = next[targetIdx] || next[next.length - 1];
        dispatchLoadTrack(nextId, true);
      }
      return next;
    });
  };

  const handleMoveQueueItem = (fromIndex: number, direction: 'up' | 'down', trackId?: string) => {
    setQueue((prev) => {
      const idx = resolveQueueIndex(prev, fromIndex, trackId);
      if (idx === -1) return prev;
      const toIndex = direction === 'up' ? idx - 1 : idx + 1;
      if (toIndex < 0 || toIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(toIndex, 0, moved);
      queueRef.current = copy;
      setStoredQueue(copy);
      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: copy } });
      return copy;
    });
  };

  const handleMoveQueueItemToTop = (fromIndex: number, trackId?: string) => {
    let movedId: string | undefined;
    setQueue((prev) => {
      const idx = resolveQueueIndex(prev, fromIndex, trackId);
      if (idx <= 0 || idx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      movedId = moved;
      copy.unshift(moved);
      queueRef.current = copy;
      setStoredQueue(copy);
      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: copy } });
      return copy;
    });
    if (movedId) {
      const movedFile = mediaFilesRef.current.find((f) => f.id === movedId);
      if (movedFile) {
        setStatusNotice(`Moved "${movedFile.name}" to top of queue`);
      }
    }
  };

  const handleMoveToTopOfQueue = (trackId: string) => {
    const file = mediaFilesRef.current.find((f) => f.id === trackId);
    setQueue((prev) => {
      const filtered = prev.filter((id) => id !== trackId);
      const next = [trackId, ...filtered];
      queueRef.current = next;
      setStoredQueue(next);
      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: next } });
      return next;
    });
    if (file) {
      setStatusNotice(`Moved "${file.name}" to top of queue`);
    }
  };

  const handleReorderQueueDrag = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
    setQueue((prev) => {
      if (fromIndex >= prev.length || toIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, moved);
      queueRef.current = copy;
      setStoredQueue(copy);
      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: copy } });
      return copy;
    });
  };

  const handlePlayPlaylist = (pl: Playlist) => {
    if (pl.fileIds.length === 0) {
      setStatusNotice(`Playlist "${pl.name}" is empty`);
      return;
    }
    setActivePlaylistIdState(pl.id);
    setActivePlaylistId(pl.id);
    setQueue(pl.fileIds);
    queueRef.current = pl.fileIds;
    setStoredQueue(pl.fileIds);
    syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: pl.fileIds } });
    dispatchLoadTrack(pl.fileIds[0], true);
    setStatusNotice(`Playing "${pl.name}" (${pl.fileIds.length} tracks)`);
  };

  const handleAddPlaylistToQueue = (pl: Playlist) => {
    if (pl.fileIds.length === 0) {
      setStatusNotice(`Playlist "${pl.name}" is empty`);
      return;
    }
    setQueue((prev) => {
      const combined = [...prev];
      for (const id of pl.fileIds) {
        if (!combined.includes(id)) {
          combined.push(id);
        }
      }
      queueRef.current = combined;
      setStoredQueue(combined);
      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: combined } });
      return combined;
    });
    setStatusNotice(`Added ${pl.fileIds.length} tracks from "${pl.name}" to queue`);
  };

  // Export & Import Playlists + Queue across devices (matched by relativePath or filename)
  const handleExportPlaylistsAndQueue = () => {
    const fileMap = new Map(mediaFilesRef.current.map((f) => [f.id, f]));
    const refOf = (id: string) => {
      const f = fileMap.get(id);
      return f ? { name: f.name, relativePath: f.relativePath || f.name } : null;
    };
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      playlists: playlistsRef.current.map((pl) => ({
        name: pl.name,
        tracks: pl.fileIds.map(refOf).filter(Boolean),
      })),
      queue: queueRef.current.map(refOf).filter(Boolean),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `video-player-playlists-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setStatusNotice(`Exported ${payload.playlists.length} playlists and ${payload.queue.length} queued items`);
  };

  const handleImportPlaylistsAndQueue = async (file: File) => {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const files = mediaFilesRef.current;
      const byPath = new Map<string, MediaFile>();
      const byName = new Map<string, MediaFile>();
      for (const f of files) {
        if (f.relativePath) byPath.set(f.relativePath.toLowerCase(), f);
        byName.set(f.name.toLowerCase(), f);
      }
      const matchTrack = (ref: { name?: string; relativePath?: string }): string | null => {
        if (!ref) return null;
        if (ref.relativePath) {
          const hit = byPath.get(ref.relativePath.toLowerCase());
          if (hit) return hit.id;
        }
        if (ref.name) {
          const hit = byName.get(ref.name.toLowerCase());
          if (hit) return hit.id;
        }
        return null;
      };

      let importedPlaylists = 0;
      let matchedTracks = 0;
      const existingByName = new Map(playlistsRef.current.map((p) => [p.name.trim().toLowerCase(), p]));

      if (Array.isArray(data.playlists)) {
        for (const item of data.playlists) {
          const name = String(item?.name || '').trim();
          if (!name) continue;
          const ids: string[] = [];
          if (Array.isArray(item.tracks)) {
            for (const tr of item.tracks) {
              const id = matchTrack(tr);
              if (id && !ids.includes(id)) {
                ids.push(id);
                matchedTracks++;
              }
            }
          }
          const existing = existingByName.get(name.toLowerCase());
          if (existing) {
            const merged = [...existing.fileIds];
            for (const id of ids) {
              if (!merged.includes(id)) merged.push(id);
            }
            await updatePlaylist({ ...existing, fileIds: merged, updatedAt: Date.now() });
          } else {
            const created = await createPlaylist(name);
            if (ids.length > 0) {
              await updatePlaylist({ ...created, fileIds: ids, updatedAt: Date.now() });
            }
          }
          importedPlaylists++;
        }
      }

      if (Array.isArray(data.queue) && data.queue.length > 0) {
        const qIds: string[] = [];
        for (const tr of data.queue) {
          const id = matchTrack(tr);
          if (id && !qIds.includes(id)) qIds.push(id);
        }
        if (qIds.length > 0) {
          setQueue(qIds);
          queueRef.current = qIds;
          setStoredQueue(qIds);
          syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: qIds } });
        }
      }

      await loadDatabase();
      setStatusNotice(`Imported ${importedPlaylists} playlist${importedPlaylists === 1 ? '' : 's'} (${matchedTracks} matched videos)`);
    } catch (err) {
      console.error('Playlist import failed:', err);
      setStatusNotice('Could not import playlists — invalid JSON file');
    }
  };

  // Phone Remote: route commands from a paired phone into the same handlers the on-screen controls use
  const handleRemoteCommand = (cmd: RemoteCommand) => {
    switch (cmd.kind) {
      case 'play':
        dispatchPlay();
        break;
      case 'pause':
        dispatchPause();
        break;
      case 'togglePlay':
        if (playerStateRef.current === 'playing') dispatchPause();
        else dispatchPlay();
        break;
      case 'seek': {
        const dur = durationRef.current || 0;
        const t = Math.max(0, dur > 0 ? Math.min(dur, cmd.time) : cmd.time);
        if (Number.isFinite(t)) dispatchSeek(t);
        break;
      }
      case 'skip':
        if (Number.isFinite(cmd.delta)) handleSkip(cmd.delta);
        break;
      case 'next':
        handlePlayNextRef.current();
        break;
      case 'prev':
        handlePlayPrevRef.current();
        break;
      case 'volume':
        dispatchVolume(Math.max(0, Math.min(1, Number(cmd.volume) || 0)), !!cmd.muted);
        break;
      case 'loop':
        handleToggleLoop(!!cmd.loop);
        break;
      case 'autoPlayNext': {
        const nextVal = !!cmd.enabled;
        setAutoPlayNext(nextVal);
        setAutoPlaySetting(nextVal);
        syncChannel.post({ type: 'AUTOPLAY_CHANGE', payload: { autoPlay: nextVal } });
        break;
      }
      case 'playTrack': {
        if (!mediaFilesRef.current.some((f) => f.id === cmd.trackId)) break;
        if (activePlaylistIdRef.current) {
          const activePl = playlistsRef.current.find((p) => p.id === activePlaylistIdRef.current);
          if (!activePl || !activePl.fileIds.includes(cmd.trackId)) {
            setActivePlaylistIdState(null);
            setActivePlaylistId(null);
          }
        }
        if (queueRef.current.includes(cmd.trackId)) {
          dispatchLoadTrack(cmd.trackId, true);
        } else {
          handleAddToQueue(cmd.trackId, true, true);
        }
        break;
      }
      case 'playPlaylist': {
        const pl = playlistsRef.current.find((p) => p.id === cmd.playlistId);
        if (!pl) break;
        if (cmd.startTrackId && pl.fileIds.includes(cmd.startTrackId)) {
          setActivePlaylistIdState(pl.id);
          setActivePlaylistId(pl.id);
          setQueue(pl.fileIds);
          queueRef.current = pl.fileIds;
          setStoredQueue(pl.fileIds);
          syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: pl.fileIds } });
          dispatchLoadTrack(cmd.startTrackId, true);
        } else {
          handlePlayPlaylist(pl);
        }
        break;
      }
      case 'addPlaylistToQueue': {
        const pl = playlistsRef.current.find((p) => p.id === cmd.playlistId);
        if (pl) handleAddPlaylistToQueue(pl);
        break;
      }
      case 'queueAdd':
        if (mediaFilesRef.current.some((f) => f.id === cmd.trackId)) {
          handleAddToQueue(cmd.trackId, false, !!cmd.playNext);
        }
        break;
      case 'queueRemove':
        handleRemoveFromQueue(cmd.index, cmd.trackId);
        break;
      case 'queueMove':
        handleMoveQueueItem(cmd.index, cmd.direction, cmd.trackId);
        break;
      case 'queueMoveToTop':
        handleMoveQueueItemToTop(cmd.index, cmd.trackId);
        break;
      case 'queueShuffle':
        handleShuffleQueue();
        break;
      case 'queueClear':
        handleClearQueue();
        break;
      case 'addTrackToPlaylist':
        handleAddTrackToPlaylistDirect(cmd.trackId, cmd.playlistId);
        break;
      case 'removeTrackFromPlaylist': {
        const pl = playlistsRef.current.find((p) => p.id === cmd.playlistId);
        if (!pl) break;
        removeFileFromPlaylist(cmd.trackId, cmd.playlistId).then(async () => {
          await loadDatabase();
          syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: cmd.playlistId } });
        });
        break;
      }
      case 'reorderPlaylistTrack': {
        const pl = playlistsRef.current.find((p) => p.id === cmd.playlistId);
        if (!pl) break;
        const targetIndex = cmd.direction === 'up' ? cmd.index - 1 : cmd.index + 1;
        if (cmd.index < 0 || cmd.index >= pl.fileIds.length || targetIndex < 0 || targetIndex >= pl.fileIds.length) break;
        const newOrder = [...pl.fileIds];
        const [moved] = newOrder.splice(cmd.index, 1);
        newOrder.splice(targetIndex, 0, moved);
        updatePlaylist({ ...pl, fileIds: newOrder, updatedAt: Date.now() }).then(async () => {
          await loadDatabase();
          syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: cmd.playlistId } });
        });
        break;
      }
      case 'createPlaylist': {
        const name = String(cmd.name || '').trim();
        if (!name) break;
        createPlaylist(name).then(async (pl) => {
          await loadDatabase();
          setStatusNotice(`Created playlist "${pl.name}" from remote`);
        });
        break;
      }
      case 'renamePlaylist': {
        const pl = playlistsRef.current.find((p) => p.id === cmd.playlistId);
        const name = String(cmd.name || '').trim();
        if (!pl || !name) break;
        updatePlaylist({ ...pl, name, updatedAt: Date.now() }).then(async () => {
          await loadDatabase();
          syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: cmd.playlistId } });
        });
        break;
      }
      case 'deletePlaylist': {
        const pl = playlistsRef.current.find((p) => p.id === cmd.playlistId);
        if (!pl) break;
        deletePlaylist(cmd.playlistId).then(async () => {
          if (activePlaylistIdRef.current === cmd.playlistId) {
            setActivePlaylistIdState(null);
            setActivePlaylistId(null);
          }
          await loadDatabase();
        });
        break;
      }
    }
  };

  const remoteHostStatus = useRemoteHostBridge({
    mediaFiles,
    playlists,
    queue,
    activeTrackId,
    activePlaylistId,
    playerState,
    currentTime,
    duration,
    volume,
    muted: isMuted,
    loop: isLooping,
    autoPlayNext,
    onCommand: handleRemoteCommand,
  });

  const handleAddTrackToPlaylistDirect = async (fileId: string, playlistId: string) => {
    await addFileToPlaylist(fileId, playlistId);
    await loadDatabase();
    const pl = playlistsRef.current.find((p) => p.id === playlistId);
    const file = mediaFilesRef.current.find((f) => f.id === fileId);
    setStatusNotice(`Added "${file?.name || 'Video'}" to "${pl?.name || 'Playlist'}"`);
    setFileToAddToPlaylist(null);
  };

  // Direct DOM input refs for foolproof user-gesture activation across all browsers & iframes
  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const playlistImportInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);

  useEffect(() => {
    if (folderInputRef.current) {
      (folderInputRef.current as any).webkitdirectory = true;
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
      folderInputRef.current.setAttribute('mozdirectory', '');
    }
  }, []);

  // Progressive real-time file updates for zero perceived latency during folder / file ingestion
  const handleProgressiveFiles = useCallback((batch: MediaFile[], totalSoFar: number) => {
    setMediaFiles((prev) => {
      const map = new Map<string, MediaFile>();
      for (const p of prev) map.set(p.id, p);
      for (const b of batch) map.set(b.id, b);
      return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
    });
    setStatusNotice(`Scanning: found ${totalSoFar} video file${totalSoFar === 1 ? '' : 's'}...`);
  }, []);

  // Ingestion Handlers
  const handleIngestFolder = async () => {
    // 1. Try native File System Access API first for permanent handle storage
    if ('showDirectoryPicker' in window && !isInsideIframe()) {
      try {
        setStatusNotice('Opening folder...');
        const result = await pickFolderAndIngest(handleProgressiveFiles);
        if (result.count > 0) {
          await loadDatabase();
          setNeedsDirectoryReauth(false);
          setStatusNotice(`Imported ${result.count} video file${result.count === 1 ? '' : 's'}.`);
          return;
        } else {
          setStatusNotice('No video files found in selected folder.');
          return;
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          setStatusNotice(null);
          return;
        }
        console.warn('showDirectoryPicker failed, attempting file input fallback:', err);
      }
    }

    // 2. Fallback to HTML5 webkitdirectory input
    if (folderInputRef.current) {
      folderInputRef.current.value = '';
      folderInputRef.current.click();
    }
  };

  const handleFolderInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const targetPlId = folderTargetPlaylistIdRef.current;
    folderTargetPlaylistIdRef.current = null;
    try {
      setStatusNotice(`Reading folder (${files.length} items)...`);
      const result = await ingestFileList(files, handleProgressiveFiles);
      await loadDatabase();
      if (targetPlId && result.files && result.files.length > 0) {
        const fileIds = result.files.map((f) => f.id);
        await addFilesToPlaylist(fileIds, targetPlId);
        await loadDatabase();
        syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: targetPlId } });
      }
      if (result.count === 0) {
        setStatusNotice('No video files found in folder.');
      } else {
        const plName = targetPlId ? playlists.find((p) => p.id === targetPlId)?.name : null;
        setStatusNotice(
          `Imported ${result.count} video file${result.count === 1 ? '' : 's'}${plName ? ` and added to "${plName}"` : ''}.`
        );
      }
    } catch (err) {
      console.error('Folder input error:', err);
      setStatusNotice('Error importing folder.');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportFolderDirectlyToPlaylist = async (playlistId: string) => {
    const pl = playlists.find((p) => p.id === playlistId);
    if ('showDirectoryPicker' in window && !isInsideIframe()) {
      try {
        setStatusNotice(`Opening folder to add to "${pl?.name || 'playlist'}"...`);
        const result = await pickFolderAndIngest(handleProgressiveFiles);
        if (result.count > 0) {
          const fileIds = result.files.map((f) => f.id);
          await addFilesToPlaylist(fileIds, playlistId);
          await loadDatabase();
          syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId } });
          setStatusNotice(`Imported & added ${result.count} video file${result.count === 1 ? '' : 's'} to "${pl?.name || 'playlist'}".`);
          return;
        } else {
          setStatusNotice('No video files found in selected folder.');
          return;
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          setStatusNotice(null);
          return;
        }
        console.warn('showDirectoryPicker failed, attempting fallback:', err);
      }
    }

    // Fallback to webkitdirectory input
    folderTargetPlaylistIdRef.current = playlistId;
    if (folderInputRef.current) {
      folderInputRef.current.value = '';
      folderInputRef.current.click();
    }
  };

  const handleIngestFiles = async () => {
    if ('showOpenFilePicker' in window) {
      try {
        const result = await pickFilesAndIngest(handleProgressiveFiles);
        if (result.count > 0) {
          await loadDatabase();
          setStatusNotice(`Imported ${result.count} video file${result.count === 1 ? '' : 's'}.`);
          return;
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        console.warn('showOpenFilePicker failed, falling back to file input:', err);
      }
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      setStatusNotice(`Importing ${files.length} files...`);
      const result = await ingestFileList(files, handleProgressiveFiles);
      await loadDatabase();
      if (result.count === 0) {
        setStatusNotice('No video files found.');
      } else {
        setStatusNotice(`Imported ${result.count} video file${result.count === 1 ? '' : 's'}.`);
      }
    } catch (err) {
      console.error('File input error:', err);
      setStatusNotice('Error importing files.');
    } finally {
      e.target.value = '';
    }
  };

  // Drag and drop handlers (support both folders and multiple files)
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);

    try {
      setStatusNotice('Scanning dropped items...');
      const result = await ingestDroppedItems(e.dataTransfer, handleProgressiveFiles);
      await loadDatabase();
      if (result.count === 0) {
        setStatusNotice('No video files found in dropped items.');
      } else {
        setStatusNotice(`Imported ${result.count} video file${result.count === 1 ? '' : 's'}.`);
      }
    } catch (err) {
      console.error('Drop error:', err);
      setStatusNotice('Failed to process dropped items.');
    }
  };


  // Toggle track membership in a playlist
  const toggleTrackInPlaylist = async (fileId: string, playlistId: string) => {
    const pl = playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    const isIncluded = pl.fileIds.includes(fileId);
    const file = mediaFiles.find((f) => f.id === fileId);
    const fileName = file ? `"${file.name}"` : 'track';

    if (isIncluded) {
      await removeFileFromPlaylist(fileId, playlistId);
      setStatusNotice(`Removed ${fileName} from "${pl.name}"`);
    } else {
      await addFileToPlaylist(fileId, playlistId);
      setStatusNotice(`Added ${fileName} to "${pl.name}"!`);
    }
    await loadDatabase();
    syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId } });
  };

  // Toggle all tracks in a folder for a playlist
  const toggleFolderInPlaylist = async (folder: { folderName: string; files: MediaFile[] }, playlistId: string) => {
    const pl = playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    const folderFileIds = folder.files.map((f) => f.id);
    const allIncluded = folderFileIds.length > 0 && folderFileIds.every((id) => pl.fileIds.includes(id));

    if (allIncluded) {
      await removeFilesFromPlaylist(folderFileIds, playlistId);
      setStatusNotice(`Removed folder "${folder.folderName}" (${folder.files.length} videos) from "${pl.name}".`);
    } else {
      await addFilesToPlaylist(folderFileIds, playlistId);
      setStatusNotice(`Added folder "${folder.folderName}" (${folder.files.length} videos) to "${pl.name}"!`);
    }
    await loadDatabase();
    syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId } });
  };

  // Playlist Management
  const handleCreatePlaylist = async () => {
    if (!newPlaylistName.trim()) return;
    const pl = await createPlaylist(newPlaylistName.trim());
    setNewPlaylistName('');
    setShowCreateModal(false);
    await loadDatabase();
    setActivePlaylistIdState(pl.id);
    setActivePlaylistId(pl.id);
  };

  const handleRenamePlaylist = async (id: string) => {
    const pl = playlists.find((p) => p.id === id);
    if (!pl || !editingPlaylistName.trim()) return;
    pl.name = editingPlaylistName.trim();
    await updatePlaylist(pl);
    setEditingPlaylistId(null);
    await loadDatabase();
  };

  const handleDeletePlaylist = async (id: string) => {
    const pl = playlists.find((p) => p.id === id);
    if (!pl) return;
    if (confirm(`Delete playlist "${pl.name}"?`)) {
      await deletePlaylist(id);
      if (activePlaylistId === id) {
        setActivePlaylistIdState(null);
        setActivePlaylistId(null);
      }
      await loadDatabase();
    }
  };

  const handleMoveTrack = async (index: number, direction: 'up' | 'down') => {
    if (!activePlaylist) return;
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= activePlaylist.fileIds.length) return;

    const newOrder = [...activePlaylist.fileIds];
    const [moved] = newOrder.splice(index, 1);
    newOrder.splice(targetIndex, 0, moved);

    const updatedPl: Playlist = {
      ...activePlaylist,
      fileIds: newOrder,
    };
    await updatePlaylist(updatedPl);
    await loadDatabase();
    syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: activePlaylist.id } });
  };

  const handleRemoveTrackFromPlaylist = async (fileId: string) => {
    if (!activePlaylist) return;
    await removeFileFromPlaylist(fileId, activePlaylist.id);
    await loadDatabase();
    syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: activePlaylist.id } });
  };

  const handleDeleteMediaFile = async (id: string, name: string) => {
    // Optimistically remove from state immediately so it disappears with 0 delay
    setMediaFiles((prev) => prev.filter((f) => f.id !== id));
    setQueue((prev) => prev.filter((trackId) => trackId !== id));
    if (activeTrackId === id) {
      setActiveTrackIdState(null);
      setActiveTrack(null);
      syncChannel.post({ type: 'PAUSE' });
    }
    try {
      await deleteMediaFile(id);
      setStatusNotice(`Removed "${name}".`);
    } catch (e) {
      console.warn('Error deleting media file:', e);
    }
    await loadDatabase();
  };

  const filteredFiles = useMemo(() => {
    let list = mediaFiles;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = mediaFiles.filter(
        (f) =>
          f.name.toLowerCase().includes(q) ||
          f.mimeType.toLowerCase().includes(q) ||
          (f.relativePath && f.relativePath.toLowerCase().includes(q))
      );
    }
    return [...list].sort((a, b) => {
      if (sortBy === 'playCount') {
        const diff = (b.playCount || 0) - (a.playCount || 0);
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name);
      }
      if (sortBy === 'recent') {
        const diff = (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0);
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name);
      }
      if (sortBy === 'duration') {
        return (b.duration || 0) - (a.duration || 0);
      }
      return a.name.localeCompare(b.name);
    });
  }, [mediaFiles, searchQuery, sortBy]);

  // Derived folder groups from mediaFiles relative paths
  const folderGroups = useMemo(() => {
    const map = new Map<string, { files: MediaFile[]; totalSize: number; totalDuration: number }>();

    for (const file of mediaFiles) {
      let folder = '';
      if (file.relativePath && file.relativePath.includes('/')) {
        const parts = file.relativePath.split('/');
        parts.pop();
        folder = parts.join('/');
      } else if (file.relativePath && file.relativePath.includes('\\')) {
        const parts = file.relativePath.split('\\');
        parts.pop();
        folder = parts.join('/');
      }

      const key = folder || 'Library Root (Uncategorized)';
      const existing = map.get(key) || { files: [], totalSize: 0, totalDuration: 0 };
      existing.files.push(file);
      existing.totalSize += file.size || 0;
      existing.totalDuration += file.duration || 0;
      map.set(key, existing);
    }

    return Array.from(map.entries())
      .map(([folderPath, data]) => ({
        folderPath,
        folderName: folderPath.split('/').pop() || folderPath,
        files: data.files,
        totalSize: data.totalSize,
        totalDuration: data.totalDuration,
      }))
      .sort((a, b) => a.folderPath.localeCompare(b.folderPath));
  }, [mediaFiles]);

  const filteredOverlayFiles = useMemo(() => {
    if (!overlaySearchQuery.trim()) return mediaFiles;
    const q = overlaySearchQuery.toLowerCase().trim();
    return mediaFiles.filter((f) => {
      const matchName = f.name.toLowerCase().includes(q);
      const matchPath = f.relativePath ? f.relativePath.toLowerCase().includes(q) : false;
      const matchType = f.mimeType.toLowerCase().includes(q);
      return matchName || matchPath || matchType;
    });
  }, [mediaFiles, overlaySearchQuery]);

  const filteredOverlayFolders = useMemo(() => {
    if (!overlaySearchQuery.trim()) return folderGroups;
    const q = overlaySearchQuery.toLowerCase().trim();
    return folderGroups.filter((fg) => {
      const matchFolder = fg.folderPath.toLowerCase().includes(q) || fg.folderName.toLowerCase().includes(q);
      const matchFile = fg.files.some((f) => f.name.toLowerCase().includes(q));
      return matchFolder || matchFile;
    });
  }, [folderGroups, overlaySearchQuery]);

  const toggleFolderExpanded = (path: string) => {
    setExpandedFolderPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleSelectAllFiltered = async () => {
    if (!showAddTracksToPlaylist) return;
    const currentPl = playlists.find((p) => p.id === showAddTracksToPlaylist.id) || showAddTracksToPlaylist;
    const idsToAdd = filteredOverlayFiles.map((f) => f.id).filter((id) => !currentPl.fileIds.includes(id));
    if (idsToAdd.length === 0) return;
    await addFilesToPlaylist(idsToAdd, currentPl.id);
    await loadDatabase();
    syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: currentPl.id } });
    setStatusNotice(`Added ${idsToAdd.length} video${idsToAdd.length === 1 ? '' : 's'} to "${currentPl.name}".`);
  };

  const handleDeselectAllFiltered = async () => {
    if (!showAddTracksToPlaylist) return;
    const currentPl = playlists.find((p) => p.id === showAddTracksToPlaylist.id) || showAddTracksToPlaylist;
    const idsToRemove = filteredOverlayFiles.map((f) => f.id).filter((id) => currentPl.fileIds.includes(id));
    if (idsToRemove.length === 0) return;
    await removeFilesFromPlaylist(idsToRemove, currentPl.id);
    await loadDatabase();
    syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: currentPl.id } });
    setStatusNotice(`Removed ${idsToRemove.length} video${idsToRemove.length === 1 ? '' : 's'} from "${currentPl.name}".`);
  };

  const formatTime = (secs: number) => {
    if (!Number.isFinite(secs) || secs < 0) return '00:00';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  return (
    <div
      id="controller-root-layout"
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex flex-col min-h-screen bg-neutral-100 dark:bg-black text-neutral-900 dark:text-neutral-100 pb-36 transition-colors"
    >
      {/* Hidden file & folder inputs for direct, infallible browser gesture support */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '', mozdirectory: '' } as any)}
        className="sr-only fixed -top-96 -left-96 opacity-0"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleFolderInputChange}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,.mp4,.webm,.mkv,.mov,.m4v,.ogv,.avi,.ts,.m2ts,.mts"
        className="sr-only fixed -top-96 -left-96 opacity-0 pointer-events-none"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handleFileInputChange}
      />

      {/* Drag Over Overlay */}
      {isDraggingOver && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center border-4 border-dashed border-sky-400 pointer-events-none animate-in fade-in duration-150">
          <FolderPlus className="w-16 h-16 text-sky-400 mb-3 animate-bounce" />
          <h3 className="text-xl font-bold text-white mb-1">Drop Folder or Video Files Here</h3>
          <p className="text-sm text-neutral-300">Folders and nested video files will be scanned and imported automatically.</p>
        </div>
      )}

      {/* Top Header Navigation */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-neutral-950/90 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800 px-4 md:px-8 py-3 flex items-center justify-between shadow-sm">
        {/* Left: Title, Experience Badge & Version */}
        <div className="flex items-center gap-2">
          <span className="text-base font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Video Player</span>
          <span
            className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 select-none"
            title="Management Window — organize library, playlists, queue, and preview playback"
          >
            Manage
          </span>
          <span
            id="app-version-badge"
            className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 tracking-wide select-none"
            title={`Application Version ${APP_VERSION}`}
          >
            {APP_VERSION}
          </span>
        </div>

        {/* Right: Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-end">
          {/* Import Folder Button */}
          <button
            id="import-folder-btn"
            onClick={handleIngestFolder}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 active:scale-95 transition cursor-pointer shadow-sm"
            title="Import folder of video files"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Import Folder</span>
            <span className="sm:hidden">Folder</span>
          </button>

          {/* Import Files Button */}
          <button
            id="import-files-btn"
            onClick={handleIngestFiles}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 border border-neutral-200 dark:border-neutral-800 text-xs font-semibold text-neutral-800 dark:text-neutral-200 active:scale-95 transition cursor-pointer"
            title="Import individual video files"
          >
            <FilePlus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Import Files</span>
            <span className="sm:hidden">Files</span>
          </button>

          {/* Storage & Cache Management Button */}
          <button
            id="storage-utility-btn"
            onClick={() => {
              loadStorageStats();
              setShowStorageModal(true);
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 border border-neutral-200 dark:border-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-300 active:scale-95 transition cursor-pointer"
            title="Manage Storage and Video Cache"
          >
            <HardDrive className="w-3.5 h-3.5 text-neutral-500" />
            <span className="hidden md:inline">Storage</span>
          </button>

          {/* Reauthorize Access Button (when permission needs elevation) */}
          {needsDirectoryReauth && (
            <button
              id="header-reauthorize-btn"
              onClick={handleReauthorizeFolder}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition cursor-pointer shadow-sm animate-pulse"
              title="Select folder to reconnect disk access to all catalog videos without re-uploading"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Re-link</span>
            </button>
          )}

          {/* Theme Toggle (Right side of header) */}
          <ThemeToggle />

          {/* Phone Remote pairing */}
          <button
            id="phone-remote-btn"
            onClick={() => setShowRemoteModal(true)}
            className="relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-bold transition cursor-pointer active:scale-95 shadow-sm"
            title={
              remoteHostStatus.connectedDevices.length > 0
                ? `Phone remote connected: ${remoteHostStatus.connectedDevices.join(', ')}`
                : 'Control playback from your phone'
            }
          >
            <Smartphone className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Remote</span>
            <RemoteStatusDot status={remoteHostStatus} />
          </button>

          {/* Pop Out to New Tab Link */}
          <a
            id="open-player-window-btn"
            href={getPopoutUrl(
              activeTrackIdRef.current || activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId || (mediaFiles.length > 0 ? mediaFiles[0].id : undefined),
              currentTimeRef.current || currentTime
            )}
            target="_blank"
            rel="opener"
            onMouseEnter={(e) => {
              const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
              const cur = (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0)
                ? videoEl.currentTime
                : (currentTimeRef.current || currentTime || 0);
              const tid = activeTrackIdRef.current || activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId || (mediaFiles.length > 0 ? mediaFiles[0].id : undefined);
              e.currentTarget.href = getPopoutUrl(tid, cur);
            }}
            onMouseDown={(e) => {
              const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
              const cur = (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0)
                ? videoEl.currentTime
                : (currentTimeRef.current || currentTime || 0);
              const tid = activeTrackIdRef.current || activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId || (mediaFiles.length > 0 ? mediaFiles[0].id : undefined);
              e.currentTarget.href = getPopoutUrl(tid, cur);
            }}
            onClick={(e) => {
              e.preventDefault();
              const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
              const targetTime = (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0)
                ? videoEl.currentTime
                : (currentTimeRef.current || currentTime || (window as any).__PWA_ACTIVE_TRACK_TIME__ || 0);
              const targetId = activeTrackIdRef.current || activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId || (mediaFiles.length > 0 ? mediaFiles[0].id : undefined);

              if (onOpenPlayerInNewTab) {
                onOpenPlayerInNewTab(targetId, targetTime);
              } else {
                handleOpenPopoutWindow(targetId);
              }

              setStatusNotice('Opening Player Window (playing in both windows)...');
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-400 text-xs font-semibold transition cursor-pointer shadow-sm active:scale-95"
            title="Open dedicated Video Player in a new browser tab"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open in New Tab</span>
          </a>

          {/* Player Preview toggle */}
          {onToggleSplitMode && (
            <button
              id="split-screen-toggle-btn"
              onClick={onToggleSplitMode}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer ${
                isSplitMode
                  ? 'bg-neutral-900 dark:bg-white text-white dark:text-black border-transparent'
                  : 'bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
              }`}
              title={isSplitMode ? 'Hide Player Preview' : 'Show Player Preview'}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isSplitMode ? 'Hide Preview' : 'Show Preview'}</span>
            </button>
          )}

          <PWAInstallButton />
        </div>
      </header>

      {/* Mobile Remote Switch Banner */}
      <div className="md:hidden bg-gradient-to-r from-amber-500/15 via-orange-500/10 to-amber-500/5 border-b border-amber-500/30 px-3.5 py-2 flex items-center justify-between gap-2.5 z-20">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-black shrink-0 shadow-sm">
            <Smartphone className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate">Phone Remote Control</p>
            <p className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate">Control playback on your TV or computer</p>
          </div>
        </div>
        <button
          id="mobile-banner-open-remote-btn"
          onClick={() => {
            setDeviceRole('remote');
            const u = new URL(window.location.href);
            u.searchParams.set('view', 'remote');
            window.location.href = u.toString();
          }}
          className="shrink-0 px-3 py-1 rounded-lg bg-gradient-to-r from-amber-400 to-orange-500 hover:brightness-110 active:scale-95 text-black font-bold text-xs shadow transition cursor-pointer"
        >
          Open Remote
        </button>
      </div>

      {/* Popout Blocked Fallback Banner */}
      {popoutBlockedUrl && (
        <div
          id="popout-blocked-banner"
          className="bg-amber-500/10 border-b border-amber-500/30 px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3 text-amber-900 dark:text-amber-200 z-30"
        >
          <div className="flex items-center gap-2">
            <span className="font-semibold text-amber-600 dark:text-amber-400">Pop-Out Window Blocked by Browser?</span>
            <span className="text-neutral-700 dark:text-neutral-300">Click below to open the dedicated player directly in a new window or tab.</span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={popoutBlockedUrl}
              target="_blank"
              rel="opener"
              onClick={() => setPopoutBlockedUrl(null)}
              className="px-3 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-black font-semibold transition shadow-sm inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Player Window</span>
            </a>
            <button
              onClick={() => {
                navigator.clipboard?.writeText(popoutBlockedUrl);
                setStatusNotice('Player URL copied to clipboard');
              }}
              className="px-2.5 py-1 rounded-md bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 transition cursor-pointer"
            >
              Copy Link
            </button>
            <button
              onClick={() => setPopoutBlockedUrl(null)}
              className="p-1 text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Ephemeral Notice */}
      {statusNotice && (
        <div
          id="controller-status-toast"
          className="fixed top-16 right-4 z-50 flex items-center gap-2 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 px-3.5 py-2 text-xs font-medium text-neutral-800 dark:text-neutral-200 shadow-xl"
        >
          <Info className="w-4 h-4 text-neutral-500 shrink-0" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 space-y-6">

        {/* Browser Permission Re-Authorization Banner */}
        {needsDirectoryReauth && (
          <section
            id="reauthorize-banner"
            className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 text-xs shadow-sm"
          >
            <div className="flex items-start sm:items-center gap-2.5">
              <Lock className="w-5 h-5 text-amber-500 shrink-0 mt-0.5 sm:mt-0" />
              <div>
                <span className="font-bold text-sm">Media Access Requires Re-authorization:</span>{' '}
                <p className="mt-0.5 text-neutral-700 dark:text-neutral-300">
                  {reauthDirectoryName ? `Folder "${reauthDirectoryName}" needs ` : 'Your media files need '}
                  browser permission renewal. Your catalog and playlists are safe — select your folder or file to restore instant playback without re-importing.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto flex-wrap">
              <button
                id="reauthorize-banner-confirm-btn"
                onClick={handleReauthorizeFolder}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs transition cursor-pointer shadow-md active:scale-95 flex items-center gap-1.5"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Select Folder</span>
              </button>
              <button
                id="reauthorize-banner-files-btn"
                onClick={handleReauthorizeFiles}
                className="px-3.5 py-2 rounded-lg bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 font-semibold text-xs transition cursor-pointer border border-neutral-300 dark:border-neutral-700 flex items-center gap-1.5"
              >
                <Film className="w-3.5 h-3.5" />
                <span>Select File(s)</span>
              </button>
            </div>
          </section>
        )}

        {/* Segmented Navigation Tabs: Catalog, Playlists, Queue */}
        <div className="flex items-center justify-between flex-wrap gap-3 pb-2 border-b border-neutral-200 dark:border-neutral-800">
          <div className="flex items-center gap-1.5 p-1 bg-neutral-200/80 dark:bg-neutral-900 rounded-xl border border-neutral-300/80 dark:border-neutral-800">
            <button
              id="tab-btn-catalog"
              onClick={() => setActiveTab('catalog')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                activeTab === 'catalog'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              <span>Catalog</span>
              <span className="text-[11px] font-sans font-medium tabular-nums opacity-75">({mediaFiles.length})</span>
            </button>

            <button
              id="tab-btn-playlists"
              onClick={() => setActiveTab('playlists')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                activeTab === 'playlists'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <FolderHeart className="w-3.5 h-3.5" />
              <span>Playlists</span>
              <span className="text-[11px] font-sans font-medium tabular-nums opacity-75">({playlists.length})</span>
            </button>

            <button
              id="tab-btn-queue"
              onClick={() => setActiveTab('queue')}
              className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                activeTab === 'queue'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <ListOrdered className="w-3.5 h-3.5" />
              <span>Queue</span>
              <span className="text-[11px] font-sans font-medium tabular-nums opacity-75">({queue.length})</span>
              {playerState === 'playing' && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              )}
            </button>
          </div>

          {/* Quick Tab Header Actions */}
          <div className="flex items-center gap-2">
            {activeTab === 'queue' && (
              <>
                <button
                  id="queue-clear-btn"
                  onClick={handleClearQueue}
                  disabled={queue.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:text-rose-500 dark:hover:text-rose-400 transition cursor-pointer disabled:opacity-40"
                  title="Clear all tracks from queue"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Queue</span>
                </button>
                <button
                  onClick={() => setActiveTab('catalog')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 transition cursor-pointer shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Videos</span>
                </button>
              </>
            )}

            {activeTab === 'playlists' && (
              <button
                id="create-playlist-header-btn"
                onClick={() => setShowCreateModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 transition cursor-pointer shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Playlist</span>
              </button>
            )}

            {activeTab === 'catalog' && (
              <button
                onClick={handleAddAllToQueue}
                disabled={mediaFiles.length === 0}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-300 transition cursor-pointer disabled:opacity-40"
                title="Add all videos to playback queue"
              >
                <ListPlus className="w-3.5 h-3.5" />
                <span>Queue All ({mediaFiles.length})</span>
              </button>
            )}
          </div>
        </div>

        {/* TAB 1: CATALOG VIEW */}
        {activeTab === 'catalog' && (
          <section id="master-catalog-section" className="rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-neutral-800">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                  Media Catalog
                </span>
                <span className="text-xs font-sans font-medium tabular-nums text-neutral-400">
                  ({filteredFiles.length} {filteredFiles.length === 1 ? 'video' : 'videos'})
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Sort selector */}
                <div className="flex items-center gap-1 text-xs">
                  <span className="text-neutral-400 text-[11px] font-medium hidden sm:inline">Sort:</span>
                  <select
                    id="catalog-sort-select"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as any)}
                    className="px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs font-semibold text-neutral-800 dark:text-neutral-200 outline-none cursor-pointer"
                  >
                    <option value="name">Name (A-Z)</option>
                    <option value="playCount">Most Played</option>
                    <option value="recent">Recently Played</option>
                    <option value="duration">Duration</option>
                  </select>
                </div>

                <div className="relative min-w-[200px]">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-neutral-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search catalog..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-900 dark:text-neutral-100 outline-none focus:ring-1 focus:ring-neutral-400"
                  />
                </div>
              </div>
            </div>

            {loading ? (
              <div className="py-16 text-center text-xs text-neutral-400 font-medium">Loading catalog...</div>
            ) : filteredFiles.length === 0 ? (
              <div className="py-16 px-4 text-center border border-dashed border-neutral-300 dark:border-neutral-800 rounded-xl">
                <Film className="w-10 h-10 text-neutral-400 mx-auto mb-3 opacity-60" />
                <p className="text-sm font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  {searchQuery ? 'No matching videos found' : 'Your video catalog is empty'}
                </p>
                <p className="text-xs text-neutral-500 mb-5 max-w-sm mx-auto">
                  Import a local folder, select video files, or drag and drop videos to get started.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    onClick={handleIngestFolder}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 transition cursor-pointer shadow-sm"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>Import Folder</span>
                  </button>
                  <button
                    onClick={handleIngestFiles}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 border border-neutral-200 dark:border-neutral-800 text-xs font-semibold transition cursor-pointer"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                    <span>Import Files</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-[620px] overflow-y-auto pr-1">
                {/* Pending Disk Rename Approval Banner */}
                {pendingDiskRenames.length > 0 && (
                  <div
                    id="pending-disk-renames-banner"
                    className="mb-2.5 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <HardDrive className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span className="text-amber-800 dark:text-amber-200 font-medium">
                        {pendingDiskRenames.length} renamed video{pendingDiskRenames.length === 1 ? '' : 's'} waiting to update on disk
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        id="commit-disk-renames-btn"
                        onClick={() => handleCommitPendingDiskRenames(false)}
                        disabled={committingDiskRenames}
                        className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-bold transition cursor-pointer active:scale-95 disabled:opacity-50"
                        title="Grant folder write permission and rename local files on disk"
                      >
                        {committingDiskRenames ? 'Saving…' : 'Approve & Save to Disk'}
                      </button>
                      <button
                        onClick={() => handleCommitPendingDiskRenames(true)}
                        disabled={committingDiskRenames}
                        className="px-2 py-1 rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 font-semibold transition cursor-pointer disabled:opacity-50"
                        title="Choose the local folder to apply pending renames"
                      >
                        Pick Folder…
                      </button>
                      <button
                        onClick={() => {
                          clearPendingDiskRenames();
                          setPendingDiskRenames([]);
                        }}
                        className="p-1 text-amber-600/70 hover:text-amber-800 dark:hover:text-amber-200 cursor-pointer"
                        title="Dismiss (keep renames in library only)"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {filteredFiles.map((file) => {
                  const isThisActive = activeTrackId === file.id;
                  const inQueue = queue.includes(file.id);
                  const isEditingThis = inlineEditingFileId === file.id;
                  const isPendingDisk = pendingDiskRenames.some((p) => p.fileId === file.id);
                  const { ext } = splitFileName(file.name);
                  const isMenuOpen = openFileMenuId === file.id;

                  return (
                    <div
                      key={file.id}
                      className={`group flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl border transition ${
                        isThisActive
                          ? 'bg-neutral-100/90 dark:bg-neutral-900 border-neutral-300 dark:border-neutral-700 shadow-xs'
                          : 'bg-neutral-50/40 dark:bg-neutral-900/30 border-neutral-200/80 dark:border-neutral-800/80 hover:bg-neutral-100/70 dark:hover:bg-neutral-900/60'
                      }`}
                    >
                      {/* Left: Play button & inline-editable video title + compact metadata */}
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <button
                          onClick={() => handleAddToQueue(file.id, true)}
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition cursor-pointer ${
                            isThisActive
                              ? 'bg-neutral-900 dark:bg-white text-white dark:text-black shadow-xs'
                              : 'bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200'
                          }`}
                          title="Play Now"
                        >
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        </button>

                        <div className="min-w-0 flex-1">
                          {isEditingThis ? (
                            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                              <input
                                type="text"
                                value={inlineEditName}
                                onChange={(e) => setInlineEditName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    commitInlineRename(file);
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    cancelInlineRename();
                                  }
                                }}
                                onBlur={() => commitInlineRename(file)}
                                disabled={inlineSaving}
                                autoFocus
                                className="flex-1 min-w-0 px-2 py-0.5 text-xs sm:text-sm font-semibold rounded-md bg-white dark:bg-neutral-950 border border-amber-500 text-neutral-900 dark:text-white outline-none ring-2 ring-amber-500/20"
                                aria-label="Rename video"
                              />
                              {ext && (
                                <span className="text-[11px] font-mono text-neutral-400 shrink-0 select-none">
                                  {ext}
                                </span>
                              )}
                              <button
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => commitInlineRename(file)}
                                disabled={inlineSaving}
                                className="p-1 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 cursor-pointer"
                                title="Save rename (Enter)"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={cancelInlineRename}
                                className="p-1 rounded-md text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 cursor-pointer"
                                title="Cancel (Esc)"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                onClick={() => startInlineRename(file)}
                                className="text-xs sm:text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate cursor-text rounded px-1 -mx-1 hover:bg-neutral-200/70 dark:hover:bg-neutral-800/80 transition"
                                title="Click to rename inline (updates local file on disk)"
                              >
                                {file.name}
                              </span>
                              <Edit2
                                onClick={() => startInlineRename(file)}
                                className="w-3 h-3 text-neutral-400 opacity-0 group-hover:opacity-70 hover:!opacity-100 shrink-0 cursor-pointer transition-opacity"
                              />
                              {isPendingDisk && (
                                <span
                                  className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30"
                                  title="Renamed in library — click 'Approve & Save to Disk' above to update local file"
                                >
                                  Pending disk
                                </span>
                              )}
                            </div>
                          )}

                          <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-neutral-500 dark:text-neutral-400 font-sans font-medium tabular-nums mt-0.5">
                            {file.duration && file.duration > 0 ? (
                              <>
                                <span className="font-semibold text-neutral-700 dark:text-neutral-300">{formatTime(file.duration)}</span>
                                <span>•</span>
                              </>
                            ) : null}
                            <span>{(file.size / (1024 * 1024)).toFixed(1)} MB</span>
                            {inQueue && (
                              <>
                                <span>•</span>
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Queued</span>
                              </>
                            )}
                            {file.relativePath && file.relativePath !== file.name && (
                              <>
                                <span>•</span>
                                <span className="truncate max-w-[160px] text-neutral-400" title={file.relativePath}>
                                  {file.relativePath}
                                </span>
                              </>
                            )}
                            {(file.playCount || 0) > 0 && (
                              <span
                                id={`play-count-badge-${file.id}`}
                                className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 tabular-nums"
                                title={`${file.playCount} qualifying plays`}
                              >
                                <Play className="w-2 h-2 fill-amber-500 text-amber-500" />
                                <span>{file.playCount}</span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Right: Minimal inline actions + compact overflow menu */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => handleAddToQueue(file.id, false, false)}
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition cursor-pointer"
                          title="Add to Queue"
                        >
                          <ListPlus className="w-4 h-4" />
                        </button>

                        <button
                          onClick={() => setFileToAddToPlaylist(file)}
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition cursor-pointer"
                          title="Add to Playlist"
                        >
                          <FolderHeart className="w-4 h-4" />
                        </button>

                        <div className="relative" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => setOpenFileMenuId(isMenuOpen ? null : file.id)}
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition cursor-pointer"
                            title="More actions"
                            aria-label="More actions"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>

                          {isMenuOpen && (
                            <div className="absolute right-0 top-9 z-40 w-48 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xl p-1 text-xs">
                              <button
                                onClick={() => {
                                  handleAddToQueue(file.id, false, true);
                                  setOpenFileMenuId(null);
                                }}
                                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 text-left cursor-pointer"
                              >
                                <SkipForward className="w-3.5 h-3.5 text-neutral-400" />
                                <span>Play Next</span>
                              </button>
                              <button
                                onClick={() => {
                                  setOpenFileMenuId(null);
                                  const isActiveNow = file.id === (activeTrackIdRef.current || activeTrackId);
                                  const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
                                  const targetTime = isActiveNow
                                    ? ((videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0) ? videoEl.currentTime : (currentTimeRef.current || currentTime || 0))
                                    : 0;
                                  if (onOpenPlayerInNewTab) onOpenPlayerInNewTab(file.id, targetTime);
                                  else handleOpenPopoutWindow(file.id);
                                }}
                                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 text-left cursor-pointer"
                              >
                                <ExternalLink className="w-3.5 h-3.5 text-amber-500" />
                                <span>Open in Player Window</span>
                              </button>
                              <button
                                onClick={() => startInlineRename(file)}
                                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 text-left cursor-pointer"
                              >
                                <Edit2 className="w-3.5 h-3.5 text-neutral-400" />
                                <span>Rename Inline</span>
                              </button>
                              <div className="my-1 border-t border-neutral-200 dark:border-neutral-800" />
                              <button
                                onClick={() => {
                                  setOpenFileMenuId(null);
                                  handleDeleteMediaFile(file.id, file.name);
                                }}
                                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-left cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Remove from Library</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 2: PLAYLISTS VIEW */}
        {activeTab === 'playlists' && (
          <section id="playlists-manager-section" className="space-y-4">
            <input
              ref={playlistImportInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImportPlaylistsAndQueue(f);
                e.currentTarget.value = '';
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 px-3.5 py-2.5">
              <div className="text-xs text-neutral-500">
                Sync playlists &amp; queue across host devices (matches videos by filename/path)
              </div>
              <div className="flex items-center gap-2">
                <button
                  id="export-playlists-btn"
                  onClick={handleExportPlaylistsAndQueue}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-200 transition cursor-pointer"
                  title="Export all playlists and current queue as JSON"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export JSON</span>
                </button>
                <button
                  id="import-playlists-btn"
                  onClick={() => playlistImportInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 transition cursor-pointer"
                  title="Import playlists and queue JSON exported from another device"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import JSON</span>
                </button>
              </div>
            </div>
            {playlists.length === 0 ? (
              <div className="rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-12 text-center">
                <FolderHeart className="w-12 h-12 text-neutral-400 mx-auto mb-3 opacity-60" />
                <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100 mb-1">No Playlists Created Yet</h3>
                <p className="text-xs text-neutral-500 mb-5 max-w-sm mx-auto">
                  Organize your videos into custom playlists. You can re-order tracks inside playlists and queue entire playlists with 1 click.
                </p>
                <button
                  onClick={() => setShowCreateModal(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 transition cursor-pointer shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Your First Playlist</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {playlists.map((pl) => {
                  const isExpanded = expandedPlaylistId === pl.id;
                  const plFiles = pl.fileIds
                    .map((id) => mediaFiles.find((f) => f.id === id))
                    .filter((f): f is MediaFile => Boolean(f));

                  return (
                    <div
                      key={pl.id}
                      className="rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-4 space-y-3 shadow-xs"
                    >
                      {/* Playlist Header */}
                      <div className="flex items-start justify-between gap-2 pb-2 border-b border-neutral-200 dark:border-neutral-800">
                        <div className="min-w-0 flex-1">
                          {editingPlaylistId === pl.id ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={editingPlaylistName}
                                onChange={(e) => setEditingPlaylistName(e.target.value)}
                                className="px-2 py-1 text-xs font-semibold rounded bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 outline-none flex-1"
                                autoFocus
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleRenamePlaylist(pl.id);
                                }}
                              />
                              <button
                                onClick={() => handleRenamePlaylist(pl.id)}
                                className="p-1 text-emerald-600 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded"
                                title="Save"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setEditingPlaylistId(null)}
                                className="p-1 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded"
                                title="Cancel"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <h4 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 truncate" title={pl.name}>
                                {pl.name}
                              </h4>
                              <button
                                onClick={() => {
                                  setEditingPlaylistId(pl.id);
                                  setEditingPlaylistName(pl.name);
                                }}
                                className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 rounded"
                                title="Rename playlist"
                              >
                                <Edit2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                          <p className="text-[11px] font-sans font-medium tabular-nums text-neutral-500 mt-0.5">
                            {pl.fileIds.length} {pl.fileIds.length === 1 ? 'track' : 'tracks'}
                          </p>
                        </div>

                        {/* Top Playlist Actions */}
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => handlePlayPlaylist(pl)}
                            disabled={pl.fileIds.length === 0}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold transition hover:opacity-90 cursor-pointer disabled:opacity-40"
                            title="Play playlist now"
                          >
                            <Play className="w-3 h-3 fill-current ml-0.5" />
                            <span>Play</span>
                          </button>
                          <button
                            onClick={() => handleAddPlaylistToQueue(pl)}
                            disabled={pl.fileIds.length === 0}
                            className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-700 dark:text-neutral-300 transition cursor-pointer disabled:opacity-40"
                            title="Add playlist to queue"
                          >
                            <ListPlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeletePlaylist(pl.id)}
                            className="p-1.5 text-neutral-400 hover:text-rose-500 rounded-md transition cursor-pointer"
                            title="Delete playlist"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Playlist Tracks Area */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-neutral-500 font-medium">
                          <span>Tracks in Playlist</span>
                          <button
                            onClick={() => setExpandedPlaylistId(isExpanded ? null : pl.id)}
                            className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white flex items-center gap-1 cursor-pointer"
                          >
                            <span>{isExpanded ? 'Collapse' : 'Manage Tracks'}</span>
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </div>

                        {plFiles.length === 0 ? (
                          <div className="py-4 text-center text-xs text-neutral-400 bg-neutral-50 dark:bg-neutral-900/50 rounded-lg border border-dashed border-neutral-200 dark:border-neutral-800">
                            Playlist is empty. Add videos below.
                          </div>
                        ) : (
                          <div className={`space-y-1 overflow-y-auto pr-1 ${isExpanded ? 'max-h-64' : 'max-h-36'}`}>
                            {plFiles.map((file, idx) => (
                              <div
                                key={`pl-file-${pl.id}-${file.id}-${idx}`}
                                className="flex items-center justify-between p-2 rounded-lg bg-neutral-50 dark:bg-neutral-900/40 border border-neutral-200/80 dark:border-neutral-800/80 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0 pr-2">
                                  <span className="font-sans font-medium tabular-nums text-neutral-400 w-4 text-right">
                                    {idx + 1}
                                  </span>
                                  <button
                                    onClick={() => {
                                      setActivePlaylistIdState(pl.id);
                                      setActivePlaylistId(pl.id);
                                      setQueue(pl.fileIds);
                                      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: pl.fileIds } });
                                      dispatchLoadTrack(file.id, true);
                                    }}
                                    className="p-1 rounded hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-300 transition cursor-pointer"
                                    title="Play track"
                                  >
                                    <Play className="w-3 h-3 fill-current ml-0.5" />
                                  </button>
                                  <span
                                    onClick={() => {
                                      setActivePlaylistIdState(pl.id);
                                      setActivePlaylistId(pl.id);
                                      setQueue(pl.fileIds);
                                      syncChannel.post({ type: 'QUEUE_UPDATED', payload: { queue: pl.fileIds } });
                                      dispatchLoadTrack(file.id, true);
                                    }}
                                    className="truncate font-medium text-neutral-800 dark:text-neutral-200 cursor-pointer hover:underline"
                                    title={file.name}
                                  >
                                    {file.name}
                                  </span>
                                </div>

                                <div className="flex items-center gap-0.5 shrink-0">
                                  {/* Move to Top of Playlist */}
                                  <button
                                    disabled={idx === 0}
                                    onClick={async () => {
                                      const newOrder = [...pl.fileIds];
                                      const [moved] = newOrder.splice(idx, 1);
                                      newOrder.unshift(moved);
                                      await updatePlaylist({ ...pl, fileIds: newOrder });
                                      await loadDatabase();
                                    }}
                                    className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white disabled:opacity-20 cursor-pointer"
                                    title="Move track to top of playlist"
                                  >
                                    <ChevronsUp className="w-3 h-3" />
                                  </button>

                                  {/* Send to Top of Queue */}
                                  <button
                                    onClick={() => handleMoveToTopOfQueue(file.id)}
                                    className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
                                    title="Send to top of playback queue"
                                  >
                                    <ListPlus className="w-3 h-3" />
                                  </button>

                                  <button
                                    disabled={idx === 0}
                                    onClick={async () => {
                                      const newOrder = [...pl.fileIds];
                                      const [moved] = newOrder.splice(idx, 1);
                                      newOrder.splice(idx - 1, 0, moved);
                                      await updatePlaylist({ ...pl, fileIds: newOrder });
                                      await loadDatabase();
                                    }}
                                    className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white disabled:opacity-20 cursor-pointer"
                                    title="Move track up"
                                  >
                                    <ChevronUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    disabled={idx === pl.fileIds.length - 1}
                                    onClick={async () => {
                                      const newOrder = [...pl.fileIds];
                                      const [moved] = newOrder.splice(idx, 1);
                                      newOrder.splice(idx + 1, 0, moved);
                                      await updatePlaylist({ ...pl, fileIds: newOrder });
                                      await loadDatabase();
                                    }}
                                    className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white disabled:opacity-20 cursor-pointer"
                                    title="Move track down"
                                  >
                                    <ChevronDown className="w-3 h-3" />
                                  </button>
                                  <button
                                    onClick={async () => {
                                      await removeFileFromPlaylist(file.id, pl.id);
                                      await loadDatabase();
                                    }}
                                    className="p-1 text-neutral-400 hover:text-rose-500 cursor-pointer"
                                    title="Remove from playlist"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Add Videos / Add Folder to this playlist buttons */}
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <button
                            id={`add-videos-btn-${pl.id}`}
                            onClick={() => {
                              setShowAddTracksToPlaylist(pl);
                              setOverlayTab('videos');
                              setOverlaySearchQuery('');
                            }}
                            className="flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-300 transition cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add Videos</span>
                          </button>
                          <button
                            id={`add-folder-btn-${pl.id}`}
                            onClick={() => {
                              setShowAddTracksToPlaylist(pl);
                              setOverlayTab('folders');
                              setOverlaySearchQuery('');
                            }}
                            className="flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg border border-dashed border-amber-300 dark:border-amber-700/60 bg-amber-500/5 hover:bg-amber-500/15 dark:hover:bg-amber-500/25 text-xs font-semibold text-amber-900 dark:text-amber-200 transition cursor-pointer"
                          >
                            <FolderPlus className="w-3.5 h-3.5 text-amber-500" />
                            <span>Add Folder</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TAB 3: QUEUE VIEW */}
        {activeTab === 'queue' && (
          <section id="playback-queue-section" className="space-y-4">
            {/* Now Playing Banner (if active track) */}
            {activeTrack && (
              <div className="rounded-xl bg-neutral-900 text-white p-4 shadow-md border border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-neutral-800 border border-neutral-700 flex items-center justify-center shrink-0 text-amber-400">
                    <Film className="w-5 h-5 animate-pulse" />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[11px] font-sans font-semibold uppercase tracking-wider text-amber-400">
                      Now Playing {currentQueueIndex !== -1 ? `• Track ${currentQueueIndex + 1} of ${queue.length}` : ''}
                    </span>
                    <h3 className="text-sm sm:text-base font-bold truncate text-white" title={activeTrack.name}>
                      {activeTrack.name}
                    </h3>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0 self-end sm:self-auto">
                  <span className="text-xs font-sans font-medium tabular-nums text-neutral-400">
                    {formatTime(currentTime)} / {formatTime(duration)}
                  </span>
                  <button
                    onClick={() => {
                      if (playerState === 'playing') dispatchPause();
                      else dispatchPlay();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white text-black font-semibold text-xs flex items-center gap-1.5 transition hover:bg-neutral-200 cursor-pointer"
                  >
                    {playerState === 'playing' ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
                    <span>{playerState === 'playing' ? 'Pause' : 'Play'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Queue List Card */}
            <div className="rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between pb-3 border-b border-neutral-200 dark:border-neutral-800">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">Active Queue</span>
                  <span className="text-xs font-sans font-medium tabular-nums text-neutral-400">
                    ({queueFiles.length} {queueFiles.length === 1 ? 'track' : 'tracks'})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleClearQueue}
                    disabled={queue.length === 0}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:text-rose-500 transition cursor-pointer disabled:opacity-40"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                </div>
              </div>

              {queueFiles.length === 0 ? (
                <div className="py-16 text-center border border-dashed border-neutral-300 dark:border-neutral-800 rounded-xl">
                  <ListOrdered className="w-10 h-10 text-neutral-400 mx-auto mb-3 opacity-60" />
                  <h4 className="text-sm font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Your playback queue is empty
                  </h4>
                  <p className="text-xs text-neutral-500 mb-4 max-w-xs mx-auto">
                    Add videos from the Catalog or Playlists tab to begin a custom continuous playback sequence.
                  </p>
                  <button
                    onClick={() => setActiveTab('catalog')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 transition cursor-pointer shadow-xs"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>Browse Media Catalog</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5 max-h-[580px] overflow-y-auto pr-1">
                  {queueFiles.map((file, idx) => {
                    const isPlayingThis = activeTrackId === file.id;
                    const isDragging = draggedQueueIndex === idx;

                    return (
                      <div
                        key={`queue-item-${file.id}-${idx}`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/plain', String(idx));
                          setDraggedQueueIndex(idx);
                        }}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          const fromIdx = parseInt(e.dataTransfer.getData('text/plain'), 10);
                          if (!isNaN(fromIdx)) {
                            handleReorderQueueDrag(fromIdx, idx);
                          }
                          setDraggedQueueIndex(null);
                        }}
                        onDragEnd={() => setDraggedQueueIndex(null)}
                        className={`flex items-center justify-between p-2.5 rounded-xl border transition ${
                          isDragging
                            ? 'opacity-40 border-dashed border-amber-500'
                            : isPlayingThis
                            ? 'bg-neutral-100 dark:bg-neutral-900 border-neutral-400 dark:border-neutral-600 shadow-xs'
                            : 'bg-neutral-50/50 dark:bg-neutral-900/30 border-neutral-200 dark:border-neutral-800/80 hover:bg-neutral-100/70 dark:hover:bg-neutral-900/70'
                        }`}
                      >
                        {/* Drag Handle & Number & Track Info */}
                        <div className="flex items-center gap-2.5 min-w-0 flex-1 pr-2">
                          <button
                            className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 cursor-grab active:cursor-grabbing shrink-0"
                            title="Drag to re-order"
                          >
                            <GripVertical className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => {
                              setActivePlaylistIdState(null);
                              setActivePlaylistId(null);
                              dispatchLoadTrack(file.id, true);
                            }}
                            className={`w-7 h-7 rounded flex items-center justify-center shrink-0 transition cursor-pointer ${
                              isPlayingThis
                                ? 'bg-neutral-900 dark:bg-white text-white dark:text-black'
                                : 'bg-neutral-200 dark:bg-neutral-800 hover:bg-neutral-300 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-300'
                            }`}
                            title="Play this track"
                          >
                            <Play className="w-3 h-3 fill-current ml-0.5" />
                          </button>

                          <div className="min-w-0 flex-1">
                            <p
                              onClick={() => {
                                setActivePlaylistIdState(null);
                                setActivePlaylistId(null);
                                dispatchLoadTrack(file.id, true);
                              }}
                              className="text-xs sm:text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate cursor-pointer hover:underline"
                              title={file.name}
                            >
                              {file.name}
                            </p>
                            <div className="flex items-center gap-2 text-[11px] font-sans font-medium tabular-nums text-neutral-400">
                              {file.duration && file.duration > 0 ? (
                                <>
                                  <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                                    {formatTime(file.duration)}
                                  </span>
                                  <span>•</span>
                                </>
                              ) : null}
                              <span>{(file.size / (1024 * 1024)).toFixed(1)} MB</span>
                              {isPlayingThis && (
                                <>
                                  <span>•</span>
                                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold uppercase text-[10px]">
                                    {playerState}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Re-order & Remove Controls */}
                        <div className="flex items-center gap-1 shrink-0">
                          {/* Move to Top of Queue */}
                          <button
                            disabled={idx === 0}
                            onClick={() => handleMoveQueueItemToTop(idx)}
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800 disabled:opacity-20 disabled:pointer-events-none transition cursor-pointer"
                            title="Move to Top of Queue"
                            aria-label="Move to Top of Queue"
                          >
                            <ChevronsUp className="w-3.5 h-3.5" />
                          </button>

                          {/* Move Up */}
                          <button
                            disabled={idx === 0}
                            onClick={() => handleMoveQueueItem(idx, 'up')}
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800 disabled:opacity-20 cursor-pointer"
                            title="Move Up in Queue"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>

                          {/* Move Down */}
                          <button
                            disabled={idx === queueFiles.length - 1}
                            onClick={() => handleMoveQueueItem(idx, 'down')}
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200 dark:hover:bg-neutral-800 disabled:opacity-20 cursor-pointer"
                            title="Move Down in Queue"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>

                          {/* Remove from Queue */}
                          <button
                            onClick={() => handleRemoveFromQueue(idx)}
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition cursor-pointer ml-1"
                            title="Remove from Queue"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      {/* REMOTE CONTROL BAR (With Loop & Transport Controls) */}
      <footer
        id="remote-control-bar"
        className="fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-black/95 backdrop-blur-xl border-t border-neutral-200 dark:border-neutral-800 px-4 md:px-8 py-3 shadow-2xl"
      >
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-3">
          {/* Active Track */}
          <div className="flex items-center gap-3 min-w-0 w-full md:w-1/3">
            <div className="w-9 h-9 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center justify-center shrink-0">
              <Film className="w-4 h-4 text-neutral-500" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs sm:text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 truncate" title={activeTrack ? activeTrack.name : 'No Track'}>
                {activeTrack ? activeTrack.name : 'No Track'}
              </p>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-sans font-medium tracking-wider uppercase text-neutral-500 dark:text-neutral-400">
                  {playerState}
                </span>
                {activeTrack && (
                  <span
                    id="active-track-play-count-pill"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 tabular-nums"
                    title={`Watched ${activeTrack.playCount || 0} time${activeTrack.playCount === 1 ? '' : 's'} (120s watch time threshold)`}
                  >
                    <Play className="w-2.5 h-2.5 fill-amber-500 text-amber-500" />
                    <span>{(activeTrack.playCount || 0)} {(activeTrack.playCount === 1 ? 'play' : 'plays')}</span>
                  </span>
                )}
              </div>
            </div>

            {/* Quick Actions for Active Playing Video */}
            {activeTrack && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  id="active-track-add-to-playlist-btn"
                  onClick={() => setFileToAddToPlaylist(activeTrack)}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-amber-500/10 hover:border-amber-500/40 text-neutral-600 dark:text-neutral-400 hover:text-amber-600 dark:hover:text-amber-400 transition cursor-pointer"
                  title="Add active playing video to playlist(s)..."
                >
                  <FolderHeart className="w-3.5 h-3.5" />
                </button>
                <button
                  id="active-track-rename-btn"
                  onClick={() => setFileToRename(activeTrack)}
                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer"
                  title="Rename active video..."
                >
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Transport Controls & Continuous Progress Bar */}
          <div className="flex-1 w-full max-w-xl flex flex-col items-center gap-1.5">
            <div className="flex items-center gap-2 sm:gap-3">
              <button
                id="ctrl-prev-btn"
                onClick={handlePlayPrev}
                className="p-1.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer"
                title="Previous Track"
              >
                <SkipBack className="w-4 h-4 fill-current" />
              </button>

              <button
                id="ctrl-rewind-1m-btn"
                onClick={() => handleSkip(-60)}
                className="p-1.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer flex items-center gap-0.5 text-[10px] font-bold"
                title="Back 1 Minute (-60s)"
              >
                <Rewind className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">1m</span>
              </button>

              <button
                id="ctrl-back-10s-btn"
                onClick={() => handleSkip(-10)}
                className="p-1.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer relative flex items-center justify-center"
                title="Back 10 Seconds (-10s)"
              >
                <RotateCcw className="w-4 h-4" />
                <span className="absolute text-[7px] font-bold pt-0.5">10</span>
              </button>

              <button
                id="ctrl-play-pause-btn"
                onClick={() => {
                  if (playerState === 'playing') {
                    dispatchPause();
                  } else {
                    dispatchPlay();
                  }
                }}
                className="w-9 h-9 rounded-full bg-neutral-900 dark:bg-white text-white dark:text-black flex items-center justify-center shadow transition active:scale-95 cursor-pointer"
                title={playerState === 'playing' ? 'Pause' : 'Play'}
              >
                {playerState === 'playing' ? (
                  <Pause className="w-4 h-4 fill-current" />
                ) : (
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                )}
              </button>

              <button
                id="ctrl-fwd-10s-btn"
                onClick={() => handleSkip(10)}
                className="p-1.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer relative flex items-center justify-center"
                title="Forward 10 Seconds (+10s)"
              >
                <RotateCw className="w-4 h-4" />
                <span className="absolute text-[7px] font-bold pt-0.5">10</span>
              </button>

              <button
                id="ctrl-forward-1m-btn"
                onClick={() => handleSkip(60)}
                className="p-1.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer flex items-center gap-0.5 text-[10px] font-bold"
                title="Forward 1 Minute (+60s)"
              >
                <span className="hidden sm:inline">1m</span>
                <FastForward className="w-3.5 h-3.5 fill-current" />
              </button>

              <button
                id="ctrl-next-btn"
                onClick={handlePlayNext}
                className="p-1.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer"
                title="Next Track"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </button>

              {/* Loop Option Button */}
              <button
                id="ctrl-loop-btn"
                onClick={() => handleToggleLoop()}
                className={`p-1.5 rounded-lg border transition cursor-pointer ${
                  isLooping
                    ? 'bg-neutral-900 dark:bg-white text-white dark:text-black border-transparent shadow-xs'
                    : 'border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                }`}
                title={isLooping ? 'Disable Loop' : 'Enable Loop'}
              >
                <Repeat className="w-4 h-4" />
              </button>

              {/* Picture-in-Picture Control Button */}
              <button
                id="ctrl-pip-btn"
                onClick={dispatchTogglePiP}
                className={`p-1.5 rounded-lg border transition cursor-pointer ${
                  isPiPActive
                    ? 'bg-neutral-900 dark:bg-white text-white dark:text-black border-transparent'
                    : 'border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                }`}
                title={isPiPActive ? 'Exit Picture-in-Picture' : 'Enter Picture-in-Picture'}
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>

              {/* Pop-Out Player Button */}
              {/* Open in New Tab Button */}
              <a
                id="ctrl-popout-bottom-btn"
                href={getPopoutUrl(
                  activeTrackIdRef.current || activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId || (mediaFiles.length > 0 ? mediaFiles[0].id : undefined),
                  currentTimeRef.current || currentTime
                )}
                target="_blank"
                rel="opener"
                onMouseEnter={(e) => {
                  const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
                  const cur = (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0)
                    ? videoEl.currentTime
                    : (currentTimeRef.current || currentTime || 0);
                  const tid = activeTrackIdRef.current || activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId || (mediaFiles.length > 0 ? mediaFiles[0].id : undefined);
                  e.currentTarget.href = getPopoutUrl(tid, cur);
                }}
                onMouseDown={(e) => {
                  const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
                  const cur = (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0)
                    ? videoEl.currentTime
                    : (currentTimeRef.current || currentTime || 0);
                  const tid = activeTrackIdRef.current || activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId || (mediaFiles.length > 0 ? mediaFiles[0].id : undefined);
                  e.currentTarget.href = getPopoutUrl(tid, cur);
                }}
                onClick={(e) => {
                  e.preventDefault();
                  const videoEl = typeof document !== 'undefined' ? (document.getElementById('pwa-main-video-element') as HTMLVideoElement | null) : null;
                  const targetTime = (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime > 0)
                    ? videoEl.currentTime
                    : (currentTimeRef.current || currentTime || (window as any).__PWA_ACTIVE_TRACK_TIME__ || 0);
                  const targetId = activeTrackIdRef.current || activeTrackId || (window as any).__PWA_ACTIVE_TRACK_ID__ || getActivePlaybackState().trackId || (mediaFiles.length > 0 ? mediaFiles[0].id : undefined);

                  if (onOpenPlayerInNewTab) {
                    onOpenPlayerInNewTab(targetId, targetTime);
                  } else {
                    handleOpenPopoutWindow(targetId);
                  }

                  setStatusNotice('Opening Player Window (playing in both windows)...');
                }}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-amber-500 hover:border-amber-500/50 dark:hover:text-amber-400 transition cursor-pointer inline-flex items-center justify-center"
                title="Open video player in a new browser tab"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>

            {/* Scrubber */}
            <div className="w-full flex items-center gap-2.5">
              <span className="text-xs font-sans font-medium tabular-nums text-neutral-500 dark:text-neutral-400 w-11 text-right select-none">
                {formatTime(isScrubbing ? scrubTime : currentTime)}
              </span>
              <input
                id="ctrl-seek-scrubber"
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
                  const val = parseFloat(e.target.value);
                  setScrubTime(val);
                  setCurrentTime(val);
                  dispatchSeek(val);
                }}
                onPointerUp={() => {
                  isScrubbingRef.current = false;
                  setIsScrubbing(false);
                }}
                className="flex-1 h-1 accent-neutral-900 dark:accent-white bg-neutral-200 dark:bg-neutral-800 rounded-lg cursor-pointer"
              />
              <span className="text-xs font-sans font-medium tabular-nums text-neutral-500 dark:text-neutral-400 w-11 select-none">
                {formatTime(duration)}
              </span>
            </div>
          </div>

          {/* Volume & Autoplay */}
          <div className="flex items-center justify-end gap-3 sm:gap-4 w-full md:w-1/4">
            {/* Autoplay Toggle */}
            <label className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-neutral-600 dark:text-neutral-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoPlayNext}
                onChange={(e) => {
                  setAutoPlayNext(e.target.checked);
                  setAutoPlaySetting(e.target.checked);
                }}
                className="accent-neutral-900 dark:accent-white rounded cursor-pointer"
              />
              <span className="hidden sm:inline">Autoplay</span>
            </label>

            {/* Volume Control */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => dispatchVolume(volume, !isMuted)}
                className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer"
                title={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-rose-500" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                id="ctrl-volume-slider"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={(e) => dispatchVolume(parseFloat(e.target.value), false)}
                className="w-16 h-1 accent-neutral-900 dark:accent-white bg-neutral-200 dark:bg-neutral-800 rounded-lg cursor-pointer"
              />
              <span className="text-[11px] font-sans font-medium tabular-nums text-neutral-400 select-none w-7 text-right">
                {isMuted ? '0%' : `${Math.round(volume * 100)}%`}
              </span>
            </div>
          </div>
        </div>
      </footer>

      {/* ADD FILE TO PLAYLIST MODAL */}
      {fileToAddToPlaylist && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div
            id="add-to-playlist-modal"
            className="w-full max-w-sm rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-5 shadow-2xl text-neutral-900 dark:text-neutral-100 space-y-4 animate-in fade-in duration-150"
          >
            <div className="flex items-start justify-between">
              <div className="min-w-0 pr-2">
                <h3 className="text-sm font-bold flex items-center gap-1.5 text-neutral-900 dark:text-neutral-100">
                  <FolderHeart className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Add to Playlist</span>
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 truncate max-w-[240px] mt-0.5" title={fileToAddToPlaylist.name}>
                  {fileToAddToPlaylist.name}
                </p>
              </div>
              <button
                onClick={() => setFileToAddToPlaylist(null)}
                className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* List of existing playlists */}
            <div className="space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">Playlists</span>
              {playlists.length === 0 ? (
                <div className="py-4 text-center text-xs text-neutral-400 bg-neutral-50 dark:bg-neutral-900/50 rounded-lg border border-dashed border-neutral-200 dark:border-neutral-800">
                  No playlists created yet. Create one below to add this track!
                </div>
              ) : (
                <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
                  {playlists.map((pl) => {
                    const isIncluded = pl.fileIds.includes(fileToAddToPlaylist.id);
                    return (
                      <div
                        key={`add-pl-${pl.id}`}
                        onClick={() => toggleTrackInPlaylist(fileToAddToPlaylist.id, pl.id)}
                        className={`flex items-center justify-between p-2.5 rounded-lg border cursor-pointer text-xs transition active:scale-95 ${
                          isIncluded
                            ? 'bg-amber-500/10 dark:bg-amber-500/20 border-amber-500/50 text-amber-900 dark:text-amber-200 font-medium'
                            : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-700 dark:text-neutral-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 pr-2">
                          {isIncluded ? (
                            <CheckSquare className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-neutral-400 shrink-0" />
                          )}
                          <span className="truncate">{pl.name}</span>
                        </div>
                        <span className="text-[10px] font-sans font-medium tabular-nums text-neutral-400 shrink-0">
                          {pl.fileIds.length} {pl.fileIds.length === 1 ? 'track' : 'tracks'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quick create and add inline form */}
            <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
              <span className="text-[11px] font-semibold text-neutral-500">Create new playlist:</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  placeholder="New playlist name..."
                  value={newPlaylistName}
                  onChange={(e) => setNewPlaylistName(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === 'Enter' && newPlaylistName.trim()) {
                      const pl = await createPlaylist(newPlaylistName.trim());
                      await addFileToPlaylist(fileToAddToPlaylist.id, pl.id);
                      setNewPlaylistName('');
                      await loadDatabase();
                      setStatusNotice(`Created playlist "${pl.name}" with this video!`);
                      syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: pl.id } });
                    }
                  }}
                  className="flex-1 px-2.5 py-1.5 text-xs rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 outline-none text-neutral-900 dark:text-neutral-100"
                />
                <button
                  onClick={async () => {
                    if (!newPlaylistName.trim()) return;
                    const pl = await createPlaylist(newPlaylistName.trim());
                    await addFileToPlaylist(fileToAddToPlaylist.id, pl.id);
                    setNewPlaylistName('');
                    await loadDatabase();
                    setStatusNotice(`Created playlist "${pl.name}" with this video!`);
                    syncChannel.post({ type: 'PLAYLIST_MODIFIED', payload: { playlistId: pl.id } });
                  }}
                  className="px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 transition cursor-pointer shrink-0"
                >
                  Create & Add
                </button>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                onClick={() => setFileToAddToPlaylist(null)}
                className="px-4 py-1.5 rounded-lg bg-neutral-900 dark:bg-white hover:opacity-90 text-white dark:text-black text-xs font-semibold transition cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD TRACKS & FOLDERS TO PLAYLIST MODAL (from playlist card) */}
      {showAddTracksToPlaylist && (() => {
        const currentPl =
          playlists.find((p) => p.id === showAddTracksToPlaylist.id) || showAddTracksToPlaylist;
        const totalPlDuration = mediaFiles
          .filter((f) => currentPl.fileIds.includes(f.id))
          .reduce((sum, f) => sum + (f.duration || 0), 0);
        const totalPlSize = mediaFiles
          .filter((f) => currentPl.fileIds.includes(f.id))
          .reduce((sum, f) => sum + (f.size || 0), 0);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-3 sm:p-6 animate-in fade-in duration-150">
            <div
              id="add-tracks-to-playlist-modal"
              className="w-full max-w-4xl h-[90vh] max-h-[820px] rounded-2xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-5 sm:p-6 shadow-2xl text-neutral-900 dark:text-neutral-100 flex flex-col gap-4 animate-in zoom-in-95 duration-150 overflow-hidden"
            >
              {/* Top Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-neutral-800 shrink-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-base sm:text-lg font-bold flex items-center gap-2 text-neutral-900 dark:text-neutral-100">
                      <FolderHeart className="w-5 h-5 text-amber-500 shrink-0" />
                      <span>Add Videos & Folders</span>
                    </h3>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-900 dark:text-amber-300 border border-amber-500/30 truncate max-w-[200px] sm:max-w-[300px]">
                      {currentPl.name}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 mt-1">
                    Search videos, check off individual files, or batch add entire folders to this playlist with one click.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => {
                      setShowAddTracksToPlaylist(null);
                      setOverlaySearchQuery('');
                    }}
                    className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer"
                    title="Close overlay"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Controls Toolbar: Search & Tab Switcher & Quick Actions */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 shrink-0">
                {/* Search Option */}
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 absolute left-3 top-2.5 text-neutral-400" />
                  <input
                    type="text"
                    value={overlaySearchQuery}
                    onChange={(e) => setOverlaySearchQuery(e.target.value)}
                    placeholder="Search videos by title, folder, or format..."
                    className="w-full pl-9 pr-8 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs sm:text-sm text-neutral-900 dark:text-neutral-100 outline-none focus:ring-2 focus:ring-amber-500/40 transition placeholder:text-neutral-400"
                  />
                  {overlaySearchQuery && (
                    <button
                      onClick={() => setOverlaySearchQuery('')}
                      className="absolute right-2.5 top-2.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 transition"
                      title="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* View Mode Switcher: Videos vs Folders */}
                <div className="flex items-center gap-1.5 bg-neutral-100 dark:bg-neutral-900 p-1 rounded-xl border border-neutral-200 dark:border-neutral-800 shrink-0 self-start sm:self-auto">
                  <button
                    onClick={() => setOverlayTab('videos')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      overlayTab === 'videos'
                        ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 shadow-xs'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100'
                    }`}
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>Videos ({filteredOverlayFiles.length})</span>
                  </button>
                  <button
                    onClick={() => setOverlayTab('folders')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      overlayTab === 'folders'
                        ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 shadow-xs'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100'
                    }`}
                  >
                    <Folder className="w-3.5 h-3.5" />
                    <span>Folders ({filteredOverlayFolders.length})</span>
                  </button>
                </div>

                {/* Direct Folder Import Button from Disk */}
                <button
                  onClick={() => handleImportFolderDirectlyToPlaylist(currentPl.id)}
                  className="flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 dark:text-amber-200 border border-amber-500/30 text-xs font-semibold transition cursor-pointer shrink-0"
                  title="Import a folder from disk and add all videos to this playlist"
                >
                  <FolderPlus className="w-4 h-4 text-amber-500" />
                  <span>Import Folder to Playlist</span>
                </button>
              </div>

              {/* Sub-bar: Bulk selection status & action helpers */}
              <div className="flex items-center justify-between text-xs text-neutral-500 shrink-0 px-1">
                <div>
                  {overlayTab === 'videos' ? (
                    <span>
                      Showing {filteredOverlayFiles.length} of {mediaFiles.length} videos
                      {overlaySearchQuery && ` matching "${overlaySearchQuery}"`}
                    </span>
                  ) : (
                    <span>
                      Showing {filteredOverlayFolders.length} of {folderGroups.length} folders
                      {overlaySearchQuery && ` matching "${overlaySearchQuery}"`}
                    </span>
                  )}
                </div>

                {overlayTab === 'videos' && filteredOverlayFiles.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleSelectAllFiltered}
                      className="text-amber-600 dark:text-amber-400 hover:underline font-semibold cursor-pointer"
                    >
                      Select All Filtered
                    </button>
                    <span>•</span>
                    <button
                      onClick={handleDeselectAllFiltered}
                      className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 cursor-pointer"
                    >
                      Deselect All
                    </button>
                  </div>
                )}
              </div>

              {/* Content Area - Scrollable */}
              <div className="flex-1 overflow-y-auto min-h-0 pr-1 space-y-2">
                {/* VIDEOS TAB */}
                {overlayTab === 'videos' && (
                  <>
                    {mediaFiles.length === 0 ? (
                      <div className="py-16 text-center text-xs text-neutral-400 space-y-3">
                        <Film className="w-10 h-10 mx-auto text-neutral-300 dark:text-neutral-700" />
                        <p>No videos in your library yet.</p>
                        <button
                          onClick={() => handleImportFolderDirectlyToPlaylist(currentPl.id)}
                          className="px-4 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black font-semibold text-xs cursor-pointer inline-flex items-center gap-2"
                        >
                          <FolderPlus className="w-4 h-4" />
                          <span>Import a folder from your computer</span>
                        </button>
                      </div>
                    ) : filteredOverlayFiles.length === 0 ? (
                      <div className="py-12 text-center text-xs text-neutral-400">
                        No videos matching "{overlaySearchQuery}".
                      </div>
                    ) : (
                      filteredOverlayFiles.map((file) => {
                        const isIncluded = currentPl.fileIds.includes(file.id);
                        return (
                          <div
                            key={`overlay-file-${file.id}`}
                            onClick={() => toggleTrackInPlaylist(file.id, currentPl.id)}
                            className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer text-xs transition select-none ${
                              isIncluded
                                ? 'bg-amber-500/10 dark:bg-amber-500/20 border-amber-500/50 text-neutral-900 dark:text-neutral-100 font-medium'
                                : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900/60 text-neutral-700 dark:text-neutral-300'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0 pr-2">
                              {isIncluded ? (
                                <CheckSquare className="w-4 h-4 text-amber-500 shrink-0" />
                              ) : (
                                <Square className="w-4 h-4 text-neutral-400 shrink-0" />
                              )}
                              <div className="min-w-0">
                                <span className="font-semibold truncate block" title={file.name}>
                                  {file.name}
                                </span>
                                {file.relativePath && file.relativePath.includes('/') && (
                                  <span className="text-[11px] text-neutral-400 truncate flex items-center gap-1 mt-0.5">
                                    <Folder className="w-3 h-3 inline shrink-0" />
                                    <span className="truncate">
                                      {file.relativePath.slice(0, file.relativePath.lastIndexOf('/'))}
                                    </span>
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 text-[11px] font-sans font-medium tabular-nums text-neutral-400 shrink-0">
                              {file.duration ? (
                                <span>{formatTime(file.duration)}</span>
                              ) : null}
                              <span>•</span>
                              <span>{(file.size / (1024 * 1024)).toFixed(1)} MB</span>
                              <span className="uppercase px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] text-neutral-500">
                                {file.mimeType.replace('video/', '')}
                              </span>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </>
                )}

                {/* FOLDERS TAB */}
                {overlayTab === 'folders' && (
                  <>
                    {folderGroups.length === 0 ? (
                      <div className="py-16 text-center text-xs text-neutral-400 space-y-3">
                        <Folder className="w-10 h-10 mx-auto text-neutral-300 dark:text-neutral-700" />
                        <p>No folders discovered in your library yet.</p>
                        <button
                          onClick={() => handleImportFolderDirectlyToPlaylist(currentPl.id)}
                          className="px-4 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black font-semibold text-xs cursor-pointer inline-flex items-center gap-2"
                        >
                          <FolderPlus className="w-4 h-4" />
                          <span>Import a folder from your computer</span>
                        </button>
                      </div>
                    ) : filteredOverlayFolders.length === 0 ? (
                      <div className="py-12 text-center text-xs text-neutral-400">
                        No folders matching "{overlaySearchQuery}".
                      </div>
                    ) : (
                      filteredOverlayFolders.map((fg) => {
                        const includedCount = fg.files.filter((f) => currentPl.fileIds.includes(f.id)).length;
                        const isAll = includedCount === fg.files.length && fg.files.length > 0;
                        const isPartial = includedCount > 0 && !isAll;
                        const isExpanded = expandedFolderPaths.has(fg.folderPath);

                        return (
                          <div
                            key={`overlay-folder-${fg.folderPath}`}
                            className={`rounded-xl border transition overflow-hidden ${
                              isAll
                                ? 'bg-amber-500/10 dark:bg-amber-500/20 border-amber-500/50'
                                : isPartial
                                ? 'bg-amber-500/5 dark:bg-amber-500/10 border-amber-500/30'
                                : 'bg-neutral-50/50 dark:bg-neutral-900/30 border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700'
                            }`}
                          >
                            {/* Folder Card Header */}
                            <div className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <button
                                  onClick={() => toggleFolderInPlaylist(fg, currentPl.id)}
                                  className="shrink-0 transition cursor-pointer"
                                  title={isAll ? 'Remove all videos in folder' : 'Add all videos in folder'}
                                >
                                  {isAll ? (
                                    <CheckSquare className="w-5 h-5 text-amber-500" />
                                  ) : isPartial ? (
                                    <MinusSquare className="w-5 h-5 text-amber-500" />
                                  ) : (
                                    <Square className="w-5 h-5 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200" />
                                  )}
                                </button>

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                                    <span className="font-bold text-sm text-neutral-900 dark:text-neutral-100 truncate" title={fg.folderPath}>
                                      {fg.folderName}
                                    </span>
                                    {fg.folderPath !== fg.folderName && (
                                      <span className="text-[11px] text-neutral-400 truncate max-w-[200px]" title={fg.folderPath}>
                                        ({fg.folderPath})
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400 font-sans font-medium tabular-nums mt-0.5">
                                    <span>{fg.files.length} {fg.files.length === 1 ? 'video' : 'videos'}</span>
                                    <span>•</span>
                                    {fg.totalDuration > 0 && (
                                      <>
                                        <span>{formatTime(fg.totalDuration)}</span>
                                        <span>•</span>
                                      </>
                                    )}
                                    <span>{(fg.totalSize / (1024 * 1024)).toFixed(1)} MB</span>
                                    <span>•</span>
                                    <span className={`font-semibold ${
                                      isAll
                                        ? 'text-amber-700 dark:text-amber-300'
                                        : isPartial
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-neutral-400'
                                    }`}>
                                      {isAll ? 'All in playlist' : isPartial ? `${includedCount}/${fg.files.length} in playlist` : '0 in playlist'}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {/* Folder Actions */}
                              <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                                <button
                                  onClick={() => toggleFolderInPlaylist(fg, currentPl.id)}
                                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                                    isAll
                                      ? 'bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-rose-500 hover:text-white'
                                      : 'bg-neutral-900 dark:bg-white text-white dark:text-black hover:opacity-90'
                                  }`}
                                >
                                  {isAll ? 'Remove Folder' : 'Add Folder to Playlist'}
                                </button>
                                <button
                                  onClick={() => toggleFolderExpanded(fg.folderPath)}
                                  className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer"
                                  title={isExpanded ? 'Collapse folder contents' : 'Expand folder contents'}
                                >
                                  {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                </button>
                              </div>
                            </div>

                            {/* Expanded List of Videos in this Folder */}
                            {isExpanded && (
                              <div className="p-3 pt-0 border-t border-neutral-200/70 dark:border-neutral-800/70 space-y-1 bg-white/50 dark:bg-neutral-950/50">
                                <div className="text-[11px] font-semibold text-neutral-400 py-1.5">
                                  Videos in "{fg.folderName}":
                                </div>
                                {fg.files.map((file) => {
                                  const isFileIn = currentPl.fileIds.includes(file.id);
                                  return (
                                    <div
                                      key={`folder-file-${fg.folderPath}-${file.id}`}
                                      onClick={() => toggleTrackInPlaylist(file.id, currentPl.id)}
                                      className={`flex items-center justify-between p-2 rounded-lg border cursor-pointer text-xs transition ${
                                        isFileIn
                                          ? 'bg-amber-500/10 dark:bg-amber-500/20 border-amber-500/40 text-neutral-900 dark:text-neutral-100 font-medium'
                                          : 'border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-neutral-700 dark:text-neutral-300'
                                      }`}
                                    >
                                      <div className="flex items-center gap-2 min-w-0 pr-2">
                                        {isFileIn ? (
                                          <CheckSquare className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                        ) : (
                                          <Square className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                                        )}
                                        <span className="truncate" title={file.name}>
                                          {file.name}
                                        </span>
                                      </div>
                                      <span className="text-[10px] font-sans font-medium tabular-nums text-neutral-400 shrink-0">
                                        {file.duration ? formatTime(file.duration) : `${(file.size / (1024 * 1024)).toFixed(1)} MB`}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </>
                )}
              </div>

              {/* Bottom Footer */}
              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
                <div className="text-xs text-neutral-500 font-sans font-medium tabular-nums">
                  Playlist "{currentPl.name}":{' '}
                  <span className="font-bold text-neutral-900 dark:text-neutral-100">
                    {currentPl.fileIds.length} {currentPl.fileIds.length === 1 ? 'track' : 'tracks'}
                  </span>
                  {totalPlDuration > 0 && ` • ${formatTime(totalPlDuration)}`}
                  {totalPlSize > 0 && ` • ${(totalPlSize / (1024 * 1024)).toFixed(1)} MB`}
                </div>

                <button
                  onClick={() => {
                    setShowAddTracksToPlaylist(null);
                    setOverlaySearchQuery('');
                  }}
                  className="w-full sm:w-auto px-5 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold hover:opacity-90 transition cursor-pointer shadow-sm"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* CREATE PLAYLIST MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-xs rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-5 shadow-2xl space-y-3">
            <h3 className="text-sm font-bold">New Playlist</h3>
            <input
              type="text"
              autoFocus
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              placeholder="Playlist name..."
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreatePlaylist();
              }}
              className="w-full px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-xs outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowCreateModal(false)}
                className="px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-xs text-neutral-600 dark:text-neutral-400"
              >
                Cancel
              </button>
              <button
                onClick={handleCreatePlaylist}
                className="px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STORAGE & COMPATIBILITY RESET MODAL */}
      {showStorageModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 p-5 shadow-2xl text-neutral-900 dark:text-neutral-100 space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-neutral-700 dark:text-neutral-300" />
                <h3 className="text-sm font-bold">Storage & Cache Utility</h3>
              </div>
              <button
                onClick={() => setShowStorageModal(false)}
                className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Storage Usage Info */}
            <div className="p-3 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-xs space-y-1.5">
              <div className="flex justify-between font-medium">
                <span className="text-neutral-500">IndexedDB Storage:</span>
                <span className="font-sans font-medium text-neutral-900 dark:text-neutral-100">
                  {storageStats ? `${storageStats.usedMB} MB / ${storageStats.quotaMB} MB quota` : 'Calculating...'}
                </span>
              </div>
              <div className="flex justify-between font-medium">
                <span className="text-neutral-500">Track Catalog Size:</span>
                <span className="font-sans font-medium text-neutral-900 dark:text-neutral-100">
                  {mediaFiles.length} files ({playlists.length} playlists)
                </span>
              </div>
            </div>

            {/* Compatibility Explanation */}
            <div className="p-3 rounded-lg bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 space-y-2">
              <p className="font-semibold text-neutral-800 dark:text-neutral-200">
                Backwards Compatibility & Expired Handles
              </p>
              <p>
                Browsers do not retain persistent native disk permissions across fresh browser reboots or sandbox context switches. If you have videos from an earlier version or session that show playback errors or fail to play, you have two recovery options:
              </p>
            </div>

            {/* Action Buttons */}
            <div className="space-y-2 pt-1">
              <button
                onClick={() => handleClearVideoCache(true)}
                className="w-full flex items-center justify-between p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-900 dark:text-amber-200 text-xs font-semibold transition cursor-pointer"
              >
                <div className="text-left">
                  <p className="font-bold">Clear Video Cache (Preserve Playlists)</p>
                  <p className="text-[11px] font-normal text-amber-800/80 dark:text-amber-300/80">
                    Purges stale video handles while keeping your custom playlist names & folders intact.
                  </p>
                </div>
                <RotateCcw className="w-4 h-4 shrink-0 ml-2 text-amber-600 dark:text-amber-400" />
              </button>

              <button
                onClick={() => handleClearVideoCache(false)}
                className="w-full flex items-center justify-between p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-900 dark:text-rose-200 text-xs font-semibold transition cursor-pointer"
              >
                <div className="text-left">
                  <p className="font-bold">Clear All Videos & Playlists</p>
                  <p className="text-[11px] font-normal text-rose-800/80 dark:text-rose-300/80">
                    Removes all media handles and deletes existing playlists.
                  </p>
                </div>
                <Trash2 className="w-4 h-4 shrink-0 ml-2 text-rose-600 dark:text-rose-400" />
              </button>

              <button
                onClick={handleFullSystemReset}
                className="w-full flex items-center justify-between p-2.5 rounded-lg border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200 transition cursor-pointer"
              >
                <span>Full System Reset (Wipe DB & Storage)</span>
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex justify-end pt-2 border-t border-neutral-200 dark:border-neutral-800">
              <button
                onClick={() => setShowStorageModal(false)}
                className="px-4 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-black text-xs font-semibold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showRemoteModal && (
        <RemotePairingModal status={remoteHostStatus} onClose={() => setShowRemoteModal(false)} />
      )}

      {fileToRename && (
        <RenameModal
          file={fileToRename}
          onClose={() => setFileToRename(null)}
          onSuccess={(res) => {
            setStatusNotice(res.message);
            loadDatabase();
          }}
        />
      )}

      <OfflineIndicator />
    </div>
  );
};
