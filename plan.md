# Konzept & Architektur: Workout-Tracker (PWA)

Leichtgewichtige, offline-fähige Web-App zum Protokollieren von Krafttraining auf iPhone und Android, mit Pausentimer, „Vorher“-Werten und Progressionsempfehlungen.

**Status:** Die App ist auf iPhone und Android im Einsatz. Persönliche Trainingspläne liegen nicht in diesem Repo.

## 1. Grundsätze

- **Nutzung:** eine Person, iPhone oder Android oder beide parallel, als App auf dem Home-Bildschirm.
- **Offline:** nach dem ersten Laden vollständig ohne Netz nutzbar.
- **Privat:** kein Server, kein Konto, kein Tracking, kein Cloud-Sync. Nichts verlässt das Gerät von selbst; einzige Ausnahme ist die KI-Zusammenfassung, wenn man sie einschaltet (siehe dort).
- **Generisch:** Die App enthält keine persönlichen Daten, nur einen erfundenen Demo-Plan.
- **Sprache der Oberfläche:** Deutsch.

## 2. Trennung von App, Plan und Daten

| Teil | Speicherort | Weg dorthin |
|---|---|---|
| App (Code, Demo-Plan) | öffentliches GitHub-Repo, GitHub Pages | einmal laden, danach offline |
| Plan (Übungen, Sätze, Pausen, Gewichtsstufen) | nur auf dem Gerät | Import einer `plan.json` je Gerät |
| Daten (Trainings, Körpergewicht, Notizen) | nur auf dem Gerät | Eingabe in der App |

- Plan und Historie sind unabhängig. Übungen haben eine feste ID, daher bleibt die Historie bei einem Planwechsel erhalten.
- Eine Content Security Policy erlaubt nur Verbindungen zur eigenen Adresse und zur Gemini-API von Google (`generativelanguage.googleapis.com`), die allein die KI-Zusammenfassung nutzt.
- `.gitignore` schließt persönliche Pläne, CSV-Exporte und Sicherungen aus.

### Datensicherung

Es gibt keine OneDrive-Anbindung und keine automatische Sicherung. Jedes Gerät hält nur seine eigene Kopie: Wird die App vom Home-Bildschirm gelöscht oder geht das Gerät verloren, sind die Daten weg.

Die App bietet deshalb eine **freiwillige, manuelle Sicherungsdatei** (JSON mit Plan und Daten), die sich über das Teilen-Menü an beliebiger Stelle ablegen und wieder einlesen lässt, zum Beispiel beim Gerätewechsel.

Damit man sie nicht vergisst, erinnert eine kleine Karte auf dem Tab „Training“ (unter dem Startknopf, nie während eines Trainings): ab 5 Trainings seit der letzten Sicherung, ab einem Training, wenn diese mindestens 30 Tage alt ist, und ohne jede Sicherung ab 3 Trainings. „Jetzt sichern“ öffnet direkt das Teilen-Menü, „Später“ blendet die Karte für 7 Tage aus. Als Sicherung zählt, was wirklich geteilt oder heruntergeladen wurde, und eine Wiederherstellung. Die beiden Zeitpunkte liegen nur im Speicher des Geräts (`lastBackup`, `backupSnoozedUntil`) und sind nicht Teil der Sicherung. Liegt das Ende eines Trainings vor der letzten Sicherung, obwohl sie es nicht enthält (erst danach beendet und auf den letzten Satz datiert, oder die Dauer danach verkürzt), merkt sich das Gerät seine ID (`notBackedUp`) und zählt es bis zur nächsten Sicherung mit.

## 3. Funktionen der ersten Version

### Start
- Routine wählen (ein Plan kann mehrere enthalten, z. B. lang und kurz). Die App schätzt für jede die Dauer (siehe „Dauer und Restzeit“).
- **Zeit heute:** unter der Routine eine Gruppe mit „Körpergewicht“ und der Zeile „Zeit heute“, rechts „egal“ (der Anfang) oder „40 Min.“ und „›“. Ein Tipp öffnet das Blatt zur Zeit. Direkt unter der Gruppe steht immer eine Zeile: „Ganzes Training · 10 Übungen · 25 Sätze“, „Das ganze Training passt.“, „6 von 10 Übungen · 13 Sätze · ca. 40 Min.“ (ein gekürztes Gehen steht in seiner Zeile als „15 statt 30 Min.“) oder „Zu lang: …“. Die Wahl gilt nur bis zum Start. Beim Wechsel der Routine bleibt die Zeit, die Auswahl von Hand wird geleert; dauert die neue Routine ohnehin nicht länger als die gewählte Zeit, gilt „egal“ (zurück bei der langen gilt die Zeit wieder). „Steigerung steht an“ nennt nur, was heute dabei ist.
- **Das Blatt zur Zeit** (auch für „Zeit wird knapp“), von oben: Titel; Schnellwahl in einer Reihe: „Ganz“ und bis zu vier Zeiten in Zehnerschritten unter der geschätzten Dauer (bei 70 Min. 60, 50, 40, 30; nie unter 15); „− Wert +“ in Schritten von 5; die Zeile mit dem Ergebnis; jede Übung mit Haken („3 Sätze“, „2 statt 3 Sätze“, „heute nicht“); „Abbrechen“ und „Fertig“. Erst „Fertig“ übernimmt, „Abbrechen“, Wischen nach unten, ein Tipp daneben und Zurück lassen alles, wie es war. Bei „Ganz“ zeigt der Wert die Dauer dessen, was dabei ist („ca. 70 Min.“, für Bildschirmleser mit „ohne Zeitlimit“); + vom letzten Schritt unter der ganzen Dauer führt dorthin. Antippen nimmt eine Übung dazu oder heraus, der Rest richtet sich nach der Zeit; „Zurücksetzen“ oben rechts hebt das auf, „Ganz“ ebenso.
- **Keine Tastatur:** Sie verdeckte die Liste, um die es beim Wählen geht, und aus dem Feld führte auf dem iPhone kein klarer Weg zurück. Darum wird nur getippt: eine Schnellwahl oder − und +, und „Ganz“ ist mit einem Tipp erreicht. So sind 10 Übungen auf einem großen Telefon alle zugleich zu sehen; auf kleinen scrollt nur die Liste. Bei großer Systemschrift bricht ein langer Name um, ein Zusatz in Klammern steht im Blatt nur, wenn zwei Übungen sonst gleich hießen.
- „Training starten“ steht direkt unter dieser Zeile, Hinweise darunter, damit der Knopf seinen Platz behält. Ein Update-Hinweis bleibt ganz oben.
- Hinweis, bei welchen Übungen eine Steigerung ansteht.
- Läuft ein Training und ist ein anderer Tab offen, trägt „Training“ einen Punkt.
- Unterbrochenes Training fortsetzen.

### Dauer und Restzeit
- Je Satz: Aufwärmsatz 1 Minute; Arbeitssatz 45 Sekunden (bei Sekunden-Übungen die obere Grenze des Ziels) plus Pause. Die Pause nach dem letzten Satz einer Übung steht für den Wechsel der Station. Dazu einmal 3 Minuten allgemeines Aufwärmen. Auf der Startseite wird auf 5 Minuten gerundet.
- **Die Schätzung lernt** (`paceOf`): Für die letzten 8 beendeten Trainings wird die wirkliche Dauer durch die Schätzung der erledigten Sätze geteilt (mit den Werten, die im Training gespeichert sind). Trainings mit weniger als 5 erledigten Arbeitssätzen oder mit einem Verhältnis unter 0,5 oder über 2 (Beenden vergessen) zählen nicht; mit von Hand korrigierter Dauer zählen sie wieder. Bleiben weniger als 4, ist der Faktor 1; sonst der Median, bis 10 % Abweichung ebenfalls 1, begrenzt auf 0,75 bis 1,5. Er gilt für jede geschätzte Dauer (Routinen, zugeklappte Übungen, Restzeit, Kürzen). Ein laufendes Training behält den Faktor, mit dem es begonnen hat. Gehen zählt mit seinen wirklichen Minuten, nie mal Faktor; beim Lernen werden sie aus der wirklichen Dauer und aus der Schätzung herausgenommen.
- Im laufenden Training zählen die offenen Sätze mit den Werten des Trainings (ausgelassene Aufwärmsätze nur, solange ein Arbeitssatz der Übung offen ist), das allgemeine Aufwärmen nur, solange nichts abgehakt ist.
- Beim Abhaken ist die Restzeit die Summe darüber. Danach läuft sie mit der Zeit seit dem letzten Haken (oder dem Start) herunter, höchstens um den nächsten Satz (vor dem ersten auch um das Aufwärmen): sie springt nicht und läuft niemandem davon, der länger braucht. Angezeigt in aufgerundeten Minuten; sind alle Arbeitssätze abgehakt, entfällt sie.
- Die Zeit des letzten Hakens (auch eines Aufwärmsatzes; ein zurückgenommener lässt sie stehen) wird mit dem laufenden Training gespeichert (`tickedAt`), nie im Training selbst, in einer Datei oder der Historie. Nach einem Neuladen zählt die Restzeit ab ihr (ohne Haken ab dem Start).

