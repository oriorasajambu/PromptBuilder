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
2. Di GitHub, **Settings > Rules**, lindungi `rc` dan `main`: wajib lewat pull request dan wajib lolos pemeriksaan
   `checks`, `database-and-browser`, dan `image`. Untuk `main`, tambahkan `branch-order`.
3. Izinkan hanya **merge commit**.

Jika dilakukan lebih awal, blitz.cloud tidak bisa menambahkan berkas itu.

## Email (opsional)

Tanpa email, admin menyalin tautan undangan dan reset lalu mengirimnya sendiri. Untuk mengirim otomatis, isi `SMTP_HOST`,
`SMTP_PORT` (587 atau 465), `SMTP_USER`, `SMTP_PASSWORD`, dan `SMTP_FROM` dari penyedia email Anda.

testmail.app hanya menerima email, jadi dipakai untuk menguji bahwa email benar-benar sampai:

- **Lokal:** isi `SMTP_*`, `TESTMAIL_API_KEY`, dan `TESTMAIL_NAMESPACE` di `.env`, lalu jalankan `npm run test:mail`.
- **GitHub:** simpan nama yang sama sebagai secret, lalu jalankan workflow **Test email** secara manual.

## Melihat isi database

Dokumentasi blitz.cloud tidak menyebut penampil tabel untuk MariaDB, dan MariaDB di sana tidak bisa diakses dari komputer
Anda. Jika menu database ternyata menampilkan tabel, buka view yang namanya diawali `audit_`. Jika tidak, periksa salinannya:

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
