# H One POS — Cloud POS HORECA Indonesia (Hotel, Restoran & Kafe)

> **Live Production:** [https://h-one-pos.vercel.app](https://h-one-pos.vercel.app)

**H One POS** adalah aplikasi SaaS Point of Sale (POS) berbasis **Offline-First PWA** untuk operasional Hotel, Restoran, dan Kafe (HORECA) di Indonesia. Dirancang dengan tema **Material You (Ocean Teal & Mint Mist)** agar nyaman dipakai di Desktop, Tablet, dan Mobile, tetap beroperasi penuh saat internet terputus, dan tersinkronisasi aman ke **Neon Cloud Backend**.

## Fitur & Kepatuhan HORECA Indonesia 2026

- **Kepatuhan PBJT (UU HKPD No. 1/2022) & Service Charge**: Urutan hitung transparan `Net Sales → Service Charge → DPP → PBJT (maks 10%)`, identitas **NPWPD** pada struk thermal (58/80mm) & WhatsApp, serta pemisahan buku besar Penjualan Bersih, Liabilitas Service Charge, dan Liabilitas PBJT lengkap dengan **Ekspor CSV SPTPD**.
- **Autentikasi PIN & RBAC Multi-Pengguna**: Login ber-PIN terenkripsi (`scrypt`) di Lakebase Postgres dengan sesi **HMAC-SHA256** untuk peran **Owner**, **Manager Outlet**, **Kasir & Pelayan**, serta **Dapur & Bar (KDS)**, ditambah manajemen akun staf dan sinkronisasi workspace lintas perangkat.
- **Kasir, Open Bill, Split Bill & VOID Ber-Audit**: Varian & modifier menu, Open Bill per meja dengan pengurutan numerik natural, **Split Bill** (bagi item tagihan meja), serta pembatalan **VOID** wajib otorisasi PIN Owner/Manager dengan pembalikan stok resep otomatis dan **Audit Trail**.
- **Kitchen & Bar Display System (KDS)**: Routing tiket otomatis ke layar Dapur dan Bar dengan notifikasi audio serta feed **Neon Realtime**.
- **Inventori Resep (BOM) & HPP Otomatis**: Pemotongan stok bahan baku idempotent per order, kalkulasi HPP dan laba kotor berbasis Penjualan Bersih, Restock, Stok Opname, dan peringatan stok menipis.
- **Shift Kasir & Laporan X/Z Report**: Pembukaan/penutupan shift, rekonsiliasi laci kas fisik vs sistem, serta cetak **X-Report** dan **Z-Report**.
- **Offline-First & Keamanan Produksi**: Penyimpanan lokal Dexie.js + Outbox Idempotency, validasi upload QRIS ketat (PNG/JPG/WEBP maks 2 MB) ke Neon Object Storage, sanitasi HTML struk & CSV Formula Injection, serta HTTP Security Headers (`CSP`, `HSTS`, `X-Frame-Options`).

## Tech Stack

- **Frontend (PWA):** React 19, TypeScript, Vite, Tailwind CSS v4, Dexie.js (IndexedDB), Zustand, Recharts, Vite PWA.
- **Backend & Cloud Primitives (Neon):**
  - **Lakebase Postgres** (orders, stock ledger, shifts, multi-user accounts, workspace sync, audit logs)
  - **Neon Functions** (Hono REST API di `neon/api.ts`)
  - **Neon Object Storage** (bucket privat `uploads` + presigned URLs)
  - **Neon Realtime** (sealed live SQL queries via WebSocket)
  - **Neon AI Gateway** (analisa operasional HORECA)
- **Hosting:** Vercel (Production SPA + PWA).

## Menjalankan Secara Lokal

```bash
npm install
npm run dev
```

Untuk menyiapkan backend Neon:
1. Jalankan `neon deploy --env .env.local`.
2. Jalankan migrasi tabel Lakebase Postgres: `node scripts/migrate-neon.mjs`.
3. Verifikasi kontrol keamanan & 5 layanan Neon: `node scripts/verify-neon-services.mjs`.
