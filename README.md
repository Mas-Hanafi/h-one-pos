# H One POS — Multi-Tenant Offline-First Cloud POS (Cafe & Resto)

**H One POS** adalah aplikasi SaaS Point of Sale (POS) modern untuk Cafe & Resto yang dirancang **Web-First Hybrid (PWA)** agar berjalan mulus di **Desktop, Tablet, dan Mobile** dari satu codebase, serta tetap operasional saat koneksi internet terputus (*Offline-First + Auto-Sync*).

## Fitur Utama (v1)

- **Multi-Tenant & Multi-Outlet**: Kelola banyak cabang dalam satu akun dengan mode operasional fleksibel per outlet (**Mode Resto / Open Bill** & **Mode Cafe / Quick-Service**).
- **Kasir & Pelayan POS**: Varian menu (*Iced/Hot/Large*), modifier (*Less Sugar, Extra Shot, Level Pedas*), catatan dapur, Open Bill per meja, diskon promo, pajak PB1 & Service Charge opsional.
- **Kitchen & Bar Display System (KDS)**: Pemisahan tiket otomatis ke layar **Dapur** (makanan) dan **Bar** (minuman) dengan status `Antre → Diproses → Siap Saji → Selesai` dan notifikasi audio.
- **Offline-First & Auto-Sync**: Database lokal **Dexie.js (IndexedDB)** + **Idempotent Outbox Queue** (`idempotencyKey` + nomor invoice offline-safe). Dilengkapi tombol **Simulasi Offline** di header untuk menguji transaksi offline dan auto-sync secara langsung.
- **Pembayaran & Struk**: Tunai (kalkulator kembalian cepat), QRIS Statis (upload gambar QRIS per cabang), EDC/Kartu, Transfer, **Struk Digital WhatsApp**, serta **Cetak Thermal 58mm/80mm** (CSS print + RawBT Bluetooth bridge).
- **Inventori Resep & HPP Otomatis**: Pemotongan stok bahan baku (*kopi, susu, beras, dll.*) berbasis ledger secara otomatis setiap order masuk, kalkulasi HPP & margin kotor, Restock, Stok Opname, dan alert stok menipis.
- **Member & Shift Kasir**: Pendaftaran member via nomor HP, poin otomatis & tukar diskon, serta buka/tutup shift kasir dengan hitung selisih uang fisik.
- **Dashboard Owner**: KPI Omzet, Estimasi Laba Kotor (HPP), grafik penjualan, menu terlaris, dan konsolidasi lintas cabang.

## Menjalankan Secara Lokal

```bash
npm install
npm run dev
```

Aplikasi langsung berjalan penuh dalam mode **Local-First** dengan data demo 2 cabang (*H One Kemang* & *H One SCBD*) tanpa memerlukan konfigurasi server.

## Menghubungkan ke Supabase (Cloud Sync & RLS)

1. Buat proyek baru di [Supabase](https://supabase.com).
2. Jalankan file migrasi SQL: `supabase/migrations/001_initial_schema.sql` di Supabase SQL Editor (mencakup seluruh tabel multi-tenant, Row-Level Security, Realtime KDS, dan RPC `apply_stock_movement`).
3. Salin `.env.example` menjadi `.env` dan isi `VITE_SUPABASE_URL` serta `VITE_SUPABASE_ANON_KEY`.
