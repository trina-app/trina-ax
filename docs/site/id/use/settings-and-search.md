---
title: Pengaturan dan pencarian
description: Menu akun, jendela Pengaturan, notifikasi, menghapus akun, dan pencarian ⌘K di chat, percakapan dan orang, pesan, proyek, file, skill, dan lainnya.
---

Semua hal tentang akun Anda sendiri hanya berjarak satu klik: foto Anda di bagian bawah bilah kiri.

## Menu akun

Klik foto Anda di bagian bawah bilah kiri. Di ponsel, buka tab **Saya**.

![Menu akun: nama, nama pengguna dan peran Anda, lalu Set your status, Settings dan Sign out](../../images/settings/account-menu.webp "Menu akun")

| Item | Fungsinya |
|---|---|
| **Atur status** | Status singkat dengan emoji, tampil di samping nama Anda |
| **Pengaturan** | Membuka jendela Pengaturan, di bagian profil Anda |
| **Keluar** | Mengakhiri sesi ini |

Pemakaian Anda ada di **Pengaturan › Penggunaan**, dan chat yang Anda hapus ada di **Riwayat terhapus**, di menu **⋯** di samping **Riwayat Trina** pada daftar
Trina Anda (di ponsel, di bagian bawah menu **☰** pada tab **Trina**).

### Berpindah tim

Di aplikasi desktop, klik logo tim Anda di bagian atas bilah kiri lalu pilih **Ganti
tim**: daftar tim Anda tampil, sama seperti menu **Tim** di aplikasi (⌘1–9). Di aplikasi ponsel, pilihan ini ada di tab **Saya**, di bawah
tim Anda. Di browser web, setiap tim punya alamatnya sendiri, jadi tidak ada yang perlu dipindah.

## Jendela Pengaturan

Pengaturan terbuka sebagai jendela di atas halaman yang sedang Anda buka. Tautan seperti `/settings/usage` membukanya langsung di bagian itu.
Semua yang ada di dalamnya hanya untuk Anda; hal yang berlaku untuk seluruh tim ada di Admin.

| Kelompok | Bagian |
|---|---|
| **Akun** | Profil, Keamanan & perangkat, Penggunaan, Memori, Diizinkan untuk Trina (dan Browser, lihat di bawah) |
| **Koneksi** | Konektor, Penyedia AI (jika tim mengizinkan anggota menambahkan akun mereka sendiri), Trina AX MCP, Situs lingkungan pengembangan (jika lingkungan pengembangan dinyalakan untuk Anda) |
| **Aplikasi** | Notifikasi, Aplikasi, Tentang |

[Tamu](guests.md) hanya melihat bagian miliknya sendiri, seperti Profil dan Notifikasi. Tamu yang memakai akunnya sendiri menghubungkan akun Claude atau ChatGPT-nya di **Penyedia AI**.

**Konektor** berisi koneksi Anda ke layanan lain: Google Drive, Gmail dan aplikasi Google lainnya, Slack, serta
layanan yang tercantum. Buka salah satunya untuk menghubungkan, melihat apa yang boleh dilakukan AI dengannya, atau memutuskannya; **Konektor** di atas namanya
(di ponsel **‹ Konektor**) kembali ke daftar. Tautan lama seperti `/connectors` juga membukanya. Lihat
[koneksi MCP](mcp.md).

:::steps
#### Temukan bagiannya
Pilih bagian di sebelah kiri, atau ketik di **Cari pengaturan**.

#### Ubah yang Anda perlukan
Profil, bahasa (English, 한국어, Bahasa Indonesia, 日本語, Español, atau 简体中文), tema (terang, gelap, atau mengikuti sistem, di Profil), mesin bawaan Anda, notifikasi, dan lainnya.

#### Tutup
Tekan **Esc** atau pilih **✕**. Anda kembali ke tempat semula.
:::

![Jendela Pengaturan: bagian-bagian di kiri, bagian Profile di kanan dengan foto, nama, jabatan, email, nama pengguna, peran, Delete account dan bahasa](../../images/settings/settings.webp "Jendela Pengaturan")

