# Oorspronkelijk Excel-werkboek als basis voor de indeling

De indeling in het oorspronkelijke importwerkboek is het vertrekpunt voor
rapportage. De bank blijft de bron voor bedragen, boekingsdatums en saldi.
Dit is een controle vooraf, geen herimport, mutatie of voorstel om bedragen
te wijzigen.

## Bronnen en voorrang

1. De oorspronkelijke import gebruikt `transacties 2025` uit
   `Overzicht_Yeshua_Academy_Jun_2025.xlsx` (`Categorie`, `bestemming`).
   Drie lokale exemplaren hebben dezelfde SHA-256:
   `f865f72e2939a7cc4bfa4d9ddea1035fc04d7b28e4e1cd3dfc6d4546448f5a10`.
   De aparte tab voor 2023 maakte geen deel uit van de oorspronkelijke import
   en is niet automatisch onderdeel van deze vergelijking.
2. De afgesloten jaarwerkboeken 2024 en 2025 (`Klant`, `Type`, `Category`)
   zijn aanvullende bronnen voor expliciete uitsplitsingen en bevestigde
   boekingen. Hun hashes komen overeen met het productie-importbewijs.
   De oude en nieuwe kolommen vormen andere hiërarchieën; eenzelfde bankregel
   levert vergelijkingsbewijs, geen automatisch gelijknamige hiërarchie.
3. De gecontroleerde ING CSV/PDF van 2026 bevat geen handmatige
   projectindeling. CSV-bankvelden en PDF-totalen mogen de indeling niet
   overschrijven. Nieuwere bevestigde categorieën kunnen de basis uitbreiden
   als ze worden toegelicht; onzekere betekenisverschillen blijven review.

## Eerste ordeningsvoorbeeld

- Alle 224 transacties in het oorspronkelijke importtabblad zijn exact en
  uniek teruggevonden in de jaarwerkboeken. Eén oorspronkelijke regel mist
  een volledig labelpaar. Van de 38 complete combinaties per bankrichting
  hebben 32 één overeenkomstige nieuwere combinatie en 6 meerdere. De 32
  zijn kandidaten, geen uitvoerbare regels. De zes splitsingen kunnen
  bewust zijn; voeg ze niet samen op spelling of meerderheid.
- De jaarwerkboeken bevatten één eenvoudige schrijfwijzevariant voor
  subcategorieën binnen hetzelfde project, type en dezelfde bankrichting.
  Gebruik in een latere migratie een expliciet vastgelegde alias met een
  leesbare voorkeursnaam; behoud de originele spelling in bronhistorie.
  Voer geen globale merge uit zonder actuele gebruikscontrole.
- Betekenisduplicaten, naamwijzigingen en bestaande afgesloten rapporten
  vragen afzonderlijke behandeling. Maak voor gewijzigde historische
  inzichten zo nodig een nieuwe rapportversie in plaats van een oude te
  herschrijven.

## Herhaalbare controle

Voer lokaal `node_modules/.bin/vite-node scripts/audit-workbook-taxonomy.ts --`
uit met drietalargumenten **bestand, transactieblad, verwachte SHA-256**:
eerst het oorspronkelijke werkboek, vervolgens de jaarwerkboeken. De
transactiebladen en hashes voor de jaarwerkboeken staan in
[het laadplan](PHASE_3_HISTORICAL_LOADING_PLAN.md). De JSON-uitvoer toont
letterlijke labels en geaggregeerde tellingen. Bewaar de uitvoer buiten Git
op een vertrouwelijke locatie. Er worden geen bankregels, bedragen,
rekeningnummers, omschrijvingen of transactiesleutels uitgevoerd.

Een match vereist een unieke combinatie van bankdatum, rekening, richting,
centen, tegenrekening, omschrijving, bankcode en mededeling. Bij meerdere
kandidaten wordt geen keuze gemaakt. De controle leest geen levende
database, importeert niets en schrijft geen werkboek.

## Opgeschoonde rapportageproef

Een gecontroleerd aliasplan kan met `--aliases /pad/naar/prive-plan.json`
direct na de `--` worden meegerekend. Elke alias vermeldt bronbestandsnaam,
bankrichting, het volledige oorspronkelijke en gewenste labelpad, en reden.
Een duidelijk synoniem moet in dezelfde bron en scope een bestaand doel
hebben. De proef verbiedt ketens, niet-gebruikte regels, richtingwissels en
herindeling tussen projecten of types. Het bijzondere geval van een
samengevoegde cel vereist letterlijk dezelfde woorden én een reeds gebruikt
labelpaar in dezelfde richting.

- Het oorspronkelijke importblad heeft twee zekere verbeteringen: één
  samengevoegde cel gesplitst naar een bestaand labelpaar en één
  webhostingspelfout verbeterd. In beide gevallen wordt alleen de
  rapportageweergave geraakt; de Excel-bron blijft ongewijzigd.
- Daarna is in de jaarwerkboeken één hoofdlettervariant opgeschoond voor
  FTK-inkomsten: 264 regels krijgen dezelfde schrijfwijze als de twee
  regels die deze al hebben. Dezelfde tekst bij uitgaven valt niet onder
  de alias.
- Alle 224 oorspronkelijke regels hebben dan een labelpaar; de zes
  inhoudelijke uitsplitsingen blijven in de controle zichtbaar. Er zijn
  geen onbevestigde synoniemen verwerkt. Ook de verkorte bestemming
  `Ond` is ongemoeid gelaten. De niet-geïmporteerde tab van 2023 is
  alleen geraadpleegd en telt niet mee in het resultaat.
- De controle verifieert per werkboek alle transactie-identiteiten, aantallen
  en exacte inkomende en uitgaande bedragen vóór en na toepassing. De ING
  CSV/PDF levert geen categorieën; het aliasplan wijzigt die bronnen niet.
