const fs = require('fs');
const path = require('path');

const BIN_DIR = path.join(__dirname, '..', 'bin');

function getPlatformTarget() {
  if (process.platform === 'win32') {
    return {
      url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
      filename: 'yt-dlp.exe'
    };
  }
  if (process.platform === 'darwin') {
    return {
      url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos',
      filename: 'yt-dlp'
    };
  }
  return {
    url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux',
    filename: 'yt-dlp'
  };
}

async function main() {
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const { url, filename } = getPlatformTarget();
  const dest = path.join(BIN_DIR, filename);

  if (fs.existsSync(dest)) {
    const stat = fs.statSync(dest);
    if (stat.size > 1_000_000) {
      if (process.platform !== 'win32') {
        fs.chmodSync(dest, 0o755);
      }
      console.log(`[install-ytdlp] ${filename} sudah tersedia (${(stat.size / 1024 / 1024).toFixed(1)} MB).`);
      return;
    }
  }

  console.log(`[install-ytdlp] Mengunduh ${filename} untuk ${process.platform}...`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`Gagal mengunduh yt-dlp (${res.status} ${res.statusText})`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buffer);

  if (process.platform !== 'win32') {
    fs.chmodSync(dest, 0o755);
  }

  console.log(`[install-ytdlp] Selesai mengunduh ${filename} (${(buffer.length / 1024 / 1024).toFixed(1)} MB).`);
}

main().catch((err) => {
  console.error('[install-ytdlp] Error:', err.message);
  process.exit(1);
});
