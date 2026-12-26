'use strict';

(() => {
  const APP_ID = 'delay-mirror';
  const STORAGE_LANG_KEY = APP_ID + '.language';
  const STORAGE_PREFS_KEY = APP_ID + '.prefs';
  const SCHEMA_VERSION = 1;
  const CANONICAL_URL = 'https://peterkuo.github.io/delay-mirror/';

  // Strict engineering guardrails for iOS Safari RAM safety (~5–10 MB ceiling).
  const MAX_WIDTH = 640;
  const MAX_HEIGHT = 480;
  const MAX_AREA = MAX_WIDTH * MAX_HEIGHT;
  const TARGET_FPS = 15;
  const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
  const DELAY_OPTIONS = [3, 5, 10];
  const DEFAULT_DELAY_SEC = 5;
  const MAX_DELAY_SEC = 10;
  const MAX_FRAMES = TARGET_FPS * MAX_DELAY_SEC + 15; // 165 frames (~1s headroom so 10s delay never starves)
  const MAX_BUFFER_BYTES = 10 * 1024 * 1024; // 10 MB hard ceiling
  const ZOOM_STEPS = [1, 1.5, 2, 3];

  const DEFAULT_PREFS = Object.freeze({
    schemaVersion: SCHEMA_VERSION,
    delaySec: DEFAULT_DELAY_SEC,
    mirrorFront: true,
    mirrorRear: false
  });

  const el = id => document.getElementById(id);

  // Crash recovery escape hatch (must not depend on app state).
  function showCrashBanner() {
    const banner = el('crashBanner');
    if (banner) banner.hidden = false;
  }
  window.addEventListener('error', event => {
    // Ignore benign cross-origin / ResizeObserver notifications.
    if (event.message && /ResizeObserver/i.test(event.message)) return;
    showCrashBanner();
  });
  window.addEventListener('unhandledrejection', () => {
    showCrashBanner();
  });

  // Safe storage helpers: only getItem / setItem / removeItem inside try/catch.
  function readStorage(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function writeStorage(key, value) {
    try { localStorage.setItem(key, value); return true; } catch { return false; }
  }
  function deleteStorage(key) {
    try { localStorage.removeItem(key); return true; } catch { return false; }
  }

  function loadPrefs() {
    const raw = readStorage(STORAGE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PREFS };
      const delaySec = DELAY_OPTIONS.includes(Number(parsed.delaySec))
        ? Number(parsed.delaySec)
        : DEFAULT_DELAY_SEC;
      return {
        schemaVersion: SCHEMA_VERSION,
        delaySec,
        mirrorFront: typeof parsed.mirrorFront === 'boolean' ? parsed.mirrorFront : DEFAULT_PREFS.mirrorFront,
        mirrorRear: typeof parsed.mirrorRear === 'boolean' ? parsed.mirrorRear : DEFAULT_PREFS.mirrorRear
      };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  function savePrefs() {
    writeStorage(STORAGE_PREFS_KEY, JSON.stringify(prefs));
  }

  let prefs = loadPrefs();
  let langChoice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  if (!langChoice) langChoice = matchLanguage(readStorage(STORAGE_LANG_KEY));

  // DOM references
  const languageSelect = el('language');
  const helpBtn = el('help');
  const helpDialog = el('helpDialog');
  const closeBtn = el('close');
  const crashResetBtn = el('crashReset');
  const mirrorCanvas = el('mirrorCanvas');
  const mirrorCtx = mirrorCanvas.getContext('2d');
  const idleOverlay = el('idleOverlay');
  const overlayMessage = el('overlayMessage');
  const startCamBtn = el('startCam');
  const startTestBtn = el('startTest');
  const stopCamBtn = el('stopCam');
  const stopLabel = el('stopLabel');
  const idleBar = el('idleBar');
  const scrubRow = el('scrubRow');
  const statusPill = el('statusPill');
  const statusDot = el('statusDot');
  const statusText = el('statusText');
  const modeBadge = el('modeBadge');
  const zoomBadge = el('zoomBadge');
  const bufferBar = el('bufferBar');
  const bufferFill = el('bufferFill');
  const toastEl = el('toast');
  const scrubInput = el('scrub');
  const scrubOldest = el('scrubOldest');
  const scrubCurrent = el('scrubCurrent');
  const scrubNewest = el('scrubNewest');
  const stepBackBtn = el('stepBack');
  const stepForwardBtn = el('stepForward');
  const delayBtns = [el('delay3'), el('delay5'), el('delay10')];
  const togglePauseBtn = el('togglePause');
  const pauseIcon = el('pauseIcon');
  const playIcon = el('playIcon');
  const pauseLabel = el('pauseLabel');
  const flipCamBtn = el('flipCam');
  const toggleMirrorBtn = el('toggleMirror');
  const toggleZoomBtn = el('toggleZoom');
  const zoomLabel = el('zoomLabel');
  const shareAppBtn = el('shareApp');
  const shareStatus = el('shareStatus');
  const shareUrlBox = el('shareUrlBox');
  const bufferStats = el('bufferStats');
  const prefMirrorFront = el('prefMirrorFront');
  const prefMirrorRear = el('prefMirrorRear');
  const resetPrefsBtn = el('resetPrefs');

  // Offscreen video element + strictly bounded capture canvas (never stored in DOM).
  const videoEl = document.createElement('video');
  videoEl.muted = true;
  videoEl.playsInline = true;
  videoEl.autoplay = false;
  videoEl.setAttribute('playsinline', '');
  videoEl.setAttribute('muted', '');

  const captureCanvas = document.createElement('canvas');
  captureCanvas.width = MAX_WIDTH;
  captureCanvas.height = MAX_HEIGHT;
  const captureCtx = captureCanvas.getContext('2d', { alpha: false });

  // Runtime state
  let mode = 'idle'; // 'idle' | 'camera' | 'test'
  let stream = null;
  let facing = 'user'; // 'user' | 'environment'
  let mirrored = prefs.mirrorFront;
  let delaySec = prefs.delaySec;
  let paused = false;
  let pausedAtMs = 0;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let toastTimer = null;
  let stopArmed = false;
  let stopArmTimer = null;
  let rafId = null;
  let lastCaptureMs = 0;
  let testStartMs = 0;
  let testFrameSeq = 0;
  let encoding = false;
  let sessionToken = 0;
  let renderTicket = 0;
  let lastDisplayedFrameIndex = -1;
  let currentFrameSource = null; // ImageBitmap or HTMLImageElement (only 1 retained!)
  let currentFrameIsBitmap = false;
  let currentImageObjectUrl = null;
  let scrubIndex = -1; // >= 0 when paused/scrubbing
  let cameraCountKnown = null;
  let overlayIsError = false;
  let overlayErrorKey = null;

  // Bounded Ring Buffer (stores compressed JPEG Blobs only).
  let ring = []; // array of { blob, bytes, ts }
  let totalBufferBytes = 0;
  let jpegQuality = 0.72;
  let capW = MAX_WIDTH;
  let capH = MAX_HEIGHT;

  // Pointer gesture tracking for zoom & pan
  const pointers = new Map();
  let lastTapMs = 0;
  let lastPinchDist = 0;

  function activeLang() {
    return langChoice || detectLanguage(navigator.languages, navigator.language);
  }

  function t(key, vars) {
    const code = activeLang();
    const dict = messages[code] || messages.en;
    let text = dict[key] ?? messages.en[key] ?? key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replaceAll('{' + k + '}', String(v));
      }
    }
    return text;
  }

  function formatSec(sec) {
    return sec.toFixed(1) + 's';
  }

  function formatMb(bytes) {
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    if (typeof toastEl.showPopover === 'function') {
      try {
        if (!toastEl.matches(':popover-open')) toastEl.showPopover();
      } catch {}
    }
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
      if (typeof toastEl.hidePopover === 'function') {
        try {
          if (toastEl.matches(':popover-open')) toastEl.hidePopover();
        } catch {}
      }
    }, 2000);
  }

  function disarmStop() {
    stopArmed = false;
    clearTimeout(stopArmTimer);
    stopArmTimer = null;
    stopCamBtn.classList.remove('armed');
    if (stopLabel) stopLabel.textContent = t('stop');
  }

  function setOverlay(show, errorKey) {
    idleOverlay.hidden = !show;
    overlayIsError = Boolean(errorKey);
    overlayErrorKey = errorKey || null;
    overlayMessage.classList.toggle('error', overlayIsError);
    overlayMessage.textContent = overlayIsError ? t(overlayErrorKey) : t('idleHint');
    mirrorCanvas.classList.toggle('idle', show);
  }

  function isSessionActive() {
    return mode !== 'idle';
  }
  window.isSessionActive = isSessionActive;

  function translate() {
    const code = activeLang();
    const dict = messages[code] || messages.en;
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = dict.appName || 'Delay Mirror';
    languageSelect.options[0].textContent = dict.auto;
    languageSelect.value = langChoice || 'auto';
    el('version').textContent = RELEASE;
    for (const id of ['language', 'help', 'close']) {
      const node = el(id);
      if (node) node.setAttribute('aria-label', dict[id] || messages.en[id]);
    }
    for (const node of document.querySelectorAll('[data-text]')) {
      const key = node.dataset.text;
      if (dict[key] !== undefined) node.textContent = dict[key];
      else if (messages.en[key] !== undefined) node.textContent = messages.en[key];
    }
    // Dynamic aria-labels
    stepBackBtn.setAttribute('aria-label', t('prevFrame'));
    stepForwardBtn.setAttribute('aria-label', t('nextFrame'));
    scrubInput.setAttribute('aria-label', t('timelineLabel'));
    flipCamBtn.setAttribute('aria-label', t('switchCamera'));
    toggleMirrorBtn.setAttribute('aria-label', t('mirrorToggle'));
    toggleZoomBtn.setAttribute('aria-label', t('zoomCycle'));
    zoomBadge.setAttribute('aria-label', t('resetZoom'));
    stopCamBtn.setAttribute('aria-label', t('stopCamera'));
    el('stage').setAttribute('aria-label', t('mirrorViewport'));
    mirrorCanvas.setAttribute('aria-label', t('mirrorViewport'));
    shareUrlBox.setAttribute('aria-label', t('shareUrlLabel'));
    if (overlayIsError && overlayErrorKey) {
      overlayMessage.textContent = t(overlayErrorKey);
    }
    updateControlsUI();
    updateStatusUI();
  }

  // Initialize language dropdown
  languageSelect.add(new Option('', 'auto'));
  for (const [code, dict] of Object.entries(messages)) {
    languageSelect.add(new Option(dict.name, code));
  }
  languageSelect.onchange = () => {
    langChoice = matchLanguage(languageSelect.value);
    if (langChoice) writeStorage(STORAGE_LANG_KEY, langChoice);
    else deleteStorage(STORAGE_LANG_KEY);
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url);
    }
    translate();
  };
  window.addEventListener('languagechange', () => {
    if (!langChoice) translate();
  });

  // Buffer helpers
  function releaseCurrentFrame() {
    if (currentFrameIsBitmap && currentFrameSource && typeof currentFrameSource.close === 'function') {
      try { currentFrameSource.close(); } catch {}
    }
    currentFrameSource = null;
    currentFrameIsBitmap = false;
    if (currentImageObjectUrl) {
      try { URL.revokeObjectURL(currentImageObjectUrl); } catch {}
      currentImageObjectUrl = null;
    }
  }

  function clearBuffer() {
    ring = [];
    totalBufferBytes = 0;
    lastDisplayedFrameIndex = -1;
    scrubIndex = -1;
    jpegQuality = 0.72;
    releaseCurrentFrame();
    updateBufferStatsUI();
  }

  function adjustAdaptiveQuality() {
    if (ring.length < 15) return;
    const avg = totalBufferBytes / ring.length;
    if (avg > 65000 && jpegQuality > 0.52) jpegQuality = 0.52;
    else if (avg > 52000 && jpegQuality > 0.62) jpegQuality = 0.62;
    else if (avg < 32000 && jpegQuality < 0.72) jpegQuality = 0.72;
  }

  function pushFrame(blob, ts) {
    if (!blob) return;
    const wasEmpty = ring.length === 0;
    const bytes = blob.size || 0;
    ring.push({ blob, bytes, ts });
    totalBufferBytes += bytes;
    while (ring.length > MAX_FRAMES || (totalBufferBytes > MAX_BUFFER_BYTES && ring.length > 1)) {
      const evicted = ring.shift();
      totalBufferBytes = Math.max(0, totalBufferBytes - (evicted?.bytes || 0));
      if (paused && scrubIndex > 0) scrubIndex--;
    }
    adjustAdaptiveQuality();
    if (wasEmpty && mode !== 'idle') {
      togglePauseBtn.disabled = false;
    }
  }

  function computeCaptureSize(srcW, srcH) {
    if (!srcW || !srcH) return { w: MAX_WIDTH, h: MAX_HEIGHT };
    const landscape = srcW >= srcH;
    const targetLong = landscape ? MAX_WIDTH : MAX_HEIGHT;
    const targetShort = landscape ? MAX_HEIGHT : MAX_WIDTH;
    let scale = 1;
    const longSide = Math.max(srcW, srcH);
    const shortSide = Math.min(srcW, srcH);
    if (longSide > targetLong) scale = Math.min(scale, targetLong / longSide);
    if (shortSide > targetShort) scale = Math.min(scale, targetShort / shortSide);
    if (srcW * srcH * scale * scale > MAX_AREA) {
      scale = Math.min(scale, Math.sqrt(MAX_AREA / (srcW * srcH)));
    }
    const w = Math.max(2, Math.round((srcW * scale) / 2) * 2);
    const h = Math.max(2, Math.round((srcH * scale) / 2) * 2);
    return { w, h };
  }

  function syncCanvasSize(w, h) {
    if (capW === w && capH === h && mirrorCanvas.width === w && mirrorCanvas.height === h) return;
    capW = w;
    capH = h;
    captureCanvas.width = w;
    captureCanvas.height = h;
    mirrorCanvas.width = w;
    mirrorCanvas.height = h;
  }

  // Clamp zoom pan so frame never leaves viewport.
  function clampPan() {
    if (zoom <= 1) {
      panX = 0;
      panY = 0;
      return;
    }
    const maxPanX = ((mirrorCanvas.width * zoom) - mirrorCanvas.width) / 2;
    const maxPanY = ((mirrorCanvas.height * zoom) - mirrorCanvas.height) / 2;
    panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
    panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
  }

  function drawSourceToMirror(source, srcW, srcH, dimmed) {
    const cw = mirrorCanvas.width;
    const ch = mirrorCanvas.height;
    mirrorCtx.save();
    mirrorCtx.fillStyle = '#151917';
    mirrorCtx.fillRect(0, 0, cw, ch);
    mirrorCtx.translate(cw / 2 + panX, ch / 2 + panY);
    mirrorCtx.scale(mirrored ? -zoom : zoom, zoom);

    // Draw fitting cleanly inside cw × ch while preserving aspect ratio.
    const ratio = Math.min(cw / (srcW || cw), ch / (srcH || ch));
    const dw = (srcW || cw) * ratio;
    const dh = (srcH || ch) * ratio;
    mirrorCtx.drawImage(source, -dw / 2, -dh / 2, dw, dh);
    mirrorCtx.restore();

    if (dimmed) {
      mirrorCtx.save();
      mirrorCtx.fillStyle = 'rgba(18, 22, 20, 0.42)';
      mirrorCtx.fillRect(0, 0, cw, ch);
      mirrorCtx.restore();
    }
  }

  function clearMirrorCanvas() {
    mirrorCtx.save();
    mirrorCtx.fillStyle = '#151917';
    mirrorCtx.fillRect(0, 0, mirrorCanvas.width, mirrorCanvas.height);
    mirrorCtx.restore();
  }

  function renderCurrentFrame(dimmed = false) {
    if (!currentFrameSource) return;
    const w = currentFrameSource.width || currentFrameSource.naturalWidth || capW;
    const h = currentFrameSource.height || currentFrameSource.naturalHeight || capH;
    drawSourceToMirror(currentFrameSource, w, h, dimmed);
  }

  // Decode a JPEG Blob safely with latest-ticket cancellation (zero leaks!).
  function showBufferedFrame(index) {
    if (index < 0 || index >= ring.length) return;
    const entry = ring[index];
    if (!entry) return;
    lastDisplayedFrameIndex = index;
    const ticket = ++renderTicket;

    if (typeof createImageBitmap === 'function') {
      createImageBitmap(entry.blob)
        .then(bitmap => {
          if (ticket !== renderTicket || mode === 'idle') {
            try { bitmap.close(); } catch {}
            return;
          }
          releaseCurrentFrame();
          currentFrameSource = bitmap;
          currentFrameIsBitmap = true;
          drawSourceToMirror(bitmap, bitmap.width, bitmap.height, false);
        })
        .catch(() => {
          if (ticket !== renderTicket || mode === 'idle') return;
          decodeWithImage(entry.blob, ticket);
        });
    } else {
      decodeWithImage(entry.blob, ticket);
    }
  }

  function decodeWithImage(blob, ticket) {
    let url = null;
    try { url = URL.createObjectURL(blob); } catch { return; }
    const img = new Image();
    img.onload = () => {
      if (ticket !== renderTicket || mode === 'idle') {
        try { URL.revokeObjectURL(url); } catch {}
        return;
      }
      releaseCurrentFrame();
      currentFrameSource = img;
      currentFrameIsBitmap = false;
      currentImageObjectUrl = url;
      drawSourceToMirror(img, img.naturalWidth, img.naturalHeight, false);
    };
    img.onerror = () => {
      try { URL.revokeObjectURL(url); } catch {}
    };
    img.setAttribute('src', url);
  }

  // Optical calibration test scene (for camera-free testing & offline verification).
  function drawTestSceneFrame(nowMs) {
    const w = 640;
    const h = 480;
    syncCanvasSize(w, h);
    const ctx = captureCtx;
    const elapsed = (nowMs - testStartMs) / 1000;

    // Matte dark studio backdrop
    ctx.fillStyle = '#191d1b';
    ctx.fillRect(0, 0, w, h);

    // Subtle optical grid hairlines
    ctx.strokeStyle = 'rgba(242, 240, 234, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 80; x < w; x += 80) {
      ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke();
    }
    for (let y = 80; y < h; y += 80) {
      ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); ctx.stroke();
    }

    // Rule-of-thirds corner brackets (inset clear of HUD pills)
    ctx.strokeStyle = 'rgba(215, 228, 222, 0.24)';
    ctx.lineWidth = 2;
    const m = 54;
    const bl = 20;
    ctx.beginPath();
    ctx.moveTo(m, m + bl); ctx.lineTo(m, m); ctx.lineTo(m + bl, m);
    ctx.moveTo(w - m - bl, m); ctx.lineTo(w - m, m); ctx.lineTo(w - m, m + bl);
    ctx.moveTo(m, h - m - bl); ctx.lineTo(m, h - m); ctx.lineTo(m + bl, h - m);
    ctx.moveTo(w - m - bl, h - m); ctx.lineTo(w - m, h - m); ctx.lineTo(w - m, h - m - bl);
    ctx.stroke();

    // Left: rotating architectural silhouette (head & shoulders + asymmetric hair clip / L-R indicator)
    const cx = 215;
    const cy = 248;
    const angle = elapsed * 0.7;
    const sway = Math.sin(angle);
    const showingBack = Math.cos(angle) < 0;

    // Shoulders
    ctx.fillStyle = showingBack ? '#355047' : '#2d453d';
    ctx.beginPath();
    ctx.ellipse(cx, cy + 106, 94, 62, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(242, 240, 234, 0.24)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Neck
    ctx.fillStyle = '#3d584f';
    ctx.fillRect(cx - 18, cy + 28, 36, 36);

    // Head
    ctx.fillStyle = showingBack ? '#2c413a' : '#d8d5cc';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 16, 48, 60, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(242, 240, 234, 0.35)';
    ctx.stroke();

    // Asymmetric side hair-clip marker (clear of eyes) so Mirror toggle is immediately verifiable
    const markerX = cx + sway * 16 + 30;
    ctx.fillStyle = '#e3b358';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(markerX - 9, cy - 56, 18, 8, 4);
    else ctx.rect(markerX - 9, cy - 56, 18, 8);
    ctx.fill();

    // Hair / crown orientation lines
    if (showingBack) {
      ctx.strokeStyle = 'rgba(227, 179, 88, 0.75)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - 24, cy - 12);
      ctx.lineTo(cx + 24, cy - 12);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#252a27';
      ctx.beginPath();
      ctx.arc(cx - 14 + sway * 10, cy - 22, 4, 0, Math.PI * 2);
      ctx.arc(cx + 14 + sway * 10, cy - 22, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // L / R orientation labels on shoulders (clear proof of horizontal mirroring!)
    ctx.fillStyle = '#f2f0ea';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('L', cx - 64, cy + 128);
    ctx.fillText('R', cx + 64, cy + 128);
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillStyle = '#aeb6b1';
    ctx.fillText(showingBack ? 'BACK VIEW' : 'FRONT VIEW', cx, cy + 166);

    // Right: high-contrast sweep clock dial (makes exact 3s/5s/10s delay unmistakable!)
    const dialX = 455;
    const dialY = 215;
    const rad = 104;

    ctx.fillStyle = '#222724';
    ctx.beginPath();
    ctx.arc(dialX, dialY, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6cc4a1';
    ctx.lineWidth = 3;
    ctx.stroke();

    // 12 tick marks
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
      const inner = i % 3 === 0 ? rad - 18 : rad - 10;
      ctx.strokeStyle = i % 3 === 0 ? '#f2f0ea' : 'rgba(242, 240, 234, 0.4)';
      ctx.lineWidth = i % 3 === 0 ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(dialX + Math.cos(a) * inner, dialY + Math.sin(a) * inner);
      ctx.lineTo(dialX + Math.cos(a) * (rad - 4), dialY + Math.sin(a) * (rad - 4));
      ctx.stroke();
    }

    // Sweep hand (1 rotation every 12 seconds for crisp delay comparison)
    const sweepAngle = (elapsed / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = '#e3b358';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(dialX, dialY);
    ctx.lineTo(dialX + Math.cos(sweepAngle) * (rad - 24), dialY + Math.sin(sweepAngle) * (rad - 24));
    ctx.stroke();
    ctx.fillStyle = '#f2f0ea';
    ctx.beginPath();
    ctx.arc(dialX, dialY, 6, 0, Math.PI * 2);
    ctx.fill();

    // Digital timestamp & frame sequence
    const totalTenths = Math.floor(elapsed * 10);
    const secs = Math.floor(totalTenths / 10) % 60;
    const mins = Math.floor(totalTenths / 600) % 60;
    const tenths = totalTenths % 10;
    const clockStr =
      String(mins).padStart(2, '0') + ':' +
      String(secs).padStart(2, '0') + '.' + tenths;

    ctx.fillStyle = '#f2f0ea';
    ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(clockStr, dialX, dialY + rad + 48);

    ctx.fillStyle = '#aeb6b1';
    ctx.font = '500 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('FRAME #' + String(testFrameSeq).padStart(4, '0') + '  ·  ' + facing.toUpperCase(), dialX, dialY + rad + 74);

    // Subtle top label inside calibration frame
    ctx.fillStyle = 'rgba(215, 228, 222, 0.52)';
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('TEST SCENE · DELAY CALIBRATION', 38, h - 38);
  }

  function encodeCurrentCapture(ts, activeToken) {
    if (encoding || mode === 'idle' || paused) return;
    if (typeof captureCanvas.toBlob !== 'function') return;
    encoding = true;
    try {
      captureCanvas.toBlob(blob => {
        encoding = false;
        if (activeToken !== sessionToken || mode === 'idle' || paused) return;
        pushFrame(blob, ts);
      }, 'image/jpeg', jpegQuality);
    } catch {
      encoding = false;
    }
  }

  function findDelayedIndex(nowMs) {
    if (!ring.length) return -1;
    const targetTs = nowMs - delaySec * 1000;
    if (ring[0].ts > targetTs) return -1; // still filling delay window
    for (let i = ring.length - 1; i >= 0; i--) {
      if (ring[i].ts <= targetTs) return i;
    }
    return 0;
  }

  function updateBufferStatsUI() {
    if (bufferStats) {
      bufferStats.textContent = ring.length + ' / ' + MAX_FRAMES + ' · ' + formatMb(totalBufferBytes);
    }
  }

  function updateScrubUI(nowMs) {
    const active = mode !== 'idle' && ring.length > 0;
    scrubInput.disabled = !active;
    stepBackBtn.disabled = !active;
    stepForwardBtn.disabled = !active;
    togglePauseBtn.disabled = !active;

    if (!active) {
      scrubInput.min = '0';
      scrubInput.max = '0';
      scrubInput.value = '0';
      scrubOldest.textContent = '-0.0s';
      scrubCurrent.textContent = '0.0s · 0/0';
      scrubNewest.textContent = t('now');
      return;
    }

    const maxIdx = ring.length - 1;
    const refTs = paused ? pausedAtMs : nowMs;
    const oldestSec = Math.max(0, (refTs - ring[0].ts) / 1000);
    scrubOldest.textContent = '-' + formatSec(oldestSec);
    scrubNewest.textContent = t('now');
    scrubInput.min = '0';
    scrubInput.max = String(maxIdx);

    const displayIdx = paused
      ? Math.max(0, Math.min(maxIdx, scrubIndex))
      : Math.max(0, Math.min(maxIdx, lastDisplayedFrameIndex >= 0 ? lastDisplayedFrameIndex : maxIdx));

    if (document.activeElement !== scrubInput) {
      scrubInput.value = String(displayIdx);
    }

    const offsetSec = Math.max(0, (refTs - ring[displayIdx].ts) / 1000);
    scrubCurrent.textContent = '-' + formatSec(offsetSec) + ' · ' + (displayIdx + 1) + '/' + ring.length;
  }

  function updateStatusUI(nowMs = performance.now()) {
    const active = mode !== 'idle';
    statusPill.hidden = !active;
    stopCamBtn.hidden = !active;
    modeBadge.hidden = mode !== 'test';
    zoomBadge.hidden = !active || zoom <= 1.01;
    zoomBadge.textContent = zoom.toFixed(1).replace(/\.0$/, '') + '×';

    if (!active) {
      bufferBar.hidden = true;
      return;
    }

    if (paused) {
      statusDot.className = 'status-dot paused';
      const idx = Math.max(0, Math.min(ring.length - 1, scrubIndex));
      const offsetSec = ring.length ? Math.max(0, (pausedAtMs - ring[idx].ts) / 1000) : 0;
      statusText.textContent = t('statusPaused', { sec: offsetSec.toFixed(1) });
      bufferBar.hidden = true;
      return;
    }

    const delayedIdx = findDelayedIndex(nowMs);
    if (delayedIdx < 0) {
      const elapsedSec = ring.length ? Math.max(0, (nowMs - ring[0].ts) / 1000) : 0;
      const pct = Math.max(0, Math.min(100, (elapsedSec / delaySec) * 100));
      statusDot.className = 'status-dot filling';
      statusText.textContent = t('statusFilling', {
        cur: elapsedSec.toFixed(1),
        total: delaySec.toFixed(1)
      });
      bufferBar.hidden = false;
      bufferFill.style.width = pct.toFixed(1) + '%';
    } else {
      const actualSec = Math.max(0, (nowMs - ring[delayedIdx].ts) / 1000);
      statusDot.className = 'status-dot';
      statusText.textContent = t('statusDelayed', { sec: actualSec.toFixed(1) });
      bufferBar.hidden = true;
    }
  }

  function updateControlsUI() {
    const active = mode !== 'idle';
    if (idleBar) idleBar.hidden = active;
    if (scrubRow) scrubRow.hidden = !active;
    startCamBtn.hidden = active;
    togglePauseBtn.hidden = !active;
    toggleZoomBtn.disabled = !active;

    for (const btn of delayBtns) {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.delay) === delaySec));
    }
    togglePauseBtn.disabled = !active || ring.length === 0;
    togglePauseBtn.setAttribute('aria-pressed', String(paused));
    pauseIcon.hidden = paused;
    playIcon.hidden = !paused;
    pauseLabel.textContent = paused ? t('resume') : t('pause');
    togglePauseBtn.setAttribute('aria-label', paused ? t('resume') : t('pause'));
    toggleMirrorBtn.setAttribute('aria-pressed', String(mirrored));
    zoomLabel.textContent = zoom.toFixed(1).replace(/\.0$/, '') + '×';
    if (stopLabel && !stopArmed) stopLabel.textContent = t('stop');
    prefMirrorFront.checked = prefs.mirrorFront;
    prefMirrorRear.checked = prefs.mirrorRear;
    updateBufferStatsUI();
  }

  function stopLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function tick(nowMs) {
    rafId = null;
    if (mode === 'idle') return;
    if (!document.hidden && !paused) {
      // Capture at strictly throttled 15 fps
      const shouldCapture = lastCaptureMs === 0 || (nowMs - lastCaptureMs) >= FRAME_INTERVAL_MS;
      let capturedLive = false;
      if (mode === 'camera') {
        if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          const { w, h } = computeCaptureSize(videoEl.videoWidth, videoEl.videoHeight);
          syncCanvasSize(w, h);
          if (shouldCapture) {
            captureCtx.drawImage(videoEl, 0, 0, w, h);
            lastCaptureMs = nowMs;
            encodeCurrentCapture(nowMs, sessionToken);
            capturedLive = true;
          }
        }
      } else if (mode === 'test') {
        if (shouldCapture) {
          testFrameSeq++;
          drawTestSceneFrame(nowMs);
          lastCaptureMs = nowMs;
          encodeCurrentCapture(nowMs, sessionToken);
          capturedLive = true;
        }
      }

      // Playback: either delayed frame from buffer or dimmed live preview while filling.
      const delayedIdx = findDelayedIndex(nowMs);
      if (delayedIdx >= 0) {
        if (delayedIdx !== lastDisplayedFrameIndex) {
          showBufferedFrame(delayedIdx);
        }
      } else if (mode === 'camera' && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
        drawSourceToMirror(videoEl, videoEl.videoWidth, videoEl.videoHeight, true);
      } else if (mode === 'test' && capturedLive) {
        drawSourceToMirror(captureCanvas, capW, capH, true);
      }

      updateStatusUI(nowMs);
      updateScrubUI(nowMs);
      if (capturedLive) updateBufferStatsUI();
    }
    rafId = requestAnimationFrame(tick);
  }

  function startLoop() {
    stopLoop();
    rafId = requestAnimationFrame(tick);
  }

  function stopTracks() {
    if (stream) {
      try {
        for (const track of stream.getTracks()) {
          try { track.stop(); } catch {}
        }
      } catch {}
      stream = null;
    }
    try { videoEl.srcObject = null; } catch {}
  }

  function stopSession(errorKey) {
    sessionToken++;
    disarmStop();
    stopLoop();
    stopTracks();
    mode = 'idle';
    paused = false;
    zoom = 1;
    panX = 0;
    panY = 0;
    clearBuffer();
    clearMirrorCanvas();
    setOverlay(true, errorKey);
    updateControlsUI();
    updateStatusUI();
    updateScrubUI(performance.now());
  }

  function mapCameraError(err) {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'errPermission';
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'errNoCamera';
    if (name === 'NotReadableError' || name === 'TrackStartError') return 'errInUse';
    return 'errGeneric';
  }

  async function requestCameraStream(targetFacing) {
    const primaryConstraints = {
      audio: false,
      video: {
        facingMode: { ideal: targetFacing },
        width: { ideal: MAX_WIDTH },
        height: { ideal: MAX_HEIGHT },
        frameRate: { ideal: TARGET_FPS }
      }
    };
    try {
      return await navigator.mediaDevices.getUserMedia(primaryConstraints);
    } catch (err) {
      if (err?.name === 'OverconstrainedError' || err?.name === 'ConstraintNotSatisfiedError') {
        return await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: targetFacing } }
        });
      }
      throw err;
    }
  }

  async function refreshCameraCount() {
    if (!navigator.mediaDevices?.enumerateDevices) return null;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      cameraCountKnown = devices.filter(d => d.kind === 'videoinput').length;
      return cameraCountKnown;
    } catch {
      return null;
    }
  }

  async function startCamera(targetFacing = facing) {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      stopSession('errHttps');
      return;
    }
    const myToken = ++sessionToken;
    stopLoop();
    stopTracks();
    clearBuffer();
    paused = false;
    setOverlay(false);

    try {
      const nextStream = await requestCameraStream(targetFacing);
      if (myToken !== sessionToken) {
        for (const tr of nextStream.getTracks()) {
          try { tr.stop(); } catch {}
        }
        return;
      }
      stream = nextStream;
      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() || {};
      if (settings.facingMode === 'user' || settings.facingMode === 'environment') {
        facing = settings.facingMode;
      } else {
        facing = targetFacing;
      }
      mirrored = facing === 'user' ? prefs.mirrorFront : prefs.mirrorRear;
      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});
      if (myToken !== sessionToken) {
        stopTracks();
        return;
      }
      mode = 'camera';
      lastCaptureMs = 0;
      refreshCameraCount();
      updateControlsUI();
      updateStatusUI();
      updateScrubUI(performance.now());
      startLoop();
    } catch (err) {
      if (myToken !== sessionToken) return;
      stopSession(mapCameraError(err));
    }
  }

  function startTestScene() {
    sessionToken++;
    stopLoop();
    stopTracks();
    clearBuffer();
    mode = 'test';
    paused = false;
    zoom = 1;
    panX = 0;
    panY = 0;
    testStartMs = performance.now();
    lastCaptureMs = 0;
    testFrameSeq = 0;
    // Start calibration scene unmirrored so clock digits & L/R markers read naturally;
    // toggling Mirror immediately flips the image horizontally for verification.
    mirrored = false;
    setOverlay(false);
    // Render first calibration frame synchronously so viewport is alive right away.
    testFrameSeq = 1;
    drawTestSceneFrame(testStartMs);
    drawSourceToMirror(captureCanvas, capW, capH, true);
    encodeCurrentCapture(testStartMs, sessionToken);
    lastCaptureMs = testStartMs;
    updateControlsUI();
    updateStatusUI(testStartMs);
    updateScrubUI(testStartMs);
    startLoop();
  }

  function setDelay(sec) {
    if (!DELAY_OPTIONS.includes(sec)) return;
    delaySec = sec;
    prefs.delaySec = sec;
    savePrefs();
    lastDisplayedFrameIndex = -1;
    if (paused && ring.length) {
      showBufferedFrame(Math.max(0, Math.min(ring.length - 1, scrubIndex)));
    }
    updateControlsUI();
    updateStatusUI(performance.now());
    updateScrubUI(performance.now());
    showToast(t('toastDelay', { sec }));
  }

  function pauseAt(index) {
    if (mode === 'idle' || !ring.length) return;
    if (!paused) {
      paused = true;
      pausedAtMs = performance.now();
      stopLoop();
    }
    scrubIndex = Math.max(0, Math.min(ring.length - 1, index));
    showBufferedFrame(scrubIndex);
    updateControlsUI();
    updateStatusUI(pausedAtMs);
    updateScrubUI(pausedAtMs);
  }

  function togglePause() {
    if (mode === 'idle' || !ring.length) return;
    if (!paused) {
      const delayedIdx = findDelayedIndex(performance.now());
      const startIdx = delayedIdx >= 0 ? delayedIdx : ring.length - 1;
      pauseAt(startIdx);
    } else {
      const shiftMs = Math.max(0, performance.now() - pausedAtMs);
      // Shift ring timestamps forward so delay playback resumes seamlessly without gaps.
      for (const item of ring) item.ts += shiftMs;
      if (mode === 'test') testStartMs += shiftMs;
      paused = false;
      scrubIndex = -1;
      lastDisplayedFrameIndex = -1;
      lastCaptureMs = 0;
      updateControlsUI();
      updateStatusUI(performance.now());
      updateScrubUI(performance.now());
      startLoop();
    }
  }

  function stepFrame(delta) {
    if (mode === 'idle' || !ring.length) return;
    const base = paused
      ? scrubIndex
      : (lastDisplayedFrameIndex >= 0 ? lastDisplayedFrameIndex : ring.length - 1);
    pauseAt(base + delta);
  }

  function toggleMirror() {
    mirrored = !mirrored;
    if (mode !== 'test') {
      if (facing === 'user') prefs.mirrorFront = mirrored;
      else prefs.mirrorRear = mirrored;
      savePrefs();
    }
    // Apply immediately even when paused!
    if (paused && currentFrameSource) {
      renderCurrentFrame(false);
    } else if (mode === 'test' && currentFrameSource) {
      renderCurrentFrame(findDelayedIndex(performance.now()) < 0);
    }
    updateControlsUI();
    showToast(mirrored ? t('toastMirrorOn') : t('toastMirrorOff'));
  }

  function setZoom(nextZoom, resetPan = false) {
    zoom = Math.max(1, Math.min(3, Math.round(nextZoom * 100) / 100));
    if (resetPan || zoom <= 1) {
      panX = 0;
      panY = 0;
    }
    clampPan();
    if (paused && currentFrameSource) {
      renderCurrentFrame(false);
    } else if (mode !== 'idle' && currentFrameSource) {
      renderCurrentFrame(findDelayedIndex(performance.now()) < 0);
    }
    updateControlsUI();
    updateStatusUI(performance.now());
  }

  function cycleZoom() {
    const idx = ZOOM_STEPS.findIndex(z => z > zoom + 0.05);
    const next = idx >= 0 ? ZOOM_STEPS[idx] : ZOOM_STEPS[0];
    setZoom(next, next === 1);
  }

  async function flipCamera() {
    const nextFacing = facing === 'user' ? 'environment' : 'user';
    if (mode === 'test') {
      facing = nextFacing;
      mirrored = facing === 'user' ? prefs.mirrorFront : prefs.mirrorRear;
      if (paused && currentFrameSource) {
        renderCurrentFrame(false);
      } else if (currentFrameSource) {
        renderCurrentFrame(findDelayedIndex(performance.now()) < 0);
      }
      updateControlsUI();
      showToast(facing === 'user' ? t('toastFrontCam') : t('toastRearCam'));
      return;
    }
    if (mode === 'camera') {
      if (cameraCountKnown !== null && cameraCountKnown < 2) {
        await refreshCameraCount();
        if (cameraCountKnown !== null && cameraCountKnown < 2) {
          showToast(t('toastSingleCam'));
          return;
        }
      }
      await startCamera(nextFacing);
      if (mode === 'camera') {
        showToast(facing === 'user' ? t('toastFrontCam') : t('toastRearCam'));
      }
      return;
    }
    // Idle: remember desired camera for next start.
    facing = nextFacing;
    mirrored = facing === 'user' ? prefs.mirrorFront : prefs.mirrorRear;
    updateControlsUI();
    showToast(facing === 'user' ? t('toastFrontCam') : t('toastRearCam'));
  }

  // Share (R053 — placed inside Help dialog for pure personal tool)
  async function shareApp() {
    shareStatus.textContent = '';
    shareUrlBox.hidden = true;
    const shareData = {
      title: t('appName'),
      text: t('shareText'),
      url: CANONICAL_URL
    };
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share(shareData);
        shareStatus.textContent = t('shareDone');
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(CANONICAL_URL);
        shareStatus.textContent = t('shareCopied');
        showToast(t('shareCopied'));
        return;
      } catch {}
    }
    shareUrlBox.hidden = false;
    shareUrlBox.value = CANONICAL_URL;
    shareUrlBox.focus();
    shareUrlBox.select();
    shareStatus.textContent = t('shareFallback');
  }

  // Canvas pointer gestures (double-tap zoom, pinch zoom, drag pan)
  mirrorCanvas.addEventListener('pointerdown', event => {
    if (mode === 'idle') return;
    mirrorCanvas.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      const now = performance.now();
      if (now - lastTapMs < 280) {
        lastTapMs = 0;
        setZoom(zoom > 1.2 ? 1 : 2, zoom > 1.2);
      } else {
        lastTapMs = now;
      }
      if (zoom > 1) mirrorCanvas.classList.add('dragging');
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });

  mirrorCanvas.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    const prev = pointers.get(event.pointerId);
    const next = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, next);

    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (lastPinchDist > 8 && dist > 8) {
        setZoom(zoom * (dist / lastPinchDist));
      }
      lastPinchDist = dist;
      return;
    }

    if (pointers.size === 1 && zoom > 1) {
      const rect = mirrorCanvas.getBoundingClientRect();
      const renderScale = rect.width && rect.height
        ? Math.min(rect.width / mirrorCanvas.width, rect.height / mirrorCanvas.height)
        : 1;
      const invScale = renderScale > 0 ? 1 / renderScale : 1;
      panX += (next.x - prev.x) * invScale;
      panY += (next.y - prev.y) * invScale;
      clampPan();
      if (currentFrameSource) {
        renderCurrentFrame(!paused && findDelayedIndex(performance.now()) < 0);
      }
    }
  });

  function endPointer(event) {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) lastPinchDist = 0;
    if (pointers.size === 0) mirrorCanvas.classList.remove('dragging');
  }
  mirrorCanvas.addEventListener('pointerup', endPointer);
  mirrorCanvas.addEventListener('pointercancel', endPointer);

  mirrorCanvas.addEventListener('wheel', event => {
    if (mode === 'idle') return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.15 : 0.87;
    setZoom(zoom * factor, false);
  }, { passive: false });

  // Event bindings
  startCamBtn.onclick = () => { startCamera(facing); };
  startTestBtn.onclick = () => { startTestScene(); };
  stopCamBtn.onclick = () => {
    if (ring.length > 0 && !stopArmed) {
      stopArmed = true;
      stopCamBtn.classList.add('armed');
      if (stopLabel) stopLabel.textContent = t('stopConfirm');
      showToast(t('toastStopConfirm'));
      clearTimeout(stopArmTimer);
      stopArmTimer = setTimeout(disarmStop, 3000);
      return;
    }
    stopSession();
  };
  zoomBadge.onclick = () => { setZoom(1, true); };

  for (const btn of delayBtns) {
    btn.onclick = () => setDelay(Number(btn.dataset.delay));
  }
  togglePauseBtn.onclick = () => togglePause();
  flipCamBtn.onclick = () => { flipCamera(); };
  toggleMirrorBtn.onclick = () => toggleMirror();
  toggleZoomBtn.onclick = () => cycleZoom();
  stepBackBtn.onclick = () => stepFrame(-1);
  stepForwardBtn.onclick = () => stepFrame(1);

  scrubInput.addEventListener('input', () => {
    if (mode === 'idle' || !ring.length) return;
    pauseAt(Number(scrubInput.value));
  });

  helpBtn.onclick = () => {
    shareStatus.textContent = '';
    shareUrlBox.hidden = true;
    updateBufferStatsUI();
    helpDialog.showModal();
  };

  shareAppBtn.onclick = () => { shareApp(); };

  prefMirrorFront.onchange = () => {
    prefs.mirrorFront = prefMirrorFront.checked;
    savePrefs();
    if (facing === 'user') {
      mirrored = prefs.mirrorFront;
      if (paused && currentFrameSource) renderCurrentFrame(false);
      updateControlsUI();
    }
  };

  prefMirrorRear.onchange = () => {
    prefs.mirrorRear = prefMirrorRear.checked;
    savePrefs();
    if (facing === 'environment') {
      mirrored = prefs.mirrorRear;
      if (paused && currentFrameSource) renderCurrentFrame(false);
      updateControlsUI();
    }
  };

  resetPrefsBtn.onclick = () => {
    prefs = { ...DEFAULT_PREFS };
    savePrefs();
    delaySec = prefs.delaySec;
    mirrored = facing === 'user' ? prefs.mirrorFront : prefs.mirrorRear;
    if (paused && currentFrameSource) renderCurrentFrame(false);
    updateControlsUI();
    updateStatusUI(performance.now());
    showToast(t('toastPrefsReset'));
  };

  crashResetBtn.onclick = () => {
    deleteStorage(STORAGE_PREFS_KEY);
    deleteStorage(STORAGE_LANG_KEY);
    history.go(0);
  };

  // Keyboard shortcuts
  document.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
      event.preventDefault();
      if (helpDialog.open) helpDialog.close();
      else {
        updateBufferStatsUI();
        helpDialog.showModal();
      }
      return;
    }

    if (event.key === 'Escape') {
      if (!helpDialog.open && zoom > 1) {
        event.preventDefault();
        setZoom(1, true);
      }
      return;
    }

    if (helpDialog.open) return;

    if (event.key === ' ' || event.key === 'Enter') {
      if (mode === 'idle' && tag !== 'BUTTON') {
        event.preventDefault();
        startCamera(facing);
      } else if (event.key === ' ' && mode !== 'idle' && ring.length) {
        event.preventDefault();
        togglePause();
      }
    } else if (event.key === 'ArrowLeft') {
      if (mode !== 'idle' && ring.length) {
        event.preventDefault();
        stepFrame(-1);
      }
    } else if (event.key === 'ArrowRight') {
      if (mode !== 'idle' && ring.length) {
        event.preventDefault();
        stepFrame(1);
      }
    } else if (event.key === '1') {
      setDelay(3);
    } else if (event.key === '2') {
      setDelay(5);
    } else if (event.key === '3') {
      setDelay(10);
    } else if (event.key.toLowerCase() === 'm') {
      toggleMirror();
    } else if (event.key.toLowerCase() === 'z') {
      cycleZoom();
    } else if (event.key.toLowerCase() === 'c') {
      flipCamera();
    }
  });

  // Tab visibility & page unload lifecycle cleanup
  let hiddenAtMs = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAtMs = performance.now();
      stopLoop();
    } else if (mode !== 'idle') {
      if (hiddenAtMs && !paused) {
        const delta = Math.max(0, performance.now() - hiddenAtMs);
        for (const item of ring) item.ts += delta;
        if (mode === 'test') testStartMs += delta;
      }
      hiddenAtMs = 0;
      if (!paused) startLoop();
    }
  });

  window.addEventListener('pagehide', () => {
    stopLoop();
    stopTracks();
    releaseCurrentFrame();
  });

  // Read-only telemetry getter for automated diagnostics (no sensitive data).
  Object.defineProperty(window, '__delayMirrorState', {
    get() {
      return {
        mode,
        paused,
        delaySec,
        facing,
        mirrored,
        zoom,
        frames: ring.length,
        maxFrames: MAX_FRAMES,
        bufferBytes: totalBufferBytes,
        maxBufferBytes: MAX_BUFFER_BYTES,
        capWidth: capW,
        capHeight: capH,
        targetFps: TARGET_FPS,
        jpegQuality
      };
    }
  });

  // Initial paint
  clearMirrorCanvas();
  translate();
})();
