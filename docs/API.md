# REST API — SapaKerja

Dilayani oleh `loginrek-backend` (Go + Gin). Dipakai oleh `loginrek-mobile` (karyawan) dan
`loginrek-dashboard` (HR/admin).

> **Sumber kebenaran adalah kode**: route di `loginrek-backend/internal/router/router.go`,
> logika di `internal/handler/`. Dokumen ini wajib diperbarui di PR yang sama dengan perubahan endpoint.

Base URL production: `https://api.sapakerja.com/api/v1`. Host lama `https://loginrek-api.bidtech.co.id` tetap dilayani untuk HP dengan build lama.
Dev: `http://localhost:3333/api/v1`, emulator Android: `http://10.0.2.2:3333/api/v1`.

## Konvensi

- Body JSON (`Content-Type: application/json`). Field JSON `camelCase`.
- Auth: `Authorization: Bearer <JWT>` (HS256, klaim `user_id` & `email`, berlaku 30 hari).
  Tidak ada token/kata sandi alternatif; JWT dari `POST /auth/login` adalah satu-satunya kredensial.
- Sukses: `{ "data": ... }`. Daftar ber-halaman: `{ "data": [...], "meta": { total, perPage, currentPage, lastPage } }`.
- Error — dua bentuk (belum diseragamkan):
  ```json
  { "message": "Email atau kata sandi salah." }
  { "errors": [{ "message": "Unauthorized" }] }
  ```
  | Status | Arti |
  | ------ | ---- |
  | 400 | body/parameter tidak valid |
  | 401 | tidak ada token / token tidak valid / kredensial login salah |
  | 403 | login sah tetapi bukan HR/admin (`is_admin = false`) di endpoint dashboard |
  | 404 | data tidak ditemukan |
  | 409 | presensi hari ini sudah tercatat |
  | 5xx | error server |
- Zona waktu "hari ini" ditentukan server: `Asia/Jakarta`.
- CORS: hanya origin di `CORS_ORIGINS` (dashboard). Mobile bukan browser sehingga tidak terpengaruh.

## Hak akses

| Tanda | Arti |
| ----- | ---- |
| – | publik |
| 🔒 | wajib login (karyawan **atau** HR/admin) |
| 👑 | wajib login **dan** `isAdmin = true` (HR) — dashboard |

`isAdmin` dikembalikan di objek `user` saat login dan `GET /auth/me`. Hanya diisi oleh seeder
(`SEED_ADMIN_*`); tidak ada endpoint yang bisa membuat atau mengubah admin. Akun `isAdmin = false`
hanya dapat memakai mobile; dashboard menolaknya.

## Endpoint

