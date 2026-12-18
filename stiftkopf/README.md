# Stiftkopf

Eine einzelne HTML-Datei (`index.html`), die einen Stift per Kamera verfolgt und liest, was geschrieben wurde.

* **Ziel:** Stiftende (nur die Oberseite ist sichtbar) oder Stiftspitze.
* **Verfolgen:** Farbmarker (Kappe oder Klebeband) oder einen Punkt antippen.
* **Quellen:** Demo (synthetische Szene mit Ton), Video-Upload oder Live-Kamera.
* **Lesen:** Kratzgeräusch 2 bis 8 kHz plus Tinte im Bild entscheiden, wann der Stift aufliegt. Die Spur wird in Zeichen zerlegt und mit 47 eingebauten Vorlagen (Großbuchstaben, Ziffern) plus eigenen Vorlagen verglichen. Beim Stiftende wird die Spur vorher entzerrt.

Gemessen an je 40 Demo-Wörtern (nicht zum Einstellen benutzt): Spitze mit Farbband 99 % der Zeichen, Spitze per Antippen 79 %, Stiftende 78 %. Echte Handschrift liest es schlechter.

Live-Kamera braucht HTTPS oder `localhost`, also z. B. `python3 -m http.server` im Ordner starten und `http://localhost:8000` öffnen.
