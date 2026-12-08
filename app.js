// ASCII.PLAY — real-time ASCII video: files, webcam and peer-to-peer calls.
// Plain JavaScript, no build step. PeerJS is the only third-party code and is
// loaded lazily, only when the call dialog is used.

'use strict';

// ---------------------------------------------------------------------------
// constants
// ---------------------------------------------------------------------------

const CHARS = {
  dense:   " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  classic: " .:-=+*#%@",
  blocks:  " ░▒▓█",
  minimal: " :+#@",
};

// Output canvas has a fixed cell size so its pixel dimensions only depend on
// the chosen resolution, never on the window size. That keeps recordings stable.
const CELL_W = 8;
const CELL_H = 13;
const CELL_ASPECT = CELL_W / CELL_H;
const FONT = `${CELL_H}px ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", "Courier New", monospace`;

const GIF_MAX_WIDTH = 720;
const GIF_MAX_FPS = 20;
const GIF_MAX_FRAMES = 300;

const PEER_LIB_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const PEER_PREFIX = 'asciiplay-';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

// ---------------------------------------------------------------------------
// dom
// ---------------------------------------------------------------------------

const $ = id => document.getElementById(id);

const stage         = $('stage');
const canvas        = $('render-canvas');
const placeholder   = $('placeholder');
const vid           = $('vid');
const camVid        = $('cam-video');
const remoteVid     = $('remote-video');
const sampleCvs     = $('sample-canvas');
const selfPip       = $('self-pip');
const selfCvs       = $('self-canvas');
const callBadge     = $('call-badge');
const recBadge      = $('rec-badge');
const viewToggle    = $('view-toggle');
const btnViewAscii  = $('btn-view-ascii');
const btnViewNormal = $('btn-view-normal');

const fileInput  = $('file-input');
const uploadTab  = $('upload-tab');
const camBtn     = $('cam-btn');
const callBtn    = $('call-btn');
const progress   = $('progress');
const timeDisp   = $('time-disp');
const playBtn    = $('play-btn');
const pauseBtn   = $('pause-btn');
const stopBtn    = $('stop-btn');
const snapBtn    = $('snap-btn');
const gifBtn     = $('gif-btn');
const recBtn     = $('rec-btn');

const colsSlider  = $('cols');
const colsVal     = $('cols-val');
const speedSlider = $('speed');
const speedVal    = $('speed-val');
const speedField  = $('speed-field');
const fpsCap      = $('fps-cap');
const charSetSel  = $('char-set');
const colorSel    = $('color-mode');
const renderSel   = $('render-mode');
const facingSel   = $('cam-facing');
const facingField = $('cam-flip-ctrl');
const customChars = $('custom-chars-input');
const customWord  = $('custom-word-input');
const customCharsWrap = $('custom-chars-wrap');
const customWordWrap  = $('custom-word-wrap');
const colsField   = colsSlider.closest('.field');

const statusBox = $('status');
const statusTxt = $('status-txt');
const dot       = $('dot');

const ctx       = canvas.getContext('2d', { alpha: false });
const sCtx      = sampleCvs.getContext('2d', { willReadFrequently: true });
const selfCtx   = selfCvs.getContext('2d');

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------

let source   = 'none';        // 'none' | 'file' | 'cam' | 'call'
let running  = false;
let rafId    = 0;
let lastTick = 0;
let dirty    = true;          // settings changed, redraw even if the frame did not
let lastVideoTime = -1;
let fileUrl  = null;

let camStream = null;          // local camera (+ mic during a call)
let peer = null;
let activeCall = null;
let pendingCall = false;       // a call dialog flow is in progress (not yet connected)
let selfPipRaf = 0;
let remoteTimer = 0;

let gif = null;                // active GIF capture
let rec = null;                // active MediaRecorder capture

let wordGrid = null, wordGridKey = '';

const isLive = () => source === 'cam' || source === 'call';
const activeSource = () => source === 'call' ? remoteVid : source === 'cam' ? camVid : vid;

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

const fmt = s => {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

let statusTimer = 0;
function setStatus(msg, kind = '', revertMs = 0) {
  clearTimeout(statusTimer);
  statusTxt.textContent = msg;
  statusBox.className = 'status' + (kind ? ' ' + kind : '');
  if (revertMs) statusTimer = setTimeout(refreshStatus, revertMs);
}

function refreshStatus() {
  if (rec || gif) return;
  if (source === 'none') return setStatus('Choose a source to begin');
  if (source === 'cam')  return setStatus(running ? 'Webcam live' : 'Webcam paused', 'ok');
  if (source === 'call') return setStatus(running ? 'On a call' : 'Call paused', 'ok');
  setStatus(running ? 'Playing' : 'Ready', 'ok');
}

function updateDot() {
  dot.className = 'dot' + (rec || gif ? ' rec' : running ? ' on' : '');
}

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) n.append(kid);
  return n;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

// ---------------------------------------------------------------------------
// segmented / chip / swatch controls bound to hidden <select>s
// ---------------------------------------------------------------------------

