# VeloFTP

FileZilla benzeri, SFTP odaklı bir masaüstü dosya istemcisi. Electron.js ile yazılmıştır.

## Özellikler

- SFTP bağlantısı (şifre veya SSH özel anahtarı, anahtar parolası destekli)
- Çift panelli arayüz: solda yerel dosyalar, sağda uzak sunucu
- Dosya ve klasör yükleme / indirme (klasörler özyinelemeli aktarılır)
- Aktarım ilerleme çubukları
- Uzak ve yerel tarafta klasör oluşturma, yeniden adlandırma, silme
- Çoklu seçim (Ctrl / Cmd ile)
- Bağlantı profilleri (şifre kaydedilmez)
- Günlük (log) paneli
- Sürükle-bırak: yerel paneldeki öğeleri uzak panele bırakarak yükleyin, tersi indirir
- Klavye: F5 yenile, Delete sil, F2 yeniden adlandır, Enter aç, Backspace üst klasör, Ctrl+A tümünü seç
- Sütun başlığına tıklayarak ada, boyuta veya tarihe göre sıralama; panel başındaki filtre kutusu
- "Gizli dosyalar" seçeneği ile nokta ile başlayan dosyaların gösterimi
- Aktarım kuyruğu: en fazla 3 eşzamanlı aktarım, bekleyen aktarımı iptal, hatalıyı yeniden deneme
- Dosya çakışmasında: üzerine yaz, yeniden adlandır veya atla seçeneği
- Kopan bağlantı için 3 kez otomatik yeniden bağlanma
- "Şifreyi hatırla": şifre işletim sisteminin şifreleme anahtarıyla şifrelenip profil dosyasında saklanır
- Sembolik linkli klasörler aktarılırken link hedefi takip edilir
- Yerleşik kod editörü (CodeMirror 6): dosyaya çift tıklayın veya 📝 ile yeni dosya oluşturun
  - Sözdizimi renklendirmesi (js, ts, json, html, css, md, py), satır numaraları
  - Ctrl+F arama, Ctrl+H değiştirme, Ctrl+Z / Ctrl+Y geri al ve yinele
  - Birden fazla sekme, Ctrl+Tab ile geçiş, Ctrl+W ile sekme kapatma
  - Ctrl+S ile kaydetme (yerel ve uzak dosyalar)
  - Kaydedilmemiş değişiklik varken sekme veya pencere kapatılırken onay
  - Dosya diskte/sunucuda dışarıdan değişirse uyarı ve yeniden yükleme seçeneği
  - En fazla 50 MB'lık metin dosyaları; ikili dosyalar açılmaz

## Gereksinimler

- Node.js 18 veya üzeri
- npm

## Kurulum ve Çalıştırma

```bash
cd VeloFTP
npm install
npm start
```

## Paketleme (kurulabilir dosya üretme)

```bash
npm run build
```

Çıktılar `dist/` klasörüne düşer. Windows için NSIS, macOS için DMG, Linux için AppImage üretilir.

## Kullanım

1. Üst çubukta sunucu, port, kullanıcı adı ve kimlik doğrulama yöntemini girin.
2. **Bağlan** düğmesine basın.
3. Sol panelden dosya seçip **→** ile sunucuya yükleyin, sağ panelden seçip **←** ile indirin.
4. Klasörlere çift tıklayarak gezinin. Üst yol kutusuna yol yazıp Enter ile de gidebilirsiniz.
5. Sıkça kullandığınız sunucuları **Profili Kaydet** ile kaydedin. Şifre profile yazılmaz; her bağlantıda tekrar girilir.

## Proje Yapısı

```
VeloFTP/
├── main.js            Electron ana süreç: SFTP ve yerel dosya işlemleri (IPC)
├── preload.js         Güvenli köprü (contextBridge) API'si
├── package.json
└── renderer/
    ├── index.html     Arayüz iskeleti
    ├── styles.css     Koyu tema
    ├── app.js         Arayüz mantığı
    └── vendor/cm.js   Derlenmiş CodeMirror paketi (vendor-src/ içinde kaynağı)
```

## Güvenlik Notları ve Yapılacaklar

- Güvenlik: `contextIsolation` açık, `nodeIntegration` kapalıdır. Renderer doğrudan Node API'lerine erişmez; yalnızca `preload.js` üzerinden tanımlı fonksiyonları çağırır.
- Sunucu anahtarı doğrulaması (TOFU): İlk bağlantıda sunucunun SHA-256 parmak izi gösterilir ve onayınız istenir. Onaylanan parmak izi `known_hosts.json` dosyasına kaydedilir. Sonraki bağlantılarda parmak izi kontrol edilir. Anahtar değişirse bağlantı engellenir, iki aşamalı uyarı verilir. Kayıt dosyası uygulamanın kullanıcı veri klasöründedir (Windows: `%APPDATA%\VeloFTP`, macOS: `~/Library/Application Support/VeloFTP`, Linux: `~/.config/VeloFTP`).
- Sunucu yeniden kurulduğu için anahtarı sıfırlamak isterseniz uygulamayı kapatıp `known_hosts.json` dosyasını silebilirsiniz; bir sonraki bağlantıda yeni parmak izi tekrar sorulur.
- Parmak izini sunucu yöneticinizden (`ssh-keygen -l -E sha256 -f /etc/ssh/ssh_host_ed25519_key.pub` komutuyla) bağımsız olarak doğrulamanız en güvenli yoldur.
- Şifreler diske yazılmaz. Profil dosyası yalnızca ad, sunucu, port, kullanıcı adı ve anahtar yolunu içerir.
- Bilinen sınırlar: çalışmakta olan aktarım iptal edilemez (yalnızca bekleyenler), şifre kaydetmek için işletim sisteminde çalışan bir anahtarlık gerekir (Linux'ta GNOME Keyring veya KWallet).

## Lisans

MIT
