// ascii video player + webcam + calling
// what started as "make a video player" turned into a whole telecom company lol

const CHARS = {
  dense:   " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  classic: " .:-=+*#%@",
  blocks:  " \u2591\u2592\u2593\u2588",
  minimal: " :+#@",
};

// dom refs
const fileInput      = document.getElementById('file-input');
const dropZone       = document.getElementById('drop-zone');
const camBtn         = document.getElementById('cam-btn');
const callBtn        = document.getElementById('call-btn');
const camFacingCtrl  = document.getElementById('cam-flip-ctrl');
const camFacingSel   = document.getElementById('cam-facing');

const speedCtrl      = document.getElementById('speed-ctrl');
const colsSlider     = document.getElementById('cols');
const colsVal        = document.getElementById('cols-val');
const speedSlider    = document.getElementById('speed');
const speedVal       = document.getElementById('speed-val');
const fpsCap         = document.getElementById('fps-cap');
const charSetSel     = document.getElementById('char-set');
const customCharsWrap= document.getElementById('custom-chars-wrap');
const customWordWrap = document.getElementById('custom-word-wrap');
const customCharsIn  = document.getElementById('custom-chars-input');
const customWordIn   = document.getElementById('custom-word-input');
const colorSel       = document.getElementById('color-mode');
const renderModeSel  = document.getElementById('render-mode');
const playBtn        = document.getElementById('play-btn');
const pauseBtn       = document.getElementById('pause-btn');
const stopBtn        = document.getElementById('stop-btn');
const snapBtn        = document.getElementById('snap-btn');
const gifStartBtn    = document.getElementById('gif-start-btn');
const gifStopBtn     = document.getElementById('gif-stop-btn');
const recStartBtn    = document.getElementById('rec-start-btn');
const recStopBtn     = document.getElementById('rec-stop-btn');
const statusDiv      = document.getElementById('status');
const statusTxt      = document.getElementById('status-txt');
const dot             = document.getElementById('dot');
const playerWrap      = document.getElementById('player-wrap');
const renderCanvas    = document.getElementById('render-canvas');
const placeholder     = document.getElementById('placeholder');
const vid              = document.getElementById('vid');         // file video
const camVid           = document.getElementById('cam-video');   // local webcam
const remoteVid        = document.getElementById('remote-video'); // incoming call video
const sampleCvs        = document.getElementById('sample-canvas');
const progressBar      = document.getElementById('progress');
const timeDisp          = document.getElementById('time-disp');
const recBadge          = document.getElementById('rec-badge');
const callBadge         = document.getElementById('call-badge');
const remotePip         = document.getElementById('remote-pip');
const remoteCanvas      = document.getElementById('remote-canvas');
const callModalOverlay  = document.getElementById('call-modal-overlay');
const callModalBody     = document.getElementById('call-modal-body');
const callModalClose    = document.getElementById('call-modal-close');
const devModalOverlay  = document.getElementById('dev-modal-overlay');
const devModalClose    = document.getElementById('dev-modal-close');
const btnDevNote       = document.getElementById('btn-dev-note');

const rCtx = renderCanvas.getContext('2d');
const sCtx = sampleCvs.getContext('2d', { willReadFrequently: true });
const remoteCtx = remoteCanvas.getContext('2d');

// ---- state ----
let rafId       = null;
let running     = false;
let lastT       = 0;

// gif state
let gifRecorder = null;
let isRecording = false;
let gifFrames   = 0;

// native video recording state (MediaRecorder)
let mediaRecorder   = null;
let recordedChunks  = [];

// webcam state
let camMode    = false;  // true = reading from webcam
let camStream  = null;

// call state
let callMode      = false;
let peer           = null;  // PeerJS instance
let activeCall      = null;  // current PeerJS MediaConnection
let peerLibLoaded    = false;



// word grid state
let wordGrid     = null;
let wordGridCols = 0;
let wordGridRows = 0;

// ---- the helpers ----