function syncGroup(group) {
  const sel = $(group.dataset.select);
  group.querySelectorAll('[data-value]').forEach(b => {
    const on = b.dataset.value === sel.value;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
}

document.querySelectorAll('[data-select]').forEach(group => {
  const sel = $(group.dataset.select);
  group.addEventListener('click', e => {
    const b = e.target.closest('[data-value]');
    if (!b || !group.contains(b)) return;
    sel.value = b.dataset.value;
    sel.dispatchEvent(new Event('change'));
  });
  sel.addEventListener('change', () => syncGroup(group));
  syncGroup(group);
});

// ---------------------------------------------------------------------------
// source / UI state
// ---------------------------------------------------------------------------

function setTransportEnabled(on) {
  [playBtn, pauseBtn, stopBtn, snapBtn, gifBtn, recBtn].forEach(b => b.disabled = !on);
}

function showCanvas(show) {
  canvas.hidden = !show;
  placeholder.hidden = show;
}

function showPlaceholder(msg) {
  showCanvas(false);
  $('placeholder-txt').textContent = msg;
}

function applySourceUI() {
  stage.classList.toggle('live', source === 'cam');
  stage.classList.toggle('call', source === 'call');
  camBtn.classList.toggle('active', source === 'cam');
  callBtn.classList.toggle('active', source === 'call');
  callBtn.classList.toggle('call', source === 'call');
  uploadTab.classList.toggle('active', source === 'file');
  camBtn.querySelector('.tab-label').textContent  = source === 'cam'  ? 'Stop' : 'Webcam';
  callBtn.querySelector('.tab-label').textContent = source === 'call' ? 'Hang up' : 'Call';
  facingField.hidden = !isLive();
  speedField.classList.toggle('disabled', source !== 'file');
  callBadge.hidden = source !== 'call';
  selfPip.hidden = source !== 'call';
  viewToggle.hidden = source !== 'call';
  if (source !== 'call') { stage.classList.remove('raw'); setViewMode(false); }
  if (isLive()) {
    progress.disabled = true;
    progress.value = 0;
    timeDisp.textContent = source === 'call' ? 'Live call' : 'Live';
  }
}

function setViewMode(raw) {
  stage.classList.toggle('raw', raw);
  btnViewAscii.classList.toggle('active', !raw);
  btnViewNormal.classList.toggle('active', raw);
  btnViewAscii.setAttribute('aria-pressed', String(!raw));
  btnViewNormal.setAttribute('aria-pressed', String(raw));
}

function requestRedraw() {
  dirty = true;
  if (!running && source !== 'none') drawFrame();
}

// ---------------------------------------------------------------------------
// render loop
// ---------------------------------------------------------------------------

function startLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  running = true;
  lastTick = 0;
  const loop = ts => {
    if (!running) return;
    rafId = requestAnimationFrame(loop);
    const interval = 1000 / (parseInt(fpsCap.value, 10) || 30);
    if (ts - lastTick >= interval - 1) {
      lastTick = ts - ((ts - lastTick) % interval || 0);
      drawFrame();
    }
  };
  rafId = requestAnimationFrame(loop);
  updateDot();
}

function stopLoop() {
  running = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  updateDot();
}

// ---------------------------------------------------------------------------
// frame processing
// ---------------------------------------------------------------------------

const calcRows = (cols, vw, vh) => Math.max(4, Math.round(cols * (vh / vw) * CELL_ASPECT));

function updateColsDisplay() {
  const cols = parseInt(colsSlider.value, 10);
  const s = activeSource();
  const ok = s && s.videoWidth > 0;
  colsVal.textContent = ok ? `${cols} × ${calcRows(cols, s.videoWidth, s.videoHeight)}` : `${cols} × —`;
}

let bufA = null, bufB = null, grayBuf = null;
function ensureBuffers(n) {
  if (!bufA || bufA.length !== n * 4) {
    bufA = new Uint8ClampedArray(n * 4);
    bufB = new Uint8ClampedArray(n * 4);
    grayBuf = new Float32Array(n);
  }
}

// contrast + saturation, then a light sharpen. Result ends up in bufB.
function enhance(src, w, h) {
  const n = w * h;
  ensureBuffers(n);
  const contrast = 1.3, saturation = 1.4;
  const a = bufA, b = bufB;
  for (let p = 0; p < n * 4; p += 4) {
    let r = ((src[p]     / 255 - 0.5) * contrast + 0.5) * 255;
    let g = ((src[p + 1] / 255 - 0.5) * contrast + 0.5) * 255;
    let bl = ((src[p + 2] / 255 - 0.5) * contrast + 0.5) * 255;
    const l = 0.299 * r + 0.587 * g + 0.114 * bl;
    a[p]     = l + (r - l) * saturation;   // Uint8ClampedArray clamps for us
    a[p + 1] = l + (g - l) * saturation;
    a[p + 2] = l + (bl - l) * saturation;
    a[p + 3] = 255;
  }
  const sharp = 0.35, stride = w * 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * stride + x * 4;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        b[i] = a[i]; b[i + 1] = a[i + 1]; b[i + 2] = a[i + 2]; b[i + 3] = 255;
        continue;
      }
      for (let c = 0; c < 3; c++) {
        const k = i + c;
        const avg = (a[k - stride] + a[k + stride] + a[k - 4] + a[k + 4]) * 0.25;
        b[k] = a[k] + (a[k] - avg) * sharp;
      }
      b[i + 3] = 255;
    }
  }
  return b;
}

// Sobel edge magnitude drives brightness; the source hue is kept for colour themes.
function edges(px, w, h) {
  const g = grayBuf, out = bufA;
  for (let i = 0, p = 0; i < w * h; i++, p += 4) g[i] = 0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2];
  out.fill(0);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -g[i - w - 1] + g[i - w + 1] - 2 * g[i - 1] + 2 * g[i + 1] - g[i + w - 1] + g[i + w + 1];
      const gy = -g[i - w - 1] - 2 * g[i - w] - g[i - w + 1] + g[i + w - 1] + 2 * g[i + w] + g[i + w + 1];
      const f = Math.min(1, Math.sqrt(gx * gx + gy * gy) / 220);
      const p = i * 4;
      const r = px[p], gg = px[p + 1], b = px[p + 2];
      const peak = Math.max(r, gg, b, 1);
      const k = (255 / peak) * f;           // normalise hue to full brightness, scale by edge strength
      out[p] = r * k; out[p + 1] = gg * k; out[p + 2] = b * k; out[p + 3] = 255;
    }
  }
  return out;
}

