# nomi

Kendi sunucunuzda çalışan, telefon odaklı, çok kullanıcılı harcama takip uygulaması (PWA). Tek bir Docker Compose servisi: API ve web arayüzü aynı porttan sunulur. Veritabanı (SQLite) şifrelidir. HTTPS'i sizin Cloudflare Tunnel'ınız sağlar; pakette ters vekil (reverse proxy) yoktur.

Mimari ayrıntılar için `docs/architecture.md` dosyasına bakın.

## Kurulum (hedef makine)

Gereksinim: Docker Engine ve Docker Compose v2. Kaynak kodu veya `git` gerekmez.

1. Bir klasör açın: `mkdir ~/nomi && cd ~/nomi`
2. GitHub'daki **Releases** sayfasından şu dosyaları bu klasöre indirin:
   - `docker-compose.yml`
   - `env.example`
   - İşlemcinize uyan imaj (`uname -m` ile bakın): `x86_64` için `nomi-image-<sürüm>-linux-amd64.tar.gz`, `aarch64` (ARM) için `nomi-image-<sürüm>-linux-arm64.tar.gz`. Yalnızca birini indirin.
   - (isteğe bağlı) `SHA256SUMS`; kontrol için: `sha256sum -c --ignore-missing SHA256SUMS`

   `env.example` adı bilerek noktasızdır: GitHub, noktayla başlayan dosya adlarını değiştirir.
3. İmajı yükleyin (internetten çekmez, yalnızca bu arşivi kullanır):
   `gunzip -c nomi-image-*.tar.gz | docker load`
4. Ayar dosyasını oluşturun: `cp env.example .env`, sonra `.env` dosyasını düzenleyin:
   - `PUBLIC_ORIGIN`: genellikle **gerekmez**, yorum satırı kalabilir. nomi hangi adresle açılırsa açılsın (localhost, yerel ağ IP'si, Tailscale IP'si, tünel alan adı) doğru kullanıcı adı ve parola ile giriş yapılır. Yalnızca bir vekil sunucu `Host` başlığını değiştiriyorsa ve giriş "adres reddedildi" diyorsa, kullanıcıların açtığı adresi (örn. `https://nomi.alanadiniz.com`, sonunda `/` olmasın) buraya yazın.
   - `NOMI_PORT`: bu makinedeki port (varsayılan 3000).
   - `NOMI_BIND`: varsayılan `127.0.0.1` (yalnızca bu makine). Tünel başka bir makinedeyse `0.0.0.0` yapın.
   - `NOMI_TRUSTED_PROXY_HOPS`: önünüzdeki vekil sayısı (0-5). Port `127.0.0.1`'e bağlıyken trafik cloudflared üzerinden geldiği için varsayılan `1`'dir. Port doğrudan internete açıksa (vekil yok) **mutlaka `0`** olmalıdır; aksi halde istemciler IP'lerini taklit edip giriş hız sınırını atlatabilir.
5. Başlatın: `docker compose up -d`. Kontrol: `docker compose ps` (durum `healthy` olmalı) veya `curl http://127.0.0.1:3000/api/health`.
   İlk açılışta şifreleme anahtarı ve diğer gizli anahtarlar otomatik üretilir.
6. **Hemen şifreleme anahtarını yedekleyin** (aşağıya bakın).
7. İlk kullanıcıyı oluşturun (kayıt ekranı yoktur): `docker compose exec app nomi user create <kullanıcıadı>`
   Parola terminalde (TTY) sorulur, en az 12 karakter; komutu bir betikten çalıştırıyorsanız parolayı standart girdiden verin (`docker compose exec -T app nomi user create <kullanıcıadı> < parola.txt`). Diğer komutlar: `nomi user list`, `nomi user reset-password|disable|enable <kullanıcıadı>`.
8. Uygulamayı tarayıcıdan açın: `http://localhost:3000`, yerel ağdan `http://<makine-ip>:3000` (bunun için `NOMI_BIND=0.0.0.0` gerekir) veya Cloudflare Tunnel alan adınızdan (aşağıya bakın).

