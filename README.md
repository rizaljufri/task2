# TanyaDok — Chatbot Dokumen Publik (PDF, Word & Excel)

Chatbot interaktif berbasis web yang dapat dibuka publik **tanpa perlu sign in**, dilengkapi **Studio Admin** terproteksi Google Sign-In untuk menambah, mengganti, dan menghapus dokumen secara real-time.

## Fitur Utama

- **Akses Publik Tanpa Login (`/`)**: Siapa pun dengan link publik dapat langsung bertanya dan berinteraksi dengan dokumen aktif, memfilter per dokumen, mengintip isi dokumen, serta melihat kutipan sumber (nama dokumen + halaman/sheet).
- **Publik Hanya Baca**: Pengunjung publik tidak dapat menambah, mengganti, atau menghapus dokumen (ditegakkan di UI, backend API, dan aturan keamanan database).
- **Studio Admin (`/admin`)**: Dilindungi autentikasi Google Sign-In (verifikasi token sisi server + allowlist email admin).
  - Unggah banyak file sekaligus (`.pdf`, `.docx`, `.xlsx`, `.xls`).
  - **Ganti File** in-place pada dokumen yang sudah ada.
  - Hapus dokumen beserta seluruh indeksnya.
  - Ubah nama chatbot, pesan sambutan, dan pasang **Gemini API Key** opsional (untuk mode generatif Gemini 2.5 Flash; jika kosong, otomatis menggunakan mesin **Smart Document Q&A** bawaan).
- **Tampilan Modern & Responsif**: Desain glassmorphic dengan mode terang/gelap (*light/dark mode*) yang nyaman di desktop maupun ponsel.

## Menjalankan Secara Lokal

```bash
bun install
bun run build
npm start
```

Server berjalan di `http://localhost:8080`.