### Aktives Training
- Oben fixiert: der Name der Routine, dahinter „7/25 Sätze“ (abgehakte Arbeitssätze), darunter Gesamtzeit und geschätzte Restzeit („22:17 · noch ca. 48 Min.“), darunter ein schmaler Balken mit dem Anteil der erledigten Arbeitssätze. Beide Zeilen bleiben einzeilig: ein langer Name wird gekürzt, die Zahl der Sätze nie; ist die zweite Zeile zu schmal, entfällt erst das „›“, dann „ca.“. Ein Tipp auf die Restzeit öffnet „Zeit wird knapp“. Anzeige nach Blöcken, Supersätze zusammengefasst.
- Nur ein Block ist offen: der mit dem nächsten Satz. Die anderen sind je Übung eine Zeile mit runder Marke (Haken oder Zahl der offenen Arbeitssätze), Name und einer Zeile dazu: erledigt die Arbeitssätze, begonnen „1 von 3 Sätzen · ca. 5 Min. · 30 kg × 9“, unberührt „3 Sätze · ca. 8 Min. · 30 kg × 9“, ohne Gewicht „3 Sätze · ca. 8 Min. · 8–12 Wdh“ (die Zeit für die offenen Sätze der Übung, mindestens 1 Minute; auf schmalen Geräten wird höchstens das Ende der Zeile gekürzt); „★ Bestwert“ bleibt sichtbar. Ein Tipp auf eine solche Zeile öffnet ihren Block; hat er offene Sätze, ist sein erster der nächste. Ein erledigter Block, zum Nachsehen geöffnet, ändert daran nichts und klappt über seine Überschrift wieder zu. Sind alle Arbeitssätze eines Blocks abgehakt, halten ausgelassene Aufwärmsätze ihn nicht offen. Sind alle erledigt, ist alles zugeklappt. Das ist nur Anzeige und wird nicht gespeichert.
- Eingabe von Gewicht, Wiederholungen (oder Sekunden) und RIR (`0`, `1`, `2+`) über große Tasten. Plus oder Minus gedrückt halten zählt schnell weiter. Ein Tipp auf „RIR ?“ erklärt den Begriff.
- Im geöffneten Satz steht unter dem Namen des Gewichtsfelds „Schritt 2,5 ›“ (bei einer Gewichtsliste „Feste Gewichte ›“). Das Blatt „Gewichtsschritt“ bietet 1, 1,25, 2, 2,5, 5, 10 kg und „Anderer Wert …“. Die Wahl ändert die Übung im Plan (eine Liste fällt dabei weg) und gilt sofort für − und + und die Vorschläge der offenen Sätze; eingetragene Werte bleiben. Steht die Übung nicht im Plan, gilt sie nur für dieses Training (mit ihm gespeichert, in keiner Datei). „Rückgängig“ nimmt sie zurück.
- Haben die ersten beiden abgehakten Arbeitssätze eines Trainings (in der Reihenfolge des Trainings, im Supersatz Runde für Runde) ein RIR, fragt die App von da an bei jedem Haken danach, wenn noch keines eingetragen ist: in einer Kapsel über Pausentimer und Tab-Leiste, „RIR Satz 3“, „0“ „1“ „2+“ und „×“ für „ohne weiter“. Nichts wird blockiert und nichts läuft ab; die Antwort wirkt wie im geöffneten Satz. Nicht bei Aufwärmsätzen. Dass gefragt wird, wird mit dem laufenden Training gespeichert, aber in keine Datei geschrieben.
- Jeder Satz zeigt die Werte vom letzten Mal; sind sie unverändert, genügt ein Tipp auf den Haken.
- Antippen eines Satzes öffnet die Felder zum Ändern, samt „Vorher“-Wert (z. B. `10 kg × 11 @ 1 RIR`). Die Felder öffnen sich nie von selbst; klappt der Block zu, schließen sie sich.
- Die Empfehlung steht als Vorschlag am Satz und lässt sich mit einem Tipp übernehmen. Das gilt für diesen Satz und die späteren offenen, deren Gewicht oder Wiederholungen nicht von Hand eingestellt wurden (mitgezogene Gewichte, vorausgefüllte Werte und übernommene Vorschläge zählen nicht; die Merkung `own` steht nur im laufenden Training, nicht in Verlauf oder Exporten). Beim ersten Mal ohne Gewicht steht am ersten offenen Satz „Erstes Mal: Gewicht schätzen“.
- Nach einer Pause steht unter der Übung, wie lange sie her ist und was das bedeutet („Zuletzt vor 40 Tagen: erst einmal wiederholen“, ab 60 Tagen in Monaten).
- Aufwärmsätze sind markiert und zählen nicht für Progression oder Auswertung. Gewicht und Wiederholungen schlägt die App vor (siehe „Aufwärmsätze“).
- Ein abgehakter Arbeitssatz, der einen neuen Bestwert bedeutet, bekommt sofort die Marke „★ Bestwert“; der geöffnete Satz nennt den Wert. Es gilt dieselbe Rechnung wie in der Zusammenfassung, ohne Volumen und Gesamtzeit, die mit jedem Satz wachsen. Je Übung trägt nur der beste Satz die Marke (bei Gleichstand der erste), beim allerersten Training keiner. Sie wird bei jeder Anzeige neu berechnet und nicht gespeichert.
- Übungen können in beliebiger Reihenfolge erledigt werden, falls ein Gerät besetzt ist.
- Umschalten auf im Plan hinterlegte Alternativen. Jede Alternative hat eine eigene Historie.
- Nach dem letzten Block fügt „Übung hinzufügen“ eine weitere Übung nur diesem Training an; die Routinen bleiben unverändert.
- **Zeit wird knapp:** darunter, und über die Restzeit, solange ein Arbeitssatz offen ist. Dasselbe Blatt, ohne „Ganz“: die Schnellwahl liegt unter der Restzeit (Zehnerschritte, bei höchstens 30 Minuten Fünferschritte) und bleibt stehen, solange das Blatt offen ist; anfangs gilt der Fünferschritt unter der Restzeit, herunter bis 5. In der Liste stehen die Übungen mit offenen Sätzen. „Kürzen“ nimmt nur Offenes weg: erledigte Sätze, Aufwärmsätze, Reihenfolge und Werte bleiben, eine begonnene Übung kann früher enden. „Rückgängig“ in der Meldung stellt alles wieder her. Der Pausentimer läuft weiter.
- Nach „Vorschlag übernehmen“ und nach dem Entfernen eines Satzes bietet eine Meldung etwa 6 Sekunden lang „Rückgängig“ an. Jede weitere Änderung, der Pausentimer, ein Ansichtswechsel oder eine neue Meldung nehmen das Angebot weg.
- **Vergessenes „Beenden“:** Liegt der letzte Haken beim Tippen auf „Beenden“ mehr als 20 Minuten zurück, fragt ein Blatt „Wann warst du fertig?“: „Nach dem letzten Satz“ (Uhrzeit, an einem anderen Tag mit Wochentag oder Datum, und Dauer bis dahin), „Jetzt“ (Dauer bis jetzt) oder „Abbrechen“ (weiter trainieren). Die Dauer ist mindestens 1 Minute. Offene Arbeitssätze nennt dasselbe Blatt, es gibt nie zwei Fragen nacheinander. Nicht gefragt wird ohne Haken, ohne gespeicherte Zeit (Training aus einer älteren Version oder Sicherung) oder wenn die Uhr verstellt wurde (Haken vor dem Start oder in der Zukunft). Logik: `forgottenFinish` in `logic.js`.
- „Beenden“ ist erst dann in der Akzentfarbe, wenn alle Arbeitssätze abgehakt sind. An erledigten Sätzen trägt nur der Haken die Farbe.
- „⋯“ neben jeder Übung zeigt nur, was gerade geht; eine Zeile unter dem Titel sagt, warum etwas fehlt:
  - „Auswertung ansehen“ (sobald es eine gibt) öffnet die Übung auf dem Tab „Auswertung“; das Training läuft weiter, „Zurück“ führt wieder hin.
  - „Satz hinzufügen“ und „Satz entfernen“ (den letzten offenen Arbeitssatz; einer bleibt immer).
  - „Andere Übung nehmen“, etwa wenn das Gerät besetzt ist, solange kein Satz der Übung abgehakt ist. Die bisherige bleibt als Alternative wählbar.
  - „Aufwärmsatz hinzufügen“ (bis 5) und „Aufwärmsatz entfernen“, solange kein Arbeitssatz abgehakt ist. Die Vorschläge richten sich nach der neuen Anzahl; erledigte und von Hand geänderte Sätze behalten ihre Werte.
  - „Übung entfernen“, solange kein Satz abgehakt ist und es nicht die einzige Übung ist. Nachgefragt wird nur, wenn etwas eingetragen wurde.
