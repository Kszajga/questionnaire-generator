# Kérdőív-generátor

Egyszerű, ingyenesen üzemeltethető kérdőív-rendszer iskolai (és bármilyen más) felmérésekhez.

- **Kérdésbank** – szabadszavas, feleletválasztós (egy vagy több válasz) és 1–X skálás kérdések
- **Kérdéssorok** – kérdésekből összeállítva, kötelező kérdésekkel, címkékkel (pl. `tanév=2026/27`)
- **Alkalmak** – egy kérdéssor egy konkrét kitöltése (pl. „7.b – december 8.”), saját **QR-kóddal**, opcionális **PIN-kóddal** és **nyitvatartási idővel**, saját címkékkel (pl. `iskola=Petőfi`, `osztály=7.b`)
- **Kitöltés telefonról** – QR-kód beolvasása → (PIN) → kérdések → beküldés; **egy böngészőből egyszer**
- **Eredmények** – keresés címke, dátum, kérdéssor szerint; kérdésenkénti összesítés; **CSV-export** (Excelben közvetlenül megnyitható)
- **Teljesen anonim** – se név, se IP-cím nem kerül tárolásra

Technológia: Cloudflare Workers + D1 (SQLite) + Preact. Az ingyenes Cloudflare-csomagban fut.

---

## 1. Első telepítés (egyszeri beállítás)

### 1.1 Cloudflare API token

Cloudflare Dashboard → jobb felső ikon → **My Profile → API Tokens → Create Token** → *Edit Cloudflare Workers* sablon.
Ellenőrizd, hogy a jogosultságok között szerepeljenek (ha hiányzik, add hozzá):

| Típus | Jogosultság | Szint |
|---|---|---|
| Account | Workers Scripts | Edit |
| Account | D1 | Edit |
| Account | Workers R2 Storage | Edit (a heti mentéshez) |
| Account | Account Settings | Read |

Az **Account ID** a Dashboard főoldalán, a Workers & Pages oldalon jobb oldalt található.

> Ha a fiókon még sosem használtál Workers-t: Dashboard → **Workers & Pages** → nyisd meg egyszer, és foglalj egy `*.workers.dev` aldomaint. Ide kerül majd az alkalmazás.

### 1.2 GitHub titkok

GitHub repó → **Settings → Secrets and variables → Actions → New repository secret**:

| Név | Érték |
|---|---|
| `CLOUDFLARE_API_TOKEN` | az előző lépés tokenje |
| `CLOUDFLARE_ACCOUNT_ID` | a Cloudflare fiók azonosítója |
| `ADMIN_PASSWORD` | az admin felület jelszava (legalább 12 karakter, egyedi) |

### 1.3 Telepítés

Minden `main` ágra történő push automatikusan telepít (**Actions → Telepítés Cloudflare-re**). Kézzel is indítható: Actions → a workflow → **Run workflow**.

Az első futás:
1. létrehozza a `questionnaire-db` D1 adatbázist,
2. lefuttatja a migrációkat,
3. kiteszi az alkalmazást a `https://questionnaire-generator.<aldomain>.workers.dev` címre,
4. beállítja az admin jelszót.

Az admin felület: `https://…workers.dev/admin`

> Saját domain (pl. `kerdoiv.iskola.hu`) később beköthető: Workers & Pages → az alkalmazás → Settings → Domains & Routes.

---

## 2. Használat

1. **Kérdésbank** → kérdések felvétele.
2. **Kérdéssorok → Új kérdéssor** → cím, bevezető, címkék, kérdések kiválasztása, sorrend, kötelezőség → **Mentés**.
3. A kérdéssor oldalán **Új alkalom** → név, PIN (automatikusan generál egyet), nyitás/zárás ideje, címkék.
4. Az alkalom oldalán megjelenik a **QR-kód és a PIN** → letölthető PNG-ként, vagy **Nyomtatás** (A4-es lap QR-ral, címmel, PIN-nel).
5. A kitöltők telefonnal beolvassák a QR-kódot, beírják a PIN-t, kitöltik, beküldik.
6. **Eredmények** → szűrés címkére/dátumra/kérdéssorra → **Összesítés** vagy **CSV export**.

### Fontos szabályok

- **Ha egy kérdéssorra már érkezett kitöltés, a kérdései nem módosíthatók** (a cím, leírás, címkék igen). Így a régi eredmények nem torzulnak. Módosításhoz: **Másolat készítése**.
- Ugyanez igaz a kérdésekre: megválaszolt kérdés nem szerkeszthető, csak másolható.
- Kitöltéssel rendelkező alkalom nem törölhető, csak lezárható.
- Törlés helyett **archiválás** javasolt (archivált elemek a szűrőből visszahozhatók).

### Az „egyszer egy eszközről” szabály korlátai

