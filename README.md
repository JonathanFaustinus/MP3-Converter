# Jojo MP3 Converter

Web aplikasi untuk mengonversi link YouTube menjadi file audio **MP3** dengan kualitas pilihan (`128 / 192 / 256 / 320 kbps`), lengkap dengan fitur studio:

- **Preview Otomatis & Edit Metadata** — Ubah nama file MP3 dan tag ID3 Artist sebelum convert.
- **Potong Audio (Trim)** — Atur waktu mulai & selesai (`MM:SS`).
- **Efek Studio** — Bass Boost, Normalisasi Volume, dan Kecepatan Audio (`0.85x` – `1.25x`).
- **Custom Audio Player + Live Visualizer** — Visualizer frekuensi real-time berbasis Web Audio API + kontrol pemutaran.
- **Mode Gelap & Terang** — Responsif untuk HP dan desktop.

## Menjalankan Secara Lokal

```bash
npm install
npm run build
npm start
```

Buka `http://localhost:3000` di browser (atau jalankan `start.bat` di Windows).

## Deploy ke Vercel

Proyek ini sudah dilengkapi `vercel.json`, `api/index.js`, dan `scripts/install-ytdlp.js` untuk deploy serverless ke Vercel:

1. Deploy dengan `vercel --prod` atau hubungkan repository ini di Vercel Dashboard.
2. Tambahkan Environment Variable `YOUTUBE_COOKIES` di **Vercel Project Settings → Environment Variables** (berisi file Netscape `cookies.txt` dalam bentuk raw atau base64) agar konversi berjalan 24/7 dari server cloud Vercel.
3. Jangan pernah menyimpan file `cookies.txt` atau `.env` di repository Git.
