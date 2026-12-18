const converterCard = document.getElementById('converterCard');
const urlInput = document.getElementById('urlInput');
const pasteBtn = document.getElementById('pasteBtn');
const clearBtn = document.getElementById('clearBtn');
const convertForm = document.getElementById('convertForm');
const convertBtn = document.getElementById('convertBtn');
const autoDownloadToggle = document.getElementById('autoDownloadToggle');
const qualityChips = document.querySelectorAll('.chip');
const estSizeBadge = document.getElementById('estSizeBadge');

const themeToggle = document.getElementById('themeToggle');
const studioToggleBtn = document.getElementById('studioToggleBtn');
const studioDrawer = document.getElementById('studioDrawer');
const studioActiveCount = document.getElementById('studioActiveCount');
const trimStartInput = document.getElementById('trimStart');
const trimEndInput = document.getElementById('trimEnd');
const resetTrimBtn = document.getElementById('resetTrimBtn');
const trimHint = document.getElementById('trimHint');
const bassBoostBtn = document.getElementById('bassBoostBtn');
const normalizeBtn = document.getElementById('normalizeBtn');
const speedChips = document.querySelectorAll('.speed-chip');

const errorBox = document.getElementById('errorBox');
const errorText = document.getElementById('errorText');

const previewLoading = document.getElementById('previewLoading');
const previewCard = document.getElementById('previewCard');
const previewBg = document.getElementById('previewBg');
const previewThumb = document.getElementById('previewThumb');
const previewDuration = document.getElementById('previewDuration');
const customTitleInput = document.getElementById('customTitleInput');
const customArtistInput = document.getElementById('customArtistInput');
const previewOpenLink = document.getElementById('previewOpenLink');

const progressSection = document.getElementById('progressSection');
const step1El = document.getElementById('step1');
const step2El = document.getElementById('step2');
const step3El = document.getElementById('step3');
const stageText = document.getElementById('stageText');
const progressPercent = document.getElementById('progressPercent');
const progressBar = document.getElementById('progressBar');

const resultSection = document.getElementById('resultSection');
const resultTags = document.getElementById('resultTags');
const resultFilename = document.getElementById('resultFilename');
const audioPlayer = document.getElementById('audioPlayer');
const playPauseBtn = document.getElementById('playPauseBtn');
const skipBackBtn = document.getElementById('skipBackBtn');
const skipFwdBtn = document.getElementById('skipFwdBtn');
const seekBar = document.getElementById('seekBar');
const currentTimeLabel = document.getElementById('currentTimeLabel');
const totalTimeLabel = document.getElementById('totalTimeLabel');
const visualizerCanvas = document.getElementById('visualizerCanvas');
const downloadLink = document.getElementById('downloadLink');
const resetBtn = document.getElementById('resetBtn');

const historySection = document.getElementById('historySection');
const historyList = document.getElementById('historyList');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');

const serverStatus = document.getElementById('serverStatus');
const serverStatusText = document.getElementById('serverStatusText');
const toastEl = document.getElementById('toast');

let apiBase = '';
let selectedBitrate = '192';
let selectedSpeed = '1';
let bassBoostEnabled = false;
let normalizeEnabled = false;
let isConverting = false;
let previewDebounce = null;
let lastPreviewUrl = '';
let currentPreviewInfo = null;
let toastTimer = null;
const sessionHistory = [];

// Web Audio API Visualizer state
let audioCtx = null;
let analyser = null;
let audioSource = null;
let animFrameId = null;

// ==========================================
// Theme Management
// ==========================================
function initTheme() {
  const saved = localStorage.getItem('jojo-mp3-theme') || 'dark';
  applyTheme(saved);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'light' ? '#f4f6fb' : '#07090f');
  }
  localStorage.setItem('jojo-mp3-theme', theme);
  drawIdleVisualizer();
}

themeToggle.addEventListener('click', () => {
  const curr = document.documentElement.getAttribute('data-theme') || 'dark';
  applyTheme(curr === 'dark' ? 'light' : 'dark');
});