function buildWordGrid(cols, rows) {
  const raw = customWord.value.trim() || 'HELLO, WORLD';
  const words = raw.split(',').map(w => w.trim()).filter(Boolean);
  if (!words.length) words.push('ASCII');
  const total = cols * rows;
  const stream = [];
  let last = null;
  while (stream.length < total + 32) {
    let word;
    if (words.length === 1) word = words[0];
    else do { word = words[Math.floor(Math.random() * words.length)]; } while (word === last);
    last = word;
    stream.push(...Array.from(word), ' ');
  }
  wordGrid = stream.slice(0, total);
}

// colour strings, cached
const colorCache = new Map();
const rgbStr = (r, g, b) => {
  const key = (r << 8 | g) << 8 | b;
  let s = colorCache.get(key);
  if (!s) { s = `rgb(${r},${g},${b})`; colorCache.set(key, s); }
  return s;
};

const THEMES = {
  green: v => rgbStr(Math.round(v * 0.2), v, Math.round(v * 0.55)),
  amber: v => rgbStr(v, Math.round(v * 0.72), Math.round(v * 0.1)),
  cyan:  v => rgbStr(0, v, v),
  white: v => rgbStr(v, v, v),
};

function drawFrame() {
  const src = activeSource();
  if (!src || src.readyState < 2 || !src.videoWidth) return;
  if (source === 'call' && stage.classList.contains('raw')) return;

  // file video: skip when nothing changed
  if (source === 'file' && !dirty && vid.currentTime === lastVideoTime) return;
  lastVideoTime = vid.currentTime;
  dirty = false;

  const cols = parseInt(colsSlider.value, 10);
  const rows = calcRows(cols, src.videoWidth, src.videoHeight);
  const edgeMode = renderSel.value === 'edge';
  const theme = colorSel.value;
  const charMode = charSetSel.value;
  const mirror = source === 'cam' && facingSel.value === 'user';

  let cset = null;
  if (charMode === 'custom_chars') {
    cset = Array.from(customChars.value.trim() || CHARS.dense);
    if (cset[0] !== ' ') cset.unshift(' ');
  } else if (charMode === 'custom_word') {
    const key = `${cols}x${rows}|${customWord.value}`;
    if (!wordGrid || wordGridKey !== key) { buildWordGrid(cols, rows); wordGridKey = key; }
  } else {
    cset = Array.from(CHARS[charMode] || CHARS.dense);
  }

  if (sampleCvs.width !== cols || sampleCvs.height !== rows) { sampleCvs.width = cols; sampleCvs.height = rows; }
  if (mirror) {
    sCtx.save(); sCtx.translate(cols, 0); sCtx.scale(-1, 1);
    sCtx.drawImage(src, 0, 0, cols, rows);
    sCtx.restore();
  } else {
    sCtx.drawImage(src, 0, 0, cols, rows);
  }

  let px;
  try { px = sCtx.getImageData(0, 0, cols, rows).data; }
  catch { setStatus('This source cannot be read', 'err'); return; }

  px = enhance(px, cols, rows);
  if (edgeMode) px = edges(px, cols, rows);

  const W = cols * CELL_W, H = rows * CELL_H;
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.font = FONT;
  ctx.textBaseline = 'middle';

  const n = cols * rows;
  const mono = theme !== 'full';
  const toColor = mono ? THEMES[theme] : null;
  const lastCharIdx = cset ? cset.length - 1 : 0;

  if (mono) {
    // bucket cells by brightness level so fillStyle changes only ~32 times per frame
    const LEVELS = 32;
    const buckets = Array.from({ length: LEVELS }, () => []);
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const lum = 0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2];
      const ch = cset ? cset[Math.round(lum / 255 * lastCharIdx)] : (wordGrid[i] || ' ');
      if (ch === ' ') continue;
      buckets[Math.min(LEVELS - 1, lum * LEVELS / 256 | 0)].push(i, ch);
    }
    for (let lv = 0; lv < LEVELS; lv++) {
      const list = buckets[lv];
      if (!list.length) continue;
      ctx.fillStyle = toColor(Math.round(((lv + 0.5) / LEVELS) * 255));
      for (let k = 0; k < list.length; k += 2) {
        const i = list[k];
        ctx.fillText(list[k + 1], (i % cols) * CELL_W, ((i / cols | 0) + 0.5) * CELL_H);
      }
    }
  } else {
    let prev = '';
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const r = px[p], g = px[p + 1], b = px[p + 2];
      const ch = cset ? cset[Math.round((0.299 * r + 0.587 * g + 0.114 * b) / 255 * lastCharIdx)] : (wordGrid[i] || ' ');
      if (ch === ' ') continue;
      // 4 bits per channel keeps style changes cheap with no visible banding in text
      const col = rgbStr(r & 0xF0 | 8, g & 0xF0 | 8, b & 0xF0 | 8);
      if (col !== prev) { ctx.fillStyle = col; prev = col; }
      ctx.fillText(ch, (i % cols) * CELL_W, ((i / cols | 0) + 0.5) * CELL_H);
    }
  }

  if (gif) captureGifFrame();
}

// ---------------------------------------------------------------------------
// file source
// ---------------------------------------------------------------------------

function resetFileState() {
  progress.value = 0;
  progress.max = 1000;
  timeDisp.textContent = '0:00 / 0:00';
}

function loadFile(file) {
  if (!file) return;
  if (!file.type.startsWith('video/') && !/\.(mp4|m4v|webm|ogv|ogg|mov|mkv)$/i.test(file.name)) {
    setStatus('That does not look like a video file', 'err', 4000);
    return;
  }
  teardownLive();
  finishCaptures();
  stopLoop();
  vid.pause();
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = URL.createObjectURL(file);
  source = 'file';
  applySourceUI();
  setTransportEnabled(false);
  showPlaceholder('Loading…');
  setStatus(`Loading ${file.name}…`);
  vid.src = fileUrl;
  vid.load();
}

vid.addEventListener('loadedmetadata', () => {
  if (source !== 'file') return;
  const finite = isFinite(vid.duration);
  progress.disabled = !finite;
  progress.max = finite ? Math.max(1, Math.round(vid.duration * 10)) : 1000;
  progress.value = 0;
  vid.playbackRate = parseFloat(speedSlider.value);
  timeDisp.textContent = `0:00 / ${finite ? fmt(vid.duration) : '—'}`;
  updateColsDisplay();
});

vid.addEventListener('loadeddata', () => {
  if (source !== 'file') return;
  setTransportEnabled(true);
  showCanvas(true);
  dirty = true;
  drawFrame();
  vid.play().then(() => { startLoop(); refreshStatus(); }).catch(() => setStatus('Ready — press Play', 'ok'));
});

vid.addEventListener('error', () => {
  if (source !== 'file' || !vid.getAttribute('src')) return;
  setTransportEnabled(false);
  showPlaceholder('This file could not be played');
  setStatus('Unsupported or damaged video. Try MP4 or WebM.', 'err');
});

vid.addEventListener('ended', () => {
  if (source !== 'file') return;
  stopLoop();
  finishCaptures();
  refreshStatus();
  setStatus('Finished', 'ok');
});

let seeking = false;
vid.addEventListener('timeupdate', () => {
  if (source !== 'file' || seeking) return;
  if (isFinite(vid.duration)) {
    progress.value = Math.round(vid.currentTime * 10);
    timeDisp.textContent = `${fmt(vid.currentTime)} / ${fmt(vid.duration)}`;
  } else {
    timeDisp.textContent = fmt(vid.currentTime);
  }
});

progress.addEventListener('pointerdown', () => { seeking = true; });
window.addEventListener('pointerup', () => { seeking = false; });
progress.addEventListener('input', () => {
  if (source !== 'file' || !isFinite(vid.duration)) return;
  vid.currentTime = progress.value / 10;
  timeDisp.textContent = `${fmt(vid.currentTime)} / ${fmt(vid.duration)}`;
});
vid.addEventListener('seeked', () => { dirty = true; if (!running) drawFrame(); });

fileInput.addEventListener('change', () => {
  loadFile(fileInput.files[0]);
  fileInput.value = ''; // allows choosing the same file twice
});
uploadTab.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
});

// drag and drop anywhere on the page
let dragDepth = 0;
const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
window.addEventListener('dragenter', e => { if (hasFiles(e)) { dragDepth++; document.body.classList.add('dragging'); } });
window.addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  loadFile(e.dataTransfer.files[0]);
});

// ---------------------------------------------------------------------------
// transport
// ---------------------------------------------------------------------------

function play() {
  if (source === 'none') return;
  if (source === 'file') {
    if (vid.ended) vid.currentTime = 0;
    vid.play().catch(() => {});
  }
  startLoop();
  refreshStatus();
}

function pause() {
  if (source === 'file') vid.pause();
  stopLoop();
  setStatus(isLive() ? 'Paused (feed still connected)' : 'Paused', 'ok');
}

function stop() {
  if (source === 'call') return stopCall();
  if (source === 'cam') return stopCam();
  if (source !== 'file') return;
  finishCaptures();
  vid.pause();
  vid.currentTime = 0;
  stopLoop();
  dirty = true;
  drawFrame();
  setStatus('Stopped', 'ok');
}

playBtn.addEventListener('click', play);
pauseBtn.addEventListener('click', pause);
stopBtn.addEventListener('click', stop);

speedSlider.addEventListener('input', () => {
  const s = parseFloat(speedSlider.value);
  speedVal.textContent = `${s}×`;
  if (source === 'file') vid.playbackRate = s;
});

colsSlider.addEventListener('input', () => { updateColsDisplay(); requestRedraw(); });
colorSel.addEventListener('change', requestRedraw);
renderSel.addEventListener('change', requestRedraw);
customChars.addEventListener('input', requestRedraw);
customWord.addEventListener('input', () => { wordGrid = null; requestRedraw(); });
fpsCap.addEventListener('change', () => { lastTick = 0; });
charSetSel.addEventListener('change', () => {
  customCharsWrap.hidden = charSetSel.value !== 'custom_chars';
  customWordWrap.hidden = charSetSel.value !== 'custom_word';
  requestRedraw();
});

// ---------------------------------------------------------------------------
// webcam
// ---------------------------------------------------------------------------

function cameraConstraints(audio) {
  const small = window.innerWidth <= 600;
  return {
    video: {
      facingMode: { ideal: facingSel.value },
      width: { ideal: small ? 640 : 1280 },
      height: { ideal: small ? 480 : 720 },
    },
    audio,
  };
}

async function getLocalMedia(withAudio) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const e = new Error('This browser cannot access the camera, or the page is not served over HTTPS.');
    e.name = 'NotSupportedError';
    throw e;
  }
  if (withAudio) {
    try { return await navigator.mediaDevices.getUserMedia(cameraConstraints(true)); }
    catch (err) {
      if (err.name === 'NotAllowedError' || err.name === 'NotFoundError' || err.name === 'OverconstrainedError') {
        // microphone unavailable: continue with video only
      } else throw err;
    }
  }
  return navigator.mediaDevices.getUserMedia(cameraConstraints(false));
}

function describeMediaError(err) {
  switch (err && err.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError': return 'Camera permission was denied. Allow it in your browser settings and try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':  return 'No camera was found on this device.';
    case 'NotReadableError':
    case 'TrackStartError':       return 'The camera is in use by another app.';
    case 'NotSupportedError':     return err.message;
    default: return `Camera error: ${(err && err.message) || 'unknown'}`;
  }
}

function releaseCamStream() {
  if (camStream) camStream.getTracks().forEach(t => { t.onended = null; t.stop(); });
  camStream = null;
  camVid.srcObject = null;
}