| Method | Path | Akses | Deskripsi |
| ------ | ---- | :---: | --------- |
| GET | `/health` (di luar `/api/v1`) | – | status server, database, storage (503 bila DB down) |
| GET | `/uploads/*key` (di luar `/api/v1`) | – | foto presensi/avatar, dibaca dari RustFS/disk |
| POST | `/auth/login` | – | login email + kata sandi |
| POST | `/auth/register` | – | daftar akun baru via email + kata sandi (kirim OTP verifikasi) |
| POST | `/auth/verify-email` | – | verifikasi OTP pendaftaran & buat sesi login |
| POST | `/auth/oauth/google` | – | daftar/masuk via Google ID token (cocokkan `sub`) |
| POST | `/auth/oauth/apple` | – | daftar/masuk via Apple ID token (cocokkan `sub`, dukung email relay) |
| POST | `/auth/login-code/request` | – | minta kode masuk OTP ke email utama |
| POST | `/auth/login-code/verify` | – | verifikasi kode masuk OTP & buat sesi login |
| POST | `/auth/password/forgot` | – | minta OTP reset kata sandi ke email utama |
| POST | `/auth/password/reset` | – | reset kata sandi via OTP & cabut semua sesi aktif |
| GET | `/auth/me` | 🔒 | profil dari token aktif |
| GET | `/auth/context` | 🔒 | profil, peran platform, dan daftar keanggotaan perusahaan aktif (v2 switcher) |
| POST | `/auth/logout` | 🔒 | logout dan mencabut sesi aktif (`revoked_at` pada `access_tokens`) |
| PUT | `/auth/profile` | 🔒 | ubah nama, avatar, atau kata sandi **milik pemilik token** |
| GET | `/auth/identities` | 🔒 | daftar akun Google/Apple terhubung |
| POST | `/auth/identities/link` | 🔒 | hubungkan akun Google/Apple (auto-ganti email utama untuk `@[slug].sapakerja.com`) |
| DELETE | `/auth/identities/:provider` | 🔒 | putuskan tautan Google/Apple (provider pendaftar ditolak) |
| POST | `/auth/email/change-request` | 🔒 | kirim OTP ubah email utama ke email tujuan |
| POST | `/auth/email/change-verify` | 🔒 | konfirmasi ubah email utama & kirim notifikasi ke email lama |
| DELETE | `/auth/account` | 🔒 | hapus akun pribadi (ditolak bila masih Owner perusahaan aktif) |
| GET | `/attendances/today` | 🔒 | status presensi hari ini |
| GET | `/attendances/my` | 🔒 | riwayat presensi milik akun aktif |
| POST | `/attendances/check-in` | 🔒 | presensi masuk |
| GET | `/attendances` | 👑 | rekap presensi semua karyawan |
| GET | `/employees` | 👑 | daftar karyawan (tanpa akun admin) |
| POST | `/employees` | 👑 | tambah karyawan |
| PUT | `/employees/:id` | 👑 | ubah karyawan |
| DELETE | `/employees/:id` | 👑 | hapus karyawan + presensinya (cascade); akun admin ditolak |
| GET | `/plans` | – | daftar paket aktif (`umkm`, `startup`) beserta modul |
| POST | `/companies` | 🔒 | buat profil perusahaan baru (pembuat otomatis Owner; slug permanen & unik selamanya) |
| GET | `/companies/:companyId` | 🔒 (Anggota) | detail profil perusahaan |
| PUT | `/companies/:companyId` | 🔒 (Owner/Admin) | ubah profil perusahaan (slug tidak dapat diubah) |
| DELETE | `/companies/:companyId` | 🔒 (Owner) | hapus perusahaan (wajib kalimat konfirmasi ketat; slug tetap terkunci) |
| POST | `/companies/:companyId/transfer-ownership` | 🔒 (Owner) | alih kepemilikan langsung ke anggota aktif (Owner lama menjadi Admin) |
| GET | `/companies/:companyId/members` | 🔒 (Owner/Admin) | daftar anggota aktif perusahaan tersebut (terisolasi per tenant) |
| PUT | `/companies/:companyId/members/:memberId/role` | 🔒 (Owner) | angkat/cabut peran Admin (`admin` / `employee`) |
| DELETE | `/companies/:companyId/members/:memberId` | 🔒 (Owner/Admin) | keluarkan anggota (Owner tidak dapat dikeluarkan) |
| POST | `/companies/:companyId/members/create-account/request-otp` | 🔒 (Owner/Admin) | kirim OTP ke email umum karyawan untuk alur "Buatkan akun" |
| POST | `/companies/:companyId/members/create-account` | 🔒 (Owner/Admin) | buatkan akun (`general` wajib OTP / `company_alias` `@[slug].sapakerja.com`) |
| POST | `/companies/:companyId/members/:memberId/reset-password` | 🔒 (Owner/Admin) | reset kata sandi akun `@[slug].sapakerja.com` milik perusahaan asal |
| GET | `/companies/:companyId/invitations` | 🔒 (Owner/Admin) | daftar undangan email & tautan aktif |
| POST | `/companies/:companyId/invitations/email` | 🔒 (Owner/Admin) | kirim undangan bergabung via email |
| POST | `/companies/:companyId/invitations/link` | 🔒 (Owner/Admin) | buat tautan undangan (berlaku 1 hari, tidak dapat dicabut) |
| POST | `/invitations/accept` | 🔒 | terima undangan email & bergabung |
| POST | `/invitations/join/:token` | 🔒 | bergabung langsung via tautan undangan (+ notifikasi ke Owner/Admin) |
| GET | `/companies/:companyId/schedule` | 🔒 (Anggota) | kalender jadwal kerja bulanan (`?month=YYYY-MM`) |
| POST | `/companies/:companyId/schedule/bulk` | 🔒 (Owner/Admin) | Atur Jadwal Banyak (`dryRun` preview & hitung ulang absensi masa lalu) |
| PUT | `/companies/:companyId/schedule/day/:date` | 🔒 (Owner/Admin) | Ubah Satu Hari di kalender jadwal kerja |
| POST | `/companies/:companyId/attendances/check-in` | 🔒 (Anggota) | presensi masuk v2 (validasi radius & waktu di server, tolak hari libur) |
| POST | `/companies/:companyId/attendances/check-out` | 🔒 (Anggota) | presensi pulang manual (saat checkout otomatis nonaktif) |
| GET | `/companies/:companyId/attendances` | 🔒 (Owner/Admin) | rekap presensi perusahaan (`?date=` / `?month=`) |
| GET | `/companies/:companyId/attendances/export` | 🔒 (Owner/Admin) | ekspor rekap & detail presensi ke Excel (`.xlsx`, `?month=YYYY-MM`) |
| POST | `/companies/:companyId/leaves` | 🔒 (Anggota, StartUp) | ajukan izin/cuti (foto wajib; tidak bisa ditarik) |
| GET | `/companies/:companyId/leaves/my` | 🔒 (Anggota, StartUp) | riwayat pengajuan izin pribadi & status |
| GET | `/companies/:companyId/leaves` | 🔒 (Owner/Admin, StartUp) | daftar pengajuan izin karyawan perusahaan |
| POST | `/companies/:companyId/leaves/:leaveId/review` | 🔒 (Owner/Admin, StartUp) | setujui/tolak izin (saat `approved`, otomatis ubah status absensi) |
| GET | `/companies/:companyId/payroll/templates` | 🔒 (Owner/Admin, StartUp) | daftar template komponen gaji |
| POST | `/companies/:companyId/payroll/templates` | 🔒 (Owner/Admin, StartUp) | simpan template komponen pendapatan & potongan |
| DELETE | `/companies/:companyId/payroll/templates/:templateId` | 🔒 (Owner/Admin, StartUp) | hapus template penggajian |
| POST | `/companies/:companyId/payslips` | 🔒 (Owner/Admin, StartUp) | terbitkan slip gaji bulanan (langsung atau dari `templateId`) |
| GET | `/companies/:companyId/payslips` | 🔒 (Owner/Admin, StartUp) | daftar slip gaji perusahaan (`?period=YYYY-MM`) |
| GET | `/companies/:companyId/payslips/my` | 🔒 (Anggota, StartUp) | riwayat slip gaji pribadi karyawan |
| GET | `/companies/:companyId/payslips/:payslipId/pdf` | 🔒 (Pemilik/Owner/Admin, StartUp) | unduh slip gaji resmi dalam format PDF |
| POST | `/companies/:companyId/plan` | 🔒 (Owner) | ganti paket naik/turun (wajib kalimat konfirmasi ketat PRD 3.2) |
| GET | `/companies/:companyId/invoices` | 🔒 (Owner/Admin) | daftar Corporate Invoice perusahaan beserta rincian anggota |
| GET | `/companies/:companyId/billing/banner` | 🔒 (Anggota) | status banner pengingat tagihan untuk seluruh anggota perusahaan (+ `devSimulationEnabled`, `xenditMode`) |
| GET | `/invoices/personal` | 🔒 | daftar Personal Invoice milik akun aktif |
| GET | `/invoices/:invoiceId/pdf` | 🔒 (Owner/Admin / Pemilik) | unduh Invoice / Kuitansi PDF resmi PT Solusi Bisnis Jalanin Aja Dulu |
| POST | `/invoices/:invoiceId/qris` | 🔒 (Owner/Admin / Pemilik) | buat/ambil QRIS dinamis Xendit (API `2022-07-31`) + `qrImageDataUrl` PNG base64 untuk tampilan QRIS kustom |
| GET | `/invoices/:invoiceId/qris.png` | 🔒 (Owner/Admin / Pemilik) | unduh gambar QRIS PNG 512×512 untuk tagihan terkait |
| POST | `/invoices/:invoiceId/checkout` | 🔒 (Owner/Admin / Pemilik) | buat/perbarui tautan checkout QRIS Xendit (fallback Hosted Checkout, mendukung `{ refresh: true }`) |
| POST | `/invoices/:invoiceId/sync-status` | 🔒 (Owner/Admin / Pemilik) | sinkronisasi status pembayaran QRIS (`/qr_codes/{id}/payments`) atau Invoice langsung dari API Xendit -> lunas & buka kunci otomatis |
| POST | `/companies/:companyId/billing/dev/{generate,enforce-overdue,simulate-paid}` | 🔒 (Owner/Admin, **dev only**) | simulasi tagihan & pembayaran lokal/sandbox (`403` saat `APP_ENV=production`) |
| POST | `/webhooks/xendit` | – (Callback Token) | webhook Xendit (`x-callback-token`), mendukung event QRIS `qr.payment` (`COMPLETED`/`SUCCEEDED`) maupun Invoice v2 (`PAID`/`SETTLED`) -> lunas & buka kunci otomatis |
| GET | `/notifications` | 🔒 | daftar notifikasi aplikasi milik user aktif |
| GET | `/dev/users` | 🔒 (Operator/Super Admin) | jumlah & daftar seluruh pengguna SapaKerja |
| GET | `/dev/users/:userId` | 🔒 (Operator/Super Admin) | detail akun, metode login terhubung & daftar perusahaan (+ audit log) |
| GET | `/dev/companies` | 🔒 (Operator/Super Admin) | daftar perusahaan (termasuk terhapus), paket, jumlah anggota & status tagihan (tanpa data karyawan) |
| GET | `/dev/operators` | 🔒 (Super Admin) | daftar akun dengan peran platform (Operator & Super Admin) |
| PUT | `/dev/operators/:userId/role` | 🔒 (Super Admin) | tetapkan/ubah/cabut peran platform (Super Admin pertama dilindungi) |
| GET | `/dev/audit-logs` | 🔒 (Operator/Super Admin) | daftar log audit Mode Developer |
| GET | `/dev/holidays` | 🔒 (Operator/Super Admin) | daftar hari libur nasional (`?year=YYYY`) |
| POST | `/dev/holidays` | 🔒 (Operator/Super Admin) | tambah/koreksi hari libur nasional manual |
| DELETE | `/dev/holidays/:date` | 🔒 (Operator/Super Admin) | hapus hari libur nasional |
| POST | `/dev/holidays/sync` | 🔒 (Operator/Super Admin) | sinkronisasi hari libur nasional dari API pihak ketiga (`?year=YYYY`) |
| GET | `/updates/manifest` (di luar `/api/v1`) | – | manifest update OTA (Expo Updates v1) |
| GET, HEAD | `/updates/files/*` (di luar `/api/v1`) | – | bundle & aset update OTA |