- Die Übungsauswahl zeigt alle Übungen aus Plan und Historie mit dem letzten Datum. Die Suche achtet nicht auf Groß-/Kleinschreibung und Umlautschreibweise, Wortteile gelten in beliebiger Reihenfolge. Fehlt eine Übung, legt man sie mit Name, Lastart und Zählweise an; der Rest sind Standardwerte. Gibt es den Namen schon, wird diese Übung genommen. Eine neue oder nur in der Historie vorhandene Übung kommt dabei in den Plan.
- Eine Übung, die nicht mehr im Plan steht, wird für die Anzeige und die Gewichtsstufen aus der Historie rekonstruiert.
- Notizfeld pro Übung; es wächst mit dem Text. Ohne Notiz steht nur „+ Notiz“ da. Ein leeres Feld (auch nur mit Leerzeichen) klappt wieder dazu, sobald man es verlässt, erst nach dem Tipp, der es verlassen hat, damit dieser trifft.
- **Die Notiz gehört zur Übung.** Was man im Training schreibt oder löscht, steht sofort auch bei der Übung im Plan: Es bleibt beim Verwerfen, und ein neues Training nimmt die Notiz aus dem Plan (auch die im Editor geänderte oder importierte). Abgeschlossene Trainings behalten ihre eigene Notiz. Für Übungen ohne Platz im Plan zählt die Notiz des letzten Trainings. Der Plan wird beim Verlassen des Feldes oder der App geschrieben; bis dahin trägt das laufende Training das Getippte (`notes`), und beim nächsten Start wird es nachgeholt.
- **Einmalige Übernahme:** Früher standen Notizen nur in den Trainings. Beim ersten Start übernimmt jede Übung des Plans die Notiz ihres neuesten Trainings, wenn dort eine steht (Merker `kv` `notesTaken`). Dasselbe gilt beim Wiederherstellen einer Sicherung ohne das Feld `planNotes`, also aus einer älteren Version. „Trainings importieren“ ändert den Plan nicht.
- Jede Eingabe wird sofort gespeichert.

### Gehen
Gehen (Laufband, Spazieren) ist eine Übung, die in Minuten gezählt wird, dazu eine Geschwindigkeitsstufe (halbe Schritte, z. B. 5,5; ohne Angabe leer). Es gibt dafür **keine Steigerung und keinen Vorschlag**, kein RIR, kein Gewicht, keine Aufwärmsätze und keine Pause: Nach dem Haken startet kein Timer. Vorausgefüllt sind die Werte vom letzten Mal („Letztes Mal: 30 Min. · Stufe 5,5“), beim ersten Mal die geplanten Minuten. Im Plan hat es nur Arbeitssätze (Vorgabe 1) und „Dauer (Min.)“ (1 bis 300, Vorgabe 30). Wer beim Anlegen „Gehen“, „Laufband“ oder „Spazieren“ schreibt, bekommt „Minuten“ vorgewählt. Überall steht „30 Min. · Stufe 5,5“. Die Auswertung zeigt nur die Kurven für Minuten und Stufe: keine Bestwerte, kein Trend, kein Volumen, keine Muskeln. Die KI darf dazu keine Planänderung nennen.

### Pausentimer
- **iPhone:** läuft über den Timer des Systems, denn eine Web-App kann dort weder vibrieren noch sich bei gesperrtem Bildschirm melden.
- Beim Abhaken eines Arbeitssatzes startet die App den Kurzbefehl „Pausentimer“ und übergibt die Pause der Übung in Sekunden. Nach dem letzten Satz einer Übung (im Supersatz: des ganzen Supersatzes) startet kein Timer, und ein noch laufender endet damit; ausgelassene Aufwärmsätze zählen dabei nicht, ein früher ausgelassener Arbeitssatz schon.
- Den Kurzbefehl legt man einmal selbst an. Unter „Einstellungen“ stehen ein Testknopf und „Anleitung zum Einrichten“: sechs Schritte, Hilfe bei Fehlern und ein Knopf, der einen leeren Kurzbefehl öffnet (`shortcuts://create-shortcut`). Ohne den Kurzbefehl meldet iOS nach jedem Satz einen Fehler.
- iOS wechselt dabei zur Kurzbefehle-App. Einen laufenden Timer kann die App nicht anhalten.
- **Android und andere:** Nach denselben Sätzen wie auf dem iPhone ein Countdown über der Tab-Leiste mit einem Balken, der abläuft, am Ende Vibration und Hinweis. Das klappt nur bei geöffneter App und eingeschaltetem Bildschirm.
- Im Training bleibt der Bildschirm per Wake Lock an, soweit das System es unterstützt.

### Auswertung
- Übersicht aller je gemachten Übungen, auch solcher, die nicht mehr im Plan stehen: bester Satz des letzten Trainings, Trend gegenüber dem Stand vor bis zu 4 Trainings, Mini-Kurve. „Stagniert“ heißt: seit dem Training mit der ersten aktuellen Bestleistung mindestens 4 weitere Trainings der Übung, das letzte davon mindestens 28 Tage später, ohne neue Bestleistung (Gleichstand zählt nicht als neue).
- Unter den Kennzahlen wählt man „Übungen“ (die Liste, Vorgabe) oder „Muskeln“; die Wahl bleibt, solange die App läuft.
- Karte „Muskelgruppen“ unter „Muskeln“, für 4 Wochen (28 Tage), 3 Monate (91 Tage) oder Gesamt: oben eine Körperfigur, darunter ein Netzdiagramm mit Rücken, Brust, Rumpf, Schultern, Arme und Beine, gestrichelt dahinter der gleich lange Zeitraum davor (nicht bei „Gesamt“ und nur, wenn darin trainiert wurde). Unter „Im Detail“ Balken je Muskel; die Schulter ist dort in vordere, seitliche und hintere geteilt, der Bauch in geraden und seitlichen.
  - Körperfigur von vorne und hinten: vier Stufen relativ zum stärksten Muskel des Zeitraums (je ein Viertel seiner Sätze pro Woche), dazu 0 für nicht trainiert; die Legende nennt seinen Wert.
  - Antippen eines Muskels (in der Figur, unter „Im Detail“ oder in „Nicht trainiert“) umrandet ihn und nennt Sätze pro Woche, das letzte Training überhaupt und die Übungen des Zeitraums. Erneutes Antippen hebt die Wahl auf. Ein Tipp knapp daneben nimmt den nächsten Muskel.
  - Wechselt der Zeitraum oder die Rolle eines Muskels, blenden die Farben der Figur über.
  - Eine kleine Figur ohne Antippen zeigt in der Zusammenfassung eines Trainings und in den Details einer Übung Haupt- und mittrainierte Muskeln. Sie fehlt, wenn nichts erkannt wird.
  - Die Umrisse stammen aus `react-native-body-highlighter` (MIT, Hinweis in `ui/body.js`).
  - Gezählt werden erledigte Arbeitssätze pro Woche: Hauptmuskel 1, mittrainierter Muskel 0,5. Je Bereich zählt eine Übung nur mit ihrem höchsten Gewicht, nicht mit der Summe ihrer Muskeln.
  - Liegt das allererste Training innerhalb eines Zeitraums, wird nur durch die Wochen seitdem geteilt (mindestens 1).
  - Die Muskeln werden am Übungsnamen erkannt (Deutsch und Englisch, Regeln in `muscles.js`). Nicht erkannte Übungen stehen namentlich in der Karte. In den Details jeder Übung lässt sich die Zuordnung ändern oder wieder auf „Automatisch“ stellen.
- In den Details jeder Übung oben zwei Links, die im Browser öffnen und Internet brauchen (ohne Referrer): „Video suchen“ (YouTube-Suche nach Name und „Ausführung“) und „MuscleWiki“. Letzterer führt nur bei exakt bekanntem Namen (ohne Rücksicht auf Groß-/Kleinschreibung und Leerzeichen, Tabelle in `links.js`) zur Seite der Übung, sonst zur Startseite. Die App selbst bleibt offline nutzbar, der Service Worker lässt fremde Adressen durch.
- Details je Übung: Kurve für geschätzte Maximalkraft, Gewicht oder Volumen, Bestleistungen, Fortschritt seit Beginn und alle Trainings. Eine Kurve gibt es erst ab zwei Werten; bis dahin steht dort nur ein Satz dazu.
- Ohne jeden Körpergewichtseintrag gibt es bei Übungen mit Körpergewicht oder Unterstützung nur Gewicht und Wiederholungen, keinen Trend.

