# Gebruikershandleiding - TaxIntel

TaxIntel helpt taxichauffeurs in **Antwerpen** om te zien waar het straks druk wordt: events, treinen die aankomen in
de stations en AI-voorspellingen van drukke zones. De app stelt een slimme route voor langs die zones.

Deze handleiding is voor chauffeurs. Voor installatie en beheer: zie het [runbook](RUNBOOK.md).

> De app is een prototype voor het vak *AI for Business*. Sommige onderdelen tonen nog demodata; die zijn in deze
> handleiding gemarkeerd met *(demo)*.

## Inhoud

1. [Aan de slag](#1-aan-de-slag)
2. [Account maken en aanmelden](#2-account-maken-en-aanmelden)
3. [De startpagina](#3-de-startpagina)
4. [De kaart](#4-de-kaart)
5. [Slimme route en een rit rijden](#5-slimme-route-en-een-rit-rijden)
6. [Stadskalender en eigen agenda](#6-stadskalender-en-eigen-agenda)
7. [Favorieten](#7-favorieten)
8. [Meldingen](#8-meldingen)
9. [Instellingen en taal](#9-instellingen-en-taal)
10. [Veelgestelde vragen](#10-veelgestelde-vragen)

## 1. Aan de slag

- Open de app in een recente browser (Chrome, Edge, Firefox of Safari) op het adres dat je beheerder je gaf, lokaal
  is dat http://localhost:4200.
- Werkt op een computer en op een tablet of smartphone.
- De app gebruikt je positie niet automatisch: in het prototype zet je je positie zelf door op de kaart te klikken.

## 2. Account maken en aanmelden

### Account maken

1. Klik op de aanmeldpagina op **Nieuwe chauffeur? Maak een account**.
2. Vul je **volledige naam**, je **e-mailadres** en een **wachtwoord** in.
   Het wachtwoord heeft **12 tot 128 tekens**. Tip: een korte zin is sterk en makkelijk te onthouden.
3. Klik op **Account maken**. Je bent meteen aangemeld.

Kreeg je van je beheerder een link? Open die en kies zelf je wachtwoord. De link werkt **30 minuten** en **één keer**.

### Aanmelden en afmelden

- Aanmelden: e-mailadres en wachtwoord, daarna **Aanmelden**.
- Je blijft **12 uur** aangemeld. Daarna vraagt de app opnieuw je wachtwoord.
- Afmelden: klik rechtsboven op je initialen (accountmenu) en kies **Afmelden**. Doe dit zeker op een gedeelde computer.

### Wachtwoord vergeten

1. Klik op **Wachtwoord vergeten?**.
2. Vul je e-mailadres in en klik op **Link versturen**.
3. Open de link in de mail (kijk ook in je spam) en kies een nieuw wachtwoord.

De link werkt 30 minuten en één keer. Na het wijzigen ben je op al je toestellen afgemeld.

### Foutmeldingen bij aanmelden

| Melding | Wat doen |
|---|---|
| *Verkeerd e-mailadres of wachtwoord.* | Controleer beide; na een paar pogingen: gebruik *Wachtwoord vergeten?* |
| *Te veel pogingen. Probeer het later opnieuw.* | Wacht een kwartier. Dit beschermt je account tegen raden |
| *Dit e-mailadres heeft al een account.* | Meld aan of vraag een nieuw wachtwoord aan |
| *Deze link is verlopen of al gebruikt.* | Vraag een nieuwe link aan |

## 3. De startpagina

Na het aanmelden zie je de startpagina:

```
┌──────────────────────────────────────────────┬───────────────────────┐
│ Goedemiddag, Sam      Vandaag €84  Ritten 12 │  Stadskalender        │
│                                              │  (week, events)       │
│                 KAART                        │                       │
│   heatmap · events · AI-hotspots · route     │  Slimme route         │
│                                              │  (stops, afstand)     │
│                                              │ [Start aanbevolen     │
│                                              │  route]               │
└──────────────────────────────────────────────┴───────────────────────┘
```

- **Bovenaan**: begroeting, je verdiensten en aantal ritten van vandaag *(demo: vaste waarden)*.
- **Kaart**: zie [4. De kaart](#4-de-kaart).
- **Rechts**: de stadskalender en de slimme route, met onderaan de knop **Start aanbevolen route**.
- **Bovenbalk**: logo (terug naar de startpagina), de bel met **meldingen** en je **accountmenu**.

## 4. De kaart

### Wat staat er op de kaart?

Open de **legende** om de symbolen te zien:

| Symbool | Betekenis |
|---|---|
| Eventlocatie | Plaats waar een event doorgaat (bv. Sportpaleis, Lotto Arena) |
| AI-hotspot | Zone waar het model meer vraag dan aanbod verwacht. Hoe intenser, hoe drukker |
| Aanbevolen | De slimme route langs de drukste zones |
| Heatmap *(demo)* | Gekleurde zones van drukte |

Klik op een eventlocatie of hotspot voor details: verwachte bezoekers, piekmoment voor ophalingen, de vraag
(*Veel vraag*, *Druk*, *Matig*) en waarom het druk wordt (bv. *Treinaankomsten*, *Nachtleven*, *eindigt om 23:00*).

### Knoppen op de kaart

| Knop | Wat |
|---|---|
| **Zoeken** | Zoek een zone of locatie, bv. *Sportpaleis* |
| **Centreer op mijn positie** | Kaart terug naar jouw positie |
| **Kaartlagen** | Lagen aan/uit zetten: AI-hotspots, Heatmap, Events, Aanbevolen route; en kaartstijl **Donker** of **Licht**. Staat er een laag uit, dan zie je dat aan het icoon |
| **Volledig scherm** | Kaart over het hele scherm |

### Vraagprognose

Met de kaart **Vraagprognose** kijk je vooruit: schuif de tijdlijn naar een later uur en de kaart toont de verwachte
drukte op dat moment. **Nu** zet ze terug. Met **Prognose tonen/verbergen** klap je de kaart in of uit.
Je kan ook in een popup op **Toon prognose om ...** klikken.

### Je positie verplaatsen *(demo)*

Klik ergens op de kaart om de chauffeur daarheen te verplaatsen. De aanbevolen route wordt dan opnieuw berekend.
Tijdens een rit kan dat niet: beëindig eerst de rit.

## 5. Slimme route en een rit rijden

Het blok **Slimme route** toont de voorgestelde route vanaf jouw positie langs de hotspots, op basis van de prognose
voor een bepaald tijdstip. Je ziet de stops, de **afstand**, de **rijtijd** en het aantal **hotspots**.

Een rit rijden:

1. Klik op **Start aanbevolen route**. Bovenaan verschijnt de navigatiebalk met de afstand tot de volgende stop.
2. Met **Pauze** en **Route hervatten** onderbreek je de rit; met **Stop** of het vierkantje naast de startknop beëindig je ze.
3. Kom je bij een hotspot, dan meldt de app *Hotspot bereikt*. Aan het einde volgt een nieuwe aanbeveling.

Goed om te weten:

- Verandert de prognose, dan past de app de route aan (*Route aangepast aan de nieuwe prognose*).
- Is de routeringsdienst onbereikbaar, dan zie je de route tijdelijk als rechte lijn.
- De rijsimulatie met **Snelheid** en **Chauffeur volgen** is *(demo)*: er wordt geen echte GPS gebruikt.

## 6. Stadskalender en eigen agenda

### Stadskalender (startpagina)

- Toont per dag van de week de grote events in Antwerpen, met uur en verwachte drukte.
- Blader met **Vorige week** / **Volgende week**.
- Met de **ster** naast een event maak je er een favoriet van.
- Klik op de titel **Stadskalender** om het **maandoverzicht** te openen.

### Maandoverzicht en eigen agenda

Op de pagina **Kalender** zie je per dag de **Stadsevents** en **Mijn agenda**.

Een eigen agendapunt toevoegen (bv. een ophaling op de luchthaven):

1. Klik op **Agendapunt**.
2. Vul **Titel**, **Datum**, **Van** en **Tot** in, en eventueel een **Notitie**.
   Een einduur vóór het beginuur betekent dat het punt doorloopt tot de volgende dag.
3. Klik op **Toevoegen aan agenda**.

Verwijderen: klik bij het agendapunt op de verwijderknop.

> Je eigen agenda wordt voorlopig **enkel op dit toestel** bewaard (in de browser). Op een ander toestel of na het
> wissen van je browsergegevens zie je hem niet.

## 7. Favorieten

- **Event**: klik op de ster naast een event in de kalender.
- **Route**: klik op de ster naast **Slimme route** om de huidige route te bewaren. Je positie wordt niet mee bewaard,
  enkel de naam en de stops.

Je favorieten staan in **accountmenu → Mijn account**:

| Wat | Hoe |
|---|---|
| Bekijken | Favoriete events (voorbije events staan gemarkeerd als *voorbij*) en favoriete routes |
| Route op de kaart tonen | **Toon op kaart**; terug naar het voorstel van de app met **Toon aanbevolen route** |
| Route hernoemen | Klik op de naam en typ een nieuwe |
| Verwijderen | Klik op de ster (hij wordt leeg) |

Favorieten worden op de server bewaard en volgen je dus naar elk toestel waarop je aanmeldt.

## 8. Meldingen

De **bel** rechtsboven toont meldingen, met het aantal ongelezen. Voorbeelden:

- *Sportpaleis eindigt om 23:00* - veel vraag verwacht rond die locatie;
- *Vertragingen in Antwerpen-Centraal* - treinen 15+ minuten te laat: gestrande reizigers;
- *Aanbevolen route bijgewerkt* - er is een stop bijgekomen.

Klik op **Alles als gelezen markeren** om de teller op nul te zetten.

## 9. Instellingen en taal

Open **accountmenu → Instellingen**:

- **Profiel**: je naam en status (online/offline).
- **Taal**: **Nederlands**, **English** of **Français**. Menu's, kalender en datums veranderen meteen. Je keuze wordt
  op dit toestel onthouden. De standaardtaal is Engels.

De taal wisselen kan ook rechtstreeks in het accountmenu.

## 10. Veelgestelde vragen

**De kaart is leeg of toont geen hotspots.**
Er is misschien nog geen treindata of de AI-service is even onbereikbaar. Vernieuw de pagina na een paar minuten.
Blijft het zo, meld het aan je beheerder.

**Ik word steeds naar de aanmeldpagina gestuurd.**
Je sessie is verlopen (na 12 uur) of je werd afgemeld, bv. na een wachtwoordreset. Meld opnieuw aan.

**Waarom ziet mijn collega andere favorieten?**
Favorieten horen bij je account. Je eigen agenda hoort bij het toestel (zie [6](#6-stadskalender-en-eigen-agenda)).

**Hoe betrouwbaar is de voorspelling?**
De score combineert events, treinaankomsten (met vertragingen en schrappingen) en de drukte van vorige weken.
Het is een hulpmiddel, geen garantie. Gebruik ze samen met je eigen ervaring.

**Wat gebeurt er met mijn gegevens?**
De app bewaart je naam, e-mailadres, een veilige hash van je wachtwoord en je favorieten. Je positie wordt niet
bewaard bij favoriete routes. Een account verwijderen: vraag het aan je beheerder.
