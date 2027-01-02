/**
 * Spotify Connect Web API + OAuth 2.0 PKCE client (100% client-side, no backend required).
 *
 * Uses Spotify Connect (/v1/me/player/*) so audio streams directly on the target speaker
 * over Wi-Fi without touching browser audio, MediaSession, or an active Chromecast tab.
 */

const CLIENT_ID_KEY = 'pwa_spotify_client_id';
const TOKENS_KEY = 'pwa_spotify_tokens';
const VERIFIER_KEY = 'pwa_spotify_pkce_verifier';
const STATE_KEY = 'pwa_spotify_oauth_state';
const TARGET_DEVICE_KEY = 'pwa_spotify_target_device';

const SPOTIFY_AUTH_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

const SPOTIFY_SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-library-read',
  'user-follow-read',
].join(' ');

export interface SpotifyTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface SpotifyDevice {
  id: string | null;
  is_active: boolean;
  is_private_session: boolean;
  is_restricted: boolean;
  name: string;
  type: string;
  volume_percent: number | null;
  supports_volume?: boolean;
}

export interface SpotifyImage {
  url: string;
  width?: number | null;
  height?: number | null;
}

export interface SpotifyTrack {
  id: string;
  uri: string;
  name: string;
  duration_ms: number;
  artists: Array<{ name: string }>;
  album: {
    name: string;
    images: SpotifyImage[];
  };
}

export interface SpotifyPlaybackState {
  device: SpotifyDevice;
  shuffle_state: boolean;
  repeat_state: 'off' | 'track' | 'context';
  timestamp: number;
  progress_ms: number | null;
  is_playing: boolean;
  currently_playing_type: string;
  item: SpotifyTrack | null;
}

export interface SpotifyPlaylist {
  id: string;
  uri: string;
  name: string;
  images: SpotifyImage[] | null;
  tracks: { total: number };
  owner?: { display_name?: string };
}

export interface SpotifyAlbum {
  id: string;
  uri: string;
  name: string;
  artists: Array<{ id?: string; name: string }>;
  images: SpotifyImage[];
  total_tracks: number;
  release_date?: string;
}

export interface SpotifyArtist {
  id: string;
  uri: string;
  name: string;
  images: SpotifyImage[];
  genres?: string[];
}

export interface SpotifySimpleTrack {
  id: string;
  uri: string;
  name: string;
  duration_ms: number;
  track_number?: number;
  artists: Array<{ name: string }>;
}

export interface SpotifySearchResults {
  tracks: SpotifyTrack[];
  albums: SpotifyAlbum[];
  artists: SpotifyArtist[];
  playlists: SpotifyPlaylist[];
}

export class SpotifyApiError extends Error {
  status: number;
  reason?: string;
  constructor(message: string, status: number, reason?: string) {
    super(message);
    this.name = 'SpotifyApiError';
    this.status = status;
    this.reason = reason;
  }
}

// ---------- Storage Helpers ----------