### Verlauf
- Liste vergangener Trainings mit Details, je Monat eine Überschrift mit der Zahl der Trainings. Eine Zeile zeigt Wochentag, Datum und Routine (höchstens zwei Zeilen), darunter in höchstens zwei Zeilen Dauer, Sätze und die Übungen (ohne Zusätze in Klammern, ohne Doppelte). Uhrzeit und Körpergewicht stehen nur im Training.
- Im Training führt jede Übung (in der Zusammenfassung und über ihren Sätzen, mit „›“) zu ihrer Auswertung.
- Jedes Training zeigt eine Zusammenfassung (nach dem Beenden direkt sichtbar): Gesamtvolumen, Veränderung zum letzten nicht gekürzten Training derselben Routine (ein gekürztes hat keine und steht mit „Gekürzt auf 40 Min.“ unter dem Datum), neue Bestleistungen und je Übung den besten Satz mit Vergleich zum vorigen Mal. Spätere Trainings ändern sie nicht.
- Über der Zusammenfassung steht die Karte „KI-Zusammenfassung“ mit „Stark“, „Im Auge behalten“ und „Nächstes Mal“, darunter der Name des Modells, „KI kann sich irren“ und „Neu erstellen“. Während die Antwort fehlt, stehen dort zwei ruhige graue Striche je Punkt und darunter, wer daran arbeitet („Gemini Helium arbeitet daran. Das kann ein paar Minuten dauern. Du kannst die App solange schließen.“); bei einem Fehler sein Text und „Erneut versuchen“ (beim Neuerstellen bleibt der alte Text stehen). Ein älteres Training ohne Zusammenfassung hat nur den Knopf „KI-Zusammenfassung erstellen“. Unter „Nächstes Mal“ kann eine Änderung am Plan stehen (siehe „KI-Zusammenfassung“). Ausgeschaltet oder ohne Schlüssel bleibt Gespeichertes sichtbar, ohne die Knöpfe der KI; ohne erledigten Arbeitssatz gibt es nichts.
- Sätze, Körpergewicht, Dauer und Trainings nachträglich korrigieren oder löschen. Ein Hinweis über der ersten Übung sagt, dass man zum Ändern eines Satzes auf ihn tippt. Die Dauer (etwa nach vergessenem „Beenden“) steht unter dem Körpergewicht in ganzen Minuten von 1 bis 1440; sie verschiebt nur das Ende, der Start bleibt. Ungültiges lässt den alten Wert stehen.

### Zurück
- In jeder Detailansicht (Übung, Training, Plan-Editor) bleibt der Zurück-Knopf, rund und nur mit einem Pfeil, beim Scrollen oben stehen; ist die Überschrift weggescrollt, steht ihr Text klein in der Mitte der Leiste. Auf den vier Tabs erscheint dann ebenso eine schmale Leiste mit dem Titel. Die Namen „Zurück“, „Auswertung“, „Verlauf“ liest der Screenreader vor.
- Wurde die Ansicht aus einem anderen Tab geöffnet (Training → Übung, Übung → Training, Startseite → Plan bearbeiten), heißt der Knopf „Zurück“ und führt genau dorthin, samt Scrollposition. Sonst nennt er die Ebene darüber und geht dorthin; so auch nach einem Neuladen oder wenn es die Ansicht nicht mehr gibt.
- Die Wischgeste vom linken Rand (iPhone) und die Zurück-Taste (Android) führen aus einer Übung oder einem Training zurück zur vorigen Ansicht, Listen dabei an die alte Scrollposition. Dafür legt jede geöffnete Detailansicht einen Eintrag im Browserverlauf an, ohne die Adresse zu ändern. Ein Tabwechsel ersetzt nur den aktuellen Eintrag; „Auswertung“, „Verlauf“ und ein Tipp auf den offenen Tab hinterlassen keine doppelten Einträge. Damit ein Doppeltipp auf „Zurück“ oder „Training starten“ nichts öffnet oder abhakt, zählen Tipps in der Ansicht erst 350 ms nach einem solchen Wechsel wieder, auch nach der Wischgeste und der Zurück-Taste. Ein Wechsel über die Tab-Leiste löst diese Pause nicht aus; Scrollen, Tabs und Dialoge sind nie betroffen. Ein laufendes Training bleibt unberührt. Dieselbe Pause folgt, wenn im Training ein anderer Block aufklappt. Der Plan-Editor geht dabei eine Ebene zurück (Übung → Routine → Plan → „Einstellungen“).
- Die Tabs merken sich, solange die App läuft, wo sie verlassen wurden, Liste wie offene Detailansicht. Ein laufendes Training zeigt beim Zurückkommen und nach einem Neustart stattdessen den offenen Block unter der Kopfzeile, mit dem nächsten Satz im Bild.
- Ist ein Dialog offen (Übungsauswahl, „⋯“-Menü, Rückfrage), schließt die Geste nur ihn; Ansicht und Verlauf bleiben, wie sie waren. In der Übungsauswahl führt sie vom Anlegen erst zurück zur Liste. Android schließt Dialoge selbst, sonst geht die App im Browserverlauf wieder vor (`nav.js`); beides hinterlässt keine zusätzlichen Einträge.

### Plan bearbeiten
- Unter „Einstellungen → Plan bearbeiten“ oder auf der Startseite mit „Plan bearbeiten“ unter den Routinen, ohne Plan „Eigenen Plan erstellen“ (auch auf der Startseite): Die App fragt nach einer ersten Übung und legt „Mein Plan“ mit einer Routine an. Während eines Trainings ist der Editor nicht erreichbar; nur der Gewichtsschritt lässt sich dort ändern.
- **Plan:** Name, die Routinen mit Zahl der Übungen und geschätzter Dauer, „Routine hinzufügen“ (Name, dann erste Übung), eingeklappt alle Übungen des Plans und „Plan als Datei teilen“ (`plan.json`, wieder importierbar).
- **Routine:** Name, je Block die Übungen mit Sätzen, Bereich und Pause, Supersätze in einem Rahmen, Alternativen als „oder …“. „⋯“ je Übung: nach oben oder unten, Supersatz bilden oder trennen, Alternative hinzufügen oder entfernen, ersetzen, aus der Routine entfernen. „⋯“ im Titel: kopieren, verschieben, löschen.
- **Übung:** Arbeits- und Aufwärmsätze, Wiederholungen oder Sekunden von/bis, Pause, Gewichtsschritt (eine Gewichtsliste lässt sich durch einen Schritt ersetzen). Gilt in allen Routinen; dort kann eine Routine zusätzlich weniger „Sätze in dieser Routine“ nutzen. Unter „Mehr“: Name, Startgewicht (zählt nur ohne Historie), Steigerung, Belastung, Zählweise und Notiz. Belastung und Zählweise sind fest, sobald ein abgeschlossenes Training die Übung enthält. Nur unbenutzte Übungen lassen sich aus dem Plan entfernen.
- Jede gültige Änderung wird sofort gespeichert, eine ungültige Eingabe nennt den Grund am Feld und lässt den alten Wert stehen. Die Historie hängt an der Übungs-ID und bleibt beim Bearbeiten erhalten. Nach einem Umbenennen zeigt die Auswertung den neuen Namen ab dem nächsten Training.

### Einstellungen
- Gruppen mit Zeilen wie in den Einstellungen des Telefons: Darstellung, Trainingsplan, Sicherung, Weitergeben, KI-Zusammenfassung, Pausentimer, Löschen.
- **KI-Zusammenfassung:** ein Schalter „Nach jedem Training“. Nur wenn er an ist, folgen das Feld „Schlüssel“ (als Punkte angezeigt, beim Tippen gespeichert, leeren löscht ihn; Zeichen, die keine Kopfzeile verträgt, werden nicht gespeichert), „Mit letztem Training testen“ und „Anleitung zum Schlüssel“. Der Test schickt dieselbe Anfrage wie nach einem Training für das neueste Training mit erledigtem Arbeitssatz, speichert das Ergebnis dort und zeigt es in der Gruppe samt „Training ansehen“. Ohne Training genügt eine kleine Anfrage. Während er läuft, steht dort dieselbe Zeile wie auf der Karte; schlägt er fehl, unter dem Fehler, was je Anfrage geschah („Versucht: Modell: überlastet (503) · …“, nur Modellname, eigene Worte und Googles Statuszahl oder Codewort). Das Testergebnis gilt nur bis zum Neustart. Ausschalten behält den Schlüssel.
  - **Eingeklappt:** Hat Google mit diesem Schlüssel geantwortet (`tested`, siehe „KI-Zusammenfassung“), bleiben nur der Schalter, die Zeile „Schlüssel und Hinweise“ („Schlüssel funktioniert“, ein „›“, das sich beim Öffnen nach unten dreht) und der Hinweis „Fasst jedes Training in drei Punkten zusammen.“. Die Zeile öffnet alles wie oben und klappt es wieder ein; sie startet bei jedem Start der App eingeklappt und bleibt beim Tabwechsel, wie sie war. Ungetestet ist alles offen, ohne die Zeile; ein Fehler des Tests lässt alles offen, bis man einklappt.
  - Nach gelungenem Test klappt der Teil ein, die Zeile sagt 6 s lang „✓ Gerade geprüft, der Schlüssel geht“ und bekommt den Fokus, wenn der getippte Knopf weg ist. Das Ergebnis samt „Training ansehen“ bleibt darunter, bis man die Zeile öffnet und wieder einklappt.
  - Nichts klappt unter den Fingern weg: Wird der Schlüssel geändert, bleibt die Zeile (gesperrt, ohne „Schlüssel funktioniert“) und der Teil offen. Kommt eine Antwort von selbst, während man die offene Gruppe vor sich hat, erscheint nur die Zeile, der Teil bleibt offen und das Feld „Schlüssel“ an seinem Platz.