async function attachCamStream(stream) {
  camStream = stream;
  camVid.srcObject = stream;
  stream.getVideoTracks().forEach(t => { t.onended = () => { if (source === 'cam') { stopCam(); setStatus('Camera disconnected', 'err'); } }; });
  await camVid.play().catch(() => {});
  if (!camVid.videoWidth) await new Promise(res => camVid.addEventListener('loadedmetadata', res, { once: true }));
}

let camBusy = false;
async function startCam() {
  if (camBusy) return;
  camBusy = true;
  try {
    teardownLive();
    finishCaptures();
    stopLoop();
    vid.pause();
    setStatus('Requesting camera…');
    const stream = await getLocalMedia(false);   // video only; the mic is requested only if you record
    await attachCamStream(stream);
    source = 'cam';
    applySourceUI();
    setTransportEnabled(true);
    showCanvas(true);
    updateColsDisplay();
    dirty = true;
    startLoop();
    refreshStatus();
  } catch (err) {
    releaseCamStream();
    source = 'none';
    applySourceUI();
    setTransportEnabled(false);
    showPlaceholder('Camera unavailable');
    setStatus(describeMediaError(err), 'err');
  } finally {
    camBusy = false;
  }
}

function stopCam() {
  finishCaptures();
  releaseCamStream();
  stopLoop();
  source = 'none';
  applySourceUI();
  setTransportEnabled(false);
  resetFileState();
  showPlaceholder('Webcam stopped');
  setStatus('Camera stopped');
}

async function switchCamera() {
  if (!isLive() || !camStream) return;
  try {
    const hadAudio = camStream.getAudioTracks().length > 0;
    const old = camStream;
    const next = await getLocalMedia(source === 'call' && hadAudio);
    camStream = next;
    camVid.srcObject = next;
    old.getTracks().forEach(t => { t.onended = null; t.stop(); });
    next.getVideoTracks().forEach(t => { t.onended = () => { if (source === 'cam') { stopCam(); setStatus('Camera disconnected', 'err'); } }; });
    await camVid.play().catch(() => {});

    if (source === 'call' && activeCall && activeCall.peerConnection) {
      for (const sender of activeCall.peerConnection.getSenders()) {
        const kind = sender.track && sender.track.kind;
        const track = kind === 'video' ? next.getVideoTracks()[0] : kind === 'audio' ? next.getAudioTracks()[0] : null;
        if (track) await sender.replaceTrack(track).catch(() => {});
      }
    }
    updateColsDisplay();
    requestRedraw();
  } catch (err) {
    setStatus(describeMediaError(err), 'err', 5000);
  }
}

camBtn.addEventListener('click', () => (source === 'cam' ? stopCam() : startCam()));
facingSel.addEventListener('change', () => { switchCamera(); requestRedraw(); });

// ---------------------------------------------------------------------------
// calls (PeerJS)
// ---------------------------------------------------------------------------

const callOverlay = $('call-overlay');
const callBody = $('call-body');
const aboutOverlay = $('about-overlay');

let lastFocus = null;
function openOverlay(o) {
  lastFocus = document.activeElement;
  o.hidden = false;
  const f = o.querySelector('input, button:not(.close), .close');
  if (f) f.focus();
}
function closeOverlay(o) {
  if (o.hidden) return;
  o.hidden = true;
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}

