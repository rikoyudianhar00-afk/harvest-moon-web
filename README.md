# Harvest Moon: Back to Nature — Main di Browser

Aplikasi web statis untuk memainkan **Harvest Moon: Back to Nature (PlayStation 1)** langsung di browser memakai
[EmulatorJS](https://emulatorjs.org) dengan core PS1 `mednafen_psx_hw`.

Repo ini **tidak berisi file game atau BIOS**. Kamu memakai file `.cue` dan `.bin` milikmu sendiri. File itu
disimpan di IndexedDB browser perangkatmu dan **tidak pernah diunggah ke server**.

## Cara pakai

1. Buka situsnya (lokal atau hasil deploy).
2. Di halaman utama, ketuk area **Pilih file game** (atau jatuhkan file ke situ).
3. Pilih file `.cue` **beserta semua file `.bin` yang dirujuknya**. Untuk game dengan beberapa track, pilih `.cue` dan
   seluruh track `.bin` sekaligus. Kalau ada track yang belum dipilih, halaman akan menyebut nama file yang kurang.
4. Setelah lengkap, file otomatis tersimpan di browser dan tombol **Main** muncul. Tekan **Main** untuk mulai bermain.
5. Saat web dibuka lagi, tombol **Main** langsung tersedia tanpa perlu memilih file lagi. Pakai **Ganti file** atau
   **Hapus file** kalau ingin mengganti atau menghapus data game yang tersimpan.

Hal yang perlu diketahui:

- Semua proses berjalan di browser lewat File API, blob URL, dan ZIP yang dibuat di memori. Tidak ada upload.
- Cue yang menunjuk ke beberapa `.bin` ditangani: aplikasi membaca baris `FILE` di `.cue`, mencocokkan nama file tanpa
  peduli huruf besar/kecil atau folder, lalu menulis ulang cue dengan nama file yang benar sebelum dimasukkan ke arsip.
- **BIOS bersifat opsional.** Game dicoba berjalan tanpa BIOS lebih dulu. Kalau gambar tidak muncul atau game gagal
  boot, buka bagian **BIOS PlayStation**, pilih file BIOS PS1 milikmu (misalnya `scph5501.bin` untuk region NTSC-U).
  BIOS juga disimpan di browser saja. Nama file BIOS dinormalkan: `scph5500.bin`, `scph5501.bin`, atau
  `scph5502.bin` dipertahankan; nama lain dianggap `scph5501.bin`.
- EmulatorJS, core PS1, dan asetnya dimuat dari CDN resmi `https://cdn.emulatorjs.org/stable/data/`. Jadi saat
  pertama kali menekan **Main**, perangkat butuh koneksi internet.
- Menjalankan game berarti browser memuat file `.bin` ke memori. Game PS1 sering berukuran 500–700 MB, jadi perangkat
  dengan RAM besar (terutama di HP) lebih nyaman. Ini normal untuk emulator di browser.

## Kontrol

### Keyboard (desktop)

| Tombol | Fungsi |
| --- | --- |
| Panah | D-pad |
| `Z` | ✕ (Cross) |
| `X` | ○ (Circle) |
| `A` | □ (Square) |
| `S` | △ (Triangle) |
| `Q` / `E` | L1 / R1 |
| `1` / `3` | L2 / R2 |
| `Enter` | Start |
| `V` | Select |

### HP / tablet (layar sentuh)

Kontrol sentuh tampil otomatis saat game berjalan di perangkat sentuh. Di desktop, kontrol ini sembunyi secara
default dan bisa ditampilkan lewat tombol **Kontrol** di bagian atas layar game.

- **D-pad** dengan ikon panah (atas, bawah, kiri, kanan).
- **Tombol aksi PlayStation**: △ (segitiga, hijau), ○ (lingkaran, merah), ✕ (silang, biru), □ (kotak, pink).
- **L1, L2, R1, R2** dengan label jelas di kiri dan kanan atas.
- **Select** dan **Start** dengan ikon dan label.
- Semua ikon adalah SVG inline buatan sendiri di `index.html` (tanpa file gambar), jadi ringan dan tajam.
- Tombol semi transparan, ukuran nyaman untuk jempol, dan berubah warna/opacity serta mengecil saat ditekan.
- Tombol **Kontrol: Tampil / Sembunyi** menampilkan atau menyembunyikan kontrol sentuh. Pilihan ini disimpan di
  `localStorage` browser. Kontrol virtual bawaan EmulatorJS dimatikan dan diganti kontrol ini.

### Layar penuh (fullscreen)

Tombol **Layar penuh** di bar atas layar game memanggil Fullscreen API (`requestFullscreen`, dengan fallback
`webkitRequestFullscreen`) pada wadah layar game. Setelah masuk fullscreen, aplikasi mencoba mengunci orientasi ke
landscape lewat `screen.orientation.lock('landscape')` bila browser mendukung. Layar game mengisi seluruh layar dan
kontrol sentuh serta bar tombol tetap berada di dalam wadah fullscreen, jadi tidak terpotong. Saat fullscreen, label
tombol berubah menjadi **Keluar penuh** untuk keluar dari mode layar penuh.

Tombol fullscreen bawaan EmulatorJS dimatikan (`EJS_Buttons.fullscreen = false`) supaya tidak bentrok dengan tombol
fullscreen aplikasi; bila dipakai, fullscreen bawaan hanya akan menutupi kontrol sentuh.

### Save state dan save game

EmulatorJS menyediakan tombol **Save State** dan **Load State** di toolbar bawah layar game. Lokasi save state diatur
ke penyimpanan browser (`save-state-location: browser`), jadi state tetap ada setelah tab ditutup. Save game di dalam
game (memory card) juga disimpan EmulatorJS di browser. Jangan hapus data situs untuk origin ini kalau ingin progres
tetap ada.

## Mencoba di komputer

Butuh Node.js 20 atau lebih baru.

```bash
npm install        # hanya untuk Playwright (pengujian); situsnya sendiri tanpa dependensi runtime
npm run build      # menyalin situs statis ke dist/ dan memeriksa tidak ada file game/BIOS yang ikut
npm start          # server statis di http://localhost:4173 (menyajikan dist/)
```

Folder `dist/` bisa dibuka lewat server statis apa pun. Jangan membuka `index.html` langsung dengan `file://`, karena
browser memblokir modul JavaScript dan IndexedDB pada alamat `file://`.

## Deploy ke Vercel

Repo ini sudah berisi `vercel.json` untuk deploy sebagai static site:

```json
{
  "buildCommand": "node scripts/build.mjs",
  "outputDirectory": "dist",
  "cleanUrls": true
}
```

Artinya: Build Command `node scripts/build.mjs` (sama dengan `npm run build`), Output Directory `dist`, dan tidak ada
dependensi runtime. Skrip build hanya memakai modul bawaan Node.js.

**A. Lewat dashboard Vercel**

1. Push repo ini ke GitHub (branch `main`).
2. Di [vercel.com/new](https://vercel.com/new), pilih repo `harvest-moon-web`.
3. Framework Preset: **Other**. Vercel membaca `vercel.json` secara otomatis; pastikan Build Command
   `node scripts/build.mjs` dan Output Directory `dist`. Kalau kolom dikosongkan pun, nilai dari `vercel.json` tetap
   dipakai.
4. Klik **Deploy**.

**B. Lewat Vercel CLI**

```bash
npm i -g vercel
vercel login
vercel --prod
```

Setiap push ke branch `main` akan memicu deploy otomatis bila repo sudah terhubung ke project Vercel.

## Pengujian

```bash
npm run build
npm test            # uji unit: parser .cue, pembuatan ZIP, penamaan BIOS
npx playwright install chromium   # sekali saja
npm run test:e2e    # uji halaman dengan Chromium headless
```

`test:e2e` memakai Chromium headless. Di Linux, Chromium butuh pustaka sistem standar (misalnya `libglib2.0`,
`libnss3`, `libgbm1`, dan font); pasang lewat `npx playwright install-deps chromium` atau pakai mesin yang sudah
memilikinya.

Yang diuji oleh `test:e2e`:

- halaman terbuka tanpa error console, judul dan pemilih file tampil, klik area unggah membuka file picker;
- validasi `.cue`/`.bin`: pesan saat `.bin` kurang, `.cue` belum dipilih, nama track yang hilang disebut, dan daftar
  file terpilih tampil;
- data tersimpan di IndexedDB (cue yang sudah dinormalkan + semua `.bin`), bertahan setelah reload, dan tombol **Main**
  langsung muncul;
- BIOS opsional tersimpan dan bertahan setelah reload;
- tombol **Ganti file** (termasuk Batal) dan **Hapus file**;
- tombol **Main** membuka layar game dan memberi EmulatorJS konfigurasi yang benar (`EJS_core = psx`, core
  `mednafen_psx_hw`, CDN resmi, tombol fullscreen bawaan mati, save state di browser, arsip ZIP berisi cue + bin +
  BIOS). Pada uji ini loader EmulatorJS dicegah sementara agar game tidak benar-benar dijalankan;
- kontrol sentuh: default sembunyi di desktop, tombol **Kontrol** menampilkannya, 14 tombol dengan input PS1 lengkap,
  ikon SVG untuk D-pad/tombol aksi/Start/Select, label L1/L2/R1/R2, setiap tombol mengirim input 1 saat ditekan dan 0
  saat dilepas, efek `is-pressed` muncul dan hilang, serta pilihan tampil/sembunyi tersimpan di `localStorage`;
- tata letak kontrol sentuh di portrait 390×844, landscape 844×390, dan portrait kecil 360×640: semua tombol di dalam
  layar, tidak saling tumpang tindih, ukuran minimal nyaman, tanpa overflow horizontal;
- fullscreen: tombol **Layar penuh** masuk mode fullscreen, label berubah menjadi **Keluar penuh**, layar game mengisi
  seluruh layar, kontrol sentuh dan bar tombol tetap terlihat serta tidak terpotong, lalu tombol **Keluar penuh**
  keluar dari fullscreen;
- halaman pemilih file di HP portrait dan landscape tetap rapi, dan kontrol sentuh tidak muncul di halaman itu;
- CDN EmulatorJS dan file core PS1 `mednafen_psx_hw-wasm.data` dapat diakses.

## Yang tidak dibundel

Tidak ada file game (`.bin`, `.cue`, `.iso`, `.chd`, dan sejenisnya) maupun file BIOS PlayStation yang disertakan di
repo ini. Jangan menambahkan file seperti itu ke repo publik. `npm run build` akan gagal kalau menemukan file
berekstensi game atau nama yang mirip BIOS di folder publik.

## Struktur

```
index.html              halaman utama + sprite ikon SVG inline + markup kontrol sentuh
styles.css              tampilan (responsif, ramah layar sentuh, gaya kontrol & fullscreen)
src/main.js             alur UI, simpan/muat, fullscreen, menjalankan EmulatorJS
src/touch-controls.js   kontrol sentuh: tombol, efek tekan, tampil/sembunyi, kirim input ke EmulatorJS
src/db.js               penyimpanan IndexedDB (game dan BIOS)
src/cue.js              parser dan pemeriksa .cue
src/zip.js              pembuat ZIP "store" di browser
scripts/build.mjs       build statis ke dist/ + pemeriksaan keamanan
scripts/serve.mjs       server statis untuk mencoba lokal
vercel.json             setelan static site Vercel (build command + output directory)
tests/                  uji unit dan uji Playwright
```