- **Darstellung:** „Dunkel“ (Vorgabe), „Hell“ oder „Automatisch“ (folgt dem System, auch bei offener App) und sechs Farben: Himmelblau (Vorgabe), Türkis, Limette, Orange, Rosa, Violett. Beides gilt nur für dieses Gerät und steht weder in Plan noch Sicherung. Abgehakte Sätze sind bei jeder Farbe grün.
- Plan importieren, mit Prüfung und verständlicher Fehlermeldung. Vor dem Ersetzen eines Plans wird nachgefragt, weil eigene Änderungen daran verloren gehen.
- Sicherungsdatei erstellen und wiederherstellen. Vor dem Überschreiben wird nachgefragt. Die Gruppe nennt das Datum der letzten Sicherung.
- „Für KI teilen“: eine Textdatei `training-fuer-ki-JJJJ-MM-TT.txt` für eine KI nach Wahl (siehe „Text für eine KI“). Ohne abgeschlossenes Training nicht möglich, zählt nicht als Sicherung.
- Fehlende Trainings aus einer Datei oder der Sicherung eines anderen Geräts hinzufügen, ohne Plan oder vorhandene Trainings zu ändern (Typ `workout-tracker-history`, sonst aufgebaut wie eine Sicherung).
- CSV-Export der Historie für eigene Auswertungen.
- Alle Trainings auf einmal löschen, nach zweimaligem Bestätigen. Plan und ein laufendes Training bleiben erhalten.

## 4. Progression

Doppelte Progression: erst Wiederholungen, dann Gewicht. Vorgeschlagene Wiederholungen sind ein Minimum: Ein Satz endet beim Ziel-RIR (0 im letzten Arbeitssatz, 0–1 davor), auch über den Vorschlag und über den Bereich hinaus.

Jeder Satz zielt einen Schritt weiter als derselbe Satz beim letzten Mal:

| Letztes Mal | Vorschlag |
|---|---|
| unter dem Bereich | gleiches Gewicht, +1 (bei RIR 2+ +2), höchstens bis zur Untergrenze |
| im Bereich, RIR 0, 1 oder ohne | gleiches Gewicht, +1, höchstens bis zur Obergrenze |
| im Bereich, RIR 2+ | gleiches Gewicht, +2, höchstens bis zur Obergrenze |
| Obergrenze erreicht | schwereres Gewicht, wenn dort genug Wiederholungen möglich sind |
| Obergrenze erreicht, Gewicht noch zu schwer | gleiches Gewicht, +1 (bei RIR 2+ +2), bis 5 über der Obergrenze |
| Obergrenze erreicht, keine schwerere Stufe | halten |

Bei Sekunden gelten +5 und +10. Sekunden lassen sich nicht auf ein anderes Gewicht umrechnen: An der Obergrenze geht es immer eine Stufe schwerer mit der Untergrenze weiter.

- **Stärke eines Satzes:** bewegte Last × (1 + (Wiederholungen + RIR) / 30), siehe „Lastarten“. Daraus folgen die bei einem anderen Gewicht möglichen Wiederholungen. Gezählt werden höchstens 20, bei Bereichen über 15 bis Obergrenze + 5.
- **Schwereres Gewicht:** Genug ist die Untergrenze, bei engen Bereichen auch Obergrenze − 3 (bei 5–5 also 2). Bis zu 3 Stufen auf einmal, solange der Satz über dem Bereich bliebe. Vorgeschlagen wird, was beim neuen Gewicht realistisch ist, innerhalb des Bereichs. Ab 5 Wiederholungen über der Obergrenze kommt die nächste Stufe auf jeden Fall.
- **Klassisch:** Alle Sätze steigen zusammen, wenn der erste die Obergrenze erreicht und die anderen beim neuen Gewicht genug Wiederholungen schaffen (bei Sekunden: alle an der Obergrenze). Sonst steigt nur ein Satz, der über dem Bereich lag, oder ein leichterer hinterer Satz bis zum Gewicht des ersten; die übrigen halten.
- **Dynamisch:** Jeder Satz für sich.
- **Leichter:** Nur wenn der erste Arbeitssatz zweimal in Folge mit demselben Gewicht unter dem Bereich lag. Zurück, bis die Untergrenze wieder erreichbar ist, höchstens 3 Stufen, externes Gewicht nie auf 0. Hintere Sätze dürfen unter dem Bereich liegen. Ein Satz, der schon so leicht ist, macht seinen eigenen nächsten Schritt.
- **Pause:** Mehr als 28 Tage nach dem letzten Mal wird dieses wiederholt. Ab 56 Tagen etwa 10 % weniger Last, mit den Wiederholungen, die zu 10 % weniger Stärke passen, höchstens so vielen wie beim letzten Mal (bei Sekunden stattdessen 10 % kürzer, auf 5 s gerundet). „Jetzt“ ist der Beginn des Trainings.
- **Im Training:** Nach einem erledigten Arbeitssatz werden die Vorschläge der späteren offenen Sätze neu berechnet, wenn er mehr als 5 % stärker oder schwächer war als derselbe Satz beim letzten Mal, oder wenn es kein letztes Mal gibt (auch: beim letzten Mal ohne jede Last). Spätere Sätze rechnen mit höchstens ±30 %; ein leichteres Gewicht bleibt für die folgenden Sätze, außer ein Satz war schwerer geplant als der davor. Schwerer wird es, solange der Satz über dem Bereich endete, leichter erst, wenn mehr als 2 Wiederholungen fehlen. Zurücknehmen oder Ändern eines erledigten Satzes rechnet neu. Nicht bei Sekunden.
- **Erstes Mal:** Startgewicht und Untergrenze. Ist das Startgewicht 0, schätzt man bei `external` und `assisted` das Gewicht selbst, ohne Vorschlag; nach dem ersten Satz schlägt die App eines vor.
- **Gewichtsstufen** stehen im Plan, als feste Schrittweite oder als Liste der verfügbaren Gewichte.
- Verglichen wird mit dem letzten Training, das diese Übung enthielt. Fehlt dort ein Satz, zählt das letzte, das ihn hatte, sonst der letzte Satz.
- Gewicht und Wiederholungen der Sätze ändern sich nie von selbst, nur die Vorschläge. Von Hand hinzugefügte Sätze haben keinen.

### Wenig Zeit: was wegfällt

Gekürzt werden Gehen, Übungen und Arbeitssätze. **Pausen werden nie kürzer**, auch die Aufwärmsätze und die Reihenfolge bleiben: kürzere Pausen kosten Leistung in den Sätzen, die bleiben. Jede Übung bekommt entweder keinen oder mindestens 2 Sätze (bei nur einem geplanten diesen einen), denn ein einzelner Satz lohnt das Aufbauen kaum; mehr als geplant wird es nie. Passt alles, ändert sich nichts.

**Zuerst gibt das Gehen nach**, in Schritten von 5 Minuten, aber höchstens um die Hälfte: Es bleibt mindestens die halbe geplante Zeit, auf 5 aufgerundet (30 → 15, 25 → 15, 20 → 10), nie mehr als geplant. Erst wenn das nicht reicht, wird bei der Kraft gekürzt, mit der Zeit neben diesem Mindestmaß; bleibt dann etwas übrig, bekommt das Gehen wieder ganze 5-Minuten-Schritte. Von selbst fällt es nie weg, auch wenn die Zeit nicht reicht, nur von Hand. Mehrere geben von hinten nach. Im laufenden Training wird nur ein offenes Gehen kürzer. Der Plan bleibt: Das gekürzte Training beginnt mit den kürzeren Minuten (Stufe wie zuletzt), das nächste ungekürzte wieder mit der vollen Länge (für die Minuten zählen gekürzte Trainings nicht).

- **Drei feste Übungen:** die oberste Beinübung (Quadrizeps, Gesäß, Beinbeuger), die oberste Zugübung (Latissimus, oberer Rücken) und die oberste Drückübung (Brust, vordere Schulter) der Routine gehen vor. So bleibt auch ein kurzes Training eines für den ganzen Körper.
- **Versäumtes zuerst:** Muskeln, die in den letzten 4 Trainings weniger Sätze bekamen als geplant, und Übungen, die zuletzt ausgefallen sind, zählen mehr. Sonst träfe es immer dieselben.
- **Die Reihenfolge im Plan zählt:** Weiter oben Stehendes ist wichtiger.
- **Verteilen statt häufen:** Jeder weitere Satz desselben Muskels bringt weniger. Die großen Muskeln zählen doppelt so viel wie die übrigen, mittrainierte halb.

Von Hand lässt sich jede Übung erzwingen oder herausnehmen; reicht die Zeit dafür nicht, bekommen die erzwungenen ihre Mindestsätze und die App sagt, dass es zu lang ist. Im laufenden Training zählen die heute erledigten Sätze mit, so dass zuerst kommt, was heute noch fehlt. Eine begonnene Übung endet nicht unter 2 Arbeitssätzen (oder ihrer geplanten Zahl, wenn kleiner): sie ist aufgebaut und aufgewärmt. Nur wenn die Zeit selbst dafür nicht reicht oder man sie von Hand abwählt, endet sie bei den erledigten Sätzen („endet nach 1 Satz“).

