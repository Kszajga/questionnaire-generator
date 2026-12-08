// Megkeresi (vagy létrehozza) a D1 adatbázist, és beírja az azonosítóját a wrangler.toml-ba.
// A GitHub Actions futtatja telepítés előtt; a módosított wrangler.toml nem kerül vissza a repóba.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const NAME = 'questionnaire-db';
const wrangler = (...args) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

function findId() {
  const out = wrangler('d1', 'list', '--json');
  // a figyelmeztetések ("▲ [WARNING] …") miatt a JSON tömb kezdetét soreleji "["-ként keressük
  const start = out.search(/^\[/m);
  const list = JSON.parse(out.slice(start));
  return list.find((d) => d.name === NAME)?.uuid;
}

let id = findId();
if (!id) {
  console.log(`A(z) ${NAME} adatbázis még nem létezik, létrehozom…`);
  wrangler('d1', 'create', NAME);
  id = findId();
}
if (!id) throw new Error('Nem sikerült a D1 adatbázis azonosítóját megszerezni.');

const toml = readFileSync('wrangler.toml', 'utf8').replace(/database_id = "[^"]*"/, `database_id = "${id}"`);
writeFileSync('wrangler.toml', toml);
console.log(`D1 adatbázis: ${NAME} (${id})`);