export function getSpotifyClientId(): string {
  try {
    return (localStorage.getItem(CLIENT_ID_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setSpotifyClientId(clientId: string): void {
  try {
    const trimmed = clientId.trim();
    if (trimmed) localStorage.setItem(CLIENT_ID_KEY, trimmed);
    else localStorage.removeItem(CLIENT_ID_KEY);
  } catch {}
}

export function getSpotifyTokens(): SpotifyTokens | null {
  try {
    const raw = localStorage.getItem(TOKENS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SpotifyTokens;
    if (parsed?.accessToken && parsed?.refreshToken) return parsed;
  } catch {}
  return null;
}

function saveSpotifyTokens(tokens: SpotifyTokens | null): void {
  try {
    if (tokens) localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
    else localStorage.removeItem(TOKENS_KEY);
  } catch {}
}

export function getSavedTargetDeviceId(): string | null {
  try {
    return localStorage.getItem(TARGET_DEVICE_KEY) || null;
  } catch {
    return null;
  }
}

export function saveTargetDeviceId(deviceId: string | null): void {
  try {
    if (deviceId) localStorage.setItem(TARGET_DEVICE_KEY, deviceId);
    else localStorage.removeItem(TARGET_DEVICE_KEY);
  } catch {}
}

export function isSpotifyConnected(): boolean {
  return !!getSpotifyTokens();
}

export function logoutSpotify(): void {
  saveSpotifyTokens(null);
  saveTargetDeviceId(null);
}

/** Exact Redirect URI to register in the Spotify Developer Dashboard. */
export function getSpotifyRedirectUri(): string {
  if (typeof window === 'undefined') return '';
  const { origin, pathname } = window.location;
  const cleanPath = pathname.endsWith('/index.html')
    ? pathname.slice(0, -'index.html'.length)
    : pathname;
  return `${origin}${cleanPath}`;
}

// ---------- PKCE Helpers ----------

function generateRandomString(length: number): string {
  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const values = new Uint8Array(length);
  crypto.getRandomValues(values);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += charset[values[i] % charset.length];
  }
  return result;
}

async function sha256Base64Url(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function startSpotifyLogin(clientIdOverride?: string): Promise<void> {
  const clientId = (clientIdOverride ?? getSpotifyClientId()).trim();
  if (!clientId) {
    throw new Error('Paste your Spotify Client ID first.');
  }
  setSpotifyClientId(clientId);

  const verifier = generateRandomString(64);
  const state = generateRandomString(24);
  const challenge = await sha256Base64Url(verifier);

  try {
    sessionStorage.setItem(VERIFIER_KEY, verifier);
    sessionStorage.setItem(STATE_KEY, state);
    localStorage.setItem(VERIFIER_KEY, verifier);
    localStorage.setItem(STATE_KEY, state);
  } catch {}

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: getSpotifyRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
    scope: SPOTIFY_SCOPES,
  });

  window.location.assign(`${SPOTIFY_AUTH_URL}?${params.toString()}`);
}

export interface SpotifyCallbackResult {
  handled: boolean;
  connected?: boolean;
  error?: string;
}

/**
 * Checks if the current URL contains a Spotify OAuth redirect (?code=...&state=...),
 * exchanges the authorization code for tokens, and cleans the URL query params.
 */
export async function handleSpotifyCallbackIfPresent(): Promise<SpotifyCallbackResult> {
  if (typeof window === 'undefined') return { handled: false };
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const state = params.get('state');
  const authError = params.get('error');

  if (!code && !authError) return { handled: false };

  const expectedState = sessionStorage.getItem(STATE_KEY) || localStorage.getItem(STATE_KEY);
  const verifier = sessionStorage.getItem(VERIFIER_KEY) || localStorage.getItem(VERIFIER_KEY);

  // Only consume callbacks that belong to our Spotify PKCE flow
  if (!expectedState || (state && state !== expectedState)) {
    if (!authError) return { handled: false };
  }

  // Scrub OAuth params from the URL immediately
  try {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('code');
    cleanUrl.searchParams.delete('state');
    cleanUrl.searchParams.delete('error');
    window.history.replaceState(null, '', cleanUrl.toString());
  } catch {}

  try {
    sessionStorage.removeItem(VERIFIER_KEY);
    sessionStorage.removeItem(STATE_KEY);
    localStorage.removeItem(VERIFIER_KEY);
    localStorage.removeItem(STATE_KEY);
  } catch {}

  if (authError) {
    return { handled: true, connected: false, error: `Spotify login cancelled (${authError}).` };
  }

  const clientId = getSpotifyClientId();
  if (!clientId || !verifier || !code) {
    return { handled: true, connected: false, error: 'Missing Spotify PKCE session. Please try connecting again.' };
  }

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: getSpotifyRedirectUri(),
    code_verifier: verifier,
  });

  const res = await fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return {
      handled: true,
      connected: false,
      error: `Spotify token exchange failed (${res.status}). Check your Client ID & Redirect URI. ${text}`.trim(),
    };
  }

  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };

  saveSpotifyTokens({
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresAt: Date.now() + Math.max(60, (data.expires_in || 3600) - 60) * 1000,
  });

  return { handled: true, connected: true };
}

let refreshPromise: Promise<SpotifyTokens | null> | null = null;

async function refreshSpotifyTokens(): Promise<SpotifyTokens | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const current = getSpotifyTokens();
    const clientId = getSpotifyClientId();
    if (!current?.refreshToken || !clientId) {
      saveSpotifyTokens(null);
      return null;
    }

    const body = new URLSearchParams({
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: current.refreshToken,
    });

    const res = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!res.ok) {
      if (res.status === 400 || res.status === 401) {
        saveSpotifyTokens(null);
      }
      return null;
    }

    const data = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };

    const next: SpotifyTokens = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || current.refreshToken,
      expiresAt: Date.now() + Math.max(60, (data.expires_in || 3600) - 60) * 1000,
    };
    saveSpotifyTokens(next);
    return next;
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