const fmt = s => { s=Math.floor(s||0); return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`; };

const setStatus = (msg, type='') => { statusTxt.textContent=msg; statusDiv.className=type; };

const setBtns = on => {
  // gifStopBtn/recStopBtn excluded — they manage their own enable state
  [playBtn, pauseBtn, stopBtn, progressBar, snapBtn, gifStartBtn, recStartBtn].forEach(el => el.disabled = !on);
};

// which video element are we currently reading frames from for the BIG ascii view
// in a call, the big view is the OTHER person..... thats the whole point of a video call
const activeSource = () => callMode ? remoteVid : (camMode ? camVid : vid);

// is the current source a "live" feed (webcam or call) vs a seekable file
const isLiveSource = () => camMode || callMode;

// ---- word grid: sentence-like, random order, no consecutive repeats ----

function buildWordGrid(cols, rows) {
  const raw   = customWordIn.value.trim() || 'HELLO, WORLD';
  const words = raw.split(',').map(w=>w.trim()).filter(w=>w.length>0);
  if (!words.length) words.push('BSCS');

  const totalCells = cols * rows;
  const stream     = [];
  let lastWord      = null;

  while (stream.length < totalCells + 20) {
    let word;
    if (words.length === 1) {
      word = words[0];
    } else {
      do { word = words[Math.floor(Math.random()*words.length)]; }
      while (word === lastWord);
    }
    lastWord = word;
    for (const ch of word) stream.push(ch);
    stream.push(' ');
  }

  const grid = new Array(totalCells);
  for (let i = 0; i < totalCells; i++) grid[i] = stream[i];

  wordGrid=grid; wordGridCols=cols; wordGridRows=rows;
}

// ---- controls wiring ----

charSetSel.addEventListener('change', () => {
  customCharsWrap.classList.toggle('show', charSetSel.value==='custom_chars');
  customWordWrap.classList.toggle('show',  charSetSel.value==='custom_word');
});

colsSlider.addEventListener('input', updateColsDisplay);

function updateColsDisplay() {
  const C   = parseInt(colsSlider.value);
  const src = activeSource();
  const vw  = src.videoWidth, vh = src.videoHeight;
  colsVal.textContent = vw > 0 ? `${C} × ${calcRows(C,vw,vh)}` : `${C} × —`;
}

function calcRows(C, vw, vh) { return Math.max(4, Math.round(C*(vh/vw)*0.6)); }

speedSlider.addEventListener('input', () => {
  const s = parseFloat(speedSlider.value);
  speedVal.textContent = `${s}×`;
  if (!isLiveSource() && vid.readyState>=1) vid.playbackRate = s;
});

customWordIn.addEventListener('input', () => { wordGrid=null; });



// ---- drag & drop ----

const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

if (!isTouch) {
  dropZone.addEventListener('dragover', e=>{ e.preventDefault(); dropZone.classList.add('over'); });
  dropZone.addEventListener('dragleave', ()=>dropZone.classList.remove('over'));
  dropZone.addEventListener('drop', e=>{
    e.preventDefault(); dropZone.classList.remove('over');
    const f = e.dataTransfer.files[0];
    if (f && f.type.startsWith('video/')) loadFile(f);
    else setStatus('That doesnt look like a video file bro','err');
  });
} else {
  dropZone.querySelector('p').textContent = 'Tap to pick a video from your files';
}

fileInput.addEventListener('change', ()=>{ if(fileInput.files[0]) loadFile(fileInput.files[0]); });

function loadFile(file) {
  stopCam();
  stopCall();
  stopRender();
  vid.removeAttribute('crossorigin');
  vid.src = URL.createObjectURL(file);
  vid.load();
  setStatus(`Loading: ${file.name}...`);
  showPlaceholder('Loading...');
  resetModeUI();
}

// reset all the mode-specific UI bits back to "file" defaults
function resetModeUI() {
  camMode = false; callMode = false;
  playerWrap.classList.remove('cam-mode','call-mode');
  speedCtrl.classList.remove('hidden');

  camFacingCtrl.style.display = 'none';
  callBadge.style.display = 'none';
  remotePip.style.display = 'none';
  camBtn.classList.remove('active', 'active-stop');
  callBtn.classList.remove('active', 'active-stop');
}

// ---- file video events ----

vid.addEventListener('loadedmetadata', ()=>{
  progressBar.max   = Math.floor(vid.duration*10);
  progressBar.value = 0;
  vid.playbackRate  = parseFloat(speedSlider.value);
  setBtns(true);
  timeDisp.textContent = `0:00 / ${fmt(vid.duration)}`;
  updateColsDisplay();
});

vid.addEventListener('loadeddata', ()=>{
  const C=parseInt(colsSlider.value), R=calcRows(C,vid.videoWidth,vid.videoHeight);
  setStatus(`Ready — ${fmt(vid.duration)}  ·  ${vid.videoWidth}×${vid.videoHeight}  ·  ${C}×${R} chars`,'ok');
  placeholder.style.display='none';
  renderCanvas.style.display='block';
  drawFrame();
});

vid.addEventListener('error', ()=>{
  setStatus('Cannot read this file — try mp4 or webm instead','err');
  showPlaceholder('Error loading video');
});

vid.addEventListener('ended', ()=>{ stopRender(); setStatus('Done playing.'); dot.classList.remove('on'); });

vid.addEventListener('timeupdate', ()=>{
  if(isNaN(vid.duration)) return;
  progressBar.value = Math.floor(vid.currentTime*10);
  timeDisp.textContent = `${fmt(vid.currentTime)} / ${fmt(vid.duration)}`;
});

progressBar.addEventListener('input', ()=>{
  if(!isNaN(vid.duration)){ vid.currentTime=progressBar.value/10; if(!running) drawFrame(); }
});

// ---- transport (works for file, webcam, and call) ----

playBtn.addEventListener('click', ()=>{
  if (!isLiveSource()) vid.play();
  running=true; startLoop();
  if (callMode)      { setStatus('On call 📡','call'); dot.classList.add('on','call'); dot.classList.remove('cam'); }
  else if (camMode)  { setStatus('Webcam live 🟣','cam'); dot.classList.add('on','cam'); dot.classList.remove('call'); }
  else                { setStatus('Playing...','ok'); dot.classList.add('on'); dot.classList.remove('cam','call'); }
});

pauseBtn.addEventListener('click', ()=>{
  if (!isLiveSource()) vid.pause();
  running=false;
  if(rafId){ cancelAnimationFrame(rafId); rafId=null; }
  dot.classList.remove('on','cam','call');
  setStatus(isLiveSource() ? 'Paused (feed still connected).' : 'Paused.');
});

stopBtn.addEventListener('click', ()=>{
  if (callMode) { stopCall(); }
  else if (camMode) { stopCam(); }
  else {
    vid.pause(); vid.currentTime=0;
    stopRender(); drawFrame();
    setStatus('Stopped.');
  }
});

function stopRender() {
  running=false;
  if(rafId){ cancelAnimationFrame(rafId); rafId=null; }
  dot.classList.remove('on','cam','call');
}

function startLoop() {
  if(rafId) cancelAnimationFrame(rafId);
  const loop = ts => {
    if(!running) return;
    const cap = parseInt(fpsCap.value);
    if(ts-lastT >= 1000/cap){ lastT=ts; drawFrame(); }
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);
}

// ============================================================
// WEBCAM - khench meri photo ;)
// ============================================================

camBtn.addEventListener('click', async ()=>{
  if (camMode) { stopCam(); return; }
  if (callMode) stopCall(); // cant be in both modes
  await startCam();
});

camFacingSel.addEventListener('change', async ()=>{
  if (camMode || callMode) {
    await restartCamStream();
    updateRemoteVideoMirroring();
  }
});

// phones dont need 720p just to downscale into a 60-col ascii grid
// asking for less resolution upfront = way less work per frame later
const isMobileDevice = window.innerWidth <= 600;

async function getCamStream(facing, withAudio = false) {
  const res = isMobileDevice ? { width: { ideal: 640 }, height: { ideal: 480 } }
                              : { width: { ideal: 1280 }, height: { ideal: 720 } };
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: facing, ...res },
    audio: withAudio, // true for calls (need mic), false for webcam-only mode
  });
}

async function restartCamStream() {
  const hadAudio = camStream && camStream.getAudioTracks().length > 0;
  if (camStream) { camStream.getTracks().forEach(t=>t.stop()); camStream=null; }
  camStream = await getCamStream(camFacingSel.value, callMode || hadAudio); // keep audio if on a call or previously had audio
  camVid.srcObject = camStream;
  await camVid.play();

  // if on a call, swap both video and audio tracks on the active connection
  if (callMode && activeCall && activeCall.peerConnection) {
    const senders = activeCall.peerConnection.getSenders();
    const newVideo = camStream.getVideoTracks()[0];
    const newAudio = camStream.getAudioTracks()[0];
    const videoSender = senders.find(s => s.track && s.track.kind === 'video');
    const audioSender = senders.find(s => s.track && s.track.kind === 'audio');
    if (videoSender && newVideo) videoSender.replaceTrack(newVideo);
    if (audioSender && newAudio) audioSender.replaceTrack(newAudio);
  }
}

async function startCam() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus('Camera not supported in this browser :/','err');
    return;
  }

  if (camStream) { camStream.getTracks().forEach(t=>t.stop()); camStream=null; }
  stopRender();
  setStatus('Requesting camera & microphone...','cam');

  try {
    try {
      camStream = await getCamStream(camFacingSel.value, true);
    } catch (err) {
      console.warn('Microphone failed or denied, falling back to video-only webcam:', err);
      camStream = await getCamStream(camFacingSel.value, false);
    }
    camVid.srcObject = camStream;
    await camVid.play();

    await new Promise(res => {
      if (camVid.videoWidth > 0) { res(); return; }
      camVid.addEventListener('loadedmetadata', res, { once: true });
    });

    camMode = true;
    camBtn.classList.add('active', 'active-stop');
    camBtn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m5.66 0H14a2 2 0 0 1 2 2v3.34l1 1L23 7v10l-2.66-1.9"/>
        <line x1="1" y1="1" x2="23" y2="23"/>
      </svg>
      End Webcam
    `;
    playerWrap.classList.add('cam-mode');
    speedCtrl.classList.add('hidden');

    camFacingCtrl.style.display = '';

    progressBar.value    = 0;
    progressBar.disabled = true;
    timeDisp.textContent = 'Live';

    placeholder.style.display  = 'none';
    renderCanvas.style.display = 'block';

    setBtns(true);
    progressBar.disabled = true;

    running=true;
    startLoop();

    dot.classList.add('on','cam');
    setStatus('Webcam live 🟣','cam');
    updateColsDisplay();

  } catch(err) {
    handleCamError(err);
  }
}

