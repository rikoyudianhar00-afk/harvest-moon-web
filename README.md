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

### Kontrol

**Keyboard (desktop)**

| Tombol | Fungsi |
| --- | --- |
| Panah | D-pad |
| `Z` | ✕ (Cross) |
| `X` | ○ (Circle) |
| `A` | □ (Square) |
| `S` | △ (Triangle) |
| `Q` / `E` | L1 / R1 |
| `Enter` | Start |
| `V` | Select |

**HP / tablet (layar sentuh)**

Kontrol virtual muncul otomatis: D-pad, tombol ✕ ○ □ △, L1/R1, Start, dan Select. Tombol **Layar penuh** tersedia di
bawah layar game. Di landscape, bar tombol dibuat kecil di pojok supaya kontrol virtual tetap lega.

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

Situs ini murni statis (HTML, CSS, JavaScript) dan tidak punya langkah build yang wajib. Ada dua cara:

**A. Lewat dashboard Vercel**

1. Push repo ini ke GitHub.
2. Di [vercel.com/new](https://vercel.com/new), pilih repo `harvest-moon-web`.
3. Framework Preset: **Other**. Build Command dan Output Directory dikosongkan (root repo sudah berisi `index.html`).
4. Klik **Deploy**.

**B. Lewat Vercel CLI**

```bash
npm i -g vercel
vercel login
vercel --prod
```

Saat ditanya, pilih setelan default (tidak perlu build command, tidak perlu output directory).

Setelah deploy, folder `src/`, `index.html`, dan `styles.css` langsung tersaji. Folder `dist/`, `node_modules/`, dan
`tests/` tidak perlu ikut ter-deploy; `dist/` dan `node_modules/` sudah masuk `.gitignore`, dan Vercel hanya menyajikan
halaman dari root repo.

## Pengujian

```bash
npm run build
npm test            # uji unit: parser .cue, pembuatan ZIP, penamaan BIOS
npx playwright install chromium   # sekali saja
npm run test:e2e    # uji halaman dengan Chromium headless
```

Yang diuji oleh `test:e2e`:

- halaman terbuka tanpa error console, judul dan pemilih file tampil, klik area unggah membuka file picker;
- validasi `.cue`/`.bin`: pesan saat `.bin` kurang, `.cue` belum dipilih, nama track yang hilang disebut;
- data tersimpan di IndexedDB (cue yang sudah dinormalkan + semua `.bin`), bertahan setelah reload, dan tombol **Main**
  langsung muncul;
- BIOS opsional tersimpan dan bertahan setelah reload;
- tombol **Ganti file** (termasuk Batal) dan **Hapus file**;
- tombol **Main** membuka layar game dan memberi EmulatorJS konfigurasi yang benar (`EJS_core = psx`, core
  `mednafen_psx_hw`, CDN resmi, kontrol sentuh lengkap, save state di browser, arsip ZIP berisi cue + bin + BIOS).
  Pada uji ini loader EmulatorJS dicegah sementara agar game tidak benar-benar dijalankan;
- CDN EmulatorJS dan file core PS1 `mednafen_psx_hw-wasm.data` dapat diakses;
- tata letak HP portrait dan landscape tidak melebar ke samping.

## Yang tidak dibundel

Tidak ada file game (`.bin`, `.cue`, `.iso`, `.chd`, dan sejenisnya) maupun file BIOS PlayStation yang disertakan di
repo ini. Jangan menambahkan file seperti itu ke repo publik. `npm run build` akan gagal kalau menemukan file
berekstensi game atau nama yang mirip BIOS di folder publik.

## Struktur

```
index.html          halaman utama
styles.css          tampilan (responsif, ramah layar sentuh)
src/main.js         alur UI, simpan/muat, menjalankan EmulatorJS
src/db.js           penyimpanan IndexedDB (game dan BIOS)
src/cue.js          parser dan pemeriksa .cue
src/zip.js          pembuat ZIP "store" di browser
scripts/build.mjs   build statis ke dist/ + pemeriksaan keamanan
scripts/serve.mjs   server statis untuk mencoba lokal
tests/              uji unit dan uji Playwright
```