async function getValidAccessToken(): Promise<string> {
  let tokens = getSpotifyTokens();
  if (!tokens) throw new SpotifyApiError('Not connected to Spotify.', 401);
  if (Date.now() >= tokens.expiresAt) {
    tokens = await refreshSpotifyTokens();
    if (!tokens) throw new SpotifyApiError('Spotify session expired. Please reconnect.', 401);
  }
  return tokens.accessToken;
}

async function spotifyFetch<T = void>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const token = await getValidAccessToken();
  const res = await fetch(`${SPOTIFY_API_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  if (res.status === 401 && retryOn401) {
    const refreshed = await refreshSpotifyTokens();
    if (refreshed) {
      return spotifyFetch<T>(path, options, false);
    }
    throw new SpotifyApiError('Spotify session expired. Please reconnect.', 401);
  }

  if (res.status === 204 || res.status === 202) {
    return undefined as T;
  }

  if (!res.ok) {
    let message = `Spotify request failed (${res.status})`;
    let reason: string | undefined;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) message = errJson.error.message;
      if (errJson?.error?.reason) reason = errJson.error.reason;
    } catch {}

    if (res.status === 403 && reason === 'PREMIUM_REQUIRED') {
      message = 'Spotify Premium is required to control playback.';
    } else if (res.status === 404 && (reason === 'NO_ACTIVE_DEVICE' || /no active device/i.test(message))) {
      message = 'No active speaker selected. Pick a speaker above (or wake it in the Spotify app).';
    }
    throw new SpotifyApiError(message, res.status, reason);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

// ---------- Spotify Connect & Playback API ----------

export async function getSpotifyDevices(): Promise<SpotifyDevice[]> {
  const data = await spotifyFetch<{ devices: SpotifyDevice[] }>('/me/player/devices');
  return data?.devices || [];
}

export async function getSpotifyPlaybackState(): Promise<SpotifyPlaybackState | null> {
  const data = await spotifyFetch<SpotifyPlaybackState | undefined>('/me/player');
  return data ?? null;
}

export async function transferSpotifyPlayback(deviceId: string, play = true): Promise<void> {
  saveTargetDeviceId(deviceId);
  await spotifyFetch('/me/player', {
    method: 'PUT',
    body: JSON.stringify({ device_ids: [deviceId], play }),
  });
}

export async function spotifyPlay(opts?: {
  deviceId?: string | null;
  contextUri?: string;
  uris?: string[];
  offsetUri?: string;
}): Promise<void> {
  const q = opts?.deviceId ? `?device_id=${encodeURIComponent(opts.deviceId)}` : '';
  const payload: Record<string, unknown> = {};
  if (opts?.contextUri) {
    payload.context_uri = opts.contextUri;
    if (opts.offsetUri) payload.offset = { uri: opts.offsetUri };
  } else if (opts?.uris && opts.uris.length > 0) {
    payload.uris = opts.uris;
  }
  await spotifyFetch(`/me/player/play${q}`, {
    method: 'PUT',
    body: Object.keys(payload).length > 0 ? JSON.stringify(payload) : undefined,
  });
}

export async function spotifyPause(deviceId?: string | null): Promise<void> {
  const q = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
  await spotifyFetch(`/me/player/pause${q}`, { method: 'PUT' });
}

export async function spotifyNext(deviceId?: string | null): Promise<void> {
  const q = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
  await spotifyFetch(`/me/player/next${q}`, { method: 'POST' });
}

export async function spotifyPrevious(deviceId?: string | null): Promise<void> {
  const q = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
  await spotifyFetch(`/me/player/previous${q}`, { method: 'POST' });
}

export async function spotifySeek(positionMs: number, deviceId?: string | null): Promise<void> {
  const params = new URLSearchParams({ position_ms: String(Math.max(0, Math.round(positionMs))) });
  if (deviceId) params.set('device_id', deviceId);
  await spotifyFetch(`/me/player/seek?${params.toString()}`, { method: 'PUT' });
}

export async function spotifySetVolume(volumePercent: number, deviceId?: string | null): Promise<void> {
  const clamped = Math.max(0, Math.min(100, Math.round(volumePercent)));
  const params = new URLSearchParams({ volume_percent: String(clamped) });
  if (deviceId) params.set('device_id', deviceId);
  await spotifyFetch(`/me/player/volume?${params.toString()}`, { method: 'PUT' });
}

export async function spotifySetShuffle(state: boolean, deviceId?: string | null): Promise<void> {
  const params = new URLSearchParams({ state: String(state) });
  if (deviceId) params.set('device_id', deviceId);
  await spotifyFetch(`/me/player/shuffle?${params.toString()}`, { method: 'PUT' });
}

export async function spotifySetRepeat(state: 'off' | 'context' | 'track', deviceId?: string | null): Promise<void> {
  const params = new URLSearchParams({ state });
  if (deviceId) params.set('device_id', deviceId);
  await spotifyFetch(`/me/player/repeat?${params.toString()}`, { method: 'PUT' });
}

export async function spotifyAddToQueue(uri: string, deviceId?: string | null): Promise<void> {
  const params = new URLSearchParams({ uri });
  if (deviceId) params.set('device_id', deviceId);
  await spotifyFetch(`/me/player/queue?${params.toString()}`, { method: 'POST' });
}

export async function getSpotifyPlaylists(limit = 50): Promise<SpotifyPlaylist[]> {
  const data = await spotifyFetch<{ items: SpotifyPlaylist[] }>(`/me/playlists?limit=${limit}`);
  return (data?.items || []).filter(Boolean);
}

export async function getSpotifyPlaylistTracks(playlistId: string, limit = 50): Promise<SpotifyTrack[]> {
  const data = await spotifyFetch<{ items: Array<{ track: SpotifyTrack | null }> }>(
    `/playlists/${encodeURIComponent(playlistId)}/tracks?limit=${limit}`
  );
  return (data?.items || []).map((i) => i.track).filter((t): t is SpotifyTrack => !!t && !!t.uri);
}

export async function getSpotifySavedAlbums(limit = 50): Promise<SpotifyAlbum[]> {
  const data = await spotifyFetch<{ items: Array<{ album: SpotifyAlbum | null }> }>(`/me/albums?limit=${limit}`);
  return (data?.items || []).map((i) => i.album).filter((a): a is SpotifyAlbum => !!a);
}

export async function getSpotifyAlbumTracks(albumId: string, limit = 50): Promise<SpotifySimpleTrack[]> {
  const data = await spotifyFetch<{ items: SpotifySimpleTrack[] }>(
    `/albums/${encodeURIComponent(albumId)}/tracks?limit=${limit}`
  );
  return (data?.items || []).filter(Boolean);
}

export async function getSpotifyFollowedArtists(limit = 50): Promise<SpotifyArtist[]> {
  const data = await spotifyFetch<{ artists?: { items: SpotifyArtist[] } }>(
    `/me/following?type=artist&limit=${limit}`
  );
  return (data?.artists?.items || []).filter(Boolean);
}

export async function getSpotifyArtistAlbums(artistId: string, limit = 20): Promise<SpotifyAlbum[]> {
  const data = await spotifyFetch<{ items: SpotifyAlbum[] }>(
    `/artists/${encodeURIComponent(artistId)}/albums?include_groups=album,single&limit=${limit}`
  );
  return (data?.items || []).filter(Boolean);
}

export async function getSpotifyArtistTopTracks(artistId: string): Promise<SpotifyTrack[]> {
  const data = await spotifyFetch<{ tracks: SpotifyTrack[] }>(
    `/artists/${encodeURIComponent(artistId)}/top-tracks`
  );
  return (data?.tracks || []).filter(Boolean);
}

export async function searchSpotify(query: string, limit = 8): Promise<SpotifySearchResults> {
  const q = query.trim();
  if (!q) return { tracks: [], albums: [], artists: [], playlists: [] };
  const params = new URLSearchParams({
    q,
    type: 'track,album,artist,playlist',
    limit: String(limit),
  });
  const data = await spotifyFetch<{
    tracks?: { items: SpotifyTrack[] };
    albums?: { items: SpotifyAlbum[] };
    artists?: { items: SpotifyArtist[] };
    playlists?: { items: Array<SpotifyPlaylist | null> };
  }>(`/search?${params.toString()}`);
  return {
    tracks: (data?.tracks?.items || []).filter(Boolean),
    albums: (data?.albums?.items || []).filter(Boolean),
    artists: (data?.artists?.items || []).filter(Boolean),
    playlists: (data?.playlists?.items || []).filter((p): p is SpotifyPlaylist => !!p),
  };
}