function handleCamError(err) {
  if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
    setStatus('No camera found on this device :/','err');
  } else if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
    setStatus('Camera permission denied — check browser settings','err');
  } else if (err.name === 'NotReadableError') {
    setStatus('Camera is already in use by another app','err');
  } else {
    setStatus(`Camera error: ${err.message}`,'err');
  }
  camMode = false;
  camBtn.classList.remove('active', 'active-stop');
  camBtn.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/>
    </svg>
    Webcam
  `;
}

function stopCam() {
  if (camStream) { camStream.getTracks().forEach(t=>t.stop()); camStream=null; }
  camVid.srcObject = null;
  camMode = false;
  camBtn.classList.remove('active', 'active-stop');
  camBtn.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/>
    </svg>
    Webcam
  `;
  playerWrap.classList.remove('cam-mode');
  speedCtrl.classList.remove('hidden');
  camFacingCtrl.style.display = 'none';
  stopRender();
  progressBar.disabled = false;
  timeDisp.textContent = '0:00 / 0:00';
  showPlaceholder('Webcam stopped');
  setStatus('Camera stopped.');
}



// ============================================================
// DRAWING LOOP...
// ============================================================

const isModalOpen = () => {
  const cOverlay = document.getElementById('call-modal-overlay');
  const dOverlay = document.getElementById('dev-modal-overlay');
  return (cOverlay && cOverlay.style.display === 'flex') || 
         (dOverlay && dOverlay.style.display === 'flex');
};