**Diizinkan untuk Trina** mencantumkan hal yang Anda pilih **Selalu izinkan** pada kartu konfirmasi, serta folder percakapan tempat Anda
mengizinkan file baru. Hapus salah satunya, dan Anda akan ditanya lagi lain kali.

**Browser** (di aplikasi desktop, dan di web selama **Izinkan semua situs web** menyala) berisi **Izinkan semua situs web**. Jika menyala, AI membuka situs web publik tanpa bertanya saat Anda memintanya, di chat Anda dan di percakapan. Tugas terjadwal tetap bertanya. Alamat dengan rangkaian karakter panjang yang sulit dibaca atau query yang panjang tetap ditanyakan, tetapi itu hanya menangkap token yang jelas terlihat: instruksi tersembunyi di dokumen, halaman, atau pesan percakapan bisa membuat AI mengirim apa pun yang bisa dibacanya ke situs mana pun. Anda juga bisa menyalakannya dari kartu alamat ("Izinkan semua situs web (matikan di Pengaturan)"). Di aplikasi desktop, sakelar yang sama juga berlaku untuk browser bawaan aplikasi, yang bertanya sekali lagi di jendelanya sendiri. Bagian ini ada selama tim Anda mengizinkannya.

Di ponsel, Pengaturan memenuhi layar. Daftar bagian tampil lebih dulu, dan **←** kembali ke daftar itu.

![Tab Me di ponsel: nama Anda, Activity, status Anda, lalu bagian-bagian Pengaturan](../../images/settings/me-phone.webp "Tab Saya di ponsel")

![Pengaturan di ponsel: bagian Profile layar penuh, dengan panah kembali dan tombol tutup](../../images/settings/settings-phone.webp "Pengaturan di ponsel")

## Notifikasi

**Pengaturan › Notifikasi** memilih apa yang sampai kepada Anda: pesan di percakapan (percakapan langsung dan grup serta
mention, setiap pesan baru, atau tidak ada), balasan di utas Anda, jam **Jangan ganggu**, tugas terjadwal,
koneksi, skill tim, dan **Obrolan yang dibagikan ke saya**. Di bawah **Ponsel**, **Notifikasi ponsel hanya saat saya tidak di depan Trina** membuat
ponsel Anda tetap tenang selama Anda memakai Trina di komputer. **Perangkat ini** berisi suara dan, di browser, **Notifikasi
browser**.

Untuk owner dan admin, **Ponsel › Notifikasi ponsel** memilih ke mana notifikasi ponsel seluruh tim dikirim:
**Push Trina AX (bawaan)**, **Mati**, atau **Kustom**, yaitu alamat layanan push Anda sendiri untuk build aplikasi ponsel
milik Anda sendiri. Notifikasi di ponsel tidak pernah berisi isi file atau percakapan.