Die angezeigte Dauer gilt als passend: Steht an der Routine „ca. 70 Min.“ (auf 5 gerundet) oder im Kopf „noch ca. 48 Min.“ (aufgerundet), wird bei 70 bzw. 48 Minuten nichts gekürzt. Sonst wird genau gerechnet. Genau: `shorten.js`.

### Lastarten

| Art | Eingabe | Effektive Last | Steigerung |
|---|---|---|---|
| `external` | Gewicht | Gewicht | mehr Gewicht |
| `bodyweight` | Zusatzgewicht (auch 0) | Körpergewicht-Anteil + Zusatzgewicht | mehr Zusatzgewicht |
| `assisted` | Unterstützung als positive Zahl | Körpergewicht-Anteil − Unterstützung (mindestens 0) | weniger Unterstützung |

Volumen und geschätztes 1RM (Epley) rechnen immer mit der effektiven Last.

Vom Körpergewicht zählt nur der Anteil, den die Übung bewegt, gerundet nach den Massen der Körperteile. Er richtet sich nach dem Namen der Übung, die erste passende Zeile gilt:

| Übung | Anteil |
|---|---|
| Knieliegestütz (Knee Push-up) | 50 % |
| Liegestütz (Push-up) | 65 % |
| Hyperextension, Rückenstrecker (Back Extension), Sit-up, Crunch, Glute Ham Raise (auf der Hyperextension-Bank, Bewegung aus der Hüfte) | 60 % |
| Nordic Curl | 90 % |
| alle anderen (Klimmzug, Dips, Wadenheben, Kniebeuge) | 100 % |

Bei einer umbenannten Übung gilt für alle Trainings der neueste Name, damit die Umbenennung nicht wie ein Fortschritt aussieht. Der Anteil wirkt in der Auswertung, bei den Vorschlägen und bei den Aufwärmsätzen; gespeicherte Daten, Dateiformate und CSV bleiben unverändert.

Das Körpergewicht wird pro Training gespeichert und aus dem letzten Training vorausgefüllt. Jedes Training rechnet mit seinem eigenen Wert, spätere Änderungen des Körpergewichts verfälschen ältere Trainings also nicht. Fehlt der Eintrag, gilt der letzte davor, sonst der erste danach.

### Aufwärmsätze

Der Plan nennt nur die Anzahl (0 bis 5). Gewicht und Wiederholungen berechnet die App beim Start aus dem ersten Arbeitssatz von heute.

| Anzahl | Anteil der Last × Wiederholungen |
|---|---|
| 1 | 60 % × 5 |
| 2 | 50 % × 5, 75 % × 3 |
| 3 | 40 % × 8, 60 % × 5, 80 % × 3 |
| 4 oder 5 | gleichmäßig von 40 bis 85 %, von 8 auf 2 Wiederholungen |

- Bei Sekunden statt Wiederholungen gilt die Hälfte der unteren Bereichsgrenze.
- Der Anteil bezieht sich auf die wirklich bewegte Last (siehe „Lastarten“). Ergebnis ist wieder das Zusatzgewicht (mindestens 0) oder die Unterstützung. Es zählt das Körpergewicht des Trainings, sonst das zuletzt bekannte, sonst werden 75 kg angenommen.
- Gerundet wird auf Gewichte, die es gibt: aus `weights` das nächste; sonst ein schon einmal bei dieser Übung benutztes, falls eines höchstens eine Stufe entfernt ist; sonst das nächste Vielfache von `weightStep` (ohne Angabe 2,5).
- Ein Aufwärmsatz ist nie schwerer als der erste Arbeitssatz, wenn möglich mindestens eine Stufe leichter, und die Sätze werden nie leichter.
- Ändert sich das Gewicht des ersten Arbeitssatzes, bevor ein Satz der Übung erledigt ist, ziehen die Aufwärmsätze nach, außer einer wurde von Hand geändert. Dann wird der neue Wert nur vorgeschlagen.

## 5. Datenformate

### Plan (`plan.json`)

Beispiel mit erfundenen Werten:

```json
{
  "schemaVersion": 1,
  "name": "Demo-Plan",
  "exercises": [
    {
      "id": "demo-press",
      "name": "Demo-Presse",
      "loadType": "external",
      "metric": "reps",
      "progression": "classic",
      "range": [8, 12],
      "restSeconds": 120,
      "startWeight": 20,
      "weightStep": 5,
      "warmup": 1,
      "sets": 2,
      "note": ""
    }
  ],
  "routines": [
    {
      "id": "full",
      "name": "Ganzkörper",
      "blocks": [
        { "slots": [{ "exerciseId": "demo-press", "alternatives": [] }] }
      ]
    }
  ]
}
```

- Ein Block mit mehreren `slots` ist ein Supersatz.
- `metric` ist `reps`, `seconds` oder `minutes` (Gehen). Bei `minutes` ist `loadType` `external` und `range` zweimal die geplanten Minuten (`[30, 30]`, 1 bis 300); Pause, Aufwärmsätze und Gewichtsschritt entfallen. In einem Satz ist `value` die Minutenzahl und `weight` die Stufe (0 = ohne Angabe). Ältere Dateien bleiben unverändert lesbar.
- Statt `weightStep` ist `weights` mit einer Liste möglich.
- `warmup` ist die Anzahl der Aufwärmsätze (0 bis 5). Ältere Pläne mit einer Liste bleiben lesbar, es zählt nur ihre Länge.
- `sets` ist die Anzahl der Arbeitssätze. Der Ziel-RIR steht nicht im Plan, sondern ist fest: 0 im letzten Arbeitssatz, 0–1 in allen davor.
- Ein Slot kann `setCount` angeben, damit eine kurze Routine weniger Sätze nutzt.

### Historie

Ein Training speichert Start, Ende, Routine, Körpergewicht und alle Sätze, und wenn es gekürzt wurde, die Zeit dafür (`minutes`, 15 bis 180): die gewählte; ohne Zeitlimit von Hand gekürzt die geschätzte Dauer des Übrigen, auf 5 gerundet; im laufenden Training gekürzt vergangene plus gewählte Zeit, auf 5 gerundet. Nur wenn wirklich Sätze wegfallen. Übungsname und Lastart werden mitgespeichert, damit alte Einträge nach Planänderungen lesbar bleiben.

### Muskelzuordnung

Nur die selbst geänderten Übungen werden gespeichert, je Übungs-ID. Muskeln sind `Latissimus`, `Oberer Rücken`, `Unterer Rücken`, `Brust`, `Bauch`, `Seitlicher Bauch`, `Vordere Schulter`, `Seitliche Schulter`, `Hintere Schulter`, `Bizeps`, `Trizeps`, `Unterarme`, `Quadrizeps`, `Beinbeuger`, `Gesäß`, `Waden` und `Adduktoren`.

```json
{ "demo-press": { "primary": ["Brust"], "secondary": ["Trizeps"] } }
```

Die Sicherung enthält das als `muscles`. Ältere Sicherungen ohne dieses Feld lassen die Zuordnung auf dem Gerät unverändert; „Trainings importieren“ übernimmt sie nie.

### Text für eine KI

Deutscher Klartext, gebaut in `aireport.js`: eine fertige Frage, Erklärungen zum Lesen der Daten, eine Übersicht je Übung (gesamte Zeit), Arbeitssätze pro Woche je Muskel (4 Wochen und 3 Monate), die Trainings der letzten 91 Tage (sind es weniger als 5, die letzten 10), der Plan als importierbares JSON und eine Beschreibung seines Formats. Ein laufendes Training fehlt. Ein gekürztes ist als absichtlich gekürzt bezeichnet. Körpergewicht und Notizen sind enthalten; das Gerät verlässt die Datei erst, wenn man im Teilen-Menü eine App wählt (ohne Teilen-Menü wird sie heruntergeladen).

### KI-Zusammenfassung

Nach jedem Training schreibt eine KI von Google (Gemini API, kostenlose Stufe, eigener Schlüssel) drei Punkte in das Training. Ohne Server: Die App fragt Google direkt (`gemini.js`, `ui/ai.js`).