// ==========================================
// Helpers
// ==========================================
function showToast(msg) {
  clearTimeout(toastTimer);
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  toastTimer = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 2400);
}

function isLikelyYouTubeUrl(value) {
  try {
    const u = new URL(value.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return [
      'youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be',
      'youtube-nocookie.com'
    ].includes(host);
  } catch {
    return false;
  }
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseTimeToSeconds(str) {
  const clean = String(str || '').trim();
  if (!clean) return null;
  if (/^\d+$/.test(clean)) {
    return parseInt(clean, 10);
  }
  const parts = clean.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) {
    return NaN;
  }
  if (parts.length === 2) {
    return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
  }
  return parseInt(parts[0], 10) * 3600 + parseInt(parts[1], 10) * 60 + parseInt(parts[2], 10);
}

function formatBytes(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024 * 1024) {
    return `${(num / 1024).toFixed(0)} KB`;
  }
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function showError(message) {
  errorText.textContent = message;
  errorBox.classList.remove('hidden');
}

function hideError() {
  errorBox.classList.add('hidden');
  errorText.textContent = '';
}

function updateInputButtons() {
  clearBtn.classList.toggle('hidden', urlInput.value.trim().length === 0);
}

function updateStudioBadge() {
  let count = 0;
  if (trimStartInput.value.trim() || trimEndInput.value.trim()) count++;
  if (bassBoostEnabled) count++;
  if (normalizeEnabled) count++;
  if (selectedSpeed !== '1') count++;

  studioActiveCount.textContent = String(count);
  studioActiveCount.classList.toggle('hidden', count === 0);
  updateEstimatedSize();
}

function updateEstimatedSize() {
  const dur = currentPreviewInfo ? Number(currentPreviewInfo.duration) || 0 : 0;
  if (!dur) {
    estSizeBadge.classList.add('hidden');
    return;
  }
  const s = parseTimeToSeconds(trimStartInput.value);
  const e = parseTimeToSeconds(trimEndInput.value);
  let effective = dur;
  if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
    effective = e - s;
    trimHint.textContent = `Durasi potongan: ${formatDuration(effective)}`;
  } else if (Number.isFinite(e) && e > 0 && !Number.isFinite(s)) {
    effective = Math.min(dur, e);
    trimHint.textContent = `Potong 00:00 → ${formatDuration(effective)}`;
  } else if (Number.isFinite(s) && s > 0 && s < dur) {
    effective = dur - s;
    trimHint.textContent = `Potong dari ${formatDuration(s)} sampai akhir (${formatDuration(effective)})`;
  } else {
    trimHint.textContent = 'Format MM:SS (kosongkan jika tidak ingin dipotong)';
  }

  const speedVal = parseFloat(selectedSpeed) || 1;
  const estBytes = ((effective / speedVal) * Number(selectedBitrate) * 1000) / 8;
  estSizeBadge.textContent = `~${formatBytes(estBytes)}`;
  estSizeBadge.classList.remove('hidden');
}

// ==========================================
// Server Health & Config
// ==========================================
async function loadConfig() {
  try {
    const res = await fetch('/api/config');
    if (res.ok) {
      const cfg = await res.json();
      if (cfg && typeof cfg.apiBase === 'string') {
        apiBase = cfg.apiBase.replace(/\/+$/, '');
      }
    }
  } catch {
    apiBase = '';
  }
}

async function checkServerHealth() {
  await loadConfig();
  try {
    const res = await fetch(`${apiBase}/api/health`);
    const data = await res.json();
    if (data.ok && (data.ytDlpReady || data.rapidApiConfigured) && data.ffmpegReady) {
      serverStatus.classList.remove('offline');
      serverStatusText.textContent = 'Online 24/7';
    } else {
      serverStatus.classList.add('offline');
      serverStatusText.textContent = 'Engine belum siap';
    }
  } catch {
    serverStatus.classList.add('offline');
    serverStatusText.textContent = apiBase ? 'Backend offline' : 'Server offline';
  }
}