Veri, gizli anahtarlar ve yedekler üç ayrı Docker volume'unda durur (`nomi_data`, `nomi_secrets`, `nomi_backups`). Volume'lar imajdaki root olmayan kullanıcıya ait oluşturulduğu için `chown` gerekmez. Konteyner salt okunur kök dosya sistemiyle, tüm Linux yetenekleri kaldırılmış ve `no-new-privileges` ile çalışır.

## Şifreleme anahtarını yedekleme (çok önemli)

Veritabanı `db_key` dosyasıyla şifrelidir. **Bu anahtarı kaybederseniz bütün veriyi kaybedersiniz**; şifreli yedekler de anahtarsız açılmaz. Anahtar yedeklerin yanında saklanmamalıdır.

```
docker compose exec -T app cat /secrets/db_key > db_key.yedek
chmod 600 db_key.yedek
```

`db_key.yedek` dosyasını bir parola yöneticisine veya yedeklerden ayrı, güvenli bir yere koyun, sonra makineden silin. Veritabanı varken anahtar dosyası kaybolursa uygulama başlamayı reddeder ve asla yeni anahtar üretmez.

## Cloudflare Tunnel

Giriş istekleri aynı-kaynak (same-origin) kuralıyla doğrulanır: tarayıcının `Origin` adresindeki host:port, sunucuya gelen `Host` başlığına eşit olmalıdır. Bu yüzden herhangi bir adres çalışır; başka sitelerden gelen istekler reddedilir. `PUBLIC_ORIGIN` ayarı gerekmez.

**Düz http uyarısı:** `http://` ile açtığınızda parola ve oturum şifrelenmeden ağdan geçer; yalnızca güvendiğiniz ağlarda veya Tailscale içinde kullanın (internete açık adres için https/tünel kullanın). Http'de oturum çerezi `nomi_rt` (Secure olmayan), https'de `__Secure-nomi_rt` adıyla tutulur. Uygulamayı yüklemek (PWA) ve çevrimdışı kullanım **https** gerektirir (`localhost` hariç); düz http'de uygulama çalışır ama çevrimdışı önbellek ve yükleme yoktur.

