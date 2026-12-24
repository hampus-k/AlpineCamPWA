# AlpineCam som webbapp

Ett test av om [AlpineCam](https://github.com/hampus-k/alpinecam) kan göras som webbapp (PWA), främst för iPhone och för enklare installation. Android-appen påverkas inte.

Allt lagras i webbläsaren på telefonen. Inga åkare eller klipp skickas någonstans.

## Det som ska testas

Tränaren kan få in film på tre sätt, och varje klipp visar upplösning, bildfrekvens och storlek så att de går att jämföra:

| Sätt | Åkaren väljs | Kvalitet |
| --- | --- | --- |
| Den röda knappen i kameravyn | före åket | bestäms av webbläsaren |
| Kameraapp i kameravyn | före åket | bestäms av telefonens kameraapp och webbläsaren |
| Hämta klipp från Bilder | efteråt, ett tryck per klipp | iPhone kan komprimera om filmen när den väljs |

## Köra och testa

Inga beroenden och inget byggsteg. Kräver Node 22 för servern och testerna.

```sh
npm start          # http://localhost:8080
npm test
npm run version    # kör efter varje ändring, annars får telefonerna inte den nya versionen
```

Kameran kräver https, utom på localhost.

## Struktur

| Fil | Innehåll |
| --- | --- |
| `js/domain.js`, `js/mp4.js` | Regler utan webbläsare: åknummer, filnamn, CSV, inspelningstid ur filmen |
| `js/db.js` | IndexedDB. Inspelningen sparas bit för bit och räddas om appen dör |
| `js/recorder.js`, `js/media.js` | Kamera, inspelning, miniatyrer, mätning av bildfrekvens, delning |
| `js/camera.js`, `js/clip.js`, `js/sessions.js`, `js/racers.js`, `js/more.js` | Vyerna |
| `sw.js` | Gör att appen startar utan nät |

## Finns inte än

Ritverktyg och analystext, YouTube-synk och kopplingen till SSLK Coachen. En webbapp kan inte använda volymknapparna.