<!-- DIUBAH (OTA): dua baris `/updates/*` di tabel di atas baru; keduanya publik dan di luar /api/v1. Rincian: bagian "Update OTA". -->


### `POST /auth/login`
```json
{ "email": "hr@loginrek.com", "password": "...", "deviceName": "Pixel 8" }
```
Pencarian akun hanya lewat email persis (tidak peka huruf besar). Input tanpa `@` dilengkapi
`@loginrek.com` (mis. `budi` → `budi@loginrek.com`). Tidak ada alias, pencarian nama, atau
kata sandi cadangan.

200:
```json
{ "data": { "token": "<jwt>", "expiresAt": null,
            "user": { "id": 1, "fullName": "...", "email": "...", "initials": "AL",
                      "role": "...", "department": "...", "employeeType": "Karyawan",
                      "avatarUrl": null, "isAdmin": false } } }
```
Gagal: 400 (field kosong) atau **401** `Email atau kata sandi salah.` — pesan yang sama untuk
email tak terdaftar maupun kata sandi salah.

### `PUT /auth/profile` 🔒
```json
{ "fullName": "Budi", "avatarUrl": "data:image/jpeg;base64,...",
  "currentPassword": "...", "newPassword": "..." }
```
Akun yang diubah selalu pemilik token. Mengganti kata sandi wajib menyertakan `currentPassword`
yang benar (min. 6 karakter untuk yang baru) — salah → 400. `avatarUrl` base64 dikompres ke WebP.

