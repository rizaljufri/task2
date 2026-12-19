# Chatbot Dokumen Publik (Tanpa Sign In)

Chatbot web yang dapat diakses publik tanpa login dan menjawab pertanyaan berdasarkan semua dokumen di dalam satu folder (`documents/`).

## Lokasi Folder Dokumen
Letakkan seluruh file sumber Anda di folder:
```text
C:\Users\rizal\.gemini\antigravity\scratch\public-doc-chatbot\documents\
```
Format yang didukung: `.txt`, `.md`, `.pdf`, `.docx`, `.csv`, `.json`.
Saat Anda menambah, mengubah, atau menghapus file di folder `documents/`, chatbot otomatis memperbarui indeksnya pada permintaan berikutnya (atau klik tombol **Muat Ulang** di sidebar).

## Menjalankan di PC Windows
1. Pastikan Python sudah terpasang.
2. Jalankan `start.bat` (atau jalankan perintah berikut di PowerShell):
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   python app.py
   ```
3. Buka browser ke `http://localhost:8000`.

## Opsi Mode Jawaban AI (Opsional)
Secara default, chatbot langsung berjalan menggunakan **pencarian dokumen lokal (BM25)** tanpa API key.
Jika ingin jawaban dirangkum oleh AI (Gemini atau OpenAI) tanpa meminta pengunjung login:
1. Salin `.env.example` menjadi `.env`.
2. Isi `GEMINI_API_KEY` atau `OPENAI_API_KEY` di `.env` (tersimpan di server saja).
3. Restart server.

## Publikasi ke Internet (Tanpa Sign In)
- **Dari PC lokal (cepat):** Gunakan [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) (`cloudflared tunnel --url http://localhost:8000`) untuk mendapatkan URL HTTPS publik sementara/permanen tanpa membuka port router.
- **Hosting cloud:** Deploy folder proyek ini ke VPS, Railway, Render, atau Fly.io dengan start command `uvicorn app:app --host 0.0.0.0 --port $PORT`.
