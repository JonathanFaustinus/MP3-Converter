const express = require('express');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const ffmpegStaticPath = require('ffmpeg-static');

const app = express();
const PORT = process.env.PORT || 3000;

const BIN_DIR = path.join(__dirname, 'bin');
const LOCAL_YTDLP_PATH = path.join(
  BIN_DIR,
  process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'
);

const VALID_BITRATES = new Set(['128', '192', '256', '320']);
const VALID_SPEEDS = new Set(['0.85', '0.9', '1', '1.1', '1.15', '1.25']);
const INFO_CACHE_TTL_MS = 10 * 60 * 1000;
const infoCache = new Map();

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'X-Filename, X-Estimated-Size, Content-Disposition');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Konfigurasi endpoint backend (untuk mode frontend Vercel + backend laptop/VPS)
app.get('/api/config', (_req, res) => {
  const backendUrl = String(process.env.BACKEND_URL || '').trim().replace(/\/+$/, '');
  res.json({ apiBase: backendUrl });
});

// Pastikan binary bisa dieksekusi (penting di environment serverless seperti Vercel)
function resolveExecutable(targetPath, tmpName) {
  if (!targetPath || !fs.existsSync(targetPath)) {
    return null;
  }
  if (process.platform === 'win32') {
    return targetPath;
  }
  try {
    fs.accessSync(targetPath, fs.constants.X_OK);
    return targetPath;
  } catch {
    const tmpBin = path.join(os.tmpdir(), tmpName);
    if (!fs.existsSync(tmpBin)) {
      fs.copyFileSync(targetPath, tmpBin);
    }
    fs.chmodSync(tmpBin, 0o755);
    return tmpBin;
  }
}

function getYtDlpExecutable() {
  return resolveExecutable(LOCAL_YTDLP_PATH, 'yt-dlp') || 'yt-dlp';
}

function getFfmpegExecutable() {
  return resolveExecutable(ffmpegStaticPath, 'ffmpeg') || ffmpegStaticPath;
}

// Opsional: dukung YOUTUBE_COOKIES dari Environment Variable (raw Netscape cookies.txt atau base64)
function getCookiesArgs() {
  const raw = process.env.YOUTUBE_COOKIES;
  if (!raw || !raw.trim()) return [];

  try {
    const cookiePath = path.join(os.tmpdir(), 'yt-cookies.txt');
    const hashPath = path.join(os.tmpdir(), 'yt-cookies.hash');
    const envHash = crypto.createHash('sha256').update(raw).digest('hex');

    // Jangan timpa cookiePath jika env tidak berubah agar rotasi cookie yt-dlp tetap terjaga di container warm
    if (
      fs.existsSync(cookiePath) &&
      fs.existsSync(hashPath) &&
      fs.readFileSync(hashPath, 'utf8') === envHash
    ) {
      return ['--cookies', cookiePath];
    }

    let content = raw.trim();
    if (content.includes('\\n') && !content.includes('\n')) {
      content = content.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    }
    if (!content.includes('\t') && !content.startsWith('#')) {
      const decoded = Buffer.from(content.replace(/\s+/g, ''), 'base64').toString('utf8');
      if (decoded.includes('\t') || decoded.includes('youtube.com')) {
        content = decoded;
      }
    }
    fs.writeFileSync(cookiePath, content, 'utf8');
    fs.writeFileSync(hashPath, envHash, 'utf8');
    return ['--cookies', cookiePath];
  } catch {
    return [];
  }
}

async function fetchYouTubeOEmbed(url) {
  const endpoint = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
  const res = await fetch(endpoint);
  if (!res.ok) return null;
  const data = await res.json();
  return {
    id: '',
    title: data.title || 'YouTube Audio',
    artist: data.author_name || 'YouTube',
    channel: data.author_name || '',
    duration: 0,
    thumbnail: data.thumbnail_url || '',
    webpageUrl: url
  };
}

function isValidYouTubeUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const allowedHosts = new Set([
      'youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be',
      'youtube-nocookie.com'
    ]);
    if (!allowedHosts.has(host)) return false;

    if (host === 'youtu.be') {
      return parsed.pathname.length > 1;
    }
    if (parsed.pathname === '/watch') {
      return Boolean(parsed.searchParams.get('v'));
    }
    if (
      parsed.pathname.startsWith('/shorts/') ||
      parsed.pathname.startsWith('/embed/') ||
      parsed.pathname.startsWith('/live/')
    ) {
      return parsed.pathname.split('/').filter(Boolean).length >= 2;
    }
    return false;
  } catch {
    return false;
  }
}

function sanitizeFilename(name) {
  const cleaned = String(name || 'youtube-audio')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || 'youtube-audio';
}

function toAsciiFallback(name) {
  const ascii = name.replace(/[^\x20-\x7E]/g, '').replace(/"/g, '').trim();
  return ascii || 'youtube-audio';
}

function parseFriendlyError(stderr) {
  const text = (stderr || '').toLowerCase();
  if (text.includes('confirm you') && text.includes('not a bot')) {
    const hasCookies = Boolean(process.env.YOUTUBE_COOKIES && process.env.YOUTUBE_COOKIES.trim());
    return hasCookies
      ? 'Cookies YouTube di Vercel sudah kedaluwarsa atau ditolak YouTube (bot check IP cloud). Perbarui env YOUTUBE_COOKIES di Vercel atau gunakan mode lokal.'
      : 'YouTube memblokir IP server cloud (bot check). Tambahkan env YOUTUBE_COOKIES di Vercel atau jalankan secara lokal.';
  }
  if (text.includes('video unavailable') || text.includes('this video is not available')) {
    return 'Video tidak tersedia atau telah dihapus.';
  }
  if (text.includes('private video')) {
    return 'Video bersifat pribadi (Private) dan tidak dapat diakses.';
  }
  if (text.includes('sign in to confirm your age') || text.includes('age-restricted')) {
    return 'Video ini dibatasi usia (age-restricted) oleh YouTube.';
  }
  if (text.includes('live event will begin') || text.includes('is a live stream')) {
    return 'Video live stream yang sedang berlangsung belum didukung.';
  }
  if (text.includes('getaddrinfo') || text.includes('unable to download webpage') || text.includes('timed out')) {
    return 'Gagal terhubung ke YouTube. Periksa koneksi internet server.';
  }
  const firstErrorLine = (stderr || '')
    .split(/\r?\n/)
    .find((line) => line.toLowerCase().includes('error:'));
  return firstErrorLine
    ? firstErrorLine.replace(/^error:\s*/i, '').trim()
    : 'Gagal memproses link YouTube ini. Pastikan link valid dan bisa diakses publik.';
}

function getYtDlpCommonArgs() {
  return [
    '--no-playlist',
    '--no-warnings',
    '--no-check-certificates',
    '--cache-dir',
    path.join(os.tmpdir(), 'yt-dlp-cache'),
    '--js-runtimes',
    `node:${process.execPath}`,
    '--remote-components',
    'ejs:github',
    ...getCookiesArgs()
  ];
}

function runYtDlpInfo(url) {
  return new Promise((resolve, reject) => {
    const exe = getYtDlpExecutable();
    const args = [
      '--dump-single-json',
      ...getYtDlpCommonArgs(),
      '--',
      url
    ];

    const proc = spawn(exe, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    proc.on('error', (err) => {
      reject(new Error(`Gagal menjalankan yt-dlp: ${err.message}`));
    });

    proc.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(parseFriendlyError(stderr)));
      }
      try {
        const data = JSON.parse(stdout);
        resolve({
          id: data.id || '',
          title: data.title || 'YouTube Audio',
          artist: data.artist || data.uploader || data.channel || 'Unknown Artist',
          channel: data.channel || data.uploader || '',
          duration: Number(data.duration) || 0,
          thumbnail: data.thumbnail || '',
          webpageUrl: data.webpage_url || url
        });
      } catch {
        reject(new Error('Gagal membaca informasi video dari YouTube.'));
      }
    });
  });
}

async function getVideoInfoCached(url) {
  const cached = infoCache.get(url);
  if (cached && Date.now() - cached.ts < INFO_CACHE_TTL_MS) {
    return cached.data;
  }
  const data = await runYtDlpInfo(url);
  infoCache.set(url, { data, ts: Date.now() });
  return data;
}

