# Runbook - TaxIntel

Dit runbook beschrijft hoe je TaxIntel installeert, opstart, beheert en herstelt. Het is bedoeld voor wie de omgeving
draait (teamleden, docenten, beheerders). Voor het gebruik van de app zelf: zie de [gebruikershandleiding](HANDLEIDING.md).

> **Beveiliging (PR #39).** Een deel van dit runbook hoort bij PR #39 (`feature/security-tests`): Argon2id-wachtwoorden,
> JWT-sessies en aanmelden verplicht op de FastAPI-service. Die stukken zijn gemarkeerd met **[na PR #39]**. Zolang die
> PR niet gemerged is, geldt de oude situatie (scrypt-wachtwoorden, FastAPI zonder aanmelding, geen `JWT_SECRET`).

## Inhoud

1. [Architectuur in het kort](#1-architectuur-in-het-kort)
2. [Vereisten](#2-vereisten)
3. [Configuratie (`.env`)](#3-configuratie-env)
4. [Opstarten en stoppen](#4-opstarten-en-stoppen)
5. [Controleren of alles draait](#5-controleren-of-alles-draait)
6. [Dagelijks beheer](#6-dagelijks-beheer)
7. [Deployen naar een server](#7-deployen-naar-een-server)
8. [Back-up en herstel](#8-back-up-en-herstel)
9. [Problemen oplossen](#9-problemen-oplossen)
10. [Tests](#10-tests)

## 1. Architectuur in het kort

```
 Browser ──> frontend (Angular, :4200)
               ├── /api/* ──> backend (Express, :8000) ──┐
               └── /ai/*  ──> ai (FastAPI, :8001)  ──────┤──> mongo (MongoDB 8, :27017)
                                    │                    │
                                    └── iRail API (treinen, extern)
 mongo-express (:8081, optioneel) ───────────────────────┘
```

| Service (compose) | Code | Poort op je pc | Taak |
|---|---|---|---|
| `frontend` | `frontend/` | 4200 | Angular 18-app met Leaflet-kaart. In dev stuurt `proxy.conf.json` `/api` naar `backend` en `/ai` naar `ai` |
| `backend` | `backend/express_server/` | 8000 | Express 5: aanmelden, sessies, favorieten, events (`/api/...`) |
| `ai` | `backend/app/` | 8001 | FastAPI: iRail-treindata (`/irail/...`) en AI-hotspots (`/hotspots`), docs op `/docs` |
| `mongo` | `database/init/` | 27017 (enkel 127.0.0.1) | MongoDB 8.0 met validators en indexen |
| `mongo-express` | - | 8081 (enkel 127.0.0.1) | Database bekijken, enkel met `--profile tools` |

Belangrijke datastromen:

- **Events**: bij elke start van `backend` worden de events uit `backend/events.json` in de collectie `events` gezet
  (upsert, dus geen dubbels). Nieuwe events scrapen kan met `app.scrapers.allevents` (zie [6.3](#63-events-bijwerken)).
- **Treinen**: `ai` haalt elke `IRAIL_COLLECT_EVERY_MIN` minuten de komende 2 uur op bij iRail en bewaart ze in `trainMovements`.
- **Hotspots**: `/hotspots` berekent op aanvraag een score per zone uit events, treinen en historiek.

## 2. Vereisten

| Wat | Versie | Waarvoor |
|---|---|---|
| Docker Desktop (of Docker Engine + Compose v2) | recent | Alles draaien |
| Git | recent | Code ophalen |
| Node.js | 22 | Enkel om zonder Docker te draaien of tests te runnen |
| Python | 3.12 | Enkel om de FastAPI-tests of scripts lokaal te draaien |

Op Windows: zet het project bij voorkeur niet in een OneDrive-map die synchroniseert tijdens het werken; dat maakt
bind mounts en `node_modules` traag. Hot reload werkt via polling (`--poll 2000`, `WATCHFILES_FORCE_POLLING`).

## 3. Configuratie (`.env`)

Alle instellingen staan in één bestand `.env` in de hoofdmap. Het staat in `.gitignore`: **nooit committen**.
Maak het aan op basis van onderstaand sjabloon.

```env
# --- MongoDB (verplicht) ---
MONGO_DB=taxintel
MONGO_ROOT_USER=root
MONGO_ROOT_PASSWORD=<sterk wachtwoord>
MONGO_APP_USER=taxintel_app
MONGO_APP_PASSWORD=<ander sterk wachtwoord>

# --- Sessies (verplicht na PR #39) ---
# Minstens 32 willekeurige tekens. Genereren:
#   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
JWT_SECRET=

# --- Adres van de app (links in mails, toegelaten origin) ---
APP_URL=http://localhost:4200

# --- Mail voor "wachtwoord vergeten" (optioneel) ---
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
MAIL_FROM=

# --- iRail (optioneel) ---
IRAIL_STATIONS=BE.NMBS.008821006,BE.NMBS.008821121,BE.NMBS.008821196,BE.NMBS.008821063,BE.NMBS.008821089,BE.NMBS.008894839
IRAIL_COLLECT_EVERY_MIN=15
IRAIL_USER_AGENT=

# --- Externe API-keys (optioneel, nog niet overal gebruikt) ---
GOOGLE_MAPS_API_KEY=
EVENTS_API_KEY=
DELIJN_API_KEY=
ILINE_API_KEY=

# --- Poorten (optioneel, standaardwaarden) ---
# FRONTEND_PORT=4200
# BACKEND_PORT=8000
# AI_PORT=8001
# MONGO_PORT=27017
# MONGO_EXPRESS_PORT=8081
# MONGO_EXPRESS_USER=admin
# MONGO_EXPRESS_PASSWORD=admin
```

| Variabele | Verplicht | Uitleg |
|---|---|---|
| `MONGO_DB`, `MONGO_APP_USER`, `MONGO_APP_PASSWORD` | ja | Database en de app-gebruiker (enkel `readWrite` op deze database). Zonder stopt `backend` meteen met `Missing required environment variable` |
| `MONGO_ROOT_USER`, `MONGO_ROOT_PASSWORD` | ja | Root-account, enkel gebruikt bij de eerste start en door mongo-express |
| `JWT_SECRET` | ja **[na PR #39]** | Tekent de sessietokens (HS256). Express en FastAPI gebruiken dezelfde waarde. Zonder weigert `docker compose` te starten. Een nieuwe waarde meldt iedereen af. Wie hem kent, kan zich als elke chauffeur voordoen |
| `APP_URL` | nee | Adres waarop chauffeurs de app openen; komt in de resetlinks. Standaard `http://localhost:4200` |
| `SMTP_*`, `MAIL_FROM` | nee | Zonder `SMTP_HOST` werkt alles behalve mails versturen |
| `IRAIL_STATIONS` | nee | Op te volgen stations, komma-gescheiden zonder spaties. Leeg = ingebouwde lijst |
| `IRAIL_COLLECT_EVERY_MIN` | nee | Elke N minuten treindata ophalen; `0` = uit (standaard) |
| `IRAIL_USER_AGENT` | nee | User-Agent met contactinfo, zoals iRail vraagt |

**Let op:** de MongoDB-gebruikers worden enkel aangemaakt bij de **eerste** start (lege volume). Wachtwoorden achteraf
wijzigen in `.env` werkt dus niet vanzelf: zie [9. Problemen oplossen](#9-problemen-oplossen).

Na een wijziging in `.env`: herstart de betrokken service, bv. `docker compose up -d backend ai`.

## 4. Opstarten en stoppen

Alle commando's vanuit de hoofdmap van het project.

| Wat | Commando |
|---|---|
| Eerste keer / na wijziging aan een Dockerfile of `package.json` | `docker compose up --build` |
| Opstarten op de achtergrond | `docker compose up -d` |
| Met mongo-express erbij | `docker compose --profile tools up -d` |
| Logs volgen (alles / één service) | `docker compose logs -f` / `docker compose logs -f backend` |
| Status bekijken | `docker compose ps` |
| Eén service herstarten | `docker compose restart ai` |
| Stoppen (data blijft) | `docker compose down` |
| Stoppen **en database wissen** | `docker compose down -v` |

De eerste start duurt een paar minuten: `npm install` draait in de containers en MongoDB voert de init-scripts uit.
`backend` en `ai` wachten tot de healthcheck van `mongo` groen is.

Lokaal zonder Docker (enkel voor ontwikkeling, MongoDB moet wel draaien):

```bash
cd backend/express_server && npm install && node --watch server.js   # leest ../../.env, MONGO_HOST=localhost
cd backend && pip install -r requirements.txt && MONGO_URI=... uvicorn app.main:app --port 8001 --reload
cd frontend && npm install && npm start                                # proxy.conf.json: pas targets aan naar localhost
```

## 5. Controleren of alles draait

| Controle | Verwacht resultaat |
|---|---|
| `docker compose ps` | `frontend`, `backend`, `ai`, `mongo` staan op *running*; `mongo` is *healthy* |
| http://localhost:8000/api/health | `{"ok":true}` (backend en database bereikbaar; `503` als MongoDB weg is) |
| http://localhost:8001/health | `{"status":"ok"}` |
| http://localhost:8001/docs | Swagger-pagina van de FastAPI-service |
| http://localhost:4200 | Aanmeldpagina van TaxIntel |
| `docker compose logs backend` | `Connected to MongoDB ...`, `Seeded N of M events`, `API listening on :8000` |
| `docker compose logs ai` | Bij `IRAIL_COLLECT_EVERY_MIN > 0`: regelmatig `iRail: {...}` |

Snelle rooktest na een deploy:

1. Maak een account op `/register` (of met `driver-link`, zie [6.1](#61-chauffeurs-beheren)) en meld aan.
2. De kaart toont events en (na enkele ophaalrondes) AI-hotspots.
3. Zet een ster bij een event, open *Mijn account* en controleer dat het event daar staat.
4. Meld af en controleer dat `/` terugstuurt naar `/login`.

## 6. Dagelijks beheer

### 6.1 Chauffeurs beheren

Er is (nog) geen beheerscherm. Accounts staan in de collectie `drivers`.

```bash
# Nieuw account met eenmalige link waarmee de chauffeur zelf een wachtwoord kiest
docker compose exec backend npm run driver-link -- sam@example.com "Sam Peeters"

# Bestaand account: zelfde commando zonder naam = resetlink zonder mail
docker compose exec backend npm run driver-link -- sam@example.com
```

De link is 30 minuten geldig en werkt één keer. Na een reset is de chauffeur overal afgemeld.

Een account blokkeren of verwijderen gebeurt in de database (mongo-express of `mongosh`). Verwijder dan ook de
sessies van die chauffeur in `sessions`, anders blijft een open sessie werken tot ze verloopt (12 uur).

Iedereen afmelden: leeg de collectie `sessions`. **[na PR #39]** Of zet een nieuwe `JWT_SECRET` en herstart `backend` en `ai`.

### 6.2 Treindata (iRail)

```bash
docker compose exec ai python -m app.irail collect --hours 3                 # nu één ophaalronde
docker compose exec ai python -m app.irail collect --dry-run --out test.json # test zonder database
docker compose exec ai python -m app.irail export crowding --bucket 30 --out crowding.json
```

Uitvoerbestanden komen in `backend/` (bind mount). iRail laat max. ongeveer 3 requests per seconde toe; zet
`IRAIL_COLLECT_EVERY_MIN` daarom niet lager dan nodig (15 is een goede waarde). `trainMovements` ruimt zichzelf op
na 180 dagen (TTL-index). Meer uitleg en alle endpoints: [README](../README.md#treindata-irail---drukte-rond-stations).

### 6.3 Events bijwerken

```bash
# Scrape allevents.in (enkel voor de demo) en zet de events meteen in MongoDB
docker compose exec ai python -m app.scrapers.allevents --city antwerp --pages 2 --mongo

# Of naar een bestand, en daarna backend/events.json vervangen (wordt bij elke start van backend ingeladen)
docker compose exec ai python -m app.scrapers.allevents --city antwerp --pages 2 --out events.json
```

De scraper is bedoeld voor de demo, niet voor productie (respecteer de voorwaarden van de bron).

### 6.4 Database bekijken

- mongo-express: `docker compose --profile tools up -d mongo-express` en open http://localhost:8081
  (standaard `admin` / `admin`, wijzig dit met `MONGO_EXPRESS_USER` / `MONGO_EXPRESS_PASSWORD`).
- Shell: `docker compose exec mongo mongosh -u "$MONGO_ROOT_USER" -p --authenticationDatabase admin taxintel`

Het schema staat in [`database/SCHEMA.md`](../database/SCHEMA.md).

### 6.5 Schema wijzigen

De init-scripts in `database/init/` draaien enkel op een lege database. Twee opties:

- **Ontwikkeling:** `docker compose down -v` en opnieuw `docker compose up` (wist alle data, ook accounts).
- **Data behouden:** pas de validator aan met `db.runCommand({ collMod: "<collectie>", validator: {...} })` in `mongosh`,
  en maak nieuwe indexen met `createIndex`. Neem de wijziging ook op in `01-schema.js` voor nieuwe installaties.

## 7. Deployen naar een server

De huidige `docker-compose.yml` is een **ontwikkelomgeving** (hot reload, bind mounts, `ng serve`). Voor een demo- of
productieserver:

1. **Server**: Linux-VM met Docker en Compose, poort 80/443 open, de rest dicht.
2. **Code**: `git clone` en `git checkout main` (of een tag).
3. **`.env`**: sterke, unieke wachtwoorden; **[na PR #39]** een eigen `JWT_SECRET`; `APP_URL` = het publieke https-adres;
   `SMTP_*` invullen als "wachtwoord vergeten" moet werken.
4. **Images in productiemodus** (de Dockerfiles hebben die targets al):
   - frontend: target `prod` (nginx met de gebouwde Angular-app);
   - ai: target `prod` (code in de image, niet-root gebruiker, geen `--reload`);
   - backend: de Dockerfile start `node server.js` (gebruik in productie geen `--watch` en geen bind mount).
5. **Reverse proxy**: `frontend/nginx.conf` serveert nu enkel de Angular-app. Voeg `/api/` (naar `backend:8000`) en
   `/ai/` (naar `ai:8000`, zonder `/ai`-prefix) toe, of zet er een proxy zoals Caddy/Traefik voor. Frontend, `/api` en
   `/ai` moeten op **hetzelfde domein** draaien: de sessiecookie is `SameSite=Strict` en de backend controleert de origin.
6. **HTTPS** verplicht (Let's Encrypt via Caddy/Traefik of certbot).
7. **Niet publiek openzetten**: MongoDB (27017), mongo-express (8081) en de FastAPI-docs als dat niet nodig is.
8. **CORS**: zet `CORS_ORIGINS` voor `ai` op het publieke adres.

Een nieuwe versie uitrollen:

```bash
git pull
docker compose build
docker compose up -d          # herstart enkel gewijzigde services
docker compose ps && curl -fsS https://<domein>/api/health
```

Terugrollen: `git checkout <vorige tag of commit>` en dezelfde stappen. Maak vóór een schemawijziging altijd een back-up.

## 8. Back-up en herstel

```bash
# Back-up (gecomprimeerd archief in de huidige map)
docker compose exec -T mongo sh -c 'mongodump -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" \
  --authenticationDatabase admin --db "$MONGO_DB" --archive --gzip' > taxintel-$(date +%F).archive.gz

# Herstel (overschrijft de bestaande collecties)
docker compose exec -T mongo sh -c 'mongorestore -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" \
  --authenticationDatabase admin --archive --gzip --drop' < taxintel-2026-12-13.archive.gz
```

Bewaar back-ups buiten de server en versleuteld: ze bevatten e-mailadressen en wachtwoord-hashes.
Collecties met een TTL (`sessions`, `passwordResets`, `driverPositions`, `hotspotPredictions`, `routes`) hoeven niet
per se mee; ze worden vanzelf opnieuw opgebouwd.

## 9. Problemen oplossen

| Symptoom | Oorzaak | Oplossing |
|---|---|---|
| `docker compose up` stopt met `Zet JWT_SECRET in .env` **[na PR #39]** | `JWT_SECRET` ontbreekt | Genereer een waarde van min. 32 tekens (zie [3](#3-configuratie-env)) en zet ze in `.env` |
| `backend` stopt met `Missing required environment variable: MONGO_...` | `.env` onvolledig of niet in de hoofdmap | Vul `MONGO_DB`, `MONGO_APP_USER`, `MONGO_APP_PASSWORD` in |
| `backend`/`ai` loggen `Authentication failed` | Wachtwoorden in `.env` gewijzigd na de eerste start; de gebruiker in MongoDB heeft nog het oude | Zet het oude wachtwoord terug, of wijzig het in MongoDB (`db.changeUserPassword`), of in ontwikkeling: `docker compose down -v` |
| `backend`/`ai` blijven hangen op *waiting* | `mongo` nog niet healthy (eerste start duurt even) | `docker compose logs mongo`; wacht tot de healthcheck groen is |
| Schemawijziging in `database/init/` heeft geen effect | Init draait enkel op een lege volume | Zie [6.5](#65-schema-wijzigen) |
| `port is already allocated` | Poort 4200/8000/8001/27017 is al in gebruik | Stop het andere programma of zet bv. `FRONTEND_PORT=4300` in `.env` |
| Frontend toont een blanco pagina of `Cannot GET /` | `npm install` loopt nog in de container | `docker compose logs -f frontend`; wacht op `Compiled successfully` |
| Wijzigingen in de code worden niet opgepikt (Windows) | Bestandsevents komen niet door de bind mount | Polling staat aan; herstart de service. Werk liefst niet in een OneDrive-map |
| Na `npm install` op je pc rare fouten in de container | `node_modules` van Windows botst met Linux | `node_modules` zitten in een aparte volume; `docker compose down` en `docker volume rm taxintel_backend_node_modules taxintel_frontend_node_modules` |
| Kaart toont mockdata i.p.v. echte events | `/api/events` onbereikbaar of je bent niet aangemeld | Controleer `/api/health` en meld opnieuw aan |
| Geen AI-hotspots op de kaart | Nog geen treindata of `ai` onbereikbaar | Zet `IRAIL_COLLECT_EVERY_MIN=15` of draai `collect`; controleer http://localhost:8001/health |
| `401` op `/ai/...` in `/docs` of curl **[na PR #39]** | De FastAPI-service vraagt een aangemelde chauffeur | Kopieer de `taxintel`-cookie uit DevTools en gebruik ze als `Authorization: Bearer <token>` (knop *Authorize* in `/docs`) |
| `Method Not Allowed` op `/irail/collect` | Geopend via de adresbalk (GET) | Gebruik `POST`: via `/docs` → *Try it out* of `curl -X POST` |
| `422` op `/irail/crowding` | Ongeldige tijd in `from`/`to` | Gebruik `now`, `-1h`, `3h` of `2026-10-30T17:00`; een `+` in een URL wordt `%2B` |
| "Wachtwoord vergeten" stuurt geen mail | `SMTP_HOST` leeg of verkeerde login | `docker compose logs backend`; of gebruik `driver-link` als noodoplossing |
| Chauffeur krijgt "Te veel pogingen" | Rate limit: 10 foute pogingen per account of 50 per IP per kwartier | 15 minuten wachten, of `docker compose restart backend` (de tellers staan in het geheugen) |
| Iedereen werd plots afgemeld | Sessies verlopen na 12 uur, of **[na PR #39]** `JWT_SECRET` gewijzigd | Normaal gedrag; opnieuw aanmelden |

Logs van de laatste 15 minuten van alle services: `docker compose logs --since 15m`.

## 10. Tests

| Deel | Commando |
|---|---|
| Express-backend | `docker run --rm -d --name taxintel-test-mongo -p 127.0.0.1:27018:27017 mongo:8.0` en daarna `cd backend/express_server && npm install && npm test` |
| FastAPI | `cd backend && pip install -r requirements.txt && python -m pytest` (**[na PR #39]** ook `-r requirements-dev.txt`) |
| Frontend | `cd frontend && npm test` (Karma + Jasmine, Chrome nodig) |

Draai de tests voor elke merge naar `main`.
