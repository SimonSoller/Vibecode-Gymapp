# Vibecode-Gymapp

Offline-fähiger Workout-Tracker für iPhone und Android: Sätze protokollieren, Pausentimer, „Vorher“-Werte und Steigerungsempfehlungen. Trainingsplan und Trainingsdaten bleiben auf dem Gerät. Konzept und Datenformate stehen in [plan.md](plan.md).

Läuft ab iOS 15.4 und ab Chrome 98.

## Auf dem iPhone installieren

1. In Safari <https://simonsoller.github.io/Vibecode-Gymapp/> öffnen.
2. **Teilen → Zum Home-Bildschirm** wählen.
3. Die App ab jetzt nur über das Symbol öffnen, denn Safari und die installierte App haben getrennte Speicher.
4. Unter **Einstellungen** eine `plan.json` importieren, den Demo-Plan laden oder einen eigenen Plan erstellen.

## Auf Android installieren

1. In Chrome <https://simonsoller.github.io/Vibecode-Gymapp/> öffnen.
2. **⋮ → Zum Startbildschirm hinzufügen → Installieren** wählen. „Verknüpfung erstellen“ reicht nicht, denn viele Launcher zeigen nur installierte Apps.
3. Unter **Einstellungen** eine `plan.json` importieren, den Demo-Plan laden oder einen eigenen Plan erstellen.

## Plan ändern

Unter **Einstellungen → Plan bearbeiten** (oder auf der Startseite **Bearbeiten** neben dem Plannamen) lassen sich Routinen, Übungen, Sätze, Pausen und Gewichtsschritte ändern, eigene Übungen auch mitten im Training hinzufügen. Der Verlauf bleibt dabei erhalten.

## Zwei Geräte

Jedes Gerät hat eigene Daten, einen automatischen Abgleich gibt es nicht. Zum Übernehmen neuer Trainings auf dem einen Gerät **Einstellungen → Sicherung erstellen**, die Datei auf das andere bringen und dort **Einstellungen → Trainings importieren**. Korrekturen, Löschungen und der Plan werden dabei nicht übertragen.

Wird das Symbol gelöscht, sind auch die Daten weg. Unter **Einstellungen → Sicherung erstellen** lässt sich jederzeit eine Sicherungsdatei ablegen; die App erinnert von Zeit zu Zeit daran.

Für Tipps zum Training lässt sich unter **Einstellungen → Für KI teilen** eine Textdatei mit Plan und Trainings an eine KI der Wahl schicken.

Wer will, schaltet unter **Einstellungen → KI-Zusammenfassung** ein, dass Google Gemini jedes Training in drei Punkten zusammenfasst: kostenlos mit eigenem Schlüssel, gesendet werden dabei nur die Trainingsdaten ohne Körpergewicht und Notizen.

## Entwicklung

Kein Build-Schritt, keine Abhängigkeiten (Node.js nur für Tests).

```sh
npm start        # http://localhost:8080
npm test
npm run test:browser    # ganze App in Chromium, braucht Playwright
npm run test:browser -- history    # nur Dateien mit diesem Namen; „-- --changed“ nur die von Änderungen betroffenen
git fetch origin main && npm run stamp    # nach jeder Änderung an App-Dateien, sonst kommt das Update nicht auf den Geräten an
```

Persönliche Pläne, CSV-Exporte und Sicherungen gehören nicht in dieses Repo.
