const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const CLOUDFLARED = path.join(ROOT, 'bin', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');

if (!fs.existsSync(CLOUDFLARED)) {
  console.error('bin/cloudflared.exe tidak ditemukan.');
  process.exit(1);
}

console.log('[1/3] Menjalankan server lokal di http://localhost:3000 ...');
const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
  cwd: ROOT,
  stdio: 'inherit'
});

console.log('[2/3] Membuka Cloudflare HTTPS Tunnel ...');
const tunnel = spawn(CLOUDFLARED, ['tunnel', '--url', 'http://localhost:3000'], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe']
});

let synced = false;

function handleTunnelOutput(chunk) {
  const text = chunk.toString('utf8');
  const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
  if (match && !synced) {
    synced = true;
    const tunnelUrl = match[0];
    console.log(`\n[OK] Tunnel aktif: ${tunnelUrl}`);
    console.log('[3/3] Menghubungkan Vercel ke tunnel ini ...');
    try {
      try {
        execSync('vercel env rm BACKEND_URL production --yes', { cwd: ROOT, stdio: 'ignore' });
      } catch {
        // belum ada sebelumnya
      }
      execSync('vercel env add BACKEND_URL production', {
        cwd: ROOT,
        input: `${tunnelUrl}\n`,
        stdio: ['pipe', 'inherit', 'inherit']
      });
      execSync('vercel --prod --yes', { cwd: ROOT, stdio: 'inherit' });
      console.log('\n==================================================');
      console.log('SIAP! Buka https://yt-mp3-converter-khaki.vercel.app');
      console.log('Biarkan jendela ini tetap terbuka selama dipakai.');
      console.log('==================================================\n');
    } catch (err) {
      console.error('Gagal sync ke Vercel:', err.message);
    }
  }
}

tunnel.stdout.on('data', handleTunnelOutput);
tunnel.stderr.on('data', handleTunnelOutput);

const shutdown = () => {
  try { tunnel.kill(); } catch {}
  try { server.kill(); } catch {}
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
