/**
 * Spotify Connect Player Modal (Primary Controller Window)
 *
 * Controls Spotify playback on external Spotify Connect speakers via the Spotify Web API.
 * Never decodes Spotify audio inside the browser, so video casting remains completely isolated.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Settings,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  Volume2,
  VolumeX,
  Speaker,
  Laptop,
  Smartphone,
  Tv,
  RefreshCw,
  Copy,
  Check,
  Search,
  ListMusic,
  Disc3,
  User,
  Plus,
  LogOut,
  ExternalLink,
  Loader2,
  AlertCircle,
  Music2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  getSpotifyClientId,
  setSpotifyClientId,
  getSpotifyRedirectUri,
  isSpotifyConnected,
  startSpotifyLogin,
  logoutSpotify,
  getSpotifyDevices,
  getSpotifyPlaybackState,
  transferSpotifyPlayback,
  spotifyPlay,
  spotifyPause,
  spotifyNext,
  spotifyPrevious,
  spotifySeek,
  spotifySetVolume,
  spotifySetShuffle,
  spotifySetRepeat,
  spotifyAddToQueue,
  getSpotifyPlaylists,
  getSpotifyPlaylistTracks,
  getSpotifySavedAlbums,
  getSpotifyAlbumTracks,
  getSpotifyFollowedArtists,
  getSpotifyArtistAlbums,
  getSpotifyArtistTopTracks,
  searchSpotify,
  getSavedTargetDeviceId,
  saveTargetDeviceId,
  type SpotifyDevice,
  type SpotifyPlaybackState,
  type SpotifyPlaylist,
  type SpotifyAlbum,
  type SpotifyArtist,
  type SpotifySimpleTrack,
  type SpotifyTrack,
  type SpotifySearchResults,
  SpotifyApiError,
} from '../lib/spotify';

interface Props {
  onClose: () => void;
  initialError?: string | null;
  onStatusChange?: (status: { connected: boolean; isPlaying: boolean; deviceName?: string }) => void;
}

type BrowseTab = 'albums' | 'artists' | 'playlists' | 'search';

type DetailView =
  | { kind: 'album'; album: SpotifyAlbum }
  | { kind: 'artist'; artist: SpotifyArtist }
  | { kind: 'playlist'; playlist: SpotifyPlaylist };

function formatMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function DeviceIcon({ type, className }: { type: string; className?: string }) {
  const t = (type || '').toLowerCase();
  if (t.includes('computer')) return <Laptop className={className} />;
  if (t.includes('smartphone') || t.includes('tablet')) return <Smartphone className={className} />;
  if (t.includes('tv')) return <Tv className={className} />;
  return <Speaker className={className} />;
}

export const SpotifyPanel: React.FC<Props> = ({ onClose, initialError, onStatusChange }) => {
  const [connected, setConnected] = useState<boolean>(() => isSpotifyConnected());
  const [showSettings, setShowSettings] = useState<boolean>(() => !isSpotifyConnected());
  const [clientIdInput, setClientIdInput] = useState<string>(() => getSpotifyClientId());
  const [copiedRedirect, setCopiedRedirect] = useState(false);

  const [devices, setDevices] = useState<SpotifyDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(() => getSavedTargetDeviceId());
  const [playback, setPlayback] = useState<SpotifyPlaybackState | null>(null);
  const [playbackFetchedAt, setPlaybackFetchedAt] = useState<number>(Date.now());

  const [browseTab, setBrowseTab] = useState<BrowseTab>('albums');
  const [libraryFilter, setLibraryFilter] = useState('');
  const [albums, setAlbums] = useState<SpotifyAlbum[]>([]);
  const [artists, setArtists] = useState<SpotifyArtist[]>([]);
  const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>([]);
  const [loadedTabs, setLoadedTabs] = useState<{ albums: boolean; artists: boolean; playlists: boolean }>({
    albums: false,
    artists: false,
    playlists: false,
  });
  const [artistsScopeMissing, setArtistsScopeMissing] = useState(false);

  // Drill-down state (clicking an Album, Artist, or Playlist)
  const [detailStack, setDetailStack] = useState<DetailView[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailAlbumTracks, setDetailAlbumTracks] = useState<SpotifySimpleTrack[]>([]);
  const [detailPlaylistTracks, setDetailPlaylistTracks] = useState<SpotifyTrack[]>([]);
  const [detailArtistTopTracks, setDetailArtistTopTracks] = useState<SpotifyTrack[]>([]);
  const [detailArtistAlbums, setDetailArtistAlbums] = useState<SpotifyAlbum[]>([]);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SpotifySearchResults>({
    tracks: [],
    albums: [],
    artists: [],
    playlists: [],
  });
  const [isSearching, setIsSearching] = useState(false);

  const [loadingDevices, setLoadingDevices] = useState(false);
  const [loadingBrowse, setLoadingBrowse] = useState(false);
  const [error, setError] = useState<string | null>(initialError || null);
  const [notice, setNotice] = useState<string | null>(null);

  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const [localVolume, setLocalVolume] = useState<number | null>(null);
  const [, setTick] = useState(0);

  const volumeTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const redirectUri = getSpotifyRedirectUri();
  const activeDetail = detailStack.length > 0 ? detailStack[detailStack.length - 1] : null;

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2200);
  }, []);

  const handleError = useCallback((err: unknown) => {
    if (err instanceof SpotifyApiError) {
      if (err.status === 401) {
        setConnected(false);
        setShowSettings(true);
      }
      setError(err.message);
    } else if (err instanceof Error) {
      setError(err.message);
    } else {
      setError('Spotify request failed.');
    }
  }, []);

  const refreshState = useCallback(
    async (withDevices = false) => {
      if (!isSpotifyConnected()) {
        setConnected(false);
        return;
      }
      try {
        if (withDevices) setLoadingDevices(true);
        const [pb, devs] = await Promise.all([
          getSpotifyPlaybackState(),
          withDevices ? getSpotifyDevices() : Promise.resolve(null),
        ]);
        setPlayback(pb);
        setPlaybackFetchedAt(Date.now());
        if (devs) {
          setDevices(devs);
          const active = devs.find((d) => d.is_active && d.id);
          if (active?.id) {
            setSelectedDeviceId(active.id);
            saveTargetDeviceId(active.id);
          } else if (devs.length > 0 && (!selectedDeviceId || !devs.some((d) => d.id === selectedDeviceId))) {
            const firstId = devs.find((d) => d.id)?.id || null;
            setSelectedDeviceId(firstId);
            saveTargetDeviceId(firstId);
          }
        } else if (pb?.device?.id) {
          setSelectedDeviceId(pb.device.id);
          saveTargetDeviceId(pb.device.id);
        }
        onStatusChange?.({
          connected: true,
          isPlaying: !!pb?.is_playing,
          deviceName: pb?.device?.name,
        });
      } catch (err) {
        handleError(err);
      } finally {
        if (withDevices) setLoadingDevices(false);
      }
    },
    [handleError, onStatusChange, selectedDeviceId]
  );

  // Escape to close (or step back if inside detail view)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (detailStack.length > 0) {
          setDetailStack((prev) => prev.slice(0, -1));
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, detailStack.length]);

  // Initial load + polling while connected and modal open
  useEffect(() => {
    if (!connected) return;
    refreshState(true);
    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshState(false);
      }
    }, 3500);
    return () => window.clearInterval(pollId);
  }, [connected, refreshState]);

  // Smooth timeline interpolation while playing
  useEffect(() => {
    if (!playback?.is_playing) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 500);
    return () => window.clearInterval(id);
  }, [playback?.is_playing]);

  // Load Albums / Artists / Playlists on tab activation
  useEffect(() => {
    if (!connected || showSettings || browseTab === 'search') return;
    let cancelled = false;
    if (browseTab === 'albums' && !loadedTabs.albums) {
      setLoadingBrowse(true);
      getSpotifySavedAlbums(50)
        .then((items) => {
          if (cancelled) return;
          setAlbums(items);
          setLoadedTabs((prev) => ({ ...prev, albums: true }));
        })
        .catch((err) => !cancelled && handleError(err))
        .finally(() => !cancelled && setLoadingBrowse(false));
    } else if (browseTab === 'artists' && !loadedTabs.artists) {
      setLoadingBrowse(true);
      setArtistsScopeMissing(false);
      getSpotifyFollowedArtists(50)
        .then((items) => {
          if (cancelled) return;
          setArtists(items);
          setLoadedTabs((prev) => ({ ...prev, artists: true }));
        })
        .catch((err) => {
          if (cancelled) return;
          if (err instanceof SpotifyApiError && err.status === 403) {
            setArtistsScopeMissing(true);
          } else {
            handleError(err);
          }
        })
        .finally(() => !cancelled && setLoadingBrowse(false));
    } else if (browseTab === 'playlists' && !loadedTabs.playlists) {
      setLoadingBrowse(true);
      getSpotifyPlaylists(50)
        .then((items) => {
          if (cancelled) return;
          setPlaylists(items);
          setLoadedTabs((prev) => ({ ...prev, playlists: true }));
        })
        .catch((err) => !cancelled && handleError(err))
        .finally(() => !cancelled && setLoadingBrowse(false));
    }
    return () => {
      cancelled = true;
    };
  }, [connected, showSettings, browseTab, loadedTabs, handleError]);

  // Load drill-down detail when activeDetail changes
  useEffect(() => {
    if (!connected || !activeDetail) return;
    let cancelled = false;
    setDetailLoading(true);
    if (activeDetail.kind === 'album') {
      setDetailAlbumTracks([]);
      getSpotifyAlbumTracks(activeDetail.album.id, 50)
        .then((tracks) => !cancelled && setDetailAlbumTracks(tracks))
        .catch((err) => !cancelled && handleError(err))
        .finally(() => !cancelled && setDetailLoading(false));
    } else if (activeDetail.kind === 'playlist') {
      setDetailPlaylistTracks([]);
      getSpotifyPlaylistTracks(activeDetail.playlist.id, 50)
        .then((tracks) => !cancelled && setDetailPlaylistTracks(tracks))
        .catch((err) => !cancelled && handleError(err))
        .finally(() => !cancelled && setDetailLoading(false));
    } else if (activeDetail.kind === 'artist') {
      setDetailArtistTopTracks([]);
      setDetailArtistAlbums([]);
      Promise.all([
        getSpotifyArtistTopTracks(activeDetail.artist.id).catch(() => []),
        getSpotifyArtistAlbums(activeDetail.artist.id, 20).catch(() => []),
      ])
        .then(([topTracks, artistAlbums]) => {
          if (cancelled) return;
          setDetailArtistTopTracks(topTracks);
          setDetailArtistAlbums(artistAlbums);
        })
        .finally(() => !cancelled && setDetailLoading(false));
    }
    return () => {
      cancelled = true;
    };
  }, [connected, activeDetail, handleError]);

  // Debounced multi-type search
  useEffect(() => {
    if (!connected || browseTab !== 'search') return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults({ tracks: [], albums: [], artists: [], playlists: [] });
      setIsSearching(false);
      return;
    }
    let cancelled = false;
    setIsSearching(true);
    const timer = window.setTimeout(() => {
      searchSpotify(q, 8)
        .then((res) => !cancelled && setSearchResults(res))
        .catch((err) => !cancelled && handleError(err))
        .finally(() => !cancelled && setIsSearching(false));
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [connected, browseTab, searchQuery, handleError]);

  // Drop optimistic volume once server catches up
  useEffect(() => {
    if (
      localVolume !== null &&
      playback?.device?.volume_percent !== null &&
      playback?.device?.volume_percent !== undefined &&
      Math.abs(playback.device.volume_percent - localVolume) <= 2
    ) {
      setLocalVolume(null);
    }
  }, [playback?.device?.volume_percent, localVolume]);

  const activeDeviceId =
    selectedDeviceId || playback?.device?.id || devices.find((d) => d.is_active)?.id || devices[0]?.id || null;

  const activeDevice =
    devices.find((d) => d.id && d.id === activeDeviceId) || playback?.device || null;

  const filteredAlbums = useMemo(() => {
    const q = libraryFilter.trim().toLowerCase();
    if (!q) return albums;
    return albums.filter(
      (a) => a.name.toLowerCase().includes(q) || a.artists.some((ar) => ar.name.toLowerCase().includes(q))
    );
  }, [albums, libraryFilter]);

  const filteredArtists = useMemo(() => {
    const q = libraryFilter.trim().toLowerCase();
    if (!q) return artists;
    return artists.filter((a) => a.name.toLowerCase().includes(q));
  }, [artists, libraryFilter]);

  const filteredPlaylists = useMemo(() => {
    const q = libraryFilter.trim().toLowerCase();
    if (!q) return playlists;
    return playlists.filter(
      (p) => p.name.toLowerCase().includes(q) || (p.owner?.display_name || '').toLowerCase().includes(q)
    );
  }, [playlists, libraryFilter]);

  const runAction = async (fn: () => Promise<void>, feedback?: string) => {
    setError(null);
    try {
      await fn();
      if (feedback) flashNotice(feedback);
      window.setTimeout(() => refreshState(false), 350);
    } catch (err) {
      handleError(err);
    }
  };

  const handleSelectDevice = async (device: SpotifyDevice) => {
    if (!device.id) return;
    setSelectedDeviceId(device.id);
    saveTargetDeviceId(device.id);
    await runAction(
      () => transferSpotifyPlayback(device.id!, playback?.is_playing ?? true),
      `Switched to ${device.name}`
    );
    window.setTimeout(() => refreshState(true), 600);
  };

  const handleTogglePlay = () => {
    if (playback?.is_playing) {
      runAction(() => spotifyPause(activeDeviceId));
    } else {
      runAction(() => spotifyPlay({ deviceId: activeDeviceId }));
    }
  };

  const handleVolumeChange = (val: number) => {
    setLocalVolume(val);
    if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current);
    volumeTimerRef.current = window.setTimeout(() => {
      spotifySetVolume(val, activeDeviceId).catch(handleError);
    }, 120);
  };

  const handleCycleRepeat = () => {
    const cur = playback?.repeat_state || 'off';
    const next = cur === 'off' ? 'context' : cur === 'context' ? 'track' : 'off';
    runAction(() => spotifySetRepeat(next, activeDeviceId), `Repeat: ${next}`);
  };

  const handleConnectClick = async () => {
    setError(null);
    const trimmed = clientIdInput.trim();
    if (!trimmed) {
      setError('Paste your Spotify Client ID first.');
      return;
    }
    try {
      setSpotifyClientId(trimmed);
      await startSpotifyLogin(trimmed);
    } catch (err) {
      handleError(err);
    }
  };

  const handleDisconnect = () => {
    logoutSpotify();
    setConnected(false);
    setPlayback(null);
    setDevices([]);
    setAlbums([]);
    setArtists([]);
    setPlaylists([]);
    setLoadedTabs({ albums: false, artists: false, playlists: false });
    setDetailStack([]);
    setShowSettings(true);
    onStatusChange?.({ connected: false, isPlaying: false });
  };

  const copyRedirectUri = () => {
    navigator.clipboard?.writeText(redirectUri).then(() => {
      setCopiedRedirect(true);
      setTimeout(() => setCopiedRedirect(false), 1800);
    });
  };

  const openDetail = (view: DetailView) => {
    setDetailStack((prev) => [...prev, view]);
  };

  const currentTrack = playback?.item || null;
  const durationMs = currentTrack?.duration_ms || 0;
  const baseProgressMs = playback?.progress_ms || 0;
  const liveProgressMs = playback?.is_playing
    ? Math.min(durationMs || Infinity, baseProgressMs + (Date.now() - playbackFetchedAt))
    : baseProgressMs;
  const shownProgressMs = scrubMs ?? liveProgressMs;
  const volumePercent = localVolume ?? activeDevice?.volume_percent ?? 50;
  const volumeSupported = activeDevice?.supports_volume !== false && !activeDevice?.is_restricted;

  const hasAnySearchResults =
    searchResults.tracks.length > 0 ||
    searchResults.albums.length > 0 ||
    searchResults.artists.length > 0 ||
    searchResults.playlists.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="spotify-panel-title"
    >
      <div
        className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 shadow-2xl text-neutral-900 dark:text-neutral-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-neutral-200 dark:border-neutral-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-[#1DB954] text-black shrink-0">
              <Music2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 id="spotify-panel-title" className="text-sm font-bold leading-tight">
                Spotify Connect
              </h3>
              <p className="text-[11px] text-neutral-500 truncate">
                {connected
                  ? activeDevice
                    ? `Speaker: ${activeDevice.name}`
                    : 'Connected — pick a speaker'
                  : 'Play on speakers while casting video'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {connected && (
              <button
                id="spotify-settings-toggle-btn"
                onClick={() => setShowSettings((v) => !v)}
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  showSettings
                    ? 'bg-neutral-200 dark:bg-neutral-800 text-neutral-900 dark:text-white'
                    : 'text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900'
                }`}
                title="Spotify Settings"
                aria-label="Spotify Settings"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
            <button
              id="spotify-panel-close-btn"
              onClick={onClose}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Error / Notice Banner */}
        {error && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-start gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} className="text-rose-400 hover:text-rose-200 cursor-pointer" aria-label="Dismiss error">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {notice && (
          <div className="mx-5 mt-3 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-medium shrink-0">
            {notice}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {showSettings || !connected ? (
            /* ---------- Settings / Setup View ---------- */
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 space-y-1.5">
                <p className="font-semibold text-neutral-900 dark:text-neutral-200">Quick Setup (Spotify Premium required)</p>
                <ol className="list-decimal list-inside space-y-1">
                  <li>
                    Open{' '}
                    <a
                      href="https://developer.spotify.com/dashboard"
                      target="_blank"
                      rel="noreferrer"
                      className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5 font-medium"
                    >
                      Spotify Developer Dashboard <ExternalLink className="w-3 h-3" />
                    </a>{' '}
                    and create an app (select <strong>Web API</strong>).
                  </li>
                  <li>Add the Redirect URI below to your Spotify app settings.</li>
                  <li>Copy your <strong>Client ID</strong> and paste it here.</li>
                </ol>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="spotify-client-id-input" className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Spotify Client ID
                </label>
                <input
                  id="spotify-client-id-input"
                  type="text"
                  value={clientIdInput}
                  onChange={(e) => {
                    setClientIdInput(e.target.value);
                    setSpotifyClientId(e.target.value);
                  }}
                  placeholder="Paste your 32-character Client ID…"
                  className="w-full px-3 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-sm font-mono outline-none focus:border-emerald-500 transition"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Redirect URI (add this in Spotify Dashboard)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={redirectUri}
                    className="flex-1 px-3 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-neutral-600 dark:text-neutral-400 outline-none"
                  />
                  <button
                    id="spotify-copy-redirect-btn"
                    onClick={copyRedirectUri}
                    className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shrink-0"
                  >
                    {copiedRedirect ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedRedirect ? 'Copied' : 'Copy'}
                  </button>
                </div>
                {typeof window !== 'undefined' && window.location.hostname === 'localhost' && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    Tip: Spotify requires <code className="font-mono">http://127.0.0.1:3000/</code> or <code className="font-mono">https://</code> for Redirect URIs (not <code className="font-mono">localhost</code>).
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  id="spotify-connect-btn"
                  onClick={handleConnectClick}
                  className="flex-1 py-2.5 rounded-xl bg-[#1DB954] hover:brightness-105 text-black text-sm font-bold transition cursor-pointer active:scale-[0.98]"
                >
                  {connected ? 'Reconnect Spotify' : 'Connect Spotify'}
                </button>
                {connected && (
                  <button
                    id="spotify-disconnect-btn"
                    onClick={handleDisconnect}
                    className="px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:bg-rose-500/10 hover:text-rose-500 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Disconnect
                  </button>
                )}
              </div>

              <p className="text-[11px] text-neutral-400 leading-relaxed">
                Audio plays directly on your Spotify Connect speaker — never through this browser tab — so your Chromecast video session stays untouched.
              </p>
            </div>
          ) : (
            /* ---------- Connected Spotify Connect View ---------- */
            <>
              {/* Spotify Connect Speaker Picker */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] uppercase tracking-wider font-bold text-neutral-500">
                    Connect Speaker
                  </span>
                  <button
                    id="spotify-refresh-devices-btn"
                    onClick={() => refreshState(true)}
                    disabled={loadingDevices}
                    className="flex items-center gap-1 text-[11px] font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingDevices ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                {devices.length === 0 ? (
                  <div className="p-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
                    No active Spotify Connect speakers found. Open Spotify on your speaker or phone once to wake it, then tap <strong>Refresh</strong>.
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {devices.map((dev) => {
                      const isSelected = !!dev.id && dev.id === activeDeviceId;
                      return (
                        <button
                          key={dev.id || dev.name}
                          onClick={() => handleSelectDevice(dev)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                            isSelected
                              ? 'bg-[#1DB954]/15 border-[#1DB954]/50 text-emerald-700 dark:text-[#1DB954]'
                              : 'bg-neutral-100 dark:bg-neutral-900 border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600'
                          }`}
                        >
                          <DeviceIcon type={dev.type} className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate max-w-[160px]">{dev.name}</span>
                          {dev.is_active && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#1DB954] shrink-0" title="Active" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Now Playing & Transport */}
              <div className="p-4 rounded-2xl bg-neutral-100 dark:bg-neutral-900/90 border border-neutral-200 dark:border-neutral-800 space-y-3">
                <div className="flex items-center gap-3.5">
                  {currentTrack?.album?.images?.[0]?.url ? (
                    <img
                      src={currentTrack.album.images[0].url}
                      alt={currentTrack.album.name}
                      className="w-14 h-14 rounded-xl object-cover shrink-0 shadow-md"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                      <Music2 className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold truncate">
                      {currentTrack ? currentTrack.name : 'Nothing playing on Spotify'}
                    </p>
                    <p className="text-xs text-neutral-500 truncate mt-0.5">
                      {currentTrack
                        ? currentTrack.artists.map((a) => a.name).join(', ')
                        : 'Pick a speaker and browse your library below'}
                    </p>
                  </div>
                </div>

                {/* Seek Bar */}
                <div className="space-y-1">
                  <input
                    id="spotify-seek-slider"
                    type="range"
                    min={0}
                    max={Math.max(durationMs, 1)}
                    step={1000}
                    value={Math.min(shownProgressMs, Math.max(durationMs, 1))}
                    disabled={!durationMs}
                    onChange={(e) => setScrubMs(Number(e.target.value))}
                    onPointerUp={() => {
                      if (scrubMs !== null) {
                        const target = scrubMs;
                        setScrubMs(null);
                        runAction(() => spotifySeek(target, activeDeviceId));
                      }
                    }}
                    onKeyUp={() => {
                      if (scrubMs !== null) {
                        const target = scrubMs;
                        setScrubMs(null);
                        runAction(() => spotifySeek(target, activeDeviceId));
                      }
                    }}
                    className="w-full h-1.5 accent-[#1DB954] cursor-pointer disabled:opacity-40"
                    aria-label="Seek Spotify track"
                  />
                  <div className="flex justify-between text-[11px] text-neutral-500 tabular-nums">
                    <span>{formatMs(shownProgressMs)}</span>
                    <span>{formatMs(durationMs)}</span>
                  </div>
                </div>

                {/* Transport Buttons */}
                <div className="flex items-center justify-between px-2">
                  <button
                    id="spotify-shuffle-btn"
                    onClick={() => runAction(() => spotifySetShuffle(!playback?.shuffle_state, activeDeviceId))}
                    className={`p-2 rounded-full transition cursor-pointer ${
                      playback?.shuffle_state
                        ? 'text-[#1DB954] bg-[#1DB954]/10'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                    title="Shuffle"
                    aria-label="Toggle shuffle"
                  >
                    <Shuffle className="w-4 h-4" />
                  </button>

                  <button
                    id="spotify-prev-btn"
                    onClick={() => runAction(() => spotifyPrevious(activeDeviceId))}
                    className="p-2 rounded-full text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-800 transition cursor-pointer"
                    title="Previous"
                    aria-label="Previous track"
                  >
                    <SkipBack className="w-5 h-5" fill="currentColor" />
                  </button>

                  <button
                    id="spotify-play-pause-btn"
                    onClick={handleTogglePlay}
                    className="w-11 h-11 rounded-full bg-[#1DB954] hover:brightness-105 text-black flex items-center justify-center shadow-md transition active:scale-95 cursor-pointer"
                    title={playback?.is_playing ? 'Pause' : 'Play'}
                    aria-label={playback?.is_playing ? 'Pause' : 'Play'}
                  >
                    {playback?.is_playing ? (
                      <Pause className="w-5 h-5" fill="currentColor" />
                    ) : (
                      <Play className="w-5 h-5 translate-x-0.5" fill="currentColor" />
                    )}
                  </button>

                  <button
                    id="spotify-next-btn"
                    onClick={() => runAction(() => spotifyNext(activeDeviceId))}
                    className="p-2 rounded-full text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-800 transition cursor-pointer"
                    title="Next"
                    aria-label="Next track"
                  >
                    <SkipForward className="w-5 h-5" fill="currentColor" />
                  </button>

                  <button
                    id="spotify-repeat-btn"
                    onClick={handleCycleRepeat}
                    className={`p-2 rounded-full transition cursor-pointer ${
                      playback?.repeat_state && playback.repeat_state !== 'off'
                        ? 'text-[#1DB954] bg-[#1DB954]/10'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                    title={`Repeat: ${playback?.repeat_state || 'off'}`}
                    aria-label="Cycle repeat mode"
                  >
                    {playback?.repeat_state === 'track' ? <Repeat1 className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
                  </button>
                </div>

                {/* Speaker Volume */}
                <div className="flex items-center gap-2.5 pt-0.5">
                  <button
                    onClick={() => volumeSupported && handleVolumeChange(volumePercent > 0 ? 0 : 50)}
                    disabled={!volumeSupported}
                    className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white disabled:opacity-40 cursor-pointer"
                    aria-label={volumePercent === 0 ? 'Unmute speaker' : 'Mute speaker'}
                  >
                    {volumePercent === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  <input
                    id="spotify-volume-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={volumePercent}
                    disabled={!volumeSupported}
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    className="flex-1 h-1.5 accent-[#1DB954] cursor-pointer disabled:opacity-40"
                    aria-label="Speaker volume"
                  />
                  <span className="text-[11px] text-neutral-500 tabular-nums w-8 text-right">
                    {volumeSupported ? `${volumePercent}%` : '—'}
                  </span>
                </div>
              </div>

              {/* Browse Tabs: Albums | Artists | Playlists | Search */}
              <div className="space-y-3">
                <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                  {(
                    [
                      { id: 'albums', label: 'Albums', icon: Disc3 },
                      { id: 'artists', label: 'Artists', icon: User },
                      { id: 'playlists', label: 'Playlists', icon: ListMusic },
                      { id: 'search', label: 'Search', icon: Search },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      id={`spotify-tab-${id}`}
                      onClick={() => {
                        setBrowseTab(id);
                        setDetailStack([]);
                        setLibraryFilter('');
                      }}
                      className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        browseTab === id
                          ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                          : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {/* Drill-down Detail Header OR Filter/Search Input */}
                {activeDetail ? (
                  <div className="flex items-center justify-between gap-2 px-1">
                    <button
                      onClick={() => setDetailStack((prev) => prev.slice(0, -1))}
                      className="flex items-center gap-1 text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition cursor-pointer min-w-0"
                    >
                      <ChevronLeft className="w-4 h-4 shrink-0" />
                      <span className="truncate">
                        {activeDetail.kind === 'album'
                          ? activeDetail.album.name
                          : activeDetail.kind === 'artist'
                          ? activeDetail.artist.name
                          : activeDetail.playlist.name}
                      </span>
                    </button>
                    <button
                      onClick={() => {
                        const uri =
                          activeDetail.kind === 'album'
                            ? activeDetail.album.uri
                            : activeDetail.kind === 'artist'
                            ? activeDetail.artist.uri
                            : activeDetail.playlist.uri;
                        const label =
                          activeDetail.kind === 'album'
                            ? activeDetail.album.name
                            : activeDetail.kind === 'artist'
                            ? activeDetail.artist.name
                            : activeDetail.playlist.name;
                        runAction(() => spotifyPlay({ deviceId: activeDeviceId, contextUri: uri }), `Playing "${label}"`);
                      }}
                      className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1DB954] hover:brightness-105 text-black text-[11px] font-bold transition cursor-pointer"
                    >
                      <Play className="w-3 h-3" fill="currentColor" />
                      Play all
                    </button>
                  </div>
                ) : browseTab === 'search' ? (
                  <div className="relative">
                    <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="spotify-search-input"
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search songs, albums, artists, or playlists…"
                      className="w-full pl-9 pr-3 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:border-[#1DB954]"
                    />
                  </div>
                ) : (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={libraryFilter}
                      onChange={(e) => setLibraryFilter(e.target.value)}
                      placeholder={`Filter saved ${browseTab}…`}
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs outline-none focus:border-[#1DB954]"
                    />
                  </div>
                )}

                {/* Browse Content Area */}
                <div className="max-h-72 overflow-y-auto space-y-1 pr-0.5">
                  {activeDetail ? (
                    detailLoading ? (
                      <div className="py-10 flex justify-center text-neutral-400">
                        <Loader2 className="w-5 h-5 animate-spin" />
                      </div>
                    ) : activeDetail.kind === 'album' ? (
                      detailAlbumTracks.length === 0 ? (
                        <p className="text-center text-xs text-neutral-500 py-6">No tracks found in this album.</p>
                      ) : (
                        detailAlbumTracks.map((t, idx) => (
                          <div
                            key={t.id}
                            onClick={() =>
                              runAction(
                                () =>
                                  spotifyPlay({
                                    deviceId: activeDeviceId,
                                    contextUri: activeDetail.album.uri,
                                    offsetUri: t.uri,
                                  }),
                                `Playing "${t.name}"`
                              )
                            }
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                runAction(
                                  () =>
                                    spotifyPlay({
                                      deviceId: activeDeviceId,
                                      contextUri: activeDetail.album.uri,
                                      offsetUri: t.uri,
                                    }),
                                  `Playing "${t.name}"`
                                );
                              }
                            }}
                            className="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer group"
                          >
                            <span className="w-5 text-center text-[11px] text-neutral-400 tabular-nums shrink-0">
                              {t.track_number || idx + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold truncate">{t.name}</p>
                              <p className="text-[11px] text-neutral-500 truncate">
                                {t.artists.map((a) => a.name).join(', ')} · {formatMs(t.duration_ms)}
                              </p>
                            </div>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                runAction(() => spotifyAddToQueue(t.uri, activeDeviceId), `Queued "${t.name}"`);
                              }}
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-[#1DB954] hover:bg-neutral-200 dark:hover:bg-neutral-800 transition cursor-pointer shrink-0"
                              title="Add to Spotify queue"
                              aria-label="Add to Spotify queue"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))
                      )
                    ) : activeDetail.kind === 'playlist' ? (
                      detailPlaylistTracks.length === 0 ? (
                        <p className="text-center text-xs text-neutral-500 py-6">This playlist is empty.</p>
                      ) : (
                        detailPlaylistTracks.map((t, idx) => (
                          <div
                            key={`${t.id}-${idx}`}
                            onClick={() =>
                              runAction(
                                () =>
                                  spotifyPlay({
                                    deviceId: activeDeviceId,
                                    contextUri: activeDetail.playlist.uri,
                                    offsetUri: t.uri,
                                  }),
                                `Playing "${t.name}"`
                              )
                            }
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                runAction(
                                  () =>
                                    spotifyPlay({
                                      deviceId: activeDeviceId,
                                      contextUri: activeDetail.playlist.uri,
                                      offsetUri: t.uri,
                                    }),
                                  `Playing "${t.name}"`
                                );
                              }
                            }}
                            className="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer group"
                          >
                            {t.album?.images?.[t.album.images.length - 1]?.url ? (
                              <img
                                src={t.album.images[t.album.images.length - 1].url}
                                alt=""
                                className="w-8 h-8 rounded-lg object-cover shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-lg bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                                <Music2 className="w-3.5 h-3.5" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold truncate">{t.name}</p>
                              <p className="text-[11px] text-neutral-500 truncate">
                                {t.artists.map((a) => a.name).join(', ')} · {formatMs(t.duration_ms)}
                              </p>
                            </div>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                runAction(() => spotifyAddToQueue(t.uri, activeDeviceId), `Queued "${t.name}"`);
                              }}
                              className="p-1.5 rounded-lg text-neutral-400 hover:text-[#1DB954] hover:bg-neutral-200 dark:hover:bg-neutral-800 transition cursor-pointer shrink-0"
                              title="Add to Spotify queue"
                              aria-label="Add to Spotify queue"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))
                      )
                    ) : (
                      /* Artist Detail: Albums + Top Tracks */
                      <div className="space-y-4">
                        {detailArtistAlbums.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[10px] uppercase tracking-wider font-bold text-neutral-500 px-2">
                              Albums &amp; Singles
                            </p>
                            {detailArtistAlbums.map((alb) => (
                              <div
                                key={alb.id}
                                onClick={() => openDetail({ kind: 'album', album: alb })}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => e.key === 'Enter' && openDetail({ kind: 'album', album: alb })}
                                className="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer group"
                              >
                                {alb.images?.[alb.images.length - 1]?.url ? (
                                  <img
                                    src={alb.images[alb.images.length - 1].url}
                                    alt=""
                                    className="w-9 h-9 rounded-lg object-cover shrink-0"
                                  />
                                ) : (
                                  <div className="w-9 h-9 rounded-lg bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                                    <Disc3 className="w-4 h-4" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-semibold truncate">{alb.name}</p>
                                  <p className="text-[11px] text-neutral-500 truncate">
                                    {alb.release_date?.slice(0, 4)} · {alb.total_tracks} tracks
                                  </p>
                                </div>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    runAction(
                                      () => spotifyPlay({ deviceId: activeDeviceId, contextUri: alb.uri }),
                                      `Playing "${alb.name}"`
                                    );
                                  }}
                                  className="p-1.5 rounded-full text-[#1DB954] hover:bg-[#1DB954]/15 transition cursor-pointer shrink-0"
                                  title={`Play ${alb.name}`}
                                  aria-label={`Play ${alb.name}`}
                                >
                                  <Play className="w-3.5 h-3.5" fill="currentColor" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {detailArtistTopTracks.length > 0 && (
                          <div className="space-y-1">
                            <p className="text-[10px] uppercase tracking-wider font-bold text-neutral-500 px-2">
                              Top Tracks
                            </p>
                            {detailArtistTopTracks.map((t) => (
                              <div
                                key={t.id}
                                onClick={() =>
                                  runAction(
                                    () => spotifyPlay({ deviceId: activeDeviceId, uris: [t.uri] }),
                                    `Playing "${t.name}"`
                                  )
                                }
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    runAction(
                                      () => spotifyPlay({ deviceId: activeDeviceId, uris: [t.uri] }),
                                      `Playing "${t.name}"`
                                    );
                                  }
                                }}
                                className="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer group"
                              >
                                {t.album?.images?.[t.album.images.length - 1]?.url ? (
                                  <img
                                    src={t.album.images[t.album.images.length - 1].url}
                                    alt=""
                                    className="w-8 h-8 rounded-lg object-cover shrink-0"
                                  />
                                ) : (
                                  <div className="w-8 h-8 rounded-lg bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                                    <Music2 className="w-3.5 h-3.5" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-semibold truncate">{t.name}</p>
                                  <p className="text-[11px] text-neutral-500 truncate">
                                    {t.album?.name} · {formatMs(t.duration_ms)}
                                  </p>
                                </div>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    runAction(() => spotifyAddToQueue(t.uri, activeDeviceId), `Queued "${t.name}"`);
                                  }}
                                  className="p-1.5 rounded-lg text-neutral-400 hover:text-[#1DB954] hover:bg-neutral-200 dark:hover:bg-neutral-800 transition cursor-pointer shrink-0"
                                  title="Add to Spotify queue"
                                  aria-label="Add to Spotify queue"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {detailArtistAlbums.length === 0 && detailArtistTopTracks.length === 0 && (
                          <p className="text-center text-xs text-neutral-500 py-6">No albums or tracks found for this artist.</p>
                        )}
                      </div>
                    )
                  ) : loadingBrowse || isSearching ? (
                    <div className="py-10 flex justify-center text-neutral-400">
                      <Loader2 className="w-5 h-5 animate-spin" />
                    </div>
                  ) : browseTab === 'albums' ? (
                    filteredAlbums.length === 0 ? (
                      <p className="text-center text-xs text-neutral-500 py-6">
                        {libraryFilter ? 'No matching saved albums.' : 'No saved albums found in your Spotify library.'}
                      </p>
                    ) : (
                      filteredAlbums.map((alb) => (
                        <div
                          key={alb.id}
                          onClick={() => openDetail({ kind: 'album', album: alb })}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => e.key === 'Enter' && openDetail({ kind: 'album', album: alb })}
                          className="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer group"
                        >
                          {alb.images?.[alb.images.length - 1]?.url ? (
                            <img
                              src={alb.images[alb.images.length - 1].url}
                              alt=""
                              className="w-10 h-10 rounded-lg object-cover shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                              <Disc3 className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold truncate">{alb.name}</p>
                            <p className="text-[11px] text-neutral-500 truncate">
                              {alb.artists.map((a) => a.name).join(', ')}
                              {alb.total_tracks ? ` · ${alb.total_tracks} tracks` : ''}
                            </p>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              runAction(
                                () => spotifyPlay({ deviceId: activeDeviceId, contextUri: alb.uri }),
                                `Playing "${alb.name}"`
                              );
                            }}
                            className="p-1.5 rounded-full text-[#1DB954] hover:bg-[#1DB954]/15 transition cursor-pointer shrink-0"
                            title={`Play ${alb.name}`}
                            aria-label={`Play ${alb.name}`}
                          >
                            <Play className="w-4 h-4" fill="currentColor" />
                          </button>
                          <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                        </div>
                      ))
                    )
                  ) : browseTab === 'artists' ? (
                    artistsScopeMissing ? (
                      <div className="p-4 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-center space-y-2.5">
                        <p className="text-xs text-neutral-600 dark:text-neutral-400">
                          Reconnect Spotify once to grant permission to read your followed artists.
                        </p>
                        <button
                          onClick={handleConnectClick}
                          className="px-4 py-1.5 rounded-lg bg-[#1DB954] hover:brightness-105 text-black text-xs font-bold transition cursor-pointer"
                        >
                          Reconnect Spotify
                        </button>
                      </div>
                    ) : filteredArtists.length === 0 ? (
                      <p className="text-center text-xs text-neutral-500 py-6">
                        {libraryFilter ? 'No matching artists.' : 'No followed artists found in your Spotify library.'}
                      </p>
                    ) : (
                      filteredArtists.map((art) => (
                        <div
                          key={art.id}
                          onClick={() => openDetail({ kind: 'artist', artist: art })}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => e.key === 'Enter' && openDetail({ kind: 'artist', artist: art })}
                          className="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer group"
                        >
                          {art.images?.[art.images.length - 1]?.url ? (
                            <img
                              src={art.images[art.images.length - 1].url}
                              alt=""
                              className="w-10 h-10 rounded-full object-cover shrink-0"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                              <User className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold truncate">{art.name}</p>
                            <p className="text-[11px] text-neutral-500 truncate">
                              {art.genres?.length ? art.genres.slice(0, 2).join(', ') : 'Artist'}
                            </p>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              runAction(
                                () => spotifyPlay({ deviceId: activeDeviceId, contextUri: art.uri }),
                                `Playing ${art.name}`
                              );
                            }}
                            className="p-1.5 rounded-full text-[#1DB954] hover:bg-[#1DB954]/15 transition cursor-pointer shrink-0"
                            title={`Play ${art.name}`}
                            aria-label={`Play ${art.name}`}
                          >
                            <Play className="w-4 h-4" fill="currentColor" />
                          </button>
                          <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                        </div>
                      ))
                    )
                  ) : browseTab === 'playlists' ? (
                    filteredPlaylists.length === 0 ? (
                      <p className="text-center text-xs text-neutral-500 py-6">
                        {libraryFilter ? 'No matching playlists.' : 'No playlists found.'}
                      </p>
                    ) : (
                      filteredPlaylists.map((pl) => (
                        <div
                          key={pl.id}
                          onClick={() => openDetail({ kind: 'playlist', playlist: pl })}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => e.key === 'Enter' && openDetail({ kind: 'playlist', playlist: pl })}
                          className="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer group"
                        >
                          {pl.images?.[0]?.url ? (
                            <img src={pl.images[0].url} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0" />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                              <ListMusic className="w-4 h-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold truncate">{pl.name}</p>
                            <p className="text-[11px] text-neutral-500 truncate">
                              {pl.tracks?.total ?? 0} tracks{pl.owner?.display_name ? ` · ${pl.owner.display_name}` : ''}
                            </p>
                          </div>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              runAction(
                                () => spotifyPlay({ deviceId: activeDeviceId, contextUri: pl.uri }),
                                `Playing "${pl.name}"`
                              );
                            }}
                            className="p-1.5 rounded-full text-[#1DB954] hover:bg-[#1DB954]/15 transition cursor-pointer shrink-0"
                            title={`Play ${pl.name}`}
                            aria-label={`Play ${pl.name}`}
                          >
                            <Play className="w-4 h-4" fill="currentColor" />
                          </button>
                          <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                        </div>
                      ))
                    )
                  ) : !searchQuery.trim() ? (
                    <p className="text-center text-xs text-neutral-500 py-6">
                      Type to search Spotify songs, albums, artists, or playlists.
                    </p>
                  ) : !hasAnySearchResults ? (
                    <p className="text-center text-xs text-neutral-500 py-6">No matching results.</p>
                  ) : (
                    <div className="space-y-4">
                      {searchResults.artists.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[10px] uppercase tracking-wider font-bold text-neutral-500 px-2">Artists</p>
                          {searchResults.artists.slice(0, 4).map((art) => (
                            <div
                              key={art.id}
                              onClick={() => openDetail({ kind: 'artist', artist: art })}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => e.key === 'Enter' && openDetail({ kind: 'artist', artist: art })}
                              className="flex items-center gap-3 px-2.5 py-1.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer"
                            >
                              {art.images?.[art.images.length - 1]?.url ? (
                                <img src={art.images[art.images.length - 1].url} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                                  <User className="w-3.5 h-3.5" />
                                </div>
                              )}
                              <p className="text-xs font-semibold truncate flex-1">{art.name}</p>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  runAction(() => spotifyPlay({ deviceId: activeDeviceId, contextUri: art.uri }), `Playing ${art.name}`);
                                }}
                                className="p-1.5 rounded-full text-[#1DB954] hover:bg-[#1DB954]/15 transition cursor-pointer shrink-0"
                                title={`Play ${art.name}`}
                              >
                                <Play className="w-3.5 h-3.5" fill="currentColor" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {searchResults.albums.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[10px] uppercase tracking-wider font-bold text-neutral-500 px-2">Albums</p>
                          {searchResults.albums.slice(0, 4).map((alb) => (
                            <div
                              key={alb.id}
                              onClick={() => openDetail({ kind: 'album', album: alb })}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => e.key === 'Enter' && openDetail({ kind: 'album', album: alb })}
                              className="flex items-center gap-3 px-2.5 py-1.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer"
                            >
                              {alb.images?.[alb.images.length - 1]?.url ? (
                                <img src={alb.images[alb.images.length - 1].url} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0" />
                              ) : (
                                <div className="w-8 h-8 rounded-lg bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                                  <Disc3 className="w-3.5 h-3.5" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold truncate">{alb.name}</p>
                                <p className="text-[11px] text-neutral-500 truncate">{alb.artists.map((a) => a.name).join(', ')}</p>
                              </div>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  runAction(() => spotifyPlay({ deviceId: activeDeviceId, contextUri: alb.uri }), `Playing "${alb.name}"`);
                                }}
                                className="p-1.5 rounded-full text-[#1DB954] hover:bg-[#1DB954]/15 transition cursor-pointer shrink-0"
                                title={`Play ${alb.name}`}
                              >
                                <Play className="w-3.5 h-3.5" fill="currentColor" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {searchResults.playlists.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[10px] uppercase tracking-wider font-bold text-neutral-500 px-2">Playlists</p>
                          {searchResults.playlists.slice(0, 4).map((pl) => (
                            <div
                              key={pl.id}
                              onClick={() => openDetail({ kind: 'playlist', playlist: pl })}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => e.key === 'Enter' && openDetail({ kind: 'playlist', playlist: pl })}
                              className="flex items-center gap-3 px-2.5 py-1.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer"
                            >
                              {pl.images?.[0]?.url ? (
                                <img src={pl.images[0].url} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0" />
                              ) : (
                                <div className="w-8 h-8 rounded-lg bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                                  <ListMusic className="w-3.5 h-3.5" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold truncate">{pl.name}</p>
                                <p className="text-[11px] text-neutral-500 truncate">{pl.owner?.display_name || 'Playlist'}</p>
                              </div>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  runAction(() => spotifyPlay({ deviceId: activeDeviceId, contextUri: pl.uri }), `Playing "${pl.name}"`);
                                }}
                                className="p-1.5 rounded-full text-[#1DB954] hover:bg-[#1DB954]/15 transition cursor-pointer shrink-0"
                                title={`Play ${pl.name}`}
                              >
                                <Play className="w-3.5 h-3.5" fill="currentColor" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      {searchResults.tracks.length > 0 && (
                        <div className="space-y-1">
                          <p className="text-[10px] uppercase tracking-wider font-bold text-neutral-500 px-2">Tracks</p>
                          {searchResults.tracks.map((t) => (
                            <div
                              key={t.id}
                              onClick={() =>
                                runAction(
                                  () => spotifyPlay({ deviceId: activeDeviceId, uris: [t.uri] }),
                                  `Playing "${t.name}"`
                                )
                              }
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  runAction(
                                    () => spotifyPlay({ deviceId: activeDeviceId, uris: [t.uri] }),
                                    `Playing "${t.name}"`
                                  );
                                }
                              }}
                              className="flex items-center gap-3 px-2.5 py-1.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-900 transition cursor-pointer"
                            >
                              {t.album?.images?.[t.album.images.length - 1]?.url ? (
                                <img
                                  src={t.album.images[t.album.images.length - 1].url}
                                  alt=""
                                  className="w-8 h-8 rounded-lg object-cover shrink-0"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-lg bg-neutral-200 dark:bg-neutral-800 flex items-center justify-center shrink-0 text-neutral-400">
                                  <Music2 className="w-3.5 h-3.5" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold truncate">{t.name}</p>
                                <p className="text-[11px] text-neutral-500 truncate">
                                  {t.artists.map((a) => a.name).join(', ')} · {formatMs(t.duration_ms)}
                                </p>
                              </div>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  runAction(() => spotifyAddToQueue(t.uri, activeDeviceId), `Queued "${t.name}"`);
                                }}
                                className="p-1.5 rounded-lg text-neutral-400 hover:text-[#1DB954] hover:bg-neutral-200 dark:hover:bg-neutral-800 transition cursor-pointer shrink-0"
                                title="Add to Spotify queue"
                                aria-label="Add to Spotify queue"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