document.addEventListener('keydown', e => {
  const open = [callOverlay, aboutOverlay].find(o => !o.hidden);
  if (e.key === 'Escape' && open) { open === callOverlay ? closeCallDialog() : closeOverlay(open); return; }
  if (e.key === 'Tab' && open) {
    const f = [...open.querySelectorAll('button, input, a[href]')].filter(n => !n.disabled && n.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    return;
  }
  if (e.defaultPrevented || open || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
  if (e.key === ' ' && t.tagName !== 'BUTTON' && !playBtn.disabled) {
    e.preventDefault();
    running ? pause() : play();
  } else if ((e.key === 's' || e.key === 'S') && !snapBtn.disabled) {
    snapFrame();
  }
});

$('btn-about').addEventListener('click', () => openOverlay(aboutOverlay));
$('about-close').addEventListener('click', () => closeOverlay(aboutOverlay));
aboutOverlay.addEventListener('mousedown', e => { if (e.target === aboutOverlay) closeOverlay(aboutOverlay); });

callBtn.addEventListener('click', () => (source === 'call' ? stopCall() : openCallDialog()));
$('call-close').addEventListener('click', closeCallDialog);
callOverlay.addEventListener('mousedown', e => { if (e.target === callOverlay) closeCallDialog(); });

function closeCallDialog() {
  if (pendingCall && source !== 'call') cancelPendingCall();
  closeOverlay(callOverlay);
}

function cancelPendingCall() {
  pendingCall = false;
  clearTimeout(remoteTimer);
  if (peer) { try { peer.destroy(); } catch {} peer = null; }
  if (source !== 'call') releaseCamStream();
}

function renderCall(...nodes) {
  callBody.replaceChildren(...nodes);
  const f = callBody.querySelector('input, button');
  if (f && !callOverlay.hidden) f.focus();
}

const stack = (...kids) => el('div', { class: 'stack' }, ...kids);

function openCallDialog(prefill = '') {
  if (source === 'cam') stopCam();
  cancelPendingCall();

  const input = el('input', { type: 'text', id: 'join-code', maxlength: '60', placeholder: 'ABC123', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Call code' });
  input.value = prefill;
  const join = () => { const c = parseCode(input.value); if (c) joinCall(c); else input.focus(); };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') join(); });

  renderCall(stack(
    el('p', { text: 'Start a call and share the code, or enter a code you received. Video is sent directly between browsers.' }),
    el('button', { class: 'btn primary', type: 'button', text: 'Create a call', onclick: createCall }),
    el('div', { class: 'divider' }),
    el('div', {}, el('div', { class: 'label', text: 'Have a code?' }), el('div', { class: 'row' }, input, el('button', { class: 'btn', type: 'button', text: 'Join', onclick: join }))),
  ));
  if (callOverlay.hidden) openOverlay(callOverlay);
  if (prefill) input.focus();
}

// accepts a bare code or a pasted invite link
function parseCode(text) {
  let t = String(text || '').trim();
  const m = t.match(/[?&]join=([^&#\s]+)/i);
  if (m) t = decodeURIComponent(m[1]);
  t = t.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z2-9]{6}$/.test(t) && [...t].every(c => CODE_ALPHABET.includes(c)) ? t : null;
}

const makeCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');

function ensurePeerLib() {
  if (window.Peer) return Promise.resolve(true);
  return new Promise(resolve => {
    const s = document.createElement('script');
    const t = setTimeout(() => { s.remove(); resolve(false); }, 15000);
    s.src = PEER_LIB_URL;
    s.onload = () => { clearTimeout(t); resolve(!!window.Peer); };
    s.onerror = () => { clearTimeout(t); resolve(false); };
    document.head.append(s);
  });
}

function callError(title, message, retry) {
  pendingCall = false;
  if (peer) { try { peer.destroy(); } catch {} peer = null; }
  if (source !== 'call') releaseCamStream();
  renderCall(stack(
    el('p', { class: 'error-text', text: title }),
    el('p', { text: message }),
    el('button', { class: 'btn', type: 'button', text: 'Back', onclick: () => openCallDialog() }),
  ));
}

function renderPending(text) {
  renderCall(stack(el('div', { class: 'pending', text })));
}

async function prepareCall() {
  renderPending('Preparing camera and call service…');
  pendingCall = true;
  const [ok, media] = await Promise.all([
    ensurePeerLib(),
    getLocalMedia(true).then(s => ({ s }), e => ({ e })),
  ]);
  if (!pendingCall) { if (media.s) media.s.getTracks().forEach(t => t.stop()); return false; } // dialog closed meanwhile
  if (media.e) { callError('Camera needed', describeMediaError(media.e)); return false; }
  releaseCamStream();
  camStream = media.s;
  camVid.srcObject = media.s;
  camVid.play().catch(() => {});
  if (!ok) { callError('Calling is unavailable', 'The calling library could not be loaded. Check your connection and try again.'); return false; }
  return true;
}

async function createCall() {
  if (!(await prepareCall())) return;
  let attempts = 0;
  const open = () => {
    const code = makeCode();
    const p = new Peer(PEER_PREFIX + code.toLowerCase());
    peer = p;
    p.on('open', () => showInvite(code));
    p.on('call', incoming => {
      if (activeCall || source === 'call') { incoming.close(); return; } // one call at a time
      incoming.answer(camStream);
      setupActiveCall(incoming);
    });
    p.on('error', err => {
      if (peer !== p) return;
      if (err.type === 'unavailable-id' && ++attempts < 5) { try { p.destroy(); } catch {} open(); return; }
      if (source === 'call') { setStatus('Connection problem: ' + (err.type || err.message), 'err', 5000); return; }
      callError('Could not create the call', friendlyPeerError(err));
    });
    p.on('disconnected', () => { if (peer === p && !p.destroyed && source !== 'call') p.reconnect(); });
  };
  open();
}

function friendlyPeerError(err) {
  switch (err.type) {
    case 'peer-unavailable': return 'That code is not active. Check it and make sure your friend still has the call open.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':    return `Could not reach the call service (${err.type}). A VPN, ad blocker or network filter may be blocking its WebSocket connection. Try without them, or on mobile data.`;
    case 'webrtc':           return 'A direct connection could not be established. Some networks block peer-to-peer calls.';
    default: return err.message || String(err.type);
  }
}

function showInvite(code) {
  const link = `${location.origin}${location.pathname}?join=${code}`;
  const codeBox = el('div', { class: 'code', role: 'button', tabindex: '0', title: 'Click to copy', 'aria-label': `Call code ${code.split('').join(' ')}. Click to copy.`, text: code });
  const copy = async (text, label) => {
    try { await navigator.clipboard.writeText(text); setStatus(`${label} copied`, 'ok', 2500); return true; }
    catch { setStatus('Could not copy. Select it manually.', 'err', 3000); return false; }
  };
  codeBox.addEventListener('click', () => copy(code, 'Code'));
  codeBox.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copy(code, 'Code'); } });
  const linkInput = el('input', { type: 'text', readonly: '', value: link, 'aria-label': 'Invite link' });
  linkInput.addEventListener('focus', () => linkInput.select());
  const copyBtn = el('button', { class: 'btn', type: 'button', text: 'Copy link' });
  copyBtn.addEventListener('click', async () => {
    if (await copy(link, 'Link')) { copyBtn.textContent = 'Copied'; setTimeout(() => (copyBtn.textContent = 'Copy link'), 1800); }
  });
  renderCall(stack(
    el('p', { text: 'Share this code or link with your friend.' }),
    codeBox,
    el('div', {}, el('div', { class: 'label', text: 'Invite link' }), el('div', { class: 'row' }, linkInput, copyBtn)),
    el('div', { class: 'pending', text: 'Waiting for them to join…' }),
  ));
}

async function joinCall(code) {
  if (!(await prepareCall())) return;
  renderPending(`Calling ${code}…`);
  const p = new Peer();
  peer = p;
  p.on('open', () => {
    const out = p.call(PEER_PREFIX + code.toLowerCase(), camStream);
    if (!out) { callError('Could not connect', 'Check the code and try again.'); return; }
    setupActiveCall(out);
    // if nobody answers, give up instead of waiting forever
    remoteTimer = setTimeout(() => {
      if (activeCall === out && !remoteVid.srcObject) { stopCall(); setStatus('No answer. Check the code and try again.', 'err'); }
    }, 25000);
  });
  p.on('error', err => {
    if (peer !== p) return;
    if (source === 'call') { setStatus('Connection problem: ' + (err.type || err.message), 'err', 5000); return; }
    callError('Could not connect', friendlyPeerError(err));
  });
}

function setupActiveCall(call) {
  activeCall = call;
  pendingCall = false;
  closeOverlay(callOverlay);

  call.on('stream', stream => {
    if (remoteVid.srcObject === stream) return;
    clearTimeout(remoteTimer);
    remoteVid.srcObject = stream;
    remoteVid.play().catch(() => {});
    const ready = () => {
      if (source !== 'call') return;
      showCanvas(true);
      updateColsDisplay();
      dirty = true;
      refreshStatus();
    };
    remoteVid.addEventListener('loadeddata', ready, { once: true });
  });
  call.on('close', () => { if (activeCall === call) { stopCall(); setStatus('The other person left the call'); } });
  call.on('error', err => { if (activeCall === call) { stopCall(); setStatus('Call error: ' + (err.type || err.message || err), 'err'); } });

  finishCaptures();
  stopLoop();
  vid.pause();
  source = 'call';
  applySourceUI();
  setTransportEnabled(true);
  showPlaceholder('Waiting for their video…');
  setStatus('Connected, waiting for video', 'ok');
  startSelfPip();
  startLoop();
}

function startSelfPip() {
  cancelAnimationFrame(selfPipRaf);
  const draw = () => {
    if (source !== 'call') return;
    selfPipRaf = requestAnimationFrame(draw);
    if (camVid.readyState < 2 || !camVid.videoWidth) return;
    const w = 160, h = Math.round(w * camVid.videoHeight / camVid.videoWidth);
    if (selfCvs.width !== w || selfCvs.height !== h) { selfCvs.width = w; selfCvs.height = h; }
    selfCtx.save();
    if (facingSel.value === 'user') { selfCtx.translate(w, 0); selfCtx.scale(-1, 1); }
    selfCtx.drawImage(camVid, 0, 0, w, h);
    selfCtx.restore();
  };
  draw();
}

function stopCall() {
  clearTimeout(remoteTimer);
  finishCaptures();
  const call = activeCall; activeCall = null;
  const p = peer; peer = null;
  pendingCall = false;
  if (call) { try { call.close(); } catch {} }
  if (p) { try { p.destroy(); } catch {} }
  cancelAnimationFrame(selfPipRaf);
  releaseCamStream();
  remoteVid.srcObject = null;
  stopLoop();
  source = 'none';
  applySourceUI();
  setTransportEnabled(false);
  resetFileState();
  showPlaceholder('Call ended');
  setStatus('Call ended');
}

// stop whatever live source is running without touching placeholder text
function teardownLive() {
  if (source === 'call') {
    clearTimeout(remoteTimer);
    const call = activeCall; activeCall = null;
    const p = peer; peer = null;
    if (call) { try { call.close(); } catch {} }
    if (p) { try { p.destroy(); } catch {} }
    cancelAnimationFrame(selfPipRaf);
    remoteVid.srcObject = null;
  }
  if (source === 'cam' || source === 'call') releaseCamStream();
  if (pendingCall) cancelPendingCall();
}

btnViewAscii.addEventListener('click', () => { setViewMode(false); dirty = true; });
btnViewNormal.addEventListener('click', () => setViewMode(true));

// ?join=CODE opens the dialog with the code filled in; the user confirms with a click
// (that click also lets the browser play the remote audio).
(function checkInvite() {
  const params = new URLSearchParams(location.search);
  const raw = params.get('join');
  if (raw === null) return;
  history.replaceState({}, document.title, location.pathname);
  const code = parseCode(raw);
  openCallDialog(code || '');
  if (!code) renderCall(stack(
    el('p', { class: 'error-text', text: 'That invite link looks invalid.' }),
    el('button', { class: 'btn', type: 'button', text: 'Enter a code', onclick: () => openCallDialog() }),
  ));
})();

// ---------------------------------------------------------------------------
// capture: PNG, GIF, video
// ---------------------------------------------------------------------------

function snapFrame() {
  if (canvas.hidden || !canvas.width) return;
  if (!running) drawFrame();
  canvas.toBlob(b => {
    if (!b) return setStatus('Could not save the frame', 'err', 3000);
    download(b, `ascii-frame-${stamp()}.png`);
    setStatus('Frame saved', 'ok', 2500);
  }, 'image/png');
}
snapBtn.addEventListener('click', snapFrame);

function lockResolution(lock) {
  colsField.classList.toggle('disabled', lock);
}

function updateRecUI() {
  const any = !!(gif || rec);
  recBadge.hidden = !any;
  lockResolution(any);
  gifBtn.classList.toggle('recording', !!gif);
  recBtn.classList.toggle('recording', !!rec);
  $('gif-label').textContent = gif ? (gif.encoding ? 'Encoding…' : `Save GIF · ${gif.enc.frameCount}`) : 'GIF';
  $('rec-label').textContent = rec ? 'Save video' : 'Video';
  gifBtn.classList.toggle('busy', !!(gif && gif.encoding));
  recBadge.textContent = gif ? 'REC GIF' : rec ? 'REC' : 'REC';
  updateDot();
}

function finishCaptures() {
  if (gif && !gif.encoding) stopGif();
  if (rec) stopVideo();
}

// ---- GIF -----------------------------------------------------------------

function startGif() {
  if (canvas.hidden || !canvas.width) return;
  const scale = Math.min(1, GIF_MAX_WIDTH / canvas.width);
  const w = Math.max(2, Math.round(canvas.width * scale));
  const h = Math.max(2, Math.round(canvas.height * scale));
  const off = document.createElement('canvas');
  off.width = w; off.height = h;
  const octx = off.getContext('2d', { willReadFrequently: true });
  const fps = Math.min(GIF_MAX_FPS, parseInt(fpsCap.value, 10) || 15);
  gif = {
    enc: new GifEncoder(w, h, { delay: Math.round(100 / fps), repeat: 0 }),
    off, octx, w, h, interval: 1000 / fps, last: 0, encoding: false,
  };
  if (!running) play();
  setStatus(`Recording GIF (up to ${GIF_MAX_FRAMES} frames)`, 'ok');
  updateRecUI();
}

function captureGifFrame() {
  const g = gif;
  if (!g || g.encoding) return;
  const now = performance.now();
  if (now - g.last < g.interval - 2) return;
  g.last = now;
  g.octx.drawImage(canvas, 0, 0, g.w, g.h);
  g.enc.addFrame(g.octx);
  updateRecUI();
  if (g.enc.frameCount >= GIF_MAX_FRAMES) { stopGif(); }
}

async function stopGif() {
  const g = gif;
  if (!g || g.encoding) return;
  if (!g.enc.frameCount) { gif = null; updateRecUI(); refreshStatus(); return; }
  g.encoding = true;
  updateRecUI();
  setStatus(`Encoding ${g.enc.frameCount} frames…`, 'ok');
  try {
    const blob = await g.enc.encode((i, n) => setStatus(`Encoding GIF ${Math.round(i / n * 100)}%`, 'ok'));
    download(blob, `ascii-${stamp()}.gif`);
    setStatus(`GIF saved (${(blob.size / 1048576).toFixed(1)} MB)`, 'ok', 4000);
  } catch (err) {
    console.error(err);
    setStatus('GIF encoding failed: ' + err.message, 'err', 6000);
  }
  gif = null;
  updateRecUI();
}

gifBtn.addEventListener('click', () => (gif ? stopGif() : startGif()));

// ---- video (MediaRecorder) -------------------------------------------------

async function startVideo() {
  if (canvas.hidden || !canvas.width) return;
  if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
    setStatus('Video recording is not supported in this browser', 'err', 5000);
    return;
  }
  const fps = parseInt(fpsCap.value, 10) || 30;
  const tracks = [...canvas.captureStream(fps).getVideoTracks()];
  const cleanup = [];
  let audioNote = 'no audio';

  try {
    if (source === 'file') {
      const cs = (vid.captureStream || vid.mozCaptureStream)?.call(vid);
      const a = cs && cs.getAudioTracks()[0];
      if (a) { tracks.push(a); audioNote = 'with audio'; }
    } else if (source === 'cam') {
      // microphone is requested only now, because recording is the only thing that needs it
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        const a = mic.getAudioTracks()[0];
        if (a) { tracks.push(a); cleanup.push(() => mic.getTracks().forEach(t => t.stop())); audioNote = 'with microphone'; }
      } catch { /* continue silent */ }
    } else if (source === 'call') {
      const AC = window.AudioContext || window.webkitAudioContext;
      const remote = remoteVid.srcObject, local = camStream;
      const hasRemote = remote && remote.getAudioTracks().length;
      const hasLocal = local && local.getAudioTracks().length;
      if (AC && (hasRemote || hasLocal)) {
        const ac = new AC();
        const dest = ac.createMediaStreamDestination();
        if (hasRemote) ac.createMediaStreamSource(new MediaStream(remote.getAudioTracks())).connect(dest);
        if (hasLocal) ac.createMediaStreamSource(new MediaStream(local.getAudioTracks())).connect(dest);
        tracks.push(dest.stream.getAudioTracks()[0]);
        cleanup.push(() => ac.close());
        audioNote = 'with call audio';
      }
    }
  } catch (err) { console.warn('audio capture skipped:', err); }

  const types = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const mimeType = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
  let recorder;
  try {
    recorder = new MediaRecorder(new MediaStream(tracks), mimeType ? { mimeType, videoBitsPerSecond: 4000000 } : undefined);
  } catch (err) {
    cleanup.forEach(f => f());
    setStatus('Could not start recording: ' + err.message, 'err', 5000);
    return;
  }
  const chunks = [];
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  recorder.onerror = e => setStatus('Recording error: ' + (e.error?.message || 'unknown'), 'err', 5000);
  recorder.onstop = () => {
    cleanup.forEach(f => f());
    const type = recorder.mimeType || mimeType || 'video/webm';
    const blob = new Blob(chunks, { type });
    if (blob.size) {
      download(blob, `ascii-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`);
      setStatus('Video saved', 'ok', 3500);
    }
    rec = null;
    updateRecUI();
  };
  rec = { recorder };
  recorder.start(1000);
  if (!running) play();
  setStatus(`Recording video (${audioNote})`, 'ok');
  updateRecUI();
}

function stopVideo() {
  if (rec && rec.recorder.state !== 'inactive') rec.recorder.stop();
}

recBtn.addEventListener('click', () => (rec ? stopVideo() : startVideo()));

// ---------------------------------------------------------------------------
// no selecting, long-press menus or dragging, except inside text fields
// ---------------------------------------------------------------------------

const isField = t => t && t.closest && t.closest('input[type=text], textarea');
document.addEventListener('selectstart', e => { if (!isField(e.target)) e.preventDefault(); });
document.addEventListener('dragstart', e => e.preventDefault());
document.addEventListener('contextmenu', e => { if (!isField(e.target)) e.preventDefault(); });
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !isField(e.target)) e.preventDefault();
});
document.addEventListener('mousedown', e => { if (e.detail > 1 && !isField(e.target)) e.preventDefault(); }); // double/triple click

// ---------------------------------------------------------------------------
// init
// ---------------------------------------------------------------------------

if (window.innerWidth <= 600) {          // lighter defaults on phones
  colsSlider.value = 60;
  fpsCap.value = '15';
  fpsCap.dispatchEvent(new Event('change'));
}
speedVal.textContent = `${speedSlider.value}×`;
updateColsDisplay();
applySourceUI();
setTransportEnabled(false);

window.addEventListener('pagehide', () => {
  releaseCamStream();
  if (peer) { try { peer.destroy(); } catch {} }
});