- **cloudflared makinede bir süreç/servis olarak çalışıyorsa:** tünelin servis adresi `http://127.0.0.1:<NOMI_PORT>`. `NOMI_BIND=127.0.0.1` kalabilir.
- **cloudflared ayrı bir konteynerse:** iki yol var.
  - Host ağı: `network_mode: host` ile çalıştırın ve servis adresi `http://127.0.0.1:<NOMI_PORT>` olsun.
  - Ortak ağ: cloudflared konteynerini `nomi_default` ağına bağlayın (kendi compose dosyanızda `networks: { nomi_default: { external: true } }`) ve servis adresi `http://nomi:3000` olsun (konteyner içi port her zaman 3000'dir, `NOMI_PORT` değil).
- `NOMI_TRUSTED_PROXY_HOPS=1`: tünel tek vekil sayılır. Başka bir vekil eklerseniz değeri buna göre ayarlayın; gerçek vekil sayısından büyük değer IP taklidine izin verir. Port doğrudan açıksa `0` yapın.

## Yedekleme ve geri yükleme

Uygulama günde bir kez şifreli bir anlık görüntü (snapshot) alır: son 14 gün ve son 6 ay saklanır (`nomi_backups` volume'u, `/backups`). Yedek alınamazsa hata günlüğe yazılır, uygulama çalışmaya devam eder. Anahtar yedeklerin içinde değildir.

Hemen yedek almak ve listelemek:

```
docker compose exec app nomi backup
docker compose exec app nomi backup list
```

Yedekleri **sunucu dışına kopyalayın** (aynı diskte tutulan yedek disk arızasına karşı koruma sağlamaz):

```
docker compose cp app:/backups/. ./nomi-yedekleri
```

Aynı makinede geri yükleme (uygulama durdurulmuş olmalı):

```
docker compose stop app
docker compose run --rm --no-deps app nomi restore nomi-20260101-030000.db --yes
docker compose start app
```

Mevcut veritabanı silinmez; `pre-restore-*.db` adıyla `/backups` içine yedeklenir.

Yeni makinede felaket kurtarma: imajı yükleyin ve `.env` hazırlayın, sonra anahtarı ve yedeği volume'lara koyun:

```
docker compose run --rm --no-deps -T app sh -c 'umask 077; cat > /secrets/db_key' < db_key.yedek
docker compose run --rm --no-deps -T app sh -c 'umask 077; cat > /backups/nomi-20260101-030000.db' < nomi-20260101-030000.db
docker compose run --rm --no-deps app nomi restore nomi-20260101-030000.db --yes
docker compose up -d
```

Doğru anahtar olmadan geri yükleme reddedilir.

## Güncelleme

1. Yedek alın: `docker compose exec app nomi backup`
2. Yeni sürümün `docker-compose.yml`, `env.example` ve imaj arşivini indirin; `env.example` içinde yeni ayar var mı karşılaştırın (`.env`'e dokunulmaz).
3. `gunzip -c nomi-image-<yeni>-linux-<amd64|arm64>.tar.gz | docker load`
4. `docker compose up -d` (yeni imaj etiketiyle konteyner yeniden oluşturulur; veri volume'larda kalır).
5. Eski imajı silmek için: `docker rmi nomi:<eski-sürüm>`

Geri dönmek gerekirse eski `docker-compose.yml` ile `docker compose up -d` yeterlidir; ancak veritabanı şeması ileri taşınmış olabilir, bu durumda 1. adımdaki yedeği geri yükleyin. Şema değiştiren sürümler (örn. 0.2.0) yükseltmeden önce kendiliğinden `pre-migrate-…` adlı şifreli bir yedek alır; `nomi backup list` ile görünür. Eski sürümü bu yedeği geri yüklemeden çalıştırmayın: gelir kayıtlarını gider sayar.

## Geliştirme

```
npm ci
npm run cli -- user create <kullanıcıadı>   # yerel veritabanında (./data) kullanıcı oluşturur
npm run dev          # shared (watch), API (3000) ve web (http://localhost:5173) birlikte; gizli anahtarlar ./.secrets içinde üretilir
npm run lint && npm run typecheck && npm test && npm run build
```

Geliştirme ayarları kök dizindeki `.env.example` dosyasındadır; **son kullanıcı** ayarları `deploy/env.example` dosyasıdır (release'e `env.example` adıyla eklenir) ve değişken adları farklıdır (`NOMI_PORT` vb.).

Sunucu üretim düzeninde yerel olarak çalıştırmak için: `npm run build`, ardından `NODE_ENV=production STATIC_DIR=apps/web/dist DATA_DIR=... SECRETS_DIR=... BACKUP_DIR=... node apps/server/dist/main.js`. Komutlar: `node apps/server/dist/backup-cli.js backup|restore`.

İmajı yerelde denemek: `docker build --build-arg VERSION=0.0.0-dev -t nomi:0.0.0-dev .`. Sürüm arşivinin tam smoke testi (Docker gerekir): `scripts/smoke-test.sh <docker-compose.yml, env.example ve .tar.gz içeren klasör>`.

## Sürüm çıkarma

1. `main` üzerinde CI (lint, typecheck, test, build) yeşil olmalı.
2. Etiket atın ve gönderin: `git tag v1.2.3 && git push origin v1.2.3` (ön sürüm: `v1.2.3-rc.1`).
3. `Release` iş akışı sırasıyla: doğrulama, imaj derleme, `docker save | gzip`, **arşivden yüklenen imaj ve gerçek release compose dosyasıyla smoke test** (sağlık yanıtı, yeniden başlatmada veri, anahtar yokken başlamama), sonra GitHub Release'i yayımlar. Ekler: `docker-compose.yml`, `env.example`, imaj `.tar.gz`, `SHA256SUMS`.
4. Hata olursa Release oluşmaz; düzeltip yeni etiket atın. Hatalı etiketi silmek için: `git push origin :refs/tags/v1.2.3`.

`linux/amd64` ve `linux/arm64` imajları ayrı ayrı, kendi mimarilerindeki runner üzerinde üretilir ve test edilir.