- **Gesendet** (`summaryPrompt` in `aireport.js`): die Aufgabe, Leseregeln, der Name der Routine und je Übung des Trainings Name, erledigte von allen Arbeitssätzen, „neue Bestleistung“, „stagniert“ oder „zum ersten Mal“, Zielbereich, die Sätze von heute und bis zu 4 frühere Male („vor 3 Tagen“) der Vorschlag der App für das nächste Mal (mit so vielen Sätzen, wie das nächste Training laut Routine bekommt) und, nur wo eine Änderung am Plan angenommen würde (Routine dieses Trainings hat die Übung, mindestens 3 Trainings), ihre Werte darin (Arbeitssätze in dieser Routine, Bereich, Pause). Die Übungen sind nummeriert. Die Aufgabe sagt, was `exercise`, `value` und `to` einer Änderung bedeuten, und dass nur als Bestleistung zählt, was so überschrieben ist. Ein gekürztes Training sagt das dazu und dass Fehlendes keine Schwäche ist. **Nicht** gesendet: Körpergewicht, Notizen, Daten, IDs, Name des Plans, Volumen und 1RM. Bestleistung, Stagnation und Vorschlag sind genau die der App und rechnen mit dem Körpergewicht; im Text steht weder dieses noch eine Zahl, die es enthält, nur Zusatz- und Unterstützungsgewichte.
- In der kostenlosen Stufe darf Google Eingaben je nach Land zum Verbessern seiner Produkte nutzen, auch Menschen können sie lesen. Die App sagt das beim Schalter.
- **Modell:** Google nennt nicht, welche Modelle kostenlos sind. Die App fragt die Liste ab und nimmt die zwei ersten in dieser Reihenfolge: `gemini-<n>-flash` über 4, `gemini-helium`, `gemini-4-hydrogen`, `gemini-flash-latest`, übrige `gemini-<n>-flash`; heute also Helium und als Ersatz Hydrogen. Nie Flash-Lite (schlechte Texte), keine Vorschau- oder Sondermodelle, nie bezahlte. Die bekannten Namen stehen in `gemini.js` und sind gelegentlich zu aktualisieren (Stand Dezember 2026).
- **Im Hintergrund:** Google stellt kostenlose Anfragen minutenlang an. Die App startet sie deshalb über die Interactions API (`POST /interactions`, `background: true`, wenig Nachdenken) und holt die Antwort mit `GET` ab: nach 5 s, zwei Minuten lang alle 5 s, dann alle 15 s, solange die App sichtbar ist, und sofort beim Start, beim Zurückkommen und wenn das Netz wieder da ist. Vor jeder neuen Anfrage sieht sie erst nach, ob eine Antwort da ist. Danach löscht sie sie bei Google (laufende erst abgebrochen). Lehnt Google den `POST` ab (400, 404, 405, 501) oder nennt keine Kennung, wartet sie auf `generateContent` (höchstens 170 s; die App muss offen bleiben). Ging nur die Antwort auf den `POST` verloren (die Modellliste ist erreichbar), zählt die Anfrage: War die App dabei sichtbar, folgt dasselbe Modell über `generateContent`, sonst sofort noch einmal im Hintergrund. Den Header `Api-Revision` nie senden (CORS).
- **Wen und wie oft** (kostenlos sind etwa 20 Anfragen je Modell und Tag, auch gescheiterte zählen): zuerst Helium; Hydrogen dazu, wenn Helium gescheitert ist oder nach 3 Minuten nichts da ist. Die erste brauchbare Antwort gewinnt. Ein überlastetes (oder ohne Antwort verlorenes) Modell wird nach 60 s und dann nach 3 Minuten noch einmal gefragt, höchstens 3 Anfragen je Modell und Auftrag; ohne Kontingent nicht mehr. Ist nichts mehr offen oder der Auftrag einen Tag alt, kommt der Fehler mit „Erneut versuchen“.
- **Auftrag** (`ui/ai.js`): je Training einer, auf dem Gerät gespeichert (`kv` `aiJobs`, in keiner Datei), geht nach Neustart weiter. Fehlt das Netz, wartet er. Training gelöscht oder ersetzt, Schalter aus oder anderer Schlüssel: Auftrag verworfen, auch bei Google.
- **Wann:** schon mit dem letzten Haken: Sind alle Arbeitssätze abgehakt, geht die Anfrage raus, nach 10 s, solange die RIR-Frage offen ist erst mit ihrer Antwort (höchstens 60 s), beim Sperren des Telefons sofort. Gesendet wird der Text, den das beendete Training ergäbe; wird der Haken vorher zurückgenommen, nichts. Eine frühe Antwort wartet, ohne sich im laufenden Training zu zeigen. Bei „Beenden“ gilt sie, wenn der Text noch derselbe ist, sonst wird sie verworfen und einmal neu gefragt; früh gefragt wird je Training nur einmal. Verwerfen des Trainings verwirft auch den Auftrag. Sonst nach „Beenden“, ohne den Bildschirmwechsel aufzuhalten. Beim Öffnen fragt die App für das neueste Training ohne Zusammenfassung (vor weniger als 24 Stunden begonnen; eine von Hand korrigierte Dauer ändert daran nichts) von selbst: nach Überlastung oder Zeitüberschreitung höchstens zweimal, frühestens 30 Minuten nach dem Fehler, auch über Neustarts gezählt; nach anderen Fehlern nur auf Tippen.
- **Änderung am Plan** (`advice.js`): Gewichte und Wiederholungen kommen ohnehin aus der Historie, im Plan ändern lassen sich Arbeitssätze, Pause und Bereich. Die KI darf höchstens eine solche Änderung nennen (`change`); die App prüft sie und verwirft sie sonst still, die drei Punkte bleiben. Bedingungen: eine Übung dieses Trainings, die Plan und Routine noch haben, in mindestens 3 Trainings erledigt; genau ein Satz mehr oder weniger; Pause 30–300 s, auf 15 s gerundet, höchstens 60 s anders; Bereich in den Grenzen des Plans, je Grenze höchstens 5 (Sekunden: 15) anders; und wirklich anders als jetzt.
  - Die App formuliert sie selbst („Kniebeuge: Pause 2:00 → 2:30 min“) mit „Im Plan ändern“. Ein Tipp ändert den Plan ohne Rückfrage, die Meldung „Plan geändert“ bietet „Rückgängig“, solange der Plan noch der so gespeicherte ist. Die Zahl der Sätze ändert sich dort, woher die Routine sie nimmt: beim eigenen Wert des Slots, sonst bei der Übung. Trifft es auch andere Routinen, sagt die Zeile das („in allen Routinen“, „auch in anderen Routinen“).
  - Ob sie schon gilt, ergibt sich aus dem Plan („✓ Steht so im Plan“). Kommt die Übung in einem späteren Training vor, verschwinden Zeile und Knopf; während eines Trainings ist der Knopf aus. Das geht auch bei ausgeschaltetem Schalter.
- **Speicher:** Schalter, Schlüssel und `tested` nur auf dem Gerät (`kv` `ai`), in keiner Datei; eine Wiederherstellung lässt sie stehen. `tested` heißt: Google hat mit diesem Schlüssel eine Zusammenfassung geliefert (Test oder jede andere, auch eine frühe). Ein geänderter oder geleerter Schlüssel und eine Ablehnung des Schlüssels durch Google (falscher Schlüssel, Land oder Konto) nehmen es zurück; Überlastung, aufgebrauchtes Kontingent, Zeitüberschreitung oder fehlendes Netz nicht. Wer vor diesem Stand schon einen Schlüssel hatte, gilt bis zur nächsten Antwort als ungetestet. Die Zusammenfassung steht im Training als `ai: { strong, watch, next, model, change? }` (`change`: `{ exerciseId, kind: sets|rest|range, value, to?, from? }`; `from`: geplante Sätze bei einem gekürzten Training) und geht mit ihm in Sicherung und Historien-Datei, nicht in CSV oder den Text für eine KI. Eine unvollständige wird beim Import weggelassen.

### CSV-Export

UTF-8 mit BOM, Semikolon als Trenner, Dezimalkomma (deutsches Excel), eine Zeile pro Satz, Datum im Dateinamen:

```text
session_id;date;start;duration_min;routine;bodyweight_kg;block;exercise_id;exercise;load_type;set_no;set_type;weight_kg;reps;seconds;rir;note;minutes;speed_level
1;2030-01-01;18:00;58;Ganzkörper;75,0;1;demo-press;Demo-Presse;external;1;warmup;10,0;5;;;;;
1;2030-01-01;18:00;58;Ganzkörper;75,0;1;demo-press;Demo-Presse;external;1;work;20,0;11;;1;;;
1;2030-01-01;18:00;58;Ganzkörper;75,0;2;gehen;Gehen;external;1;work;;;;;;30;5,5
```

Bei `assisted` steht in `weight_kg` die Unterstützung als positive Zahl.

## 6. Technik

