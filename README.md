# H One POS — Multi-Tenant Offline-First Cloud POS (Cafe & Resto)

> **Live Demo:** [https://h-one-pos.vercel.app](https://h-one-pos.vercel.app)

**H One POS** adalah aplikasi SaaS Point of Sale (POS) modern untuk Cafe & Resto yang dirancang **Web-First Hybrid (PWA)** agar berjalan mulus di **Desktop, Tablet, dan Mobile** dari satu codebase, tetap operasional saat internet mati (*Offline-First + Auto-Sync*), dan ditenagai penuh oleh **Neon Cloud Backend**.

## Fitur Utama

- **Multi-Tenant & Multi-Outlet**: Kelola banyak cabang dalam satu akun dengan toggle mode operasional per cabang (**Mode Resto / Open Bill** & **Mode Cafe / Quick-Service**).
- **Kasir & Pelayan POS**: Varian menu (*Iced/Hot/Large*), modifier (*Less Sugar, Extra Shot, Level Pedas*), catatan dapur, Open Bill per meja, promo voucher, pajak PB1 & Service Charge opsional.
- **Kitchen & Bar Display System (KDS)**: Pemisahan tiket otomatis ke layar **Dapur** (makanan) dan **Bar** (minuman) dengan status `Antre → Diproses → Siap Saji → Selesai`, notifikasi audio, dan status live **Neon Realtime**.
- **Offline-First & Auto-Sync**: Penyimpanan lokal **Dexie.js (IndexedDB)** + **Idempotent Outbox Queue** (`idempotencyKey` + nomor invoice offline-safe). Tersedia tombol **Simulasi Offline** di header untuk menguji transaksi offline → auto-sync langsung di browser.
- **Pembayaran & Struk**: Tunai (kalkulator kembalian cepat), QRIS Statis (upload gambar ke **Neon Object Storage**), EDC/Kartu, Transfer, **Struk Digital WhatsApp**, serta **Cetak Thermal 58mm/80mm** (CSS print + RawBT Bluetooth).
- **Inventori Resep & HPP Otomatis**: Auto-potong bahan baku (*kopi, susu, beras, dll.*) berbasis ledger setiap order masuk, kalkulasi HPP & margin kotor, Restock, Stok Opname, dan alert stok menipis.
- **Member Poin, Shift Kasir & Dashboard Owner**: Pendaftaran member via nomor HP + tukar poin diskon, rekonsiliasi shift kasir, grafik omzet/HPP, konsolidasi lintas cabang, serta **AI Business Advisor** via **Neon AI Gateway**.

## Arsitektur & Tech Stack

- **Frontend (PWA):** React 19, TypeScript, Vite, Tailwind CSS v4, Dexie.js (IndexedDB), Zustand, Recharts, Vite PWA.
- **Backend & Cloud Primitives (Neon):**
  - **Lakebase Postgres** (`node-postgres` pooled di runtime + direct untuk migrasi)
  - **Neon Functions** (Hono REST API di `neon/api.ts`)
  - **Neon Object Storage** (S3-compatible bucket `uploads` + presigned URLs)
  - **Neon Realtime** (sealed live SQL queries via WebSocket)
  - **Neon AI Gateway** (`/v1/models` & `/v1/chat/completions`)
- **Hosting:** Vercel (Production SPA + PWA).

## Menjalankan Secara Lokal

```bash
npm install
npm run dev
```

Untuk menghubungkan ke proyek Neon sendiri:
1. Jalankan `neon init` dan `neon deploy --env .env.local` (akan menarik env ke `.env.local`).
2. Jalankan migrasi tabel Lakebase Postgres: `node scripts/migrate-neon.mjs`.
3. Verifikasi seluruh 5 layanan Neon: `node scripts/verify-neon-services.mjs`.