// Health check
app.get('/api/health', (_req, res) => {
  const ytDlpExe = getYtDlpExecutable();
  const ffmpegExe = getFfmpegExecutable();
  res.json({
    ok: true,
    runtime: process.env.VERCEL ? 'vercel' : 'local',
    ytDlpReady: fs.existsSync(LOCAL_YTDLP_PATH) || ytDlpExe === 'yt-dlp',
    ffmpegReady: Boolean(ffmpegExe && fs.existsSync(ffmpegExe)),
    cookiesConfigured: Boolean(process.env.YOUTUBE_COOKIES && process.env.YOUTUBE_COOKIES.trim())
  });
});

// Ambil preview info video (stateless)
app.post('/api/info', async (req, res) => {
  const { url } = req.body || {};
  if (!isValidYouTubeUrl(url)) {
    return res.status(400).json({
      error: 'Link YouTube tidak valid. Masukkan URL video YouTube yang benar.'
    });
  }

  try {
    const info = await getVideoInfoCached(url.trim());
    res.json(info);
  } catch (err) {
    // Fallback resmi via YouTube oEmbed agar preview judul & thumbnail tetap tampil
    try {
      const oembed = await fetchYouTubeOEmbed(url.trim());
      if (oembed) {
        return res.json(oembed);
      }
    } catch {
      // abaikan jika oEmbed gagal
    }
    res.status(400).json({ error: err.message });
  }
});

