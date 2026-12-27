/**
 * Floating Picture-in-Picture Video Controls Window
 * Uses Document Picture-in-Picture API (or popup window fallback)
 * to display ONLY the video playback controls in an always-on-top window,
 * leaving the actual video playing on the main screen.
 */

export interface PipControlsHandlers {
  getTitle: () => string;
  getCurrentTime: () => number;
  getDuration: () => number;
  getIsPlaying: () => boolean;
  getIsMuted: () => boolean;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onSkip: (deltaSeconds: number) => void;
  onToggleMute: () => void;
  onClose?: () => void;
}

let activePipWindow: any = null;
let isUserScrubbingPip = false;
let activeHandlers: PipControlsHandlers | null = null;

export function updatePipHandlers(handlers: PipControlsHandlers): void {
  activeHandlers = handlers;
}

function formatTime(secs: number): string {
  if (!secs || isNaN(secs) || secs < 0) return '0:00';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function isPipControlsActive(): boolean {
  return activePipWindow !== null && !activePipWindow.closed;
}

export function closePipControls(): void {
  if (activePipWindow) {
    try {
      activePipWindow.close();
    } catch {}
    activePipWindow = null;
  }
}

const ICON_PLAY = `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" style="margin-left:2px"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg>`;
const ICON_PAUSE = `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg>`;
const ICON_PREV = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z"></path><path d="M3 20V4"></path></svg>`;
const ICON_NEXT = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z"></path><path d="M21 4v16"></path></svg>`;
const ICON_REWIND_1M = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6a2 2 0 0 0-3.414-1.414l-6 6a2 2 0 0 0 0 2.828l6 6A2 2 0 0 0 12 18z"></path><path d="M22 6a2 2 0 0 0-3.414-1.414l-6 6a2 2 0 0 0 0 2.828l6 6A2 2 0 0 0 22 18z"></path></svg>`;
const ICON_FORWARD_1M = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6a2 2 0 0 1 3.414-1.414l6 6a2 2 0 0 1 0 2.828l-6 6A2 2 0 0 1 12 18z"></path><path d="M2 6a2 2 0 0 1 3.414-1.414l6 6a2 2 0 0 1 0 2.828l-6 6A2 2 0 0 1 2 18z"></path></svg>`;
const ICON_MUTE = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;
const ICON_UNMUTE = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;

export async function openPipControls(handlers: PipControlsHandlers): Promise<boolean> {
  if (isPipControlsActive()) {
    closePipControls();
    return false;
  }

  const docPip = typeof window !== 'undefined' && (window as any).documentPictureInPicture;
  let pipWin: any = null;

  try {
    if (docPip && typeof docPip.requestWindow === 'function') {
      pipWin = await docPip.requestWindow({
        width: 360,
        height: 112,
      });
    } else {
      const left = window.screenLeft + (window.outerWidth - 360) - 20;
      const top = window.screenTop + 60;
      pipWin = window.open(
        '',
        'pwa_video_pip_controls',
        `width=360,height=112,left=${left},top=${top},resizable=yes,scrollbars=no,status=no`
      );
    }
  } catch (err) {
    console.warn('Could not open Picture-in-Picture controls window:', err);
    return false;
  }

  activePipWindow = pipWin;
  activeHandlers = handlers;

  const doc = pipWin.document;
  doc.title = 'Controls';

  // Load Plus Jakarta Sans to match the main app typography
  const preconnect1 = doc.createElement('link');
  preconnect1.rel = 'preconnect';
  preconnect1.href = 'https://fonts.googleapis.com';
  doc.head.appendChild(preconnect1);

  const preconnect2 = doc.createElement('link');
  preconnect2.rel = 'preconnect';
  preconnect2.href = 'https://fonts.gstatic.com';
  preconnect2.crossOrigin = 'anonymous';
  doc.head.appendChild(preconnect2);

  const fontLink = doc.createElement('link');
  fontLink.rel = 'stylesheet';
  fontLink.href =
    'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400..700&family=Plus+Jakarta+Sans:wght@400..700&display=swap';
  doc.head.appendChild(fontLink);

  const style = doc.createElement('style');
  style.textContent = `
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    html, body {
      width: 100%;
      height: 100%;
      background: #000000;
      color: #ffffff;
      overflow: hidden;
      font-family: 'Plus Jakarta Sans', 'DM Sans', sans-serif;
      user-select: none;
      -webkit-user-select: none;
    }
    .pip-root {
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: stretch;
      gap: 12px;
      width: 100%;
      height: 100%;
      padding: 12px 16px;
      background: #000000;
    }
    .pip-timeline {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
    }
    .pip-time {
      font-family: 'Plus Jakarta Sans', 'DM Sans', sans-serif;
      font-size: 12px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: rgba(255, 255, 255, 0.72);
      min-width: 36px;
      flex-shrink: 0;
    }
    .pip-time-cur {
      text-align: right;
    }
    .pip-time-dur {
      text-align: left;
    }
    .pip-range {
      -webkit-appearance: none;
      appearance: none;
      flex: 1;
      min-width: 40px;
      height: 5px;
      background: rgba(255, 255, 255, 0.22);
      border-radius: 999px;
      outline: none;
      cursor: pointer;
      accent-color: #ffffff;
      transition: height 0.12s ease;
    }
    .pip-range:hover {
      height: 7px;
    }
    .pip-range::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: #ffffff;
      cursor: pointer;
      box-shadow: 0 0 8px rgba(255, 255, 255, 0.5);
      transition: transform 0.1s ease;
    }
    .pip-range::-webkit-slider-thumb:hover {
      transform: scale(1.2);
    }
    .pip-range::-moz-range-thumb {
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: #ffffff;
      border: none;
      cursor: pointer;
    }
    .pip-controls {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: clamp(4px, 2vw, 14px);
      width: 100%;
    }
    .pip-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      background: transparent;
      border: none;
      color: rgba(255, 255, 255, 0.88);
      border-radius: 999px;
      cursor: pointer;
      flex-shrink: 0;
      transition: background 0.15s ease, color 0.15s ease, transform 0.1s ease;
      outline: none;
    }
    .pip-btn:hover {
      background: rgba(255, 255, 255, 0.14);
      color: #ffffff;
    }
    .pip-btn:active {
      transform: scale(0.9);
    }
    .pip-btn-muted {
      color: #fb7185;
    }
    .pip-btn-play {
      width: 46px;
      height: 46px;
      background: #ffffff;
      color: #000000;
      box-shadow: 0 4px 16px rgba(255, 255, 255, 0.22);
    }
    .pip-btn-play:hover {
      background: #e5e5e5;
      color: #000000;
      transform: scale(1.05);
    }
    .pip-btn-play:active {
      transform: scale(0.92);
    }

    /* Compact horizontal strip: hide timeline when very short */
    @media (max-height: 78px) {
      .pip-root {
        padding: 6px 12px;
        gap: 0;
      }
      .pip-timeline {
        display: none;
      }
    }

    /* Narrow / square: wrap neatly into 2 rows */
    @media (max-width: 280px) and (min-aspect-ratio: 4/5) {
      .pip-controls {
        flex-wrap: wrap;
        gap: 6px;
      }
      .pip-time {
        display: none;
      }
    }

    /* Vertical resize mode: hide timeline and stack buttons cleanly */
    @media (max-width: 210px), (max-aspect-ratio: 4/5) {
      .pip-root {
        padding: 10px 6px;
        gap: 0;
        align-items: center;
      }
      .pip-timeline {
        display: none;
      }
      .pip-controls {
        flex-direction: column;
        justify-content: space-evenly;
        align-items: center;
        height: 100%;
        width: 100%;
        gap: clamp(4px, 2vh, 14px);
      }
      .pip-btn {
        width: clamp(34px, min(72vw, 13vh), 52px);
        height: clamp(34px, min(72vw, 13vh), 52px);
      }
      .pip-btn-play {
        width: clamp(40px, min(78vw, 15vh), 58px);
        height: clamp(40px, min(78vw, 15vh), 58px);
      }
    }
  `;
  doc.head.appendChild(style);

  const root = doc.createElement('div');
  root.className = 'pip-root';

  // 1. Timeline Scrubber (auto-hides when resized vertically or very short)
  const timeline = doc.createElement('div');
  timeline.className = 'pip-timeline';

  const curTimeEl = doc.createElement('span');
  curTimeEl.id = 'pip-cur-time';
  curTimeEl.className = 'pip-time pip-time-cur';
  curTimeEl.textContent = formatTime(handlers.getCurrentTime());
  timeline.appendChild(curTimeEl);

  const scrubber = doc.createElement('input');
  scrubber.id = 'pip-scrubber';
  scrubber.type = 'range';
  scrubber.className = 'pip-range';
  scrubber.min = '0';
  const initialDur = handlers.getDuration();
  scrubber.max = String(initialDur > 0 ? initialDur : 100);
  scrubber.step = '0.1';
  scrubber.value = String(handlers.getCurrentTime());

  scrubber.onmousedown = () => {
    isUserScrubbingPip = true;
  };
  scrubber.ontouchstart = () => {
    isUserScrubbingPip = true;
  };
  scrubber.oninput = () => {
    const val = parseFloat(scrubber.value);
    curTimeEl.textContent = formatTime(val);
  };
  scrubber.onchange = () => {
    isUserScrubbingPip = false;
    const val = parseFloat(scrubber.value);
    if (activeHandlers?.onSeek) activeHandlers.onSeek(val);
  };
  scrubber.onmouseup = () => {
    isUserScrubbingPip = false;
  };
  scrubber.ontouchend = () => {
    isUserScrubbingPip = false;
  };

  doc.addEventListener('pointerup', () => {
    isUserScrubbingPip = false;
  });
  doc.addEventListener('touchend', () => {
    isUserScrubbingPip = false;
  });

  timeline.appendChild(scrubber);

  const durTimeEl = doc.createElement('span');
  durTimeEl.id = 'pip-dur-time';
  durTimeEl.className = 'pip-time pip-time-dur';
  durTimeEl.textContent = formatTime(initialDur);
  timeline.appendChild(durTimeEl);

  root.appendChild(timeline);

  // 2. Responsive Transport Controls (horizontal row -> vertical stack on vertical resize)
  const controls = doc.createElement('div');
  controls.className = 'pip-controls';

  const prevBtn = doc.createElement('button');
  prevBtn.className = 'pip-btn';
  prevBtn.innerHTML = ICON_PREV;
  prevBtn.title = 'Previous';
  prevBtn.onclick = () => {
    if (activeHandlers?.onPrev) activeHandlers.onPrev();
  };
  controls.appendChild(prevBtn);

  const rewBtn = doc.createElement('button');
  rewBtn.className = 'pip-btn';
  rewBtn.innerHTML = ICON_REWIND_1M;
  rewBtn.title = 'Back 1 Minute';
  rewBtn.onclick = () => {
    if (activeHandlers?.onSkip) activeHandlers.onSkip(-60);
  };
  controls.appendChild(rewBtn);

  const playBtn = doc.createElement('button');
  playBtn.id = 'pip-play-btn';
  playBtn.className = 'pip-btn pip-btn-play';
  playBtn.innerHTML = handlers.getIsPlaying() ? ICON_PAUSE : ICON_PLAY;
  playBtn.title = handlers.getIsPlaying() ? 'Pause' : 'Play';
  playBtn.onclick = () => {
    if (activeHandlers?.onPlayPause) activeHandlers.onPlayPause();
  };
  controls.appendChild(playBtn);

  const fwdBtn = doc.createElement('button');
  fwdBtn.className = 'pip-btn';
  fwdBtn.innerHTML = ICON_FORWARD_1M;
  fwdBtn.title = 'Forward 1 Minute';
  fwdBtn.onclick = () => {
    if (activeHandlers?.onSkip) activeHandlers.onSkip(60);
  };
  controls.appendChild(fwdBtn);

  const nextBtn = doc.createElement('button');
  nextBtn.className = 'pip-btn';
  nextBtn.innerHTML = ICON_NEXT;
  nextBtn.title = 'Next';
  nextBtn.onclick = () => {
    if (activeHandlers?.onNext) activeHandlers.onNext();
  };
  controls.appendChild(nextBtn);

  const muteBtn = doc.createElement('button');
  muteBtn.id = 'pip-mute-btn';
  muteBtn.className = handlers.getIsMuted() ? 'pip-btn pip-btn-muted' : 'pip-btn';
  muteBtn.innerHTML = handlers.getIsMuted() ? ICON_MUTE : ICON_UNMUTE;
  muteBtn.title = handlers.getIsMuted() ? 'Unmute' : 'Mute';
  muteBtn.onclick = () => {
    if (activeHandlers?.onToggleMute) {
      activeHandlers.onToggleMute();
      const muted = activeHandlers.getIsMuted ? activeHandlers.getIsMuted() : false;
      muteBtn.innerHTML = muted ? ICON_MUTE : ICON_UNMUTE;
      muteBtn.title = muted ? 'Unmute' : 'Mute';
      muteBtn.className = muted ? 'pip-btn pip-btn-muted' : 'pip-btn';
    }
  };
  controls.appendChild(muteBtn);

  root.appendChild(controls);
  doc.body.appendChild(root);

  // Keyboard shortcuts when PiP window is focused
  doc.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
      e.preventDefault();
      if (activeHandlers?.onPlayPause) activeHandlers.onPlayPause();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (activeHandlers?.onSkip) activeHandlers.onSkip(-60);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (activeHandlers?.onSkip) activeHandlers.onSkip(60);
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      if (activeHandlers?.onToggleMute) activeHandlers.onToggleMute();
    }
  });

  pipWin.addEventListener('pagehide', () => {
    activePipWindow = null;
    if (handlers.onClose) {
      handlers.onClose();
    }
  });

  return true;
}

