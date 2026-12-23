# Gemini Konuşma Rehberi (Sağ Panel)

Uzayan [Google Gemini](https://gemini.google.com/) konuşmalarında eski mesajları ve sohbet geçmişini kaybetmeden bulmayı, yıldızlamayı ve odaklanmayı sağlayan **Tampermonkey** kullanıcı betiği (`gemini-konusma-rehberi.user.js`).

> **v2.4.0** · Bağımlılık yok (`@grant none`) · Türkçe arayüz · Otomatik Koyu / Açık tema · Trusted Types (CSP) uyumlu

## Özellikler

* **İki Sekmeli Sağ Panel:** Aktif sohbet içindeki mesajları (**Bu Sohbet**) ve sol menüdeki sohbet geçmişini (**Sohbetler**) sayfanın sağında listeler.
* **Kompakt Tek Satır Görünüm:** Özetler satır kaydırmadan tek satırda `…` ile kısaltılır; tam metin fareyle üzerine gelindiğinde görünür.
* **Otomatik Eski Mesaj Yükleme:** **Eskileri Yükle** düğmesi sayfayı yukarı kaydırarak lazy-load ile gizlenen eski mesajları tek tek toplar (istenildiğinde **Yüklemeyi Durdur** ile kesilebilir).
* **Kalıcı Önbellek (`localStorage`):** Keşfedilen mesajlar ve sohbetler tarayıcıda saklanır; sayfayı yenileseniz de unutulmaz. Önbellekte olup henüz DOM'a yüklenmemiş bir mesaja tıkladığınızda betik onu yüklemek için otomatik yukarı kaydırır.
* **Yıldızlama ve Filtreleme:** Önemli mesajlara ve sohbetlere yıldız (`★`) ekleyebilir, arama kutusunun yanındaki yıldız düğmesiyle yalnızca işaretli öğeleri listeleyebilirsiniz.
* **Odak Modu (Diğerlerini Gizle):** Sohbet alanındaki diğer konuşma bloklarını gizler; yalnızca **seçili konuşma** ve her zaman **son 3 konuşma** görünür kalır.
* **Akıllı Açılıp Kapanma:** Fareyi **Rehber** butonunun üzerine getirdiğinizde panel açılır; panelden ayrıldığınızda saydamlaşmaya başlar ve **5 saniye sonra** tekrar **Rehber** butonuna dönüşür. Arama kutusu odaktayken veya yükleme sürerken kapanmaz.
* **Anlık Arama:** Türkçe karakter uyumlu (`toLocaleLowerCase('tr-TR')`) canlı arama kutusu.
* **Hızlı Gezinme:** **En Başa** ve **En Sona** düğmeleri, aktif scroll takibi ve yeniden konumlandırmada vurgu animasyonu.
* **Güvenlik ve Gizlilik:** `innerHTML` kullanılmaz (Gemini'nin Trusted Types CSP politikasına tam uyumludur). Tüm veriler yalnızca kendi tarayıcınızda tutulur; hiçbir dış sunucuya veri gönderilmez.

## Kurulum

1. Tarayıcınıza [Tampermonkey](https://www.google.com/search?q=https%3A%2F%2Fwww.tampermonkey.net%2F) (veya Violentmonkey) eklentisini kurun.
2. Aşağıdaki yöntemlerden biriyle betiği ekleyin:
   * **Yöntem A (Dosyadan):** Tampermonkey panosunu açın, **Yeni betik oluştur** deyin, `gemini-konusma-rehberi.user.js` içeriğinin tamamını yapıştırıp **Kaydet** (`Ctrl+S` / `Cmd+S`) tuşlarına basın.
   * **Yöntem B (GitHub Raw):** Bu depoya yükledikten sonra aşağıdaki bağlantıyı açarak doğrudan kurabilirsiniz:

     ```text
     https://raw.githubusercontent.com/[KULLANICI_ADINIZ]/[REPO_ADINIZ]/main/gemini-konusma-rehberi.user.js
     ```
3. `https://gemini.google.com/` sayfasını açın veya yenileyin.

## Kullanım

| Eylem / Kontrol | Açıklama |
| :--- | :--- |
| **Rehber** butonu (hover) | Fare üzerine gelince paneli açar; ayrılınca 5 sn içinde saydamlaşıp kapanır. |
| `Alt + G` | Paneli klavye kısayoluyla gizler veya açar. |
| **Bu Sohbet / Sohbetler** | Aktif sohbetteki mesajlar ile sol menüdeki sohbet listesi arasında geçiş yapar. |
| **Ara…** kutusu | Aktif sekmedeki öğeleri anlık olarak filtreler. |
| **Yıldız (`★`)** | Öğeyi önemli olarak işaretler; arama yanındaki yıldız düğmesi yalnızca yıldızlıları gösterir. |
| **Diğerlerini Gizle** | Odak modunu açıp kapatır (yalnızca seçili + son 3 konuşma görünür). |
| **Eskileri Yükle** | Sayfayı otomatik yukarı kaydırıp eski mesajları keşfeder ve önbelleğe ekler. |
| **En Başa / En Sona** | Sohbet akışının başına veya sonuna yumuşak şekilde kaydırır. |
| **Yenile / Çöp Kutusu** | Listeyi yeniler veya aktif sekmenin önbelleğini sıfırlar (yıldızlar korunur). |

## Önbellek ve Veri Yapısı

Betik yalnızca `gemini.google.com` alan adına ait `localStorage` anahtarlarını kullanır:

* `gkr_panel_open` — Panelin açık/kapalı durumu
* `gkr_active_tab` — Son seçilen sekme (`messages` / `chats`)
* `gkr_star_only` — Yıldızlı filtresi durumu
* `gkr_focus_mode` — Odak modu durumu
* `gkr_msgs_v2_<chatId>` — İlgili sohbetin önbelleğe alınan mesaj özeti listesi
* `gkr_chats_v2` — Sol menüden yakalanan sohbet geçmişi
* `gkr_stars_msgs_v2` — Yıldızlanan mesajlar
* `gkr_stars_chats_v2` — Yıldızlanan sohbetler

## Notlar

* Google Gemini web arayüzündeki HTML etiketleri zamanla değişebilir. Betik birden fazla yedek seçici (`conversation-container`, `user-query`, `model-response` vb.) ile çalışacak şekilde tasarlanmıştır.
* Odak modu açıldığında durum çubuğunda kaç konuşmanın gizlendiği ve kaçının göründüğü anlık olarak gösterilir.
* Çok uzun sohbetlerde eski mesajlar önbelleğe alınsa bile sayfa yenilendikten sonra ilk açılışta yalnızca Gemini'nin DOM'da tuttuğu kısım canlıdır; kesikli sol çizgiyle işaretlenen önbellekteki bir öğeye tıkladığınızda betik ilgili mesaja ulaşmak için otomatik yukarı kaydırır.

## Lisans

[MIT](https://www.google.com/search?q=LICENSE)