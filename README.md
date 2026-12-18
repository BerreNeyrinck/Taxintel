# Taxintel
AI for Business

Slimme app voor taxichauffeurs: events op de kaart, A*-route naar een event en AI-voorspelling van drukke plaatsen.

## Documentatie

| Document | Voor wie | Inhoud |
|---|---|---|
| [README](README.md) (dit bestand) | Ontwikkelaars | Structuur, starten, aanmelden, iRail-endpoints |
| [Runbook](docs/RUNBOOK.md) | Wie de omgeving draait | Configuratie (`.env`), opstarten, controleren, beheer, deployen, back-up, problemen oplossen |
| [Gebruikershandleiding](docs/HANDLEIDING.md) | Chauffeurs | Account, kaart, slimme route, kalender, favorieten, instellingen |
| [Databaseschema](database/SCHEMA.md) | Ontwikkelaars | Collecties, velden en indexen in MongoDB |
| [Frontend](frontend/README.md) | Ontwikkelaars | Angular-app, pagina's en mappenstructuur |

## Structuur

```
frontend/   Angular 18 + Leaflet (heatmap, aanbevolen route, stadskalender) - zie frontend/README.md
backend/    Express API op poort 8000; Python FastAPI/AI-service op poort 8001
database/   MongoDB init (validators + indexen) en SCHEMA.md
```

## Omgeving starten

Vereist: Docker Desktop.

```bash
# Vul eerst .env in (sjabloon en uitleg: docs/RUNBOOK.md)
docker compose up --build         # frontend, backend, mongo
docker compose --profile tools up # + mongo-express (DB bekijken)
```

| Service | URL |
|---|---|
| Frontend | http://localhost:4200 |
| Express-backend | http://localhost:8000 |
| FastAPI/AI-service | http://localhost:8001 (docs: `/docs`) |
| MongoDB | `mongodb://localhost:27017` |
| mongo-express | http://localhost:8081 |

Zolang `frontend/package.json` of `backend/app/main.py` nog niet bestaan, blijven die containers wachten in plaats van te crashen.

De database wordt alleen bij de **eerste** start geïnitialiseerd. Schema gewijzigd? `docker compose down -v` (wist de data) en opnieuw `up`.

## Frontend

Angular 18-app in `frontend/`, details in [`frontend/README.md`](frontend/README.md).

| Route | Pagina |
|---|---|
| `/` | Homepagina chauffeur: heatmap van drukke zones in Antwerpen, locatie van de chauffeur, aanbevolen route langs de drukke zones, stadskalender met events |
| `/route-finder` | Eerste routeplanner (prototype) |

De homepage haalt events via `/api/events`; bij een onbereikbaar backend-endpoint gebruikt `CityDataService`
tijdelijk mockdata. AI-hotspots worden via `/ai/hotspots` geladen.

Lokaal zonder Docker: `cd frontend && npm install && npm start`.

`main.html` en `home.html` in de hoofdmap zijn de oorspronkelijke HTML-prototypes; de Angular-app is de versie om op verder te bouwen.

## Aanmelden en wachtwoord vergeten

Chauffeurs maken een account op `/register` en melden aan op `/login`. Accounts staan in de MongoDB-collectie `drivers`.
Het e-mailadres wordt (nog) niet bevestigd met een mail. Een account aanmaken kan ook met

```bash
docker compose exec backend npm run driver-link -- sam@example.com "Sam Peeters"
```

Dat toont een eenmalige link waarmee de chauffeur zelf een wachtwoord kiest. Voor een bestaand account werkt hetzelfde
commando (zonder naam) als reset zonder mail.

"Wachtwoord vergeten?" stuurt die link per mail. Zet daarvoor in `.env`:

```env
SMTP_HOST=smtp.office365.com
SMTP_PORT=587
SMTP_USER=naam@example.com
SMTP_PASS=
# Optioneel: afzender als die verschilt van SMTP_USER, en het adres van de app (standaard http://localhost:4200)
MAIL_FROM=
APP_URL=
```

Zonder `SMTP_HOST` werkt alles behalve het versturen van mails.

### Sessietokens (JWT_SECRET, verplicht)

Sessies zijn getekende JWT's (JWS, HS256). Zonder sleutel starten de backend en `docker compose` niet. Zet in `.env`
een willekeurige waarde van minstens 32 tekens, en deel die nooit (wie hem kent, kan zich als elke chauffeur aanmelden):

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

```env
JWT_SECRET=<plak hier de uitvoer>
```

De Express-backend en de FastAPI-service gebruiken dezelfde sleutel. Een nieuwe sleutel meldt iedereen af.

Alle code staat in `backend/express_server/auth/` (FastAPI: `backend/app/auth.py`):

| Wat | Hoe |
|---|---|
| Wachtwoorden | Argon2id (19 MiB, 2 passes, OWASP), 12 tot 128 tekens. Oudere scrypt-hashes werken nog en worden bij de volgende aanmelding automatisch omgezet |
| Sessie | Getekende JWT (HS256, `iss`/`aud`/`exp`, enkel ids, geen persoonsgegevens) in een HttpOnly + SameSite=Strict cookie, 12 uur. De sessie staat ook in MongoDB, dus afmelden of een reset maakt de token meteen ongeldig |
| Token controleren | Enkel HS256 (nooit `alg: none`), handtekening, issuer, audience en vervaldatum; daarna moet de sessie nog bestaan |
| HTTP | Security headers via helmet (CSP `default-src 'none'`, `X-Frame-Options: DENY`, nosniff, no-referrer), max. 20 kB per request |
| Resetlink | 30 minuten geldig, werkt één keer; daarna is de chauffeur overal afgemeld |
| Tokens | in de database staat enkel de hash |
| Raden van wachtwoorden | max. 10 foute pogingen per account en 50 per IP per kwartier |
| Bestaat dit account? | aanmelden en "wachtwoord vergeten" verraden het niet; registreren wel ("heeft al een account"), daarom max. 20 pogingen per IP per uur |

Een nieuwe route beveiligen: `app.get('/api/...', requireDriver, ...)` in `app.js`, de chauffeur staat dan in `req.driver`.

De FastAPI-service (`/ai/...`, poort 8001) vraagt nu ook een aangemelde chauffeur, behalve `/health`. In de app gaat dat
vanzelf via de cookie. In `/docs` of met curl: meld je aan in de app, kopieer de waarde van de `taxintel`-cookie
(DevTools → Application → Cookies) en gebruik ze als `Authorization: Bearer <token>` (knop *Authorize* in `/docs`).

## Tests

| Deel | Commando | Wat |
|---|---|---|
| Express-backend | `cd backend/express_server && npm install && npm test` | aanmelden, registreren, reset, JWT (vervalst, verlopen, `alg: none`, ander algoritme), Argon2id + upgrade van scrypt, CSRF, rate limits, security headers, favorieten |
| FastAPI | `cd backend && pip install -r requirements.txt -r requirements-dev.txt && python -m pytest` | token-controle op `/irail` en `/hotspots`, Node-token geldig in Python, tijdparser, iRail-omzetting, hotspot-model |
| Frontend | `cd frontend && npm test` | aanmelden, account, sessie-afloop (ook voor `/ai`), foutmeldingen, kaart- en tijd-hulpfuncties |

De Express-tests hebben een lege wegwerp-MongoDB nodig:

```bash
docker run --rm -d --name taxintel-test-mongo -p 127.0.0.1:27018:27017 mongo:8.0
```

## Treindata (iRail) - drukte rond stations

Via de [iRail API](https://docs.irail.be/) (live NMBS-data, gratis, geen API-key) volgt de backend aankomsten en vertrekken
in de stations op. Elke aankomende trein = reizigers die uitstappen = mogelijke taxiklanten. Vertragingen en geschrapte
treinen maken dat nog sterker (gestrande reizigers). Daaruit berekent de backend per station en tijdvenster hoe druk het is.

Wat er in MongoDB komt (details: [`database/SCHEMA.md`](database/SCHEMA.md)):

| Collectie | Inhoud |
|---|---|
| `transitHubs` | Alle Belgische stations met locatie (`source: "irail"`, `externalId` = station-id) |
| `trainMovements` | 1 document per trein per station per richting: gepland/verwacht uur, vertraging, geschrapt, treintype, bezetting, uur en weekdag (features voor het AI-model) |
| `transitDisturbances` | Storingen en geplande werken, gekoppeld aan de stations die erin vernoemd worden |

### Instellen (`.env`)

```env
# Station-ids om op te volgen, komma-gescheiden, zonder spaties. Leeg = ingebouwde lijst (Antwerpen, Brussel, Gent, ...)
IRAIL_STATIONS=BE.NMBS.008821006,BE.NMBS.008821121,BE.NMBS.008821196,BE.NMBS.008821063,BE.NMBS.008821089,BE.NMBS.008894839
# Elke N minuten automatisch de komende 2 uur ophalen (0 = uit)
IRAIL_COLLECT_EVERY_MIN=15
# Optioneel: User-Agent met contactinfo (vraagt iRail)
IRAIL_USER_AGENT=
```

We werken momenteel enkel in **Antwerpen stad**:

| Station-id | Station |
|---|---|
| `BE.NMBS.008821006` | Antwerpen-Centraal |
| `BE.NMBS.008821121` | Antwerpen-Berchem |
| `BE.NMBS.008821196` | Antwerpen-Zuid |
| `BE.NMBS.008821063` | Antwerpen-Luchtbal |
| `BE.NMBS.008821089` | Antwerpen-Noorderdokken |
| `BE.NMBS.008894839` | Antwerpen-Linkeroever |
| `BE.NMBS.008821071` | Ekeren (district, optioneel) |
| `BE.NMBS.008824158` | Hoboken-Polder (district, optioneel) |

Antwerpen-Dam, -Oost en -Haven laten we weg: daar komen (bijna) geen reizigerstreinen. Andere ids opzoeken: `GET /irail/stations`.
Na een wijziging in `.env`: `docker compose up -d ai`.

### Endpoints

Interactieve Express-health: http://localhost:8000/api/health

Interactieve iRail/AI-documentatie (alles uitproberen): http://localhost:8001/docs

| Methode | Endpoint | Wat |
|---|---|---|
| `GET` | `/health` | Backend en database bereikbaar? |
| `GET` | `/irail/crowding` | Drukte per station per tijdvenster (zie hieronder) |
| `GET` | `/irail/movements` | Ruwe treinbewegingen (trainingsdata voor het AI-model) |
| `GET` | `/irail/stations` | Stations met locatie; `?tracked=true` = enkel de opgevolgde stations |
| `GET` | `/irail/disturbances` | Actieve storingen en geplande werken; `?station=<id>` om te filteren |
| `POST` | `/irail/collect` | Nu meteen een ophaalronde draaien; `?hours=1..6` = hoeveel uur vooruit. **Niet via de adresbalk** (dat is een GET → `Method Not Allowed`), wel via `/docs` op `http://localhost:8001/docs` → *Try it out* of `curl -X POST "http://localhost:8001/irail/collect?hours=1"` |

Parameters van `/irail/crowding` en `/irail/movements`:

Alle parameters zijn optioneel. Laat je er een weg, dan geldt de waarde in de laatste kolom.

| Parameter | Geldige waarden | Als je hem weglaat |
|---|---|---|
| `from` | een tijd (zie hieronder) | crowding: `-1h` (1 uur geleden), movements: geen ondergrens |
| `to` | een tijd (zie hieronder) | crowding: `3h` (binnen 3 uur), movements: geen bovengrens |
| `station` | station-id, bv. `BE.NMBS.008821006` | alle stations |
| `bucket` | minuten per tijdvenster, `5`..`1440` (enkel crowding) | `60` |
| `limit` | max aantal records, `1`..`20000` (enkel movements) | `1000` |

Een tijd (`from`, `to`) schrijf je als:

| Vorm | Voorbeeld | Betekenis |
|---|---|---|
| `now` | `now` | nu |
| relatief | `-1h`, `-30m`, `3h`, `1d` | 1 uur geleden, 30 min geleden, binnen 3 uur, binnen 1 dag (`m`/`h`/`d`; zonder teken = in de toekomst) |
| datum/tijd | `2026-10-30T17:00` | 30 oktober 17:00, Brusselse tijd |
| datum/tijd met tijdzone | `2026-10-30T17:00%2B01:00` | idem; in een URL moet `+` als `%2B` (of laat de tijdzone gewoon weg) |
| datum | `2026-10-30` | 30 oktober 00:00, Brusselse tijd |

Tekst zoals `1 uur geleden` werkt niet en geeft een `422` met uitleg.

Voorbeelden:

```
http://localhost:8001/irail/crowding
http://localhost:8001/irail/crowding?station=BE.NMBS.008821006&bucket=30
http://localhost:8001/irail/crowding?from=-1h&to=3h&station=BE.NMBS.008821006&bucket=60
http://localhost:8001/irail/crowding?from=2026-10-30T17:00&to=2026-10-30T23:00&bucket=15
http://localhost:8001/irail/movements?station=BE.NMBS.008821121&limit=200
http://localhost:8001/irail/stations?tracked=true
```

Een record van `/irail/crowding`:

```json
{
  "stationId": "BE.NMBS.008821006",
  "stationName": "Antwerpen-Centraal",
  "location": { "type": "Point", "coordinates": [4.421101, 51.2172] },
  "bucketStart": "2026-10-30T16:00:00+01:00",
  "bucketEnd": "2026-10-30T17:00:00+01:00",
  "arrivals": 29,
  "departures": 28,
  "longDistanceArrivals": 14,
  "delayedArrivals": 1,
  "canceled": 0,
  "highOccupancyDepartures": 3,
  "mediumOccupancyDepartures": 5,
  "avgDelayS": 42,
  "maxDelayS": 720,
  "disturbances": [],
  "crowdIndex": 41.75,
  "score": 0.443,
  "level": "medium"
}
```

`crowdIndex` is een eenvoudige, uitlegbare formule (aankomsten, extra gewicht voor IC/internationale treinen, vertragingen
van 10 min of meer, schrappingen, bezetting; zie `backend/app/irail/crowding.py`). `score` (0..1) is **relatief** t.o.v.
het drukste venster in hetzelfde resultaat; `level` is `low` / `medium` / `high`. Zolang er weinig historiek is, zijn de
eerste en laatste vensters onvolledig.

### Command line (ophalen en exporteren naar JSON)

```bash
docker compose exec ai python -m app.irail collect --hours 3                  # 1 ophaalronde
docker compose exec ai python -m app.irail export crowding --bucket 30 --out crowding.json
docker compose exec ai python -m app.irail export movements --station BE.NMBS.008821006 --out centraal.json
docker compose exec ai python -m app.irail export stations --out stations.json
docker compose exec ai python -m app.irail export disturbances --out storingen.json
docker compose exec ai python -m app.irail collect --dry-run --out test.json  # zonder database, test van de API
```

`export` kent ook `--from`, `--to` en `--station`, met dezelfde tijden als de API. Gebruik bij een min-teken
een `=`: `--from=-1h --to=3h` (`--from -1h` ziet argparse als een optie). De JSON-bestanden komen in `backend/` (bind mount).
