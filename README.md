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
2. Tambahkan Environment Variable **`RAPIDAPI_KEY`** (dari RapidAPI *YouTube MP3* `youtube-mp36.p.rapidapi.com`) di **Vercel Project Settings → Environment Variables** agar konversi berjalan 24/7 stabil di server cloud tanpa kendala cookies expired. *(Opsional: `YOUTUBE_COOKIES` juga didukung sebagai fallback `yt-dlp`.)*
3. Jangan pernah menyimpan file `.env`, `cookies.txt`, atau API key di repository Git.