### `GET /attendances/today` 🔒
```json
{ "data": { "hasAttended": true, "attendance": { "...": "..." },
            "serverTime": "08:05:12", "today": "2026-11-04" } }
```
`attendance` bernilai `null` bila belum absen.

### `GET /attendances/my` 🔒
Mengambil seluruh riwayat presensi milik akun aktif (terisolasi per user).
Query: `page` (default 1), `limit` (default 100), `all=true` (limit 500), `month=YYYY-MM`, `date=YYYY-MM-DD`.
Urut tanggal menurun (`date desc, id desc`).
200:
```json
{
  "meta": { "total": 12, "perPage": 100, "currentPage": 1, "lastPage": 1 },
  "data": [
    {
      "id": 1,
      "userId": 2,
      "date": "2026-11-09",
      "clockInTime": "08.05 WIB",
      "status": "Tepat Waktu",
      "isLate": false,
      "photoPath": "attendances/2026-11/....webp",
      "latitude": 1.105925,
      "longitude": 104.075342,
      "distanceMeters": 15,
      "officeName": "Kantor Piposmart",
      "isOfflineSync": false,
      "createdAt": "..."
    }
  ]
}
```

### `POST /attendances/check-in` 🔒
```json
{ "clockInTime": "08.05 WIB", "isLate": false, "status": "Tepat Waktu",
  "photo": "data:image/jpeg;base64,...", "latitude": -6.2, "longitude": 106.8,
  "distanceMeters": 12, "officeName": "Kantor", "isOfflineSync": false,
  "date": "2026-11-04" }
```
Hanya `clockInTime` wajib. `photo` base64 dikompres server ke WebP (maks 1280×720) dan
disimpan ke RustFS (internal) atau `public/uploads/`; URL foto dilayani lewat `GET /uploads/*key`.
`date` opsional (sinkronisasi dari antrean offline mobile); default hari ini. Satu presensi per
user per tanggal → 409 bila duplikat. 200: `{ "data": { "message": "Presensi berhasil dicatat", "attendance": {...} } }`.

### `GET /attendances` 👑
Query: `page` (1), `limit` (20), `all=true` (limit 500), `date=YYYY-MM-DD`. Urut `id` menurun.

### `POST /employees` / `PUT /employees/:id` 👑
`POST` wajib: `fullName`, `role` (jabatan, teks bebas — **bukan** hak akses), `password` (min. 6).
Opsional: `email` (dibuat otomatis bila kosong; 400 bila sudah terdaftar), `department`,
`employeeType`, `phone`, `avatarUrl`. Akun baru selalu `isAdmin = false`. `PUT` menerima field
yang sama, semuanya opsional. Respons: 201 / 200.

### Logo & Profil Perusahaan (Multi-tenant v2)
- `GET /auth/context` 🔒 — mengembalikan `memberships[]` dengan `companyLogoUrl` (path `/uploads/logos/...` atau `null`).
- `POST /companies` 🔒 — menerima `logoUrl` opsional (`data:image/...;base64,...`, maks. 5 MB, dikonversi ke WebP dan disimpan di `logos/`).
- `PUT /companies/:companyId` 🔒 (Owner/Admin) — mendukung `logoUrl` untuk mengganti logo atau `removeLogo: true` untuk menghapus.
- `POST /companies/:companyId/logo` 🔒 (Owner/Admin) — unggah/ganti logo perusahaan lewat JSON `{ "logo": "data:image/..." }` atau `multipart/form-data` (`file`/`logo`, maks. 5 MB). Respons 200: `{ "data": <Company> }`.
- `DELETE /companies/:companyId/logo` 🔒 (Owner/Admin) — menghapus logo perusahaan (`logoUrl: null`). Respons 200: `{ "data": <Company> }`.

### Undangan Karyawan & Tautan Bergabung (Multi-tenant v2)
- `POST /companies/:companyId/invitations/email` 🔒 (Owner/Admin) — mengirim email berisi tautan klik `<APP_WEB_URL>/invite/<token>`. Respons 201 menyertakan `inviteUrl`. Bila akun dengan email tersebut sudah terdaftar, sistem sekaligus membuat `InAppNotification` (`type: "company_invitation"`) & mengirim Expo Push Notification. Bila penerima belum punya akun lalu mendaftar & verifikasi email (`POST /auth/verify-email` atau OAuth baru), undangan email aktif otomatis diterima.
- `POST /companies/:companyId/invitations/link` 🔒 (Owner/Admin) — membuat tautan undangan 24 jam (tidak dapat dicabut). Respons 201 menyertakan `inviteUrl` (`<APP_WEB_URL>/invite/<token>`).
- `GET /companies/:companyId/invitations` 🔒 (Owner/Admin) — daftar undangan aktif perusahaan beserta `inviteUrl`.
- `GET /invitations/my` 🔒 — daftar undangan email masuk yang masih aktif milik user login (`companyId`, `companyName`, `companySlug`, `companyLogoUrl`, `token`, `inviteUrl`, `expiresAt`, `isBillingLocked`).
- `POST /invitations/decline/:token` 🔒 — menolak undangan email masuk milik user login (`declinedAt` diisi & notifikasi terkait ditandai dibaca).
- `GET /invitations/preview/:token` (publik) — pratinjau aman sebelum login untuk halaman `/invite/:token` (`companyId`, `companyName`, `companySlug`, `companyLogoUrl`, `type`, `invitedEmail`, `expiresAt`, `inviteUrl`). Status error: `404` tidak ditemukan, `410` kedaluwarsa/ditolak (`INVITATION_EXPIRED`/`INVITATION_DECLINED`), `409` undangan email sudah terpakai (`INVITATION_ACCEPTED`), `403` perusahaan terkunci tagihan (`BILLING_LOCKED`).
- `POST /invitations/join/:token` 🔒 — menerima undangan (email maupun tautan 24 jam) dan langsung menambahkan user sebagai `employee`. Idempoten bila user sudah tergabung (`alreadyMember: true`) serta mengembalikan ringkasan `company`.
- `GET /notifications` 🔒 & `POST /notifications/:notificationId/read` 🔒 — daftar riwayat notifikasi in-app user aktif (menyertakan `companyName`, mendukung filter isolasi per perusahaan `?companyId=<id>`) dan penanda sudah dibaca. Push notification Expo dikirim non-blocking memakai channel Android `alarm` (`sapakerja_notification.wav`) untuk undangan/izin/tagihan/anggota baru dan `info` (`sapakerja_notification_2.wav`) untuk pengumuman.

<!-- DIUBAH (OTA): seluruh bagian "Update OTA" baru; sumbernya loginrek-backend/internal/updates/updates.go. -->
## Update OTA (expo-updates)

Server update untuk `expo-updates` (protokol **Expo Updates v1**). **Publik** (tanpa JWT) dan **bukan** bagian dari
`/api/v1`: URL production `https://api.sapakerja.com/updates/manifest` (diset di `app.json` → `updates.url`).
Tidak memakai amplop `{ "data": ... }`; error berupa teks biasa. Isi disajikan dari folder `UPDATES_DIR`
(production: `/data/updates`, read-only); cara kerja dan tata letaknya ada di `ARCHITECTURE.md`.

### `GET /updates/manifest`
Header permintaan (dikirim otomatis oleh klien):

| Header | Keterangan |
| ------ | ---------- |
| `expo-platform` | wajib: `ios` atau `android` |
| `expo-runtime-version` | wajib, mis. `1.0.2`; hanya `A-Z a-z 0-9 . _ -` (maks. 64) |
| `expo-channel-name` | opsional, default `production`; format sama seperti runtime |
| `expo-protocol-version` | opsional; bila ada harus `1` |
| `expo-expect-signature` | bila ada, respons menyertakan tanda tangan (code signing) |

Respons:

| Status | Arti |
| ------ | ---- |
| 200 | `multipart/mixed` dengan satu bagian `manifest` (JSON). Bila `expo-expect-signature` dikirim, bagian itu memuat header `expo-signature: sig="<base64>", keyid="main"` (RSA-SHA256 atas byte manifest persis seperti dikirim). |
| 204 | belum ada update untuk (channel, runtime) ini; klien tetap memakai bundle bawaan |
| 400 | `expo-platform` / `expo-runtime-version` / `expo-channel-name` tidak valid, atau `expo-protocol-version` ≠ `1` |
| 405 | method selain GET |
| 500 | `latest.json` / manifest / tanda tangan di server rusak atau hilang |

Header respons (200 dan 204): `expo-protocol-version: 1`, `expo-sfv-version: 0`, `cache-control: private, max-age=0`.

### `GET|HEAD /updates/files/<channel>/<runtime>/<publishId>/<path>`
Bundle (`_expo/static/js/<platform>/*.hbc`) dan aset. URL-nya muncul di manifest. Karena `publishId` ada di path, isinya tidak
pernah berubah: `Cache-Control: public, max-age=31536000, immutable` (aman di-cache Cloudflare). Pengecualian
`latest.json`: `no-store`. Daftar isi folder → 404; method selain GET/HEAD → 405.

## Rencana (belum ada)

Absen pulang (`check-out`), pengajuan izin/cuti, jadwal shift, pencabutan token saat logout.