- Statische Dateien ohne Build-Schritt und ohne externe Abhängigkeiten: `index.html`, `theme.js`, `style.css`, `app.js`, `ui/`, `logic.js`, `progression.js`, `plan.js`, `stats.js`, `muscles.js`, `links.js`, `sessions.js`, `types.js` (nur Typbeschreibungen), `formats.js`, `aireport.js`, `gemini.js`, `advice.js`, `db.js`, `nav.js`, `sw.js`, `manifest.webmanifest`, Icons.
- `logic.js` (Trainings, Aufwärmsätze, Anzeige), `progression.js` (Progression), `plan.js` (Plan bearbeiten, eigene Übungen), `stats.js` (Auswertung), `muscles.js` (Muskelgruppen), `formats.js` (Plan-Prüfung, Sicherung, CSV), `aireport.js` (Texte für eine KI), `gemini.js` (Anfragen an Google, `fetch` wird übergeben), `advice.js` (die geratene Planänderung) und `nav.js` (Zurück-Navigation) kommen ohne Zugriff auf Oberfläche oder Speicher aus und werden automatisiert getestet.
- **Mindestversionen:** iOS 15.4 (Safari) und Chrome 98, wegen `structuredClone`, `findLast`, `at`, `Object.hasOwn` und `<dialog>`. Ohne `color-mix` (vor iOS 16.2 und Chrome 111) stuft die Körperfigur die Akzentfarbe über die Deckkraft ab; `overscroll-behavior` (ab iOS 16) ist reiner Komfort. Keine Polyfills.
- **IndexedDB** für Plan, Historie und laufendes Training, mit Schema-Version und Migrationen.
- **Service Worker** für den Offline-Betrieb. Ein Update unterbricht nie ein geöffnetes Training; es wird auf der Startseite angeboten oder beim nächsten vollständigen Neustart der App aktiv.
- `version.js` enthält die Versionsnummer. Sie steigt mit jeder Veröffentlichung und steht unten auf „Einstellungen“.
- Listen sind Gruppen: eine Karte je Gruppe, Zeilen mit Haarlinien, ein Pfeil, wo es weitergeht (Routinen mit Haken an der gewählten, Verlauf je Monat, Übungen der Auswertung, Plan-Editor, Übungsauswahl). Ein einzelner kurzer Wert steht in einer Zeile neben seiner Bezeichnung (Körpergewicht). Zahl und Einheit bleiben in einer Zeile.
- Unten schweben Tab-Leiste und darüber der Pausentimer als Kapseln aus Glas (ohne Weichzeichner oder bei reduzierter Transparenz deckend); der Inhalt läuft darunter durch, am Ende jeder Ansicht bleibt Platz für sie. Meldungen erscheinen darüber, Menüs und Rückfragen als Blatt mit Abstand zum Rand. Ein Blatt lässt sich nach unten wegwischen oder durch Tippen daneben schließen; beides zählt wie „Abbrechen“.
- Flache Flächen, dunkel oder hell, große Tippflächen, Eingabefelder akzeptieren das Dezimalkomma. Farben, Schatten und Rundungen sind Variablen am Anfang von `style.css`; die Farben zur Wahl sind Werte der Tailwind-Palette. Zahlen stehen groß, Einheiten klein und grau. `theme.js` setzt Darstellung und Farbe vor dem ersten Zeichnen. In die App lässt sich nicht hineinzoomen: weder mit zwei Fingern noch mit Doppeltipp noch beim Antippen eines Felds (`touch-action`, Viewport-Angabe).
- Sätze sind Zeilen der Karte mit Trennlinien, rechts ein runder Haken (leerer Ring, erledigt grün gefüllt). Der nächste und ein geöffneter Satz liegen auf einer hellen Fläche, der nächste hat den Ring in der Akzentfarbe. Im geöffneten Satz steht je Feld eine Zeile: Name links, rechts „− Zahl +“ als eine Kapsel (− und + mindestens 56 × 48 px); ein langer Name bricht daneben in zwei Zeilen um, und wenn auch das nicht reicht (schmales Telefon, große Systemschrift), steht er darüber. Der Plan-Editor und der Satz im Verlauf verwenden dieselbe Zeile. Das gewählte RIR ist in der Akzentfarbe hinterlegt und fett. Alternativen sind ein Umschalter, lange Namen brechen in Kapseln um.
- Die Kopfzeile des Trainings ist höchstens zwei Zeilen hoch: ein langer Name endet mit „…“, Zeit und Sätze bleiben in einer Zeile.
- Die Statusleiste des iPhones ist bei heller Darstellung `default` statt `black-translucent` (dessen Schrift ist immer weiß). Falls iOS das erst beim nächsten Start übernimmt, liegt in der installierten App ein dunkler Streifen hinter ihr. In der installierten iPhone-App beginnt alles oben etwas tiefer als der Sicherheitsabstand (bis zu 24 px mehr), weil iOS 26 den Streifen unter der Statusleiste weichzeichnet.
- **Bewegung** zeigt, was sich geändert hat, und lässt nie warten: Zustand, Daten und Fokus wechseln sofort, die Animation läuft nur hinterher (meist unter 0,3 s, der Wechsel zur nächsten Übung und Diagramme bis 0,5 s) und lässt sich jederzeit überholen. Einfaches regelt `style.css`, der Rest läuft über `ui/motion.js`. Bei „Bewegung reduzieren“ im System bewegt sich nichts.
  - Beim Tabwechsel gleitet nur die Markierung; Öffnen und Zurückgehen bewegen die Ansicht.
  - Wechselt im Training der offene Block, klappt erst der eine zu und was darunter liegt rückt nach; kurz bevor das fertig ist, klappt der andere auf, sein Name wandert dabei an seinen Platz. Ein Tipp auf eine Zeile oder Überschrift antwortet ohne diesen Versatz. Das Layout und die Scrollposition stehen sofort fest, bewegt wird nur, was man sieht (Verschieben, Beschneiden, Überblenden): So ruckelt es auch auf dem iPhone nicht, und ein Finger kann jederzeit scrollen. Die nächste Übung steht direkt unter der Kopfzeile, unter der Zeile der gerade erledigten, wenn sie ihr unmittelbar folgt und der nächste Satz dabei im Bild bleibt; beim Antippen bleibt die angetippte Zeile unter dem Finger. Der Haken des letzten Satzes zeichnet sich dann in der Marke der zugeklappten Zeile.
  - Werden im Plan-Editor Übungen verschoben, entfernt, getrennt oder verbunden, im Training eine entfernt oder im Verlauf ein Satz gelöscht, gleiten die Zeilen an ihren neuen Platz, neue blenden ein.
  - Jedes Diagramm zeichnet sich je App-Start nur einmal (die Kurve einer anderen Übung zählt als anderes).
  - Dialoge und Menüs kommen vom unteren Rand; mit Textfeld bleiben sie in der Mitte, weil die Tastatur sie sonst verdeckt.
  - Haken und „★ Bestwert“ spielen nur beim Abhaken. Auf dem iPhone verdeckt sie der Wechsel zum Pausentimer, daher laufen sie dort bei der Rückkehr in die App.
  - „Vorschlag übernehmen“ schließt den Satz; kurz darauf läuft ein weiches Licht in der Akzentfarbe nacheinander über ihn und die mitgeänderten Sätze (auch nachgezogene Aufwärmsätze; von Hand eingestellte bleiben aus). Erst beim Aufleuchten wechselt eine Zeile ihren Text, geänderte Zahlen rollen.
  - Die Zurück-Geste bekommt keine eigene Animation, weil iOS sie selbst zeigt.
- Hosting über GitHub Pages. Die Adresse soll sich nicht mehr ändern, weil der Speicher an sie gebunden ist.
- Erst auf dem Home-Bildschirm installieren, dann eintragen: Safari und die installierte App haben getrennte Speicher.

## 7. Roadmap

### Phase 0 – Test auf dem iPhone
- [ ] Repo öffentlich stellen und GitHub Pages aktivieren
- [ ] Offline-Start, Wake Lock, Pausentimer und Teilen einer Datei prüfen

### Phase 1 – Erste Version
- [x] Datenmodell, Speicher, Plan-Import und Demo-Plan
- [x] Trainingsansicht mit „Vorher“-Werten und Pausentimer
- [x] Progressionsempfehlungen mit Tests
- [x] Verlauf und Korrekturen
- [x] Manuelle Sicherung, Wiederherstellung und CSV-Export

### Phase 2 – Persönlicher Plan
- [ ] Übungen, Startgewichte, Gewichtsstufen und Kurzvariante festlegen
- [ ] Als `plan.json` auf dem iPhone importieren (nicht ins Repo)

### Phase 3 – Auswertung
- [x] Ältere Trainings aus einer Datei übernehmen
- [x] Auswertung je Übung mit Kurven für geschätztes 1RM, Gewicht und Volumen
- [x] Markierung von Bestleistungen
- [x] Muskelgruppen erkennen, Netzdiagramm und Sätze je Muskel
- [x] Körperfigur, eingefärbt nach Sätzen je Muskel
- [ ] Gesamtverlauf über alle Trainings (Volumen, Wiederholungen, Dauer)

### Phase 4 – Komfort
- [x] Plan-Editor in der App und eigene Übungen

### Ideen, falls einmal Tokens übrig sind
Nicht dringend. Erst umsetzen, wenn die Person es sagt.
- [ ] Konfetti nach einer abgeschlossenen Übung und ein größerer Effekt beim Beenden des Trainings. Über `animate()` in `ui/motion.js` (achtet auf „Bewegung reduzieren“), ohne etwas aufzuhalten und ohne Tipps abzufangen.

## 8. Nicht vorgesehen

- OneDrive- oder andere Cloud-Anbindung
- Pausentimer über Push-Nachrichten
- Eigener Server oder mitgelieferter Schlüssel für die KI
- Benutzerkonten, mehrere Nutzer, Synchronisation zwischen Geräten