export function updatePipControlsState(
  currentTime: number,
  duration: number,
  isPlaying: boolean,
  _trackName?: string,
  isMuted?: boolean
): void {
  if (!activePipWindow || activePipWindow.closed) return;

  try {
    const doc = activePipWindow.document;
    if (!doc) return;

    const scrubber = doc.getElementById('pip-scrubber') as HTMLInputElement | null;
    const durTimeEl = doc.getElementById('pip-dur-time');

    if (duration > 0) {
      if (scrubber && parseFloat(scrubber.max) !== duration) {
        scrubber.max = String(duration);
      }
      if (durTimeEl) {
        durTimeEl.textContent = formatTime(duration);
      }
    } else {
      if (scrubber && parseFloat(scrubber.max) !== 100) {
        scrubber.max = '100';
      }
      if (durTimeEl) {
        durTimeEl.textContent = '0:00';
      }
    }

    if (!isUserScrubbingPip) {
      if (scrubber) {
        scrubber.value = String(currentTime);
      }
      const curTimeEl = doc.getElementById('pip-cur-time');
      if (curTimeEl) {
        curTimeEl.textContent = formatTime(currentTime);
      }
    }

    const playBtn = doc.getElementById('pip-play-btn');
    if (playBtn) {
      playBtn.innerHTML = isPlaying ? ICON_PAUSE : ICON_PLAY;
      playBtn.title = isPlaying ? 'Pause' : 'Play';
    }

    if (isMuted !== undefined) {
      const muteBtn = doc.getElementById('pip-mute-btn');
      if (muteBtn) {
        muteBtn.innerHTML = isMuted ? ICON_MUTE : ICON_UNMUTE;
        muteBtn.title = isMuted ? 'Unmute' : 'Mute';
        muteBtn.className = isMuted ? 'pip-btn pip-btn-muted' : 'pip-btn';
      }
    }
  } catch {}
}
