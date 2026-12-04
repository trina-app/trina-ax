# Chrome Web Store listing (id)

Detailed description for the developer console (translated from [listing-en.md](listing-en.md), written for extension 0.12.x). Button names follow the extension's own strings. The short description comes from the manifest's `_locales`.

## Detailed description (plain text, paste as is)

Pakai dari Claude Code, Codex, atau Claude. Tanpa akun.

Biarkan AI yang sudah Anda pakai bekerja di Chrome Anda sendiri: halaman yang sudah Anda masuki, tab Anda, sesi asli Anda. Minta AI membuka situs, membaca halaman, mengisi formulir, membandingkan harga, atau mengumpulkan tabel. Tidak ada yang dikirim ke Trina. Jika perusahaan Anda memakai Trina AX, Anda juga bisa menautkan tim (lihat "Dengan tim Trina AX" di bawah).

Cara mulai dengan Claude Code, Codex, atau Claude (Mac, Windows, Linux)
1. Tambahkan ekstensi ke Chrome, lalu klik ikonnya.
2. Tekan "Unduh penginstal" dan buka berkas yang Anda terima: di Mac aplikasi Trina AX Setup, di Windows program penginstalnya, di Linux paketnya di aplikasi perangkat lunak Anda. Di Mac dan Windows tidak perlu terminal dan tidak perlu kata sandi admin. Trina AX ditambahkan ke Claude Code, Codex, dan aplikasi Claude, mana pun yang Anda punya; halaman yang terbuka memberi tahu saat selesai.
3. Tutup aplikasi AI Anda sepenuhnya dan buka lagi.
4. Minta AI Anda: "Buka example.com di Chrome saya dan ringkas isinya."
5. Memakai beberapa profil Chrome (kerja, pribadi)? Profil yang sudah punya ekstensi tersambung sendiri dalam waktu kurang dari semenit, dan profil yang Anda beri ekstensi belakangan juga begitu, tanpa unduhan lagi. "Hubungkan semua profil" membuka halaman toko di profil yang belum punya ekstensi.

Untuk developer, hal yang sama dari terminal (Mac, Linux): curl -fsSL https://trina.app/chrome/0.12.5/install.sh | sh

Saat AI pertama kali butuh sebuah situs, jendela kecil akan bertanya: izinkan sekali, selalu izinkan, atau jangan izinkan. Setiap tugas berjalan di jendelanya sendiri di latar belakang, dalam grup tab yang diberi nama sesuai tugasnya. Jendela dan tab Anda yang lain tidak disentuh. Anda bisa menghentikan tugas apa pun dari ikon ekstensi.

Dengan tim Trina AX
Trina AX adalah ruang kerja AI untuk tim. Buka tim Anda di sebuah tab, klik ekstensi, lalu tekan Hubungkan. Setelah itu chat tim Anda bisa bekerja di browser Anda, dan panel samping (klik ikon atau tekan Alt+Shift+T di Mac, Ctrl+Shift+Y di Windows dan Linux) memungkinkan Anda bertanya tentang halaman yang sedang dibuka, melampirkan tangkapan layar atau berkas, dan memilih AI mana yang menjawab. Persetujuan situs dan log audit tetap ada di tim Anda.

Seberapa baik hasilnya
Dalam uji 40 tugas kami di situs web sungguhan, dengan AI yang sama untuk semua alat, ekstensi ini menyelesaikan 30 dari 40, sama banyaknya dengan alat terbaik yang kami bandingkan, dan paling cepat saat semuanya berhasil (median 42,9 detik berbanding 58,7 detik). Metode dan grafik: https://github.com/trina-app/trina-ax/tree/main/chrome-extension

Keamanan bawaan
• Anda yang memutuskan. Selama AI bekerja, Chrome menampilkan bilah "started debugging this browser"; menutupnya menghentikan semuanya.
• Seperti Claude, AI hanya mengetik kata sandi, kode, atau kunci jika Anda memberikannya, di tempat yang Anda minta. Yang Anda berikan tampil sebagai [hidden key] di jawaban dan log.
• Situs perbankan, pembayaran, dan kripto selalu memerlukan izin eksplisit Anda untuk situs itu. Alamat di komputer Anda sendiri memerlukan izin per port.
• Ekstensi tidak pernah membaca cookie atau penyimpanan situs Anda.
• Dengan Claude Code, Codex, atau Claude, teks halaman dan tangkapan layar yang diminta AI hanya dikirim ke aplikasi itu di komputer Anda, lalu dari sana ke penyedia AI pilihan Anda. Tidak ada yang dikirim ke Trina.

Gratis dipasang. Claude Code, Codex, dan Claude memerlukan akun masing-masing.