![Pengaturan › Notifikasi untuk owner: bagian Phone dengan Phone notifications only when I'm away dan Phone notifications diatur ke Trina AX push (default), lalu This device](../../images/settings/notifications.webp "Notifikasi")

### Notifikasi satu percakapan

Setiap percakapan bisa punya levelnya sendiri, seperti membisukan satu obrolan grup di ponsel Anda:

1. Buka percakapan di **Obrolan**.
2. Tekan lonceng di kanan atas, di samping **✦** dan **⋯**. Di ponsel, tekan **⋯** di bagian atas lalu pilih
   **Pengaturan notifikasi**.
3. Di bawah **Notifikasi percakapan ini**, pilih salah satu: **Bawaan (ikut pengaturan)** (menampilkan apa artinya
   untuk percakapan ini sekarang), **Semua pesan**, **Hanya sebutan**, atau **Mati**.

Tanda centang langsung pindah ke pilihan Anda, dan pada **Mati** loncengnya dicoret.

![Lonceng percakapan ditekan: Notify me about, dengan Default (from settings) · Mentions only dicentang, All messages, Mentions only dan Off](../../images/settings/room-notify.webp "Notifikasi satu percakapan")

Kanal memakai **Hanya sebutan** kecuali Anda mengubahnya; percakapan langsung dan grup memakai **Semua pesan**. Pada
**Hanya sebutan**, pesan baru membuat nama percakapan tebal tetapi tidak menambah angka, di daftar, di **Obrolan**,
maupun di ikon aplikasi; pesan yang menyebut Anda tampil sebagai **@** dan dihitung. Pada **Mati**, angkanya abu-abu dan
tidak dihitung di mana pun.

## Verifikasi dua langkah

Owner dan admin mengonfirmasi bahwa itu mereka sebelum mengubah pengaturan tim, supaya kata sandi yang dicuri saja tidak
cukup untuk mengubah siapa yang bisa mengakses apa. Anggota tidak pernah diminta, dan masuk juga tidak pernah meminta:
tidak saat mendaftar, tidak saat penyiapan pertama, tidak saat menghubungkan AI pertama tim. Di tim yang dihosting Trina,
fitur ini selalu aktif. Di server yang dijalankan sendiri oleh perusahaan Anda, orang yang menjalankannya yang
memutuskan ([`MYCEL_ADMIN_STEP_UP`](../../reference/environment.md)).

### Kapan Anda diminta

- **Saat membuka Admin.** Pertama kali di sebuah perangkat, kartu **Konfirmasi bahwa ini Anda sebelum mengubah
  pengaturan tim** muncul menggantikan halaman. Setelah Anda konfirmasi, halaman terbuka.
- **Saat pengaturan tim diubah dari tempat lain**, misalnya menambahkan program untuk semua orang, atau mengubah kata
  sandi Anda sendiri (hanya owner dan admin). Kartu yang sama muncul lebih dulu, lalu Anda coba lagi.
- **Sekali per perangkat selama 30 hari.** Setelah satu pemeriksaan, browser atau aplikasi itu tidak bertanya lagi
  selama 30 hari. Di komputer yang juga dipakai orang lain, centang **Ini komputer bersama (tanyakan lagi lain kali)**.

### Cara mengonfirmasi

| Cara | Yang Anda lakukan |
|---|---|
| **Gunakan kunci sandi** | Sentuh sensor sidik jari, lihat ke kamera, atau masukkan kunci layar (Touch ID, Face ID, Windows Hello), atau gunakan ponsel di dekat Anda atau kunci keamanan. Pertama kali, kunci sandi dibuat dalam ketukan yang sama (kata sandi Anda sekali jika ini cara pertama Anda). |
| **Kirimi saya kode lewat pesan teks** | Di tim yang dihosting Trina, saat kartu menawarkannya. Pilih negara Anda, ketik nomor seperti saat menelepon di dalam negeri, lalu masukkan kode 6 digit yang dikirim Google. |
| **Gunakan aplikasi autentikator** | Di **Cara lain**. Pindai kode QR dengan Google Authenticator atau Microsoft Authenticator, lalu ketik kode 6 digit yang ditampilkannya. |
| **Konfirmasi dengan Google** | Di **Cara lain**, di browser web. Dihitung jika akun Google Anda memakai Verifikasi 2 Langkah milik Google. |
| **Gunakan kode pemulihan** | Sepuluh kode ditampilkan sekali, tepat setelah cara pertama Anda: salin, unduh, atau cetak. Setiap kode berlaku sekali. |

Kunci sandi terikat pada perangkat atau pengelola kata sandi yang membuatnya, dan pada alamat tim ini. Jika perangkat atau
aplikasi yang Anda pakai tidak bisa membuatnya, kartu dimulai dari cara berikutnya. Setelah beberapa kode salah, kode
harus menunggu beberapa menit; kode pemulihan dan cara lain tetap berfungsi, begitu juga bagian lain aplikasi.

### Mengelola cara Anda

**Pengaturan › Keamanan & perangkat › Verifikasi dua langkah** (owner dan admin) mencantumkan cara yang Anda punya:

- **Kunci sandi**: masing-masing dengan nama dan kapan terakhir dipakai, dengan **Hapus**. **Tambah** membuat satu lagi.
- **Pesan teks**: nomor Anda sebagai "•••• 1234", dengan **Ganti nomor** dan **Hapus**.
- **Aplikasi autentikator**: **Tambah** atau **Hapus**.
- **Verifikasi 2 Langkah Google**: dihitung dengan sendirinya saat Anda masuk dengan Google dan Google meminta langkah
  keduanya sendiri.
- **Kode pemulihan**: berapa yang tersisa, dan **Buat kode baru** (kode lama tidak berlaku lagi).
- **Perangkat tepercaya**: perangkat yang sekarang tidak bertanya, dan **Lupakan semua**.

Simpan lebih dari satu cara, supaya ponsel yang hilang tidak pernah mengunci Anda dari Admin. Menambah cara meminta Anda
mengonfirmasi lagi jika pemeriksaan terakhir lebih dari 10 menit yang lalu. Menghapus sebuah cara mengakhiri perangkat
yang dipercaya lewat cara itu: lain kali perangkat itu bertanya lagi. Jika kunci sandi atau nomor Anda adalah satu-satunya
cara Anda, tambahkan cara lain sebelum menghapusnya.

### Jika semua cara Anda hilang

Anda tetap bisa masuk dan memakai semuanya kecuali Admin.

- **Admin:** minta bantuan owner tim. Di **Admin › Anggota & undangan**, owner membuka menu baris Anda, memilih **Atur
  ulang verifikasi dua langkah**, lalu memasukkan kata sandinya. Cara, kode pemulihan, dan perangkat tepercaya Anda
  dihapus dan Anda dikeluarkan dari semua perangkat; saat berikutnya membuka Admin, Anda menyiapkan cara baru.
- **Owner:** di tim yang dihosting Trina, hubungi dukungan hosting; mereka memeriksa bahwa itu Anda sebelum mengatur ulang
  apa pun. Di server yang dijalankan perusahaan Anda, minta kepada orang yang menjalankannya.

## Menghapus akun Anda

**Pengaturan › Profil › Hapus akun** menghapus akun Anda di tim ini 7 hari setelah Anda memintanya, dengan kata sandi Anda. Halaman
itu menyebutkan tanggalnya, apa yang dihapus, apa yang dipindahkan ke arsip owner tim, dan apa yang tetap ada di tim. Sampai saat itu Anda
tetap bisa memakai akun dan menekan **Pertahankan akun saya**. Owner tim dan para admin diberi tahu; mereka bisa menghapusnya
lebih cepat tetapi tidak bisa menghentikannya. Akun owner sendiri tidak bisa dihapus di sini: serahkan tim ke orang lain lebih dulu.

![Pengaturan › Profil › Hapus akun: tanggal akun akan dihapus, apa yang dihapus, apa yang dipindahkan ke arsip, apa yang tetap ada di tim, dan tombol Delete my account](../../images/settings/delete-account.webp "Hapus akun")

## Mencari dengan ⌘K

Tekan **⌘K** (Ctrl+K di Windows), atau pilih **Cari** di bawah **Tanya Trina**.

![Jendela pencarian: kotak pencarian, tab jenis dari All sampai Apps, dan aksi cepat](../../images/search/palette.webp "Cari")

- **Tab** mempersempit pencarian: Semua, Obrolan, Riwayat, Proyek, File, Skill, Terjadwal, dan Aplikasi.
- **Jika belum mengetik apa pun**, jendela ini menampilkan hal yang memerlukan perhatian Anda, chat dan proyek terbaru Anda, serta aksi cepat seperti **Tanya Trina**.
- **Percakapan dan orang** berdasarkan nama tampil paling atas di tab Semua: ketik sebagian nama, atau konsonan awal nama Korea ("ㄱㅈ" menemukan "견적"). Percakapan langsung terbuka. Orang membuka chat 1:1 Anda dengannya; jika belum ada, daftar chat baru terbuka dengan orang itu sudah tercentang, dan chat baru dimulai saat Anda menekan tombolnya.
- **Pesan** di percakapan Anda (saluran, pesan langsung, dan obrolan grup) ditemukan di tab Semua, setelah chat Anda: siapa yang menulisnya, di mana, kapan, dan kata-kata di sekitar yang Anda ketik. Hanya yang akan Anda lihat jika membuka percakapan itu sekarang yang ditemukan. Pilih salah satu untuk membuka percakapan di pesan itu (balasan membuka utasnya); **Ke pesan terbaru** membawa Anda kembali ke pesan terbaru. Sebagian kata juga bisa: "견적" menemukan "견적서를".
- **File yang dikirim di percakapan** ditemukan berdasarkan nama di tab Semua dan File, setelah file tim Anda: file itu, siapa yang mengirimnya, di mana, dan kapan. Hanya file dari pesan yang bisa Anda lihat yang ditemukan. Pilih salah satu untuk membuka percakapan di pesan tempat file itu dikirim.
- **Setiap kata dihitung**, dalam urutan apa pun: "견적서 보내" menemukan "견적서를 보내드렸어요" di pesan, chat, dan nama file.
- **Tombol:** ↑ dan ↓ untuk berpindah, Enter untuk membuka, ← dan → untuk mengganti tab, Esc untuk menutup.
- **Chip** di bawah kotak mempersempit pesan dan file yang ditemukan: **Percakapan ini** (saat Anda membuka pencarian di percakapan), **Dikirim oleh saya**, dan **Menyebut saya**. Mengetik `from:me` atau `mentions:me` sama saja.
- Setelah Anda mengetik, baris terakhir adalah **Tanya Trina: “…”** (baris pertama di ponsel). Pilih, atau tekan **⌘Enter** (Ctrl+Enter) dari baris mana pun, dan obrolan baru milik Anda sendiri dimulai dengan yang Anda ketik. Trina mencari di obrolan sebelumnya, percakapan, dan file Anda lalu menjawab dengan tautan. Enter tetap membuka hasil teratas.

| Tombol | Fungsinya |
| --- | --- |
| **⌘K** (Ctrl+K) | Membuka pencarian dari mana saja. |
| **⌘Enter** (Ctrl+Enter) setelah mengetik | Tanya Trina dengan teks itu, di obrolan baru milik Anda sendiri. |
| **⌘F** (Ctrl+F) di saluran, pesan langsung, obrolan grup, atau utas | Membuka pencarian dengan **Percakapan ini** aktif. Menu **⋯** percakapan juga punya **Cari di percakapan ini**. |
| **⌘F** (Ctrl+F) di obrolan AI, penampil file, atau saat file atau artefak terbuka di samping | Mencari di halaman, seperti sebelumnya. |
| **⌘F** (Ctrl+F) di tempat lain | Sama dengan ⌘K. |
| **⌘F** lagi saat pencarian terbuka | Kembali ke kotak pencarian, dengan teksnya terpilih. Untuk mencari di halaman, gunakan **Edit › Cari…** di aplikasi desktop. |

![Pencarian menemukan sebuah kata di pesan percakapan: siapa yang menulisnya, di percakapan mana, dan kapan](../../images/search/messages.webp "Pencarian juga menemukan pesan")

## Trina menemukan obrolan Anda sebelumnya

Tanyakan kepada Trina tentang obrolan sebelumnya (“logo mana yang kita pilih minggu lalu?”) dan Trina mencari di obrolan Anda sendiri dan obrolan bersama yang bisa Anda buka sekarang. Jawabannya berisi judul dan tanggal setiap obrolan, baris yang cocok, dan tautan yang membuka obrolan di pesan itu. Trina tidak pernah mencari obrolan pribadi orang lain, termasuk milik admin. Di obrolan bersama, obrolan yang tidak bisa dibuka sebagian orang di sana hanya ditampilkan setelah Anda mengizinkannya di kartu.