function drawFrame() {
  if (isModalOpen()) return;
  const src = activeSource();
  if (!src || src.readyState < 2) return;

  // Skip rendering ascii frame if we are showing the raw video view during a call
  if (callMode && playerWrap.classList.contains('show-raw-video')) return;

  const cols     = parseInt(colsSlider.value);
  const rows     = calcRows(cols, src.videoWidth, src.videoHeight);
  const edgeMode = renderModeSel.value==='edge';
  const cm       = colorSel.value;
  const charMode = charSetSel.value;


  // selfie cam should mirror: feels natural, like looking in a mirror
  const mirror = (camMode || callMode) && camFacingSel.value==='user';

  let cset;
  if      (charMode==='custom_chars') { cset=customCharsIn.value.trim()||CHARS.dense; if(cset[0]!==' ')cset=' '+cset; }
  else if (charMode==='custom_word')  { cset=null; }
  else                                { cset=CHARS[charMode]||CHARS.dense; }

  if (charMode==='custom_word') {
    if (!wordGrid||wordGridCols!==cols||wordGridRows!==rows) buildWordGrid(cols,rows);
  }



  if (sampleCvs.width !== cols || sampleCvs.height !== rows) {
    sampleCvs.width = cols;
    sampleCvs.height = rows;
  }

  if (mirror) {
    sCtx.save();
    sCtx.translate(cols,0); sCtx.scale(-1,1);
    sCtx.drawImage(src,0,0,cols,rows);
    sCtx.restore();
  } else {
    sCtx.drawImage(src,0,0,cols,rows);
  }

  let pixels;
  try {
    pixels = sCtx.getImageData(0,0,cols,rows).data;
  } catch(e) {
    setStatus('Cannot read this source','err');
    return;
  }


  // a quick contrast + saturation + sharpen pass makes a huge difference
  pixels = enhanceForAscii(pixels, cols, rows);

  if (edgeMode) pixels = sobelFilter(pixels,cols,rows);

  const canvasW  = playerWrap.clientWidth || 960;
  const charW    = canvasW / cols;
  const charH    = charW / 0.6;
  const targetH  = Math.round(rows * charH);

  if (renderCanvas.width !== canvasW || renderCanvas.height !== targetH) {
    renderCanvas.width  = canvasW;
    renderCanvas.height = targetH;
  }

  rCtx.fillStyle = '#000';
  rCtx.fillRect(0,0,renderCanvas.width,renderCanvas.height);
  rCtx.font = `${charH}px "Courier New", monospace`;
  rCtx.textBaseline = 'top';

  for (let r=0; r<rows; r++) {
    for (let c=0; c<cols; c++) {
      const i  = (r*cols+c)*4;
      const pr = pixels[i], pg = pixels[i+1], pb = pixels[i+2];
      const lum = 0.299*pr + 0.587*pg + 0.114*pb;

      let ch;
      if (charMode==='custom_word') {
        ch = wordGrid[r*cols+c]||' ';

      } else {
        ch = cset[Math.floor((lum/255)*(cset.length-1))]||' ';
      }

      if (ch===' ') continue;

      let color;
      if      (cm==='full')  color=`rgb(${pr},${pg},${pb})`;
      else if (cm==='green') { const v=Math.round(lum); color=`rgb(0,${v},0)`; }
      else if (cm==='amber') { const v=Math.round(lum); color=`rgb(${v},${Math.round(v*.72)},0)`; }
      else if (cm==='cyan')  { const v=Math.round(lum); color=`rgb(0,${v},${v})`; }
      else                   { const v=Math.round(lum); color=`rgb(${v},${v},${v})`; }

      rCtx.fillStyle = color;
      rCtx.fillText(ch, c*charW, r*charH);
    }
  }

  if (isRecording && gifRecorder) {
    gifRecorder.addFrame(rCtx);
    gifFrames++;
    recBadge.textContent = `● REC  ${gifFrames}f`;
  }
}

// ASCII characters don't have a lot of dynamic range (from blank space to @),
// so we stretch contrast, boost saturation, and sharpen edges in raw pixel data
// BEFORE we map them to keyboard symbols. Otherwise everything looks like gray mud.
function enhanceForAscii(pixels, w, h) {
  const n   = w * h;
  const out = new Uint8ClampedArray(pixels.length);

  // --- pass 1: contrast + saturation ---
  // We boost contrast to separate dark areas from light ones, and saturation
  // to make sure color-mode renders don't look completely washed out.
  const contrast   = 1.3;  // 1.0 = normal, >1.0 = more punch
  const saturation = 1.4;  // 1.0 = normal, >1.0 = neon vibes

  for (let i = 0; i < n; i++) {
    const p  = i * 4;
    let r = pixels[p], g = pixels[p+1], b = pixels[p+2];

    // standard linear contrast scaling around midpoint (128)
    r = ((r / 255 - 0.5) * contrast + 0.5) * 255;
    g = ((g / 255 - 0.5) * contrast + 0.5) * 255;
    b = ((b / 255 - 0.5) * contrast + 0.5) * 255;

    // saturation: push RGB values away from grayscale luminance value
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    r = lum + (r - lum) * saturation;
    g = lum + (g - lum) * saturation;
    b = lum + (b - lum) * saturation;

    out[p]   = Math.max(0, Math.min(255, r));
    out[p+1] = Math.max(0, Math.min(255, g));
    out[p+2] = Math.max(0, Math.min(255, b));
    out[p+3] = 255;
  }

  // --- pass 2: lightweight sharpen (3×3 unsharp mask) ---
  // At retro resolution (e.g. 120 columns), each pixel maps to a single character.
  // Sharpening prevents adjacent pixels from blending into the same character,
  // keeping the edges defined.
  const sharp = 0.35; // sharpening factor
  const result = new Uint8ClampedArray(out.length);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (x === 0 || x === w-1 || y === 0 || y === h-1) {
        // border pixels: copy as-is
        result[idx] = out[idx]; result[idx+1] = out[idx+1]; result[idx+2] = out[idx+2]; result[idx+3] = 255;
        continue;
      }
      // average of 4 direct neighbors
      const t = (y-1)*w*4 + x*4;
      const b2 = (y+1)*w*4 + x*4;
      const l = y*w*4 + (x-1)*4;
      const ri = y*w*4 + (x+1)*4;
      for (let ch = 0; ch < 3; ch++) {
        const center = out[idx+ch];
        const avg    = (out[t+ch] + out[b2+ch] + out[l+ch] + out[ri+ch]) * 0.25;
        const diff   = center - avg;
        result[idx+ch] = Math.max(0, Math.min(255, center + diff * sharp));
      }
      result[idx+3] = 255;
    }
  }
  return result;
}

