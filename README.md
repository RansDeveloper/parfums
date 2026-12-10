# High Parfums — Fragrance Store

Website toko parfum **High Parfums** berbasis React, TypeScript, Tailwind CSS, dan Firebase (Firebase Authentication + Cloud Firestore).

## Fitur Utama
- **Login Google (Firebase Auth)**: Sinkronisasi otomatis profil pengguna (`uid`, nama, email terverifikasi, foto profil) ke koleksi `users/{uid}` di Firestore.
- **Katalog Parfum Interaktif**: Pencarian, filter kategori aroma, pengurutan harga/rating/terjual, dan keranjang belanja.
- **Checkout & Riwayat Pesanan**: Pengisian otomatis data penerima dari profil akun Firebase serta pemantauan status pesanan pengguna.
- **Panel Admin**: Manajemen tambah/edit/hapus produk dan status pesanan khusus akun admin (`rendibanjar3@gmail.com`).
- **Versi Satu File HTML**: Tersedia juga versi standalone di `public/high-parfums.html`.

## Menjalankan Secara Lokal
```bash
npm install
npm run dev
```

## Cara Upload ke GitHub & Deploy ke GitHub Pages

1. Buat repository baru di GitHub (misalnya `high-parfums`).
2. Jalankan perintah berikut di folder proyek:
   ```bash
   git init
   git add .
   git commit -m "Initial commit High Parfums"
   git branch -M main
   git remote add origin https://github.com/USERNAME_ANDA/high-parfums.git
   git push -u origin main
   ```
3. Buka **Settings → Pages** di repository GitHub Anda, lalu pada bagian **Build and deployment → Source**, pilih **GitHub Actions**.
4. Workflow `.github/workflows/deploy.yml` akan otomatis membangun dan mempublikasikan website ke `https://USERNAME_ANDA.github.io/high-parfums/`.

## Penting: Aktifkan Domain GitHub di Firebase Auth
Agar login Google berfungsi di website GitHub Pages:
1. Buka **Firebase Console** → project `high-parfum` (atau project aktif di `firebase-applet-config.json`).
2. Masuk ke **Authentication → Settings → Authorized domains**.
3. Klik **Add domain** dan pastikan `rendideveloper.github.io` (serta domain preview AI Studio bila diperlukan) sudah terdaftar.

## Deploy Firestore Rules (Opsional via CLI)
```bash
npx firebase deploy --only firestore:rules
```