// ==========================================
// Preview
// ==========================================
function showPreview(info) {
  currentPreviewInfo = info;
  previewThumb.src = info.thumbnail || '';
  previewBg.style.backgroundImage = info.thumbnail ? `url("${info.thumbnail}")` : 'none';
  previewDuration.textContent = info.duration ? formatDuration(info.duration) : '--:--';
  customTitleInput.value = info.title || 'YouTube Audio';
  customArtistInput.value = info.artist || info.channel || 'YouTube';
  previewOpenLink.href = info.webpageUrl || urlInput.value.trim();
  previewCard.classList.remove('hidden');
  updateEstimatedSize();
}

async function fetchPreview(url) {
  const cleanUrl = url.trim();
  if (!isLikelyYouTubeUrl(cleanUrl) || cleanUrl === lastPreviewUrl || isConverting) {
    return currentPreviewInfo;
  }
  lastPreviewUrl = cleanUrl;
  currentPreviewInfo = null;
  hideError();
  previewCard.classList.add('hidden');
  previewLoading.classList.remove('hidden');
  estSizeBadge.classList.add('hidden');

  try {
    const res = await fetch(`${apiBase}/api/info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: cleanUrl })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Gagal memuat info video.');
    }
    if (urlInput.value.trim() === cleanUrl) {
      showPreview(data);
    }
    return data;
  } catch (err) {
    if (urlInput.value.trim() === cleanUrl) {
      showError(err.message);
      lastPreviewUrl = '';
    }
    return null;
  } finally {
    previewLoading.classList.add('hidden');
  }
}

// ==========================================
// Custom Audio Player + Web Audio Visualizer
// ==========================================
function drawIdleVisualizer() {
  const ctx = visualizerCanvas.getContext('2d');
  const w = visualizerCanvas.width;
  const h = visualizerCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const barCount = 44;
  const gap = 4;
  const barW = (w - gap * (barCount - 1)) / barCount;

  for (let i = 0; i < barCount; i++) {
    const wave = Math.sin(i * 0.42) * 0.35 + 0.45;
    const barH = Math.max(6, wave * (h * 0.42));
    const x = i * (barW + gap);
    const y = (h - barH) / 2;
    ctx.fillStyle = isLight ? 'rgba(233, 48, 85, 0.25)' : 'rgba(255, 62, 94, 0.28)';
    ctx.beginPath();
    ctx.roundRect(x, y, barW, barH, 3);
    ctx.fill();
  }
}

function setupVisualizer() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    audioCtx = new AudioContextClass();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.8;
    audioSource = audioCtx.createMediaElementSource(audioPlayer);
    audioSource.connect(analyser);
    analyser.connect(audioCtx.destination);
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
}

function renderVisualizerLoop() {
  if (!analyser || audioPlayer.paused) {
    drawIdleVisualizer();
    return;
  }
  const ctx = visualizerCanvas.getContext('2d');
  const w = visualizerCanvas.width;
  const h = visualizerCanvas.height;
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(data);

  ctx.clearRect(0, 0, w, h);

  const barCount = 44;
  const gap = 4;
  const barW = (w - gap * (barCount - 1)) / barCount;
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, '#ff3e5e');
  grad.addColorStop(0.55, '#ff8547');
  grad.addColorStop(1, '#a855f7');

  for (let i = 0; i < barCount; i++) {
    const binIdx = Math.min(data.length - 1, Math.floor((i / barCount) * (data.length * 0.78)));
    const val = data[binIdx] / 255;
    const barH = Math.max(6, val * (h - 6));
    const x = i * (barW + gap);
    const y = (h - barH) / 2;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(x, y, barW, barH, 3);
    ctx.fill();
  }

  animFrameId = requestAnimationFrame(renderVisualizerLoop);
}

function updatePlayButtonUI(playing) {
  playPauseBtn.querySelector('.icon-play').classList.toggle('hidden', playing);
  playPauseBtn.querySelector('.icon-pause').classList.toggle('hidden', !playing);
}

playPauseBtn.addEventListener('click', () => {
  if (!audioPlayer.src) return;
  if (audioPlayer.paused) {
    setupVisualizer();
    audioPlayer.play().catch(() => {});
  } else {
    audioPlayer.pause();
  }
});

skipBackBtn.addEventListener('click', () => {
  audioPlayer.currentTime = Math.max(0, audioPlayer.currentTime - 10);
});

skipFwdBtn.addEventListener('click', () => {
  if (Number.isFinite(audioPlayer.duration)) {
    audioPlayer.currentTime = Math.min(audioPlayer.duration, audioPlayer.currentTime + 10);
  }
});

seekBar.addEventListener('input', () => {
  if (Number.isFinite(audioPlayer.duration) && audioPlayer.duration > 0) {
    audioPlayer.currentTime = (Number(seekBar.value) / 100) * audioPlayer.duration;
  }
});

audioPlayer.addEventListener('play', () => {
  updatePlayButtonUI(true);
  cancelAnimationFrame(animFrameId);
  renderVisualizerLoop();
});

audioPlayer.addEventListener('pause', () => {
  updatePlayButtonUI(false);
  cancelAnimationFrame(animFrameId);
  drawIdleVisualizer();
});

audioPlayer.addEventListener('ended', () => {
  updatePlayButtonUI(false);
  cancelAnimationFrame(animFrameId);
  drawIdleVisualizer();
});

audioPlayer.addEventListener('loadedmetadata', () => {
  totalTimeLabel.textContent = formatDuration(audioPlayer.duration);
  seekBar.value = 0;
  currentTimeLabel.textContent = '00:00';
});

audioPlayer.addEventListener('timeupdate', () => {
  if (Number.isFinite(audioPlayer.duration) && audioPlayer.duration > 0) {
    seekBar.value = (audioPlayer.currentTime / audioPlayer.duration) * 100;
    currentTimeLabel.textContent = formatDuration(audioPlayer.currentTime);
  }
});

function loadTrackIntoResultPlayer(track) {
  resultFilename.textContent = track.filename;
  downloadLink.href = track.objectUrl;
  downloadLink.setAttribute('download', track.filename);

  resultTags.innerHTML = '';
  const tags = [
    { text: `${track.bitrate} kbps`, accent: false },
    { text: formatBytes(track.fileSize), accent: false }
  ];
  if (track.trimLabel) tags.push({ text: `Trim ${track.trimLabel}`, accent: true });
  if (track.bassBoost) tags.push({ text: 'Bass Boost', accent: true });
  if (track.normalize) tags.push({ text: 'Normalized', accent: true });
  if (track.speed && track.speed !== '1') tags.push({ text: `${track.speed}x`, accent: true });

  for (const t of tags) {
    const span = document.createElement('span');
    span.className = `spec-tag${t.accent ? ' accent' : ''}`;
    span.textContent = t.text;
    resultTags.appendChild(span);
  }

  audioPlayer.pause();
  audioPlayer.src = track.objectUrl;
  audioPlayer.load();
  updatePlayButtonUI(false);
  drawIdleVisualizer();
  resultSection.classList.remove('hidden');
}

// ==========================================
// History & Download
// ==========================================
function triggerDownload(objectUrl, filename) {
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast(`Mengunduh ${filename}`);
}

function renderHistory() {
  if (sessionHistory.length === 0) {
    historySection.classList.add('hidden');
    return;
  }
  historySection.classList.remove('hidden');
  historyList.innerHTML = '';

  sessionHistory.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'history-item';

    const left = document.createElement('div');
    left.className = 'history-left';

    const img = document.createElement('img');
    img.className = 'history-thumb';
    img.src = item.thumbnail || '';
    img.alt = '';

    const info = document.createElement('div');
    info.className = 'history-info';

    const name = document.createElement('div');
    name.className = 'history-name';
    name.textContent = item.filename;

    const meta = document.createElement('div');
    meta.className = 'history-meta';
    meta.textContent = `${item.bitrate}k • ${formatBytes(item.fileSize)}${item.trimLabel ? ` • ${item.trimLabel}` : ''}`;

    info.appendChild(name);
    info.appendChild(meta);
    left.appendChild(img);
    left.appendChild(info);

    const actions = document.createElement('div');
    actions.className = 'history-actions';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'history-play';
    playBtn.textContent = 'Putar';
    playBtn.addEventListener('click', () => {
      loadTrackIntoResultPlayer(item);
      setupVisualizer();
      audioPlayer.play().catch(() => {});
      resultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    const dl = document.createElement('a');
    dl.className = 'history-dl';
    dl.href = item.objectUrl;
    dl.download = item.filename;
    dl.textContent = 'Unduh';

    actions.appendChild(playBtn);
    actions.appendChild(dl);

    row.appendChild(left);
    row.appendChild(actions);
    historyList.appendChild(row);
  });
}

clearHistoryBtn.addEventListener('click', () => {
  while (sessionHistory.length > 0) {
    const item = sessionHistory.pop();
    if (item && item.objectUrl && audioPlayer.src !== item.objectUrl) {
      URL.revokeObjectURL(item.objectUrl);
    }
  }
  renderHistory();
  showToast('Riwayat sesi dibersihkan');
});

// ==========================================
// Progress & Conversion State
// ==========================================
function setStep(activeStep) {
  const steps = [step1El, step2El, step3El];
  steps.forEach((el, idx) => {
    const num = idx + 1;
    el.classList.remove('active', 'done');
    if (num < activeStep) el.classList.add('done');
    else if (num === activeStep) el.classList.add('active');
  });
}

function setConvertingState(active) {
  isConverting = active;
  converterCard.classList.toggle('is-busy', active);
  convertBtn.disabled = active;
  urlInput.disabled = active;
  pasteBtn.disabled = active;
  qualityChips.forEach((c) => { c.disabled = active; });
  convertBtn.querySelector('.btn-label').textContent = active ? 'Memproses...' : 'Convert ke MP3';
}

function setProgress(percent, text) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  stageText.textContent = text;
  progressPercent.textContent = `${clamped}%`;
  progressBar.style.width = `${clamped}%`;
}

// ==========================================
// UI Controls Events
// ==========================================
qualityChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    qualityChips.forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    selectedBitrate = chip.dataset.bitrate;
    updateEstimatedSize();
  });
});

studioToggleBtn.addEventListener('click', () => {
  const isHidden = studioDrawer.classList.toggle('hidden');
  studioToggleBtn.classList.toggle('open', !isHidden);
  studioToggleBtn.setAttribute('aria-expanded', String(!isHidden));
});

bassBoostBtn.addEventListener('click', () => {
  bassBoostEnabled = !bassBoostEnabled;
  bassBoostBtn.classList.toggle('active', bassBoostEnabled);
  bassBoostBtn.setAttribute('aria-pressed', String(bassBoostEnabled));
  updateStudioBadge();
});

normalizeBtn.addEventListener('click', () => {
  normalizeEnabled = !normalizeEnabled;
  normalizeBtn.classList.toggle('active', normalizeEnabled);
  normalizeBtn.setAttribute('aria-pressed', String(normalizeEnabled));
  updateStudioBadge();
});

speedChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    speedChips.forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    selectedSpeed = chip.dataset.speed;
    updateStudioBadge();
  });
});

[trimStartInput, trimEndInput].forEach((input) => {
  input.addEventListener('input', updateStudioBadge);
});

resetTrimBtn.addEventListener('click', () => {
  trimStartInput.value = '';
  trimEndInput.value = '';
  updateStudioBadge();
});

urlInput.addEventListener('input', () => {
  updateInputButtons();
  hideError();
  clearTimeout(previewDebounce);
  const val = urlInput.value.trim();
  if (!val) {
    lastPreviewUrl = '';
    currentPreviewInfo = null;
    previewCard.classList.add('hidden');
    previewLoading.classList.add('hidden');
    estSizeBadge.classList.add('hidden');
    return;
  }
  if (isLikelyYouTubeUrl(val)) {
    previewDebounce = setTimeout(() => fetchPreview(val), 420);
  }
});

urlInput.addEventListener('paste', () => {
  setTimeout(() => {
    updateInputButtons();
    const val = urlInput.value.trim();
    if (isLikelyYouTubeUrl(val)) {
      fetchPreview(val);
    }
  }, 30);
});

pasteBtn.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text) {
      urlInput.value = text.trim();
      updateInputButtons();
      urlInput.focus();
      showToast('Link ditempel!');
      if (isLikelyYouTubeUrl(text)) {
        fetchPreview(text);
      }
    }
  } catch {
    urlInput.focus();
    showError('Browser tidak mengizinkan baca clipboard otomatis. Gunakan Ctrl+V di kolom input.');
  }
});

function resetWorkspace() {
  urlInput.value = '';
  lastPreviewUrl = '';
  currentPreviewInfo = null;
  trimStartInput.value = '';
  trimEndInput.value = '';
  updateInputButtons();
  updateStudioBadge();
  hideError();
  previewCard.classList.add('hidden');
  previewLoading.classList.add('hidden');
  resultSection.classList.add('hidden');
  estSizeBadge.classList.add('hidden');
  audioPlayer.pause();
  audioPlayer.removeAttribute('src');
  urlInput.focus();
}

clearBtn.addEventListener('click', resetWorkspace);
resetBtn.addEventListener('click', resetWorkspace);

// ==========================================
// Main Convert Submit
// ==========================================
convertForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (isConverting) return;

  const url = urlInput.value.trim();
  if (!url) {
    showError('Masukkan link YouTube terlebih dahulu.');
    urlInput.focus();
    return;
  }
  if (!isLikelyYouTubeUrl(url)) {
    showError('Link tidak dikenali sebagai URL YouTube yang valid.');
    return;
  }

  // Validasi Trim jika diisi
  const startSec = parseTimeToSeconds(trimStartInput.value);
  const endSec = parseTimeToSeconds(trimEndInput.value);
  if (Number.isNaN(startSec) || Number.isNaN(endSec)) {
    showError('Format waktu Trim tidak valid. Gunakan format MM:SS (contoh: 00:30).');
    return;
  }
  if (startSec !== null && endSec !== null && endSec <= startSec) {
    showError('Waktu Selesai (End) harus lebih besar dari waktu Mulai (Start).');
    return;
  }

  hideError();
  resultSection.classList.add('hidden');
  previewLoading.classList.add('hidden');
  audioPlayer.pause();

  setConvertingState(true);
  progressSection.classList.remove('hidden');
  setStep(1);
  setProgress(6, 'Mengambil informasi video...');

  try {
    let info = currentPreviewInfo && lastPreviewUrl === url ? currentPreviewInfo : null;
    if (!info) {
      const infoRes = await fetch(`${apiBase}/api/info`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url })
      });
      const infoData = await infoRes.json();
      if (!infoRes.ok) {
        throw new Error(infoData.error || 'Gagal mengambil informasi video.');
      }
      info = infoData;
      lastPreviewUrl = url;
      showPreview(info);
    }

    const chosenTitle = customTitleInput.value.trim() || info.title || 'YouTube Audio';
    const chosenArtist = customArtistInput.value.trim() || info.artist || info.channel || 'YouTube';

    setStep(2);
    setProgress(16, `Mengonversi ke MP3 (${selectedBitrate} kbps)...`);

    const params = new URLSearchParams({
      url,
      bitrate: selectedBitrate,
      title: chosenTitle,
      artist: chosenArtist,
      duration: String(info.duration || 0),
      speed: selectedSpeed
    });
    if (startSec !== null && startSec > 0) params.set('start', String(startSec));
    if (endSec !== null && endSec > 0) params.set('end', String(endSec));
    if (bassBoostEnabled) params.set('bassBoost', '1');
    if (normalizeEnabled) params.set('normalize', '1');

    let streamRes = await fetch(`${apiBase}/api/convert-stream?${params.toString()}`);

    if (!streamRes.ok) {
      let errMessage = 'Gagal mengonversi audio ke MP3.';
      try {
        const errJson = await streamRes.json();
        if (errJson && errJson.error) errMessage = errJson.error;
      } catch {
        // bukan JSON
      }
      throw new Error(errMessage);
    }

    let filenameOverride = '';
    let estimatedOverride = 0;
    const contentType = (streamRes.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const directData = await streamRes.json();
      if (directData && directData.mode === 'direct' && directData.link) {
        filenameOverride = directData.filename || '';
        estimatedOverride = Number(directData.filesize) || 0;
        if (directData.duration && !info.duration) {
          info.duration = directData.duration;
        }
        setProgress(35, 'Mengunduh MP3 langsung dari CDN audio...');
        streamRes = await fetch(directData.link);
        if (!streamRes.ok) {
          throw new Error(`Gagal mengunduh MP3 dari CDN (${streamRes.status}).`);
        }
      } else {
        throw new Error((directData && directData.error) || 'Respons server tidak valid.');
      }
    }

    const encodedName = streamRes.headers.get('X-Filename');
    const filename =
      filenameOverride ||
      (encodedName
        ? decodeURIComponent(encodedName)
        : `${chosenTitle.replace(/[<>:"/\\|?*]/g, '').trim() || 'youtube-audio'}.mp3`);

    const estimatedSize =
      Number(streamRes.headers.get('content-length')) ||
      Number(streamRes.headers.get('X-Estimated-Size')) ||
      estimatedOverride ||
      (info.duration > 0 ? Math.round((info.duration * Number(selectedBitrate) * 1000) / 8) : 0);

    const reader = streamRes.body.getReader();
    const chunks = [];
    let receivedBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      receivedBytes += value.byteLength;

      if (estimatedSize > 0) {
        const ratio = Math.min(0.98, receivedBytes / estimatedSize);
        const pct = Math.min(98, 16 + ratio * 82);
        setProgress(pct, `Menerima audio MP3 (${formatBytes(receivedBytes)})...`);
      } else {
        setProgress(58, `Menerima audio MP3 (${formatBytes(receivedBytes)})...`);
      }
    }

    if (receivedBytes < 1024) {
      throw new Error('Hasil konversi MP3 kosong. Pastikan durasi Trim tidak melebihi panjang video.');
    }

    setStep(3);
    setProgress(100, 'Konversi selesai! MP3 siap.');

    const mp3Blob = new Blob(chunks, { type: 'audio/mpeg' });
    const objectUrl = URL.createObjectURL(mp3Blob);

    let trimLabel = '';
    if (startSec !== null || endSec !== null) {
      const sLabel = startSec !== null ? formatDuration(startSec) : '00:00';
      const eLabel = endSec !== null ? formatDuration(endSec) : 'Akhir';
      trimLabel = `${sLabel}–${eLabel}`;
    }

    const track = {
      filename,
      bitrate: selectedBitrate,
      fileSize: mp3Blob.size,
      duration: info.duration || 0,
      thumbnail: info.thumbnail || '',
      bassBoost: bassBoostEnabled,
      normalize: normalizeEnabled,
      speed: selectedSpeed,
      trimLabel,
      objectUrl
    };

    progressSection.classList.add('hidden');
    loadTrackIntoResultPlayer(track);

    sessionHistory.unshift(track);
    if (sessionHistory.length > 10) {
      const removed = sessionHistory.pop();
      if (removed && removed.objectUrl) URL.revokeObjectURL(removed.objectUrl);
    }
    renderHistory();

    if (autoDownloadToggle.checked) {
      triggerDownload(objectUrl, filename);
    } else {
      showToast('MP3 selesai dikonversi!');
    }
  } catch (err) {
    progressSection.classList.add('hidden');
    const msg =
      apiBase && err instanceof TypeError
        ? 'Backend offline. Periksa koneksi server.'
        : err.message || 'Terjadi kesalahan saat konversi.';
    showError(msg);
  } finally {
    setConvertingState(false);
  }
});

initTheme();
drawIdleVisualizer();
checkServerHealth();
