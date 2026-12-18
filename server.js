const express = require('express');
const { spawn } = require('child_process');
const { Readable } = require('stream');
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

function extractYouTubeId(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      return parsed.pathname.split('/').filter(Boolean)[0] || '';
    }
    if (parsed.pathname === '/watch') {
      return parsed.searchParams.get('v') || '';
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 2 &&
      ['shorts', 'embed', 'live'].includes(parts[0])
    ) {
      return parts[1];
    }
    return '';
  } catch {
    return '';
  }
}

function getRapidApiConfig() {
  const key = String(process.env.RAPIDAPI_KEY || '').trim();
  const host = String(process.env.RAPIDAPI_HOST || 'youtube-mp36.p.rapidapi.com').trim();
  return { enabled: Boolean(key), key, host };
}

function formatHms(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

async function fetchRapidApiMp3(videoId, trimOpts = null) {
  const { enabled, key, host } = getRapidApiConfig();
  if (!enabled) {
    throw new Error('RAPIDAPI_KEY belum dikonfigurasi.');
  }
  if (!videoId) {
    throw new Error('ID video YouTube tidak ditemukan pada link tersebut.');
  }

  const query = new URLSearchParams({ id: videoId });
  if (trimOpts && trimOpts.cut) {
    query.set('cut', '1');
    query.set('sStart', formatHms(trimOpts.startSec || 0));
    query.set('sEnd', formatHms(trimOpts.endSec || 0));
  }

  const maxAttempts = 16;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const endpoint = `https://${host}/dl?${query.toString()}`;
    const res = await fetch(endpoint, {
      headers: {
        'x-rapidapi-key': key,
        'x-rapidapi-host': host
      }
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error('API Key RapidAPI tidak valid atau belum subscribe ke API YouTube MP3.');
    }
    if (res.status === 429) {
      throw new Error('Kuota RapidAPI sudah habis / terkena rate limit. Cek dashboard RapidAPI kamu.');
    }
    if (!res.ok) {
      throw new Error(`Layanan RapidAPI merespons error (${res.status}).`);
    }

    const data = await res.json();
    if (data && data.status === 'ok' && data.link) {
      return {
        link: data.link,
        title: data.title || '',
        duration: Number(data.duration) || 0,
        filesize: Number(data.filesize) || 0
      };
    }
    if (data && data.status === 'processing' && attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 1500));
      continue;
    }

    const apiMsg = (data && (data.msg || data.error)) || 'Gagal mengambil MP3 dari RapidAPI.';
    throw new Error(apiMsg);
  }

  throw new Error('Konversi RapidAPI melebihi batas waktu tunggu. Coba lagi sebentar.');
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
  const rapid = getRapidApiConfig();
  res.json({
    ok: true,
    runtime: process.env.VERCEL ? 'vercel' : 'local',
    ytDlpReady: fs.existsSync(LOCAL_YTDLP_PATH) || ytDlpExe === 'yt-dlp',
    ffmpegReady: Boolean(ffmpegExe && fs.existsSync(ffmpegExe)),
    cookiesConfigured: Boolean(process.env.YOUTUBE_COOKIES && process.env.YOUTUBE_COOKIES.trim()),
    rapidApiConfigured: rapid.enabled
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

  const cleanUrl = url.trim();
  const rapid = getRapidApiConfig();

  // Di Vercel dengan RapidAPI aktif, pakai oEmbed cepat untuk preview (hemat kuota RapidAPI & tanpa bot-check)
  if (rapid.enabled && process.env.VERCEL) {
    try {
      const oembed = await fetchYouTubeOEmbed(cleanUrl);
      if (oembed) {
        return res.json(oembed);
      }
    } catch {
      // lanjut ke yt-dlp jika oEmbed gagal
    }
  }

  try {
    const info = await getVideoInfoCached(cleanUrl);
    res.json(info);
  } catch (err) {
    // Fallback resmi via YouTube oEmbed agar preview judul & thumbnail tetap tampil
    try {
      const oembed = await fetchYouTubeOEmbed(cleanUrl);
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

  const rapid = getRapidApiConfig();
  const useRapidPrimary = rapid.enabled && (Boolean(process.env.VERCEL) || process.env.USE_RAPIDAPI === '1');

  let title = String(req.query.title || '').trim();
  let artist = String(req.query.artist || '').trim();
  let duration = Number(req.query.duration) || 0;

  if (!title && !useRapidPrimary) {
    try {
      const info = await getVideoInfoCached(rawUrl);
      title = info.title;
      artist = artist || info.artist;
      duration = duration || info.duration;
    } catch (err) {
      if (!rapid.enabled) {
        return res.status(400).json({ error: err.message });
      }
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

  const resolveFileMeta = (fallbackTitle, fallbackArtist) => {
    const cleanTitle = sanitizeFilename(title || fallbackTitle || 'YouTube Audio');
    const cleanArtist = (artist || fallbackArtist || 'YouTube').slice(0, 120);
    const filename = `${cleanTitle}.mp3`;
    return {
      cleanTitle,
      cleanArtist,
      filename,
      asciiFallback: toAsciiFallback(filename),
      encodedFilename: encodeURIComponent(filename)
    };
  };

  let fileMeta = resolveFileMeta('', '');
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

  const needsFfmpeg =
    hasStart ||
    hasEnd ||
    bassBoost ||
    normalize ||
    speed !== '1' ||
    bitrate !== '192';

  if ((needsFfmpeg || !useRapidPrimary) && (!ffmpegExe || !fs.existsSync(ffmpegExe))) {
    return res.status(500).json({ error: 'FFmpeg binary tidak tersedia di server.' });
  }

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

  const buildFfmpegArgs = (meta) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0'];
    if (hasStart) {
      args.push('-ss', String(startSec));
    }
    if (hasEnd) {
      const clipDuration = hasStart ? endSec - startSec : endSec;
      args.push('-t', String(clipDuration));
    }
    args.push('-vn');
    if (audioFilters.length > 0) {
      args.push('-af', audioFilters.join(','));
    }
    args.push(
      '-c:a',
      'libmp3lame',
      '-b:a',
      `${bitrate}k`,
      '-id3v2_version',
      '3',
      '-metadata',
      `title=${meta.cleanTitle}`,
      '-metadata',
      `artist=${meta.cleanArtist}`,
      '-f',
      'mp3',
      'pipe:1'
    );
    return args;
  };

  const sendDownloadHeaders = (meta, sizeHint) => {
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Filename', meta.encodedFilename);
    const est = sizeHint || estimatedBytes;
    if (est > 0) {
      res.setHeader('X-Estimated-Size', String(est));
    }
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${meta.asciiFallback}"; filename*=UTF-8''${meta.encodedFilename}`
    );
  };

  const streamViaRapidApi = async () => {
    const videoId = extractYouTubeId(rawUrl);
    const canNativeCut = Boolean(hasEnd || (hasStart && duration > startSec));
    const nativeTrimOpts =
      canNativeCut && process.env.VERCEL
        ? {
            cut: true,
            startSec: hasStart ? startSec : 0,
            endSec: hasEnd ? endSec : duration
          }
        : null;

    const rapidData = await fetchRapidApiMp3(videoId, nativeTrimOpts);

    // Di Vercel, CDN MP3 RapidAPI (123tokyo.xyz) mengikat/membatasi IP cloud, namun mendukung CORS * langsung dari browser user.
    // Jika nativeTrimOpts dipakai atau tidak butuh server-side FFmpeg, langsung arahkan ke direct mode cepat;
    // jika butuh FFmpeg, coba fetch dari server terlebih dahulu dan fallback ke direct mode jika diblokir CDN.
    const fetchUpstreamMp3 = async (url) => {
      return fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: '*/*'
        }
      });
    };

    const rapidMeta = resolveFileMeta(rapidData.title, 'YouTube');
    const mp3Res = await fetchUpstreamMp3(rapidData.link);

    if (!mp3Res.ok || !mp3Res.body) {
      if (!res.headersSent) {
        return res.status(200).json({
          mode: 'direct',
          link: rapidData.link,
          filename: rapidMeta.filename,
          title: rapidMeta.cleanTitle,
          artist: rapidMeta.cleanArtist,
          duration: duration || rapidData.duration || 0,
          filesize: rapidData.filesize || 0,
          trimmedByCloud: Boolean(nativeTrimOpts)
        });
      }
      throw new Error(`Gagal mengunduh stream MP3 dari server RapidAPI (${mp3Res.status}).`);
    }

    const totalDuration = duration || rapidData.duration || 0;
    let effectiveDur = totalDuration;
    if (hasStart && hasEnd) effectiveDur = endSec - startSec;
    else if (hasEnd) effectiveDur = totalDuration > 0 ? Math.min(totalDuration, endSec) : endSec;
    else if (hasStart && totalDuration > startSec) effectiveDur = totalDuration - startSec;

    const computedEst =
      effectiveDur > 0
        ? Math.round(((effectiveDur / speedNum) * Number(bitrate) * 1000) / 8)
        : Number(mp3Res.headers.get('content-length')) || rapidData.filesize || 0;

    const sourceStream = Readable.fromWeb(mp3Res.body);

    if (!needsFfmpeg) {
      if (res.headersSent) return;
      sendDownloadHeaders(rapidMeta, Number(mp3Res.headers.get('content-length')) || rapidData.filesize || computedEst);
      await new Promise((resolve, reject) => {
        req.on('close', () => {
          sourceStream.destroy();
          resolve();
        });
        sourceStream.on('error', reject);
        sourceStream.on('end', resolve);
        sourceStream.pipe(res);
      });
      return;
    }

    await new Promise((resolve, reject) => {
      const ffmpeg = spawn(ffmpegExe, buildFfmpegArgs(rapidMeta), { windowsHide: true });
      let headersSent = false;
      let finished = false;
      let ffmpegStderr = '';

      const cleanup = () => {
        try { sourceStream.destroy(); } catch {}
        try { if (!ffmpeg.killed) ffmpeg.kill('SIGKILL'); } catch {}
      };

      req.on('close', () => {
        if (!finished) {
          finished = true;
          cleanup();
          resolve();
        }
      });

      sourceStream.on('error', (err) => {
        if (!finished && !headersSent) {
          finished = true;
          cleanup();
          reject(err);
        }
      });

      ffmpeg.stdin.on('error', () => {});
      ffmpeg.stderr.on('data', (chunk) => {
        ffmpegStderr += chunk.toString('utf8');
      });
      ffmpeg.on('error', (err) => {
        if (!finished && !headersSent) {
          finished = true;
          cleanup();
          reject(new Error(`Gagal menjalankan FFmpeg: ${err.message}`));
        }
      });

      sourceStream.pipe(ffmpeg.stdin);

      ffmpeg.stdout.on('data', (chunk) => {
        if (finished) return;
        if (!headersSent) {
          headersSent = true;
          sendDownloadHeaders(rapidMeta, computedEst);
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
        finished = true;
        if (!headersSent) {
          return reject(new Error(ffmpegStderr.trim() || `FFmpeg gagal memproses audio (kode ${code}).`));
        }
        res.end();
        resolve();
      });
    });
  };

  if (useRapidPrimary) {
    try {
      await streamViaRapidApi();
      return;
    } catch (err) {
      if (!res.headersSent) {
        return res.status(400).json({ error: err.message || 'Gagal memproses audio via RapidAPI.' });
      }
      return;
    }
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

  const ytdlp = spawn(ytDlpExe, ytdlpArgs, { windowsHide: true });
  const ffmpeg = spawn(ffmpegExe, buildFfmpegArgs(fileMeta), { windowsHide: true });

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

  const failBeforeHeaders = async (message) => {
    if (finished || headersSent || res.headersSent) return;
    finished = true;
    cleanup();
    if (rapid.enabled) {
      try {
        await streamViaRapidApi();
        return;
      } catch (rapidErr) {
        return res.status(400).json({ error: rapidErr.message || message });
      }
    }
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
      sendDownloadHeaders(fileMeta, estimatedBytes);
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