Böngészőből egy telefont teljes biztonsággal azonosítani nem lehet. A rendszer a böngészőben tárolt véletlen azonosítót használja (localStorage + süti), és a szerver ugyanazzal az azonosítóval alkalmanként csak egy beküldést fogad el.
**Megkerülhető** inkognitó módban, másik böngészőben, vagy a böngészőadatok törlésével. Osztálytermi helyzetben, felügyelet mellett ez jellemzően elegendő.

### PIN védelem

Egy eszközről 10 percen belül legfeljebb 5 hibás PIN-próbálkozás lehetséges. A PIN az admin felületen bármikor megnézhető vagy megváltoztatható.

---

## 3. Üzemeltetés

### Költségek, korlátok

Az ingyenes Cloudflare-csomag korlátai bőven elegendők alkalmanként 20–30 kitöltőhöz, napi néhány alkalommal:
- D1: adatbázisonként 500 MB tárhely (nagyságrendileg több százezer kitöltés), napi lekérdezési kvóta (éjfélkor UTC szerint nullázódik)
- Workers: napi 100 000 kérés

Ha egyszer kinőnétek: Workers Paid csomag, havi 5 USD-tól.

### Mentések

- **Automatikus visszaállítás:** a D1 „Time Travel” funkciója az elmúlt 7 nap bármely pillanatára vissza tud állni:
  `npx wrangler d1 time-travel restore questionnaire-db --timestamp=2026-12-08T10:00:00Z`
- **Heti mentés:** a *Heti adatbázis-mentés* workflow vasárnaponként SQL-fájlba exportálja az adatbázist, és a privát `questionnaire-backups` R2 tárolóba tölti (Dashboard → R2). Kézzel is indítható.
- Visszaállítás SQL-fájlból (új, üres adatbázisba):
  `npx wrangler d1 execute questionnaire-db --remote --file=d1-2026-12-06.sql`

### Admin jelszó cseréje

Írd át a GitHub `ADMIN_PASSWORD` titkot, majd futtasd újra a *Telepítés* workflow-t. A régi belépések ezzel érvényüket vesztik.

### Naplók

`npx wrangler tail` – élő naplók a futó alkalmazásból (helyi gépről, bejelentkezés után).

---

## 4. Fejlesztés helyben

```bash
npm install
cp .dev.vars.example .dev.vars        # helyi admin jelszó
npm run db:migrate:local
npm run build && npx wrangler dev     # http://localhost:8787/admin
```

Felület fejlesztése gyors újratöltéssel: egyik terminálban `npx wrangler dev`, másikban `npm run dev` (Vite, a `/api` hívásokat a 8787-es portra továbbítja).

Teszt (futó példány ellen):

```bash
BASE=http://localhost:8787 ADMIN_PASSWORD=valami-helyi-jelszo node scripts/smoke-test.mjs
```

Adatbázis-változás: új fájl a `migrations/` mappában (`0002_….sql`), a telepítés automatikusan lefuttatja.

---

## 5. Felépítés

```
worker/            Cloudflare Worker (API)
  index.ts         útvonalak, admin belépés
  admin.ts         admin API: kérdések, kérdéssorok, alkalmak, összesítés, CSV
  public.ts        kitöltői API: alkalom adatai, PIN, beküldés
  util.ts          segédfüggvények (aláírt tokenek, címkék, állapot)
src/               Felület (Preact)
  admin/           admin oldalak
  fill/            mobilos kitöltő oldal
migrations/        D1 adatbázisséma
scripts/           telepítési segédszkript, végponttól végpontig teszt
.github/workflows/ telepítés és heti mentés
```

### Adatmodell (a későbbi elemzésekhez)

| Tábla | Tartalom |
|---|---|
| `questions` | kérdésbank (típus, szöveg, opciók JSON-ban, skálahatárok) |
| `questionnaires`, `questionnaire_items` | kérdéssorok és a kérdések sorrendje, kötelezősége |
| `tags`, `questionnaire_tags`, `session_tags` | kulcs–érték címkék |
| `sessions` | alkalmak (QR-kód azonosító, PIN, nyitvatartás) |
| `responses` | egy-egy beküldött kitöltés (anonim eszköz-hash, időpont) |
| `answers` | **kérdésenként külön sor**; `value_number` = skálaérték vagy az opció sorszáma, `value_text` = szöveg vagy az opció felirata. Több választásnál opciónként egy sor. |

Példa elemzés – skálás kérdés átlaga osztályonként:

```sql
SELECT t.value AS osztaly, AVG(a.value_number) AS atlag, COUNT(*) AS db
FROM answers a
JOIN responses r ON r.id = a.response_id
JOIN session_tags st ON st.session_id = r.session_id
JOIN tags t ON t.id = st.tag_id AND t.key = 'osztály'
WHERE a.question_id = 3
GROUP BY t.value;
```
