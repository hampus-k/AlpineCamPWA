# AlpineCam som webbapp

Ett test av om [AlpineCam](https://github.com/hampus-k/alpinecam) kan göras som webbapp (PWA), främst för iPhone och för enklare installation. Android-appen påverkas inte.

Klipp, åkare och analyser lagras i webbläsaren på telefonen. De skickas bara till YouTube och SSLK Coachen, och bara när tränaren har loggat in och trycker på knappen.

## Få in film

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
| `js/drawing.js`, `js/gestures.js`, `js/still.js`, `js/editor.js` | Åkaranalysen: geometri, fingergester, stillbilder och ritvyn |
| `js/zoom.js` | Zoomhjulet |
| `js/sslk.js`, `js/coachen.js` | SSLK Coachen: reglerna, och hämtning och publicering |
| `js/youtube.js` | Inloggning hos Google och uppladdning som kan återupptas |
| `js/jobs.js`, `js/panels.js` | Arbeten som fortsätter när man byter vy, och panelerna som visar dem |
| `js/config.js`, `js/settings.js` | Adresser och klient-id, och inställningar som sparas på telefonen |
| `js/camera.js`, `js/clip.js`, `js/sessions.js`, `js/racers.js`, `js/more.js` | Vyerna |
| `sw.js`, `js/update.js` | Gör att appen startar utan nät, och byter till nya versioner |

## Inställningar utanför appen

**YouTube:** en OAuth-klient av typen webbapp i samma Google Cloud-projekt som Android-appen, med YouTube Data API v3 påslaget. Origin är `https://hampus-k.github.io` och redirect är `https://hampus-k.github.io/AlpineCamPWA/`. Klient-id:t står i `js/config.js` och är inte hemligt. Klienthemligheten används inte och får aldrig läggas i repot.

**SSLK Coachen:** servern måste släppa in webbappens adress, se `server/src/cors.ts` i sslk-training-planner.

## Skillnader mot Android-appen

- Volymknapparna går inte att använda.
- Uppladdning och publicering pågår bara medan appen är öppen. En avbruten uppladdning fortsätter där den slutade.
- Googles inloggning gäller en timme.
- Åkare och pass hämtas när appen öppnas, inte i bakgrunden.
- Klippen ligger i appen och inte i telefonens bildgalleri. De sparas dit med Dela eller spara.
- iPhone visar varken batterinivå eller om telefonen använder wifi.
