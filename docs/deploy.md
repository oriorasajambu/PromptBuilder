# Memasang di blitz.cloud

Panduan ini untuk branch `main`. Contohnya memakai nama aplikasi `promptbuilder`; sesuaikan jika Anda memilih nama lain.
Fakta tentang blitz.cloud diambil dari [dokumentasinya](https://blitz.cloud/docs) pada 23 Desember 2026.

## 1. Sebelum mulai

- `main` sudah berisi aplikasi, lewat PR dari `rc`.
- Alamat utama blitz.cloud sudah Anda pilih. Alamat aplikasi akan berbentuk `https://promptbuilder.<nama-anda>.prod.page`.

## 2. Buat aplikasi

1. Hubungkan akun GitHub dan pilih repo `PromptBuilder`.
2. Di **Advanced settings**, pilih branch `main` dan `Dockerfile` di folder utama.
3. Buat database **MariaDB** dan sambungkan ke aplikasi. `DATABASE_URL` terisi otomatis.
4. Isi environment berikut:

   | Nama | Isi |
   |---|---|
   | `APP_URL` | Alamat lengkap aplikasi, misalnya `https://promptbuilder.nama-anda.prod.page` |
   | `BOOTSTRAP_ADMIN_EMAIL` | Email Anda |
   | `CLIENT_IP_HEADER` | `cf-connecting-ip` |

   `APP_URL` harus sama persis dengan alamat di browser. Jika salah, semua penyimpanan dan login ditolak.
5. Setelah aplikasi dibuat, buka **Settings**:
   - Nyalakan **Only use my Dockerfile**.
   - Di **Files**, simpan folder `/data/uploads`. Tanpa ini, gambar unggahan hilang setiap kali deploy.

Environment berubah setelah **Restart now**.

## 3. Masuk pertama kali

1. Buka tab **Logs**. Cari `Create the password for` dan buka tautan di bawahnya.
2. Buat password. Tautan itu hanya berlaku sekali.

Tautan baru dicetak setiap aplikasi mulai, selama belum ada admin yang bisa masuk. Pakai yang paling baru.

## 4. Periksa

- `/api/health` menjawab `{"status":"ok","database":"up"}`.
- Simpan sebuah prompt, lalu muat ulang halaman.
- Unggah gambar di **Admin > Images**, lakukan **Get the newest code**, lalu pastikan gambarnya masih ada.
- Di **Logs**, tidak ada pesan tentang `CLIENT_IP_HEADER`. Jika ada, pesan itu menyebutkan nama header yang benar.
  Tanpa header yang benar, semua pengunjung dihitung sebagai satu alamat saat membatasi percobaan login.

## 5. Kunci branch

blitz.cloud menambahkan `.github/workflows/blitz-cloud.yml` langsung ke `main`. Setelah itu terjadi:

1. Gabungkan `main` kembali ke `dev` sekali.
2. Di GitHub, **Settings > Rules > Rulesets**, buat satu aturan aktif untuk `main` dan `rc`:
   - Larang penghapusan branch dan force push.
   - Wajib lewat pull request, dengan 0 persetujuan dan hanya **Merge** sebagai cara penggabungan.
   - Wajib lolos `checks`, `database-and-browser`, `image`, dan `branch-order`. Yang terakhir dilewati pada PR ke `rc`,
     dan itu dihitung lolos.
   - Matikan **Require branches to be up to date before merging**. Jika menyala, merge commit di `rc` dan `main` akan
     menahan PR berikutnya.

Jika dilakukan lebih awal, blitz.cloud tidak bisa menambahkan berkas itu.

## Email (opsional)

Tanpa email, admin menyalin tautan undangan dan reset lalu mengirimnya sendiri. Untuk mengirim otomatis, isi `SMTP_HOST`,
`SMTP_PORT` (587 atau 465), `SMTP_USER`, `SMTP_PASSWORD`, dan `SMTP_FROM` dari penyedia email Anda.

testmail.app hanya menerima email, jadi dipakai untuk menguji bahwa email benar-benar sampai:

- **Lokal:** isi `SMTP_*`, `TESTMAIL_API_KEY`, dan `TESTMAIL_NAMESPACE` di `.env`, lalu jalankan `npm run test:mail`.
- **GitHub:** simpan nama yang sama sebagai secret, lalu jalankan workflow **Test email** secara manual.

## Melihat isi database

Buka kartu database, pilih **Browse data**, lalu tulis query di **Run a query**. Jalankan satu per satu. Daftar tabel di
sana tidak menampilkan view, tetapi view tetap bisa dibaca lewat query. View tidak memuat hash password atau token.

Waktu memakai UTC, yaitu 7 jam di belakang WIB.

### Pemeriksaan cepat

Jumlah pasti setiap data. Kolom **Rows** di daftar tabel hanya perkiraan MariaDB.

```sql
SELECT
  (SELECT COUNT(*) FROM users WHERE deleted_at IS NULL) AS users,
  (SELECT COUNT(*) FROM saved_prompts WHERE deleted_at IS NULL) AS prompts,
  (SELECT COUNT(*) FROM characters WHERE deleted_at IS NULL) AS characters,
  (SELECT COUNT(*) FROM blocks) AS parts,
  (SELECT COUNT(*) FROM content_groups) AS part_groups,
  (SELECT COUNT(*) FROM images WHERE deleted_at IS NULL) AS images
```

Semua view audit. Hasilnya harus enam baris.

```sql
SELECT table_name FROM information_schema.views WHERE table_schema = DATABASE()
```

Migrasi yang sudah diterapkan. Jumlahnya sama dengan jumlah berkas `.sql` di folder `drizzle`.

```sql
SELECT id, FROM_UNIXTIME(created_at / 1000) AS made_at FROM __drizzle_migrations ORDER BY id
```

### User dan akses

Semua user dengan status dan jumlah datanya.

```sql
SELECT * FROM audit_users ORDER BY created_at DESC
```

Siapa saja yang menjadi admin.

```sql
SELECT name, email, status, last_sign_in_at FROM audit_users WHERE role = 'admin'
```

Undangan yang belum diterima. `open_link_until` kosong berarti tautannya sudah kedaluwarsa dan perlu dibuat ulang.

```sql
SELECT name, email, created_at, open_link_until FROM audit_users WHERE status = 'invited'
```

User aktif yang tidak login selama 30 hari.

```sql
SELECT name, email, last_sign_in_at FROM audit_users
WHERE status = 'active' AND last_sign_in_at < UTC_TIMESTAMP() - INTERVAL 30 DAY
ORDER BY last_sign_in_at
```

Sesi login yang masih terbuka.

```sql
SELECT user_name, user_email, signed_in_at, expires_at FROM audit_sessions WHERE is_open = 1 ORDER BY signed_in_at DESC
```

Percobaan login yang sedang dibatasi. Email dan alamat hanya tersimpan sebagai hash, jadi yang terlihat hanya jumlahnya.

```sql
SELECT attempts, window_started_at, updated_at FROM login_attempts
WHERE window_started_at > UTC_TIMESTAMP() - INTERVAL 15 MINUTE AND attempts > 10
ORDER BY attempts DESC
```

### Prompt tersimpan

Prompt terbaru beserta pilihannya.

```sql
SELECT id, user_name, title, mode, character_name, shot, outfit, background, updated_at
FROM audit_saved_prompts WHERE deleted_at IS NULL
ORDER BY updated_at DESC LIMIT 50
```

Teks lengkap satu prompt. Ganti `1` dengan `id` dari hasil di atas.

```sql
SELECT title, positive_prompt, negative_prompt FROM audit_saved_prompts WHERE id = 1
```

Mencari kata di dalam prompt.

```sql
SELECT id, user_name, title, positive_prompt FROM audit_saved_prompts
WHERE deleted_at IS NULL AND positive_prompt LIKE '%steampunk%'
```

Jumlah prompt per user.

```sql
SELECT user_name, user_email, COUNT(*) AS prompts, SUM(mode = 'custom') AS custom, MAX(updated_at) AS last_saved
FROM audit_saved_prompts WHERE deleted_at IS NULL
GROUP BY user_name, user_email ORDER BY prompts DESC
```

Prompt yang memakai bagian yang sudah diarsipkan.

```sql
SELECT id, user_name, title, shot, pose, gesture, expression, outfit, background
FROM audit_saved_prompts WHERE deleted_at IS NULL AND has_archived_part = 1
```

Prompt yang dihapus user. Datanya masih ada dan bisa dipulihkan.

```sql
SELECT id, user_name, title, deleted_at FROM audit_saved_prompts WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC
```

### Karakter

Semua karakter dengan tag Danbooru-nya.

```sql
SELECT user_name, name, tag, gender, hair, eyes FROM audit_characters WHERE deleted_at IS NULL ORDER BY user_name, name
```

### Konten dan gambar

Bagian yang pernah diubah lewat panel admin.

```sql
SELECT kind, code, group_title, title, is_archived, updated_at FROM audit_content WHERE was_edited = 1 ORDER BY updated_at DESC
```

Bagian yang paling banyak dipakai.

```sql
SELECT kind, group_title, title, used_by_prompts FROM audit_content WHERE used_by_prompts > 0 ORDER BY used_by_prompts DESC LIMIT 30
```

Bagian yang diarsipkan.

```sql
SELECT kind, code, group_title, title, used_by_prompts, deleted_at FROM audit_content WHERE is_archived = 1
```

Background yang belum punya gambar. Awalnya hanya Arcade.

```sql
SELECT group_title, title FROM audit_content WHERE kind = 'background' AND images = 0
```

Jumlah gambar yang sudah dan belum dipasangkan.

```sql
SELECT source, SUM(background IS NOT NULL) AS assigned, SUM(background IS NULL) AS unassigned
FROM audit_images WHERE deleted_at IS NULL GROUP BY source
```

Gambar yang diunggah admin. Berkasnya bernama `path` ditambah `.webp` di folder `/data/uploads`.

```sql
SELECT path, background, is_primary, created_at FROM audit_images
WHERE source = 'upload' AND deleted_at IS NULL ORDER BY created_at DESC
```

### Darurat: query yang mengubah data

Pakai hanya jika panel Admin tidak bisa membantu. Unduh dulu salinan database lewat **Download a copy**, dan periksa lagi
bagian `WHERE` sebelum menekan **Run**.

Satu-satunya admin lupa password dan email tidak aktif. Ganti alamatnya dengan isi `BOOTSTRAP_ADMIN_EMAIL`, jalankan, lalu
tekan **Restart now** di aplikasi. Tautan untuk membuat password baru muncul di **Logs**. Prompt dan karakter tetap ada.

```sql
UPDATE users SET password_hash = NULL WHERE email = 'email-admin@example.com'
```

Memutus semua sesi, misalnya jika ada yang dicurigai. Semua orang harus login lagi.

```sql
DELETE FROM sessions
```

Mencabut semua batas percobaan login.

```sql
DELETE FROM login_attempts
```

Memulihkan prompt yang dihapus user. Ganti `1` dengan `id` prompt itu.

```sql
UPDATE saved_prompts SET deleted_at = NULL WHERE id = 1
```

### Memeriksa salinan di komputer sendiri

Berguna untuk pemeriksaan yang lebih besar tanpa menyentuh database asli.

1. Di kartu database, pilih **Download a copy**. Berkasnya bernama seperti `app.sql.gz`.
2. Buka salinan itu di Docker:

   ```sh
   docker run -d --name promptbuilder-audit -p 127.0.0.1:3308:3306 -e MARIADB_ROOT_PASSWORD=audit -e MARIADB_DATABASE=audit mariadb:11.4
   docker cp app.sql.gz promptbuilder-audit:/tmp/app.sql.gz
   docker exec promptbuilder-audit sh -c "gunzip -c /tmp/app.sql.gz | mariadb -uroot -paudit audit"
   docker exec -it promptbuilder-audit mariadb -uroot -paudit audit -e "SELECT * FROM audit_users"
   ```

   Tunggu beberapa detik setelah perintah pertama. Aplikasi database apa pun juga bisa tersambung ke `127.0.0.1:3308`.
3. Hapus setelah selesai, karena salinan itu berisi data semua user: `docker rm -f promptbuilder-audit`, lalu hapus berkasnya.

View dijelaskan di [database.md](database.md).

## Batas paket gratis

- Aplikasi tidur setelah 30 menit tanpa pengunjung, dan dijeda setelah 7 hari. Kunjungan pertama menunggu sekitar 10 detik.
- Database dicadangkan tiap malam selama 7 malam. **Gambar unggahan tidak dicadangkan**, jadi simpan berkas aslinya.

## Jika ada masalah

| Gejala | Penyebab yang paling mungkin |
|---|---|
| Log: `Invalid configuration` | Environment yang disebut di pesan itu kosong atau salah |
| Log: `The database did not answer within a minute` | Database belum disambungkan ke aplikasi |
| Login selalu gagal dengan "You don't have access to this." | `APP_URL` tidak sama dengan alamat di browser |
| Gambar unggahan hilang setelah deploy | `/data/uploads` belum disimpan di **Settings > Files** |
| Log: `The audit views could not be created` | Akun database tidak boleh membuat view; aplikasi tetap berjalan |