// sobel edge detection — checks brightness diff between neighbors
function sobelFilter(pixels, w, h) {
  const gray = new Float32Array(w*h);
  for(let i=0;i<w*h;i++){ const p=i*4; gray[i]=0.299*pixels[p]+0.587*pixels[p+1]+0.114*pixels[p+2]; }
  const out = new Uint8ClampedArray(pixels.length);
  for(let y=1;y<h-1;y++){
    for(let x=1;x<w-1;x++){
      const idx=y*w+x;
      const tl=gray[idx-w-1],tc=gray[idx-w],tr=gray[idx-w+1];
      const ml=gray[idx-1],                  mr=gray[idx+1];
      const bl=gray[idx+w-1],bc=gray[idx+w],br=gray[idx+w+1];
      const gx=-tl+tr-2*ml+2*mr-bl+br;
      const gy=-tl-2*tc-tr+bl+2*bc+br;
      const mag=Math.min(255,Math.sqrt(gx*gx+gy*gy));
      const pi=idx*4, boost=mag/255;
      out[pi  ]=Math.min(255,pixels[pi  ]+mag*boost);
      out[pi+1]=Math.min(255,pixels[pi+1]+mag*boost);
      out[pi+2]=Math.min(255,pixels[pi+2]+mag*boost);
      out[pi+3]=255;
    }
  }
  return out;
}

// ============================================================
// EXPORT: PNG
// ============================================================

snapBtn.addEventListener('click', ()=>{
  if(renderCanvas.style.display==='none') return;
  if(!isLiveSource()) drawFrame();
  const link = document.createElement('a');
  link.download = `ascii-frame-${Date.now()}.png`;
  link.href = renderCanvas.toDataURL('image/png');
  link.click();
  setStatus('Frame saved!','ok');
  setTimeout(()=>setStatus(running?(camMode?'Webcam live 🟣':'Playing...'):'Ready.',running?(camMode?'cam':'ok'):''),2000);
});

// ============================================================
// EXPORT: GIF recording
// ============================================================

gifStartBtn.addEventListener('click', ()=>{
  const fps = parseInt(fpsCap.value);
  gifRecorder = new GifEncoder(renderCanvas.width, renderCanvas.height, {
    delay:   Math.round(100/fps),
    repeat:  0,
    quality: 10,
  });
  isRecording=true; gifFrames=0;
  recBadge.style.display='flex'; recBadge.textContent='● REC';
  gifStopBtn.style.display='inline-flex'; gifStopBtn.disabled=false;
  gifStartBtn.style.display='none';
  if(!running){ if(!isLiveSource()) vid.play(); running=true; startLoop(); dot.classList.add('on'); }
  setStatus('Recording GIF...  (hit Stop & save when done)','ok');
});

gifStopBtn.addEventListener('click', ()=>{
  isRecording=false;
  gifStopBtn.disabled=true;
  recBadge.textContent='● Encoding...';
  setStatus(`Encoding ${gifFrames} frames... hang on`,'ok');
  setTimeout(()=>{
    try {
      const blob = gifRecorder.encode();
      const url  = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download=`ascii-video-${Date.now()}.gif`;
      link.href=url; link.click();
      URL.revokeObjectURL(url);
      setStatus('GIF saved!','ok');
    } catch(e) {
      setStatus('GIF encoding failed: '+e.message,'err');
      console.error(e);
    }
    gifRecorder=null; gifFrames=0;
    recBadge.style.display='none';
    gifStopBtn.style.display='none';
    gifStartBtn.style.display='inline-flex';
    setTimeout(()=>setStatus('Ready.'),3000);
  },50);
});

// ============================================================
// EXPORT: native WebM video recording via MediaRecorder
// way better than gif... real fps, real colors, and audio support
// canvas.captureStream() turns our render canvas into a live video track
// ============================================================