// Convert & stream MP3 langsung dalam 1 request (stateless, kompatibel dengan Vercel & lokal)
app.get('/api/convert-stream', async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  const rawBitrate = String(req.query.bitrate || '192');
  const bitrate = VALID_BITRATES.has(rawBitrate) ? rawBitrate : '192';

  if (!isValidYouTubeUrl(rawUrl)) {
    return res.status(400).json({
      error: 'Link YouTube tidak valid. Masukkan URL video YouTube yang benar.'
    });
  }

  let title = String(req.query.title || '').trim();
  let artist = String(req.query.artist || '').trim();
  let duration = Number(req.query.duration) || 0;

  if (!title) {
    try {
      const info = await getVideoInfoCached(rawUrl);
      title = info.title;
      artist = artist || info.artist;
      duration = duration || info.duration;
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  // Opsi Trim & Efek Audio
  const startSec = Number(req.query.start);
  const endSec = Number(req.query.end);
  const hasStart = Number.isFinite(startSec) && startSec > 0;
  const hasEnd = Number.isFinite(endSec) && endSec > 0;

  if (hasStart && hasEnd && endSec <= startSec) {
    return res.status(400).json({
      error: 'Waktu selesai (End) harus lebih besar dari waktu mulai (Start).'
    });
  }

  const rawSpeed = String(req.query.speed || '1');
  const speed = VALID_SPEEDS.has(rawSpeed) ? rawSpeed : '1';
  const bassBoost = req.query.bassBoost === '1' || req.query.bassBoost === 'true';
  const normalize = req.query.normalize === '1' || req.query.normalize === 'true';

  const cleanTitle = sanitizeFilename(title || 'YouTube Audio');
  const cleanArtist = (artist || 'YouTube').slice(0, 120);
  const filename = `${cleanTitle}.mp3`;
  const asciiFallback = toAsciiFallback(filename);
  const encodedFilename = encodeURIComponent(filename);

  let effectiveDuration = duration;
  if (hasStart && hasEnd) {
    effectiveDuration = endSec - startSec;
  } else if (hasEnd) {
    effectiveDuration = duration > 0 ? Math.min(duration, endSec) : endSec;
  } else if (hasStart && duration > startSec) {
    effectiveDuration = duration - startSec;
  }
  const speedNum = parseFloat(speed) || 1;
  const estimatedBytes =
    effectiveDuration > 0
      ? Math.round(((effectiveDuration / speedNum) * Number(bitrate) * 1000) / 8)
      : 0;

  const ytDlpExe = getYtDlpExecutable();
  const ffmpegExe = getFfmpegExecutable();

  if (!ffmpegExe || !fs.existsSync(ffmpegExe)) {
    return res.status(500).json({ error: 'FFmpeg binary tidak tersedia di server.' });
  }

  const ytdlpArgs = [
    '-f',
    'bestaudio/best',
    ...getYtDlpCommonArgs(),
    '-o',
    '-',
    '--',
    rawUrl
  ];

  // Rangkai filter audio FFmpeg jika aktif
  const audioFilters = [];
  if (bassBoost) {
    audioFilters.push('equalizer=f=60:width_type=h:width=100:g=6,equalizer=f=120:width_type=h:width=120:g=3');
  }
  if (normalize) {
    audioFilters.push('dynaudnorm=f=150:g=15');
  }
  if (speed !== '1') {
    audioFilters.push(`atempo=${speed}`);
  }

  const ffmpegArgs = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    'pipe:0'
  ];

  if (hasStart) {
    ffmpegArgs.push('-ss', String(startSec));
  }
  if (hasEnd) {
    const clipDuration = hasStart ? endSec - startSec : endSec;
    ffmpegArgs.push('-t', String(clipDuration));
  }

  ffmpegArgs.push('-vn');

  if (audioFilters.length > 0) {
    ffmpegArgs.push('-af', audioFilters.join(','));
  }

  ffmpegArgs.push(
    '-c:a',
    'libmp3lame',
    '-b:a',
    `${bitrate}k`,
    '-id3v2_version',
    '3',
    '-metadata',
    `title=${cleanTitle}`,
    '-metadata',
    `artist=${cleanArtist}`,
    '-f',
    'mp3',
    'pipe:1'
  );

  const ytdlp = spawn(ytDlpExe, ytdlpArgs, { windowsHide: true });
  const ffmpeg = spawn(ffmpegExe, ffmpegArgs, { windowsHide: true });

  let headersSent = false;
  let finished = false;
  let ytdlpStderr = '';
  let ffmpegStderr = '';

  const cleanup = () => {
    try {
      if (!ytdlp.killed) ytdlp.kill('SIGKILL');
    } catch {
      // abaikan
    }
    try {
      if (!ffmpeg.killed) ffmpeg.kill('SIGKILL');
    } catch {
      // abaikan
    }
  };

  const failBeforeHeaders = (message) => {
    if (finished || headersSent || res.headersSent) return;
    finished = true;
    cleanup();
    res.status(400).json({ error: message });
  };

  req.on('close', () => {
    if (!finished) {
      finished = true;
      cleanup();
    }
  });

  ytdlp.stderr.on('data', (chunk) => {
    ytdlpStderr += chunk.toString('utf8');
  });

  ffmpeg.stderr.on('data', (chunk) => {
    ffmpegStderr += chunk.toString('utf8');
  });

  ytdlp.on('error', (err) => {
    failBeforeHeaders(`Gagal menjalankan yt-dlp: ${err.message}`);
  });

  ffmpeg.on('error', (err) => {
    failBeforeHeaders(`Gagal menjalankan FFmpeg: ${err.message}`);
  });

  ffmpeg.stdin.on('error', () => {
    // Abaikan EPIPE saat proses berhenti lebih awal
  });

  ytdlp.stdout.pipe(ffmpeg.stdin);

  ffmpeg.stdout.on('data', (chunk) => {
    if (finished) return;
    if (!headersSent) {
      headersSent = true;
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Filename', encodedFilename);
      if (estimatedBytes > 0) {
        res.setHeader('X-Estimated-Size', String(estimatedBytes));
      }
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedFilename}`
      );
    }

    if (!res.write(chunk)) {
      ffmpeg.stdout.pause();
      res.once('drain', () => {
        if (!finished) ffmpeg.stdout.resume();
      });
    }
  });

  ffmpeg.on('close', (code) => {
    if (finished) return;
    if (!headersSent) {
      const msg = ytdlpStderr
        ? parseFriendlyError(ytdlpStderr)
        : ffmpegStderr.trim() || 'Gagal mengonversi audio ke MP3.';
      return failBeforeHeaders(msg);
    }
    finished = true;
    res.end();
  });

  ytdlp.on('close', (code) => {
    if (code !== 0 && !headersSent && !finished) {
      try {
        ffmpeg.stdin.end();
      } catch {
        // abaikan
      }
      failBeforeHeaders(parseFriendlyError(ytdlpStderr));
    }
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`YouTube to MP3 Converter aktif di http://localhost:${PORT}`);
  });
}

module.exports = app;
