# Würfelohr

Web-App, die versucht, die Augenzahl eines Würfels unter einem geschüttelten Becher zu erraten:
nur aus dem Klang der Aufpralle und der Becherbewegung in einem Handyvideo.

Läuft komplett im Browser, ohne Server und ohne Build-Schritt.

## Dateien

| Datei | Inhalt |
| --- | --- |
| `index.html` | Seite und Styles |
| `physics.js` | Starrkörper-Physik (Würfel 16 mm, bauchiger Becher, 240 Hz), Abgleich, Partikelfilter. Läuft auch als Web Worker. |
| `audio.js` | Hit-Erkennung (Hochpass + Hüllkurve), Demo-Ton, Wellenform |
| `view.js` | 3D-Ansichten mit three.js r128 (Drahtgitter-Sim und Demo-"Kamerabild") |
| `app.js` | Ablauf: Demo, Video lesen, Becher verfolgen, Filter in Workern, Wiedergabe, Zeitleiste, Bilanz |

## Lokal starten

```bash
cd wuerfelohr
python3 -m http.server 8000
# http://localhost:8000 öffnen
```

## Ablauf

1. Ton dekodieren, helle Klicks über 1,5 kHz als Hits erkennen.
2. Becher im Video per Blockvergleich (160 px Breite) verfolgen, in Zentimeter umrechnen.
3. Partikelfilter: 1.500 simulierte Würfel laufen parallel, alle 0,15 s gewichtet danach,
   wie viele ihrer Kontakte auf echten Hits liegen. Gute Bahnen werden vervielfacht.
4. Augenzahlen der überlebenden Bahnen ergeben Vorhersage und Sicherheit.

## Ehrliche Einordnung

Die Sim-Kontakte passen am Ende fast perfekt auf die Hits, die Augenzahl trotzdem oft nicht.
Ein geschüttelter Würfel ist chaotisch (0,1 mm Startunterschied ergibt eine andere Zahl), und
der Zeitpunkt eines Klicks verrät nicht, auf welcher Kante der Würfel liegt. In der Demo, wo
Physik und Becherbewegung exakt bekannt sind, lag die App in 40 Testwürfen 7 Mal richtig (17,5 %),
Raten schafft 16,7 %. Mit echten Videos ist nichts Besseres zu erwarten. Die App führt deshalb eine Trefferbilanz.