recStartBtn.addEventListener('click', async ()=>{
  if (!renderCanvas.captureStream) {
    setStatus('MediaRecorder not supported in this browser :/','err');
    return;
  }

  const fps = parseInt(fpsCap.value);
  const canvasStream = renderCanvas.captureStream(fps);

  // if we have a file with audio, or a live mic (webcam/call), merge that
  // audio track into the recording stream alongside the canvas video track
  let audioTrack = null;
  if (!isLiveSource() && vid.captureStream) {
    // file video, try to grab its audio track
    try {
      const fileStream = vid.captureStream();
      audioTrack = fileStream.getAudioTracks()[0] || null;
    } catch(e) { // some browsers don't support captureStream on <video>, but we tried! 
    }
  } else if (camStream) {
    audioTrack = camStream.getAudioTracks()[0] || null;
  }

  const tracks = [...canvasStream.getVideoTracks()];
  if (audioTrack) tracks.push(audioTrack);
  const finalStream = new MediaStream(tracks);

  // try MP4 first (supported in Chrome 130+, Edge, Safari), fall back to webm
  const mimeOptions = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  const mimeType = mimeOptions.find(m => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  recordedChunks = [];
  mediaRecorder = new MediaRecorder(finalStream, { mimeType });

  mediaRecorder.ondataavailable = e => { if (e.data.size > 0) recordedChunks.push(e.data); };

  mediaRecorder.onstop = () => {
    const blob = new Blob(recordedChunks, { type: mimeType });
    const url  = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const ext  = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
    link.download = `ascii-video-${Date.now()}.${ext}`;
    link.href = url;
    link.click();
    URL.revokeObjectURL(url);
    setStatus('Video saved!','ok');
    setTimeout(()=>setStatus('Ready.'),3000);
  };

  mediaRecorder.start();

  recBadge.style.display='flex'; recBadge.textContent='● REC video';
  recStopBtn.style.display='inline-flex'; recStopBtn.disabled=false;
  recStartBtn.style.display='none';

  if(!running){ if(!isLiveSource()) vid.play(); running=true; startLoop(); dot.classList.add('on'); }
  setStatus(audioTrack ? 'Recording video + audio...' : 'Recording video (no audio track found)...','ok');
});

recStopBtn.addEventListener('click', ()=>{
  if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
  recBadge.style.display='none';
  recStopBtn.style.display='none';
  recStartBtn.style.display='inline-flex';
});

// ============================================================
// WEBRTC VIDEO CALLING — peer to peer, no backend needed
// uses PeerJS which provides a free signaling server for the
// handshake; once connected, video flows directly browser-to-browser
// https://peerjs.com  (MIT license)
// ============================================================

callBtn.addEventListener('click', () => {
  if (callMode) { stopCall(); return; }
  if (camMode) stopCam();
  openCallModal();
});

callModalClose.addEventListener('click', closeCallModal);
callModalOverlay.addEventListener('click', e => { if (e.target === callModalOverlay) closeCallModal(); });

btnDevNote.addEventListener('click', () => {
  devModalOverlay.style.display = 'flex';
});

devModalClose.addEventListener('click', () => {
  devModalOverlay.style.display = 'none';
});

devModalOverlay.addEventListener('click', e => {
  if (e.target === devModalOverlay) {
    devModalOverlay.style.display = 'none';
  }
});

function openCallModal() {
  callModalBody.innerHTML = `
    <h3>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:4px; vertical-align:-3px;">
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>
      </svg>
      Start a Video Call
    </h3>
    <p>Generate a call link/code and share it with a friend, or paste their code below to connect.</p>
    
    <button class="btn-modal btn-modal-primary" id="gen-code-btn" style="margin-bottom:18px;">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>
      </svg>
      Generate My Code
    </button>
    
    <div style="border-top:1px solid rgba(255,255,255,0.06); margin-top:16px; padding-top:16px;">
      <p style="margin-bottom:12px;">Got a code from someone?</p>
      <div class="call-input-wrap">
        <input type="text" id="call-join-input" placeholder="ABCD12" maxlength="8" />
      </div>
      <button class="btn-modal btn-modal-secondary" id="join-call-btn">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 3h6v6M10 14L21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
        </svg>
        Join Call
      </button>
    </div>
  `;
  callModalOverlay.style.display = 'flex';

  document.getElementById('gen-code-btn').addEventListener('click', generateCallCode);
  document.getElementById('join-call-btn').addEventListener('click', () => {
    const code = document.getElementById('call-join-input').value.trim().toUpperCase();
    if (code) joinCall(code);
  });
}

function closeCallModal() { callModalOverlay.style.display = 'none'; }

// load peerjs lazily, only when the user actually wants to call
async function ensurePeerLib() {
  if (peerLibLoaded) return true;
  if (typeof Peer !== 'undefined') { peerLibLoaded = true; return true; }
  return new Promise(resolve => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
    s.onload = () => { peerLibLoaded = true; resolve(true); };
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

// this becomes our PeerJS peer id so the other person can dial it directly
function makeCallCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no confusing 0/O/1/I
  let code = '';
  for (let i=0; i<6; i++) code += chars[Math.floor(Math.random()*chars.length)];
  return code;
}

async function generateCallCode() {
  callModalBody.innerHTML = `<h3>📡 Setting up...</h3><p>Getting your camera and a call code ready.</p>`;

  const ok = await ensurePeerLib();
  if (!ok) { callModalBody.innerHTML = `<h3>Error</h3><p>Could not load calling library. Check your connection.</p>`; return; }

  try {
    if (!camStream) camStream = await getCamStream(camFacingSel.value, true); // true = include mic for call
  } catch(err) {
    callModalBody.innerHTML = `<h3>Camera needed</h3><p>${err.message || 'Could not access camera/mic.'}</p>`;
    return;
  }

  const myCallCode = makeCallCode().toLowerCase();
  peer = new Peer(myCallCode);

  peer.on('open', id => {
    const shortCode = id.toUpperCase();
    const shareUrl = window.location.href.split('?')[0] + '?join=' + shortCode;
    
    callModalBody.innerHTML = `
      <h3>📡 Your Call Code</h3>
      <p>Share this code or link with your friend to connect.</p>
      
      <div class="call-code-box" id="code-display" title="Click to copy code" style="margin-bottom:12px;">${shortCode}</div>
      <p style="text-align:center; font-size:10px; color:var(--text-secondary); margin-top:-8px; margin-bottom:16px;">(click code to copy code only)</p>
      
      <p style="margin-bottom:6px; font-size:11px; text-transform:uppercase; color:var(--text-secondary); letter-spacing:0.5px; font-weight:600; text-align:left;">Shareable Link</p>
      <div style="display:flex; gap:6px; margin-bottom:20px;">
        <input type="text" id="share-link-input" value="${shareUrl}" readonly style="flex:1; background:rgba(0,0,0,0.3); border:1px solid rgba(255,255,255,0.08); padding:10px 12px; border-radius:8px; color:var(--text-primary); font-family:var(--font-mono); font-size:12px; outline:none;" />
        <button class="btn accent" id="btn-copy-link" style="padding:10px 14px; border-radius:8px; font-weight:600; font-size:12px; width:auto; flex-shrink:0;">Copy Link</button>
      </div>
      
      <p style="margin-top:10px;color:var(--accent-cyan);font-weight:600;font-size:12px;letter-spacing:0.5px;text-align:center;">Waiting for connection...</p>
    `;
    
    document.getElementById('code-display').addEventListener('click', () => {
      navigator.clipboard.writeText(shortCode).then(() => {
        setStatus('Code copied to clipboard','call');
      }).catch(()=>{});
    });

    document.getElementById('btn-copy-link').addEventListener('click', () => {
      navigator.clipboard.writeText(shareUrl).then(() => {
        setStatus('Call link copied!','call');
        const btn = document.getElementById('btn-copy-link');
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = 'Copy Link'; }, 2000);
      }).catch(()=>{});
    });
  });

  // someone is calling US (they entered our code)
  peer.on('call', incomingCall => {
    incomingCall.answer(camStream);
    setupActiveCall(incomingCall);
  });

  peer.on('error', err => {
    console.error('peer error', err);
    callModalBody.innerHTML = `<h3>Connection error</h3><p>${err.type || err.message}</p>`;
  });
}

async function joinCall(shortCode) {
  callModalOverlay.style.display = 'flex';
  callModalBody.innerHTML = `<h3>📡 Connecting...</h3><p>Calling ${shortCode}...</p>`;

  const ok = await ensurePeerLib();
  if (!ok) { callModalBody.innerHTML = `<h3>Error</h3><p>Could not load calling library.</p>`; return; }

  try {
    if (!camStream) camStream = await getCamStream(camFacingSel.value, true); // true = include mic for call
  } catch(err) {
    callModalBody.innerHTML = `<h3>Camera needed</h3><p>${err.message || 'Could not access camera/mic.'}</p>`;
    return;
  }

  peer = new Peer(); // random id for us, we're dialing out

  peer.on('open', () => {
    const targetId = shortCode.toLowerCase();
    const outgoingCall = peer.call(targetId, camStream);
    if (!outgoingCall) {
      callModalBody.innerHTML = `<h3>Could not connect</h3><p>Check the code and try again.</p>`;
      return;
    }
    setupActiveCall(outgoingCall);
  });

  peer.on('error', err => {
    console.error('peer error', err);
    let msg = err.message || err.type;
    if (err.type === 'peer-unavailable') msg = 'That code is not active right now — double check it.';
    callModalBody.innerHTML = `<h3>Connection failed</h3><p>${msg}</p>`;
  });
}

function setupActiveCall(call) {
  activeCall = call;
  closeCallModal();

  call.on('stream', remoteStream => {
    remoteVid.srcObject = remoteStream;
    remoteVid.play();
    remoteVid.addEventListener('loadeddata', () => {
      placeholder.style.display  = 'none';
      renderCanvas.style.display = 'block';
      setStatus('On call 📡','call');
    }, { once: true });
    if (!running) { running = true; startLoop(); }
  });

  call.on('close', () => { setStatus('Call ended by the other side.'); stopCall(); });
  call.on('error', err => { setStatus('Call error: '+err, 'err'); stopCall(); });

  callMode = true;
  // local cam feed wired up — this becomes the small PIP (its US, not them)
  camVid.srcObject = camStream;
  camVid.play().catch(err => console.warn('Local PIP camera play failed:', err));
  remotePip.style.display = 'block'; // PIP now shows OUR own camera, see startLocalPipLoop
  startLocalPipLoop();
  callBtn.classList.add('active', 'active-stop');
  callBtn.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91"/>
      <line x1="23" y1="1" x2="1" y2="23"/>
    </svg>
    End Call
  `;
  playerWrap.classList.add('call-mode');
  callBadge.style.display = 'block';
  speedCtrl.classList.add('hidden');

  camFacingCtrl.style.display = '';

  progressBar.disabled = true;
  timeDisp.textContent = 'Live call';
  placeholder.style.display = 'none';
  renderCanvas.style.display = 'block';
  showPlaceholder('Waiting for them to join...');
  placeholder.style.display = 'block';
  renderCanvas.style.display = 'none';

  setBtns(true);
  progressBar.disabled = true;

  dot.classList.add('on','call');
  setStatus('Connected — waiting for their video 📡','call');
  updateColsDisplay();
  updateRemoteVideoMirroring();
}

function updateRemoteVideoMirroring() {
  const mirror = (camMode || callMode) && camFacingSel.value === 'user';
  if (remoteVid) {
    remoteVid.style.transform = mirror ? 'scaleX(-1)' : 'none';
  }
}

// small PIP in the corner shows YOUR OWN camera, raw (not ascii'd)
// big view is the person you're calling
function startLocalPipLoop() {
  const draw = () => {
    if (!callMode) return;
    if (camVid.readyState >= 2 && camVid.videoWidth > 0) {
      const targetH = Math.round(120 * (camVid.videoHeight/camVid.videoWidth));
      if (remoteCanvas.width !== 120 || remoteCanvas.height !== targetH) {
        remoteCanvas.width  = 120;
        remoteCanvas.height = targetH;
      }
      const mirror = camFacingSel.value === 'user';
      remoteCtx.save();
      if (mirror) { remoteCtx.translate(remoteCanvas.width,0); remoteCtx.scale(-1,1); }
      remoteCtx.drawImage(camVid, 0, 0, remoteCanvas.width, remoteCanvas.height);
      remoteCtx.restore();
    }
    requestAnimationFrame(draw);
  };
  draw();
}

function stopCall() {
  if (activeCall) { activeCall.close(); activeCall = null; }
  if (peer) { peer.destroy(); peer = null; }
  if (camStream) { camStream.getTracks().forEach(t=>t.stop()); camStream=null; }
  camVid.srcObject = null;
  remoteVid.srcObject = null;
  remoteVid.style.transform = 'none';

  callMode = false;
  callBtn.classList.remove('active', 'active-stop');
  callBtn.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>
    </svg>
    Video Call
  `;
  playerWrap.classList.remove('call-mode', 'show-raw-video');
  const btnAscii = document.getElementById('btn-view-ascii');
  const btnNormal = document.getElementById('btn-view-normal');
  if (btnAscii && btnNormal) {
    btnAscii.classList.add('active');
    btnNormal.classList.remove('active');
  }
  callBadge.style.display = 'none';
  remotePip.style.display = 'none';
  speedCtrl.classList.remove('hidden');
  camFacingCtrl.style.display = 'none';

  stopRender();
  progressBar.disabled = false;
  timeDisp.textContent = '0:00 / 0:00';
  showPlaceholder('Call ended');
  setStatus('Call ended.');
}




function showPlaceholder(msg) {
  renderCanvas.style.display = 'none';
  placeholder.style.display = 'flex';
  const txt = document.getElementById('placeholder-txt');
  if (txt) txt.textContent = msg;
}

window.addEventListener('resize', ()=>{ if(renderCanvas.style.display!=='none') drawFrame(); });

// mobile defaults
if (window.innerWidth<=600) { colsSlider.value=60; fpsCap.value='15'; }



document.querySelectorAll('[data-select]').forEach(container => {
  const selectId = container.getAttribute('data-select');
  const selectEl = document.getElementById(selectId);
  if (!selectEl) return;

  const buttons = container.querySelectorAll('button');
  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      buttons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      selectEl.value = btn.getAttribute('data-value');
      selectEl.dispatchEvent(new Event('change'));
      
      // trigger immediate render if paused so settings feel responsive
      if (!running && !isLiveSource() && vid.readyState >= 1) {
        drawFrame();
      }
    });
  });
});

function syncCustomControls() {
  document.querySelectorAll('[data-select]').forEach(container => {
    const selectId = container.getAttribute('data-select');
    const selectEl = document.getElementById(selectId);
    if (!selectEl) return;
    
    const val = selectEl.value;
    container.querySelectorAll('button').forEach(btn => {
      if (btn.getAttribute('data-value') === val) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
  });
}

// Sync controls once at load
syncCustomControls();

// also monitor select changes programmatically
document.querySelectorAll('select[style*="display:none"]').forEach(sel => {
  sel.addEventListener('change', syncCustomControls);
});

updateColsDisplay();

// Video Call View Toggle Listeners
const btnViewAscii = document.getElementById('btn-view-ascii');
const btnViewNormal = document.getElementById('btn-view-normal');

btnViewAscii.addEventListener('click', () => {
  btnViewAscii.classList.add('active');
  btnViewNormal.classList.remove('active');
  playerWrap.classList.remove('show-raw-video');
  if (running) drawFrame();
});

btnViewNormal.addEventListener('click', () => {
  btnViewNormal.classList.add('active');
  btnViewAscii.classList.remove('active');
  playerWrap.classList.add('show-raw-video');
});

// Check for auto-join URL query parameter
function checkAutoJoin() {
  const params = new URLSearchParams(window.location.search);
  const joinCode = params.get('join');
  if (joinCode) {
    const cleanCode = joinCode.trim().toUpperCase();
    if (cleanCode.length > 0) {
      // Clear query params from address bar so refreshing doesn't loop
      window.history.replaceState({}, document.title, window.location.pathname);
      
      // Auto-trigger join call
      setStatus(`Auto-joining call: ${cleanCode}...`, 'call');
      setTimeout(() => {
        joinCall(cleanCode);
      }, 800);
    }
  }
}

checkAutoJoin();
