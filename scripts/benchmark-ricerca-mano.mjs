// Benchmark ricerca a mano: motore vecchio vs nuovo su catalogo fixture.
// Fixture dichiarata: profumi reali noti + omonimi/esempi marcati; NON è
// una copia del DB. Misura top1 corretto, presente in top3, falsi
// positivi su query assenti, latenza media per query.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url).pathname;
function compile(srcDir, label) {
  const out = mkdtempSync(join(tmpdir(), `bench-${label}-`));
  const src = join(out, 'src'); execFileSync('mkdir', ['-p', src]);
  for (const f of ['catalog-candidates.ts', 'perfume-resolver.ts']) {
    let s = readFileSync(join(srcDir, f), 'utf8').replace("@/lib/perfume-resolver", './perfume-resolver');
    writeFileSync(join(src, f), s);
  }
  execFileSync('npx', ['tsc', join(src, 'catalog-candidates.ts'), '--outDir', out,
    '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
    '--esModuleInterop', '--skipLibCheck'], { cwd: root, stdio: 'pipe' });
  return import(pathToFileURL(join(out, 'catalog-candidates.js')).href);
}
const nuovo = await compile(join(root, 'lib'), 'nuovo');
const vecchio = await compile(join(root, '../aura-transizioni-lancio/lib'), 'vecchio');

// [brand, nome, concentrazione] — reali noti; omonimi Angel Dust/Sillage.
const CAT = [
  ['Fugazzi','Angel Dust','Eau de Parfum'],['Fugazzi','Angel Dust','Extrait de Parfum'],
  ['Arcana Wildcraft','Angel Dust','Eau de Parfum'],['Fugazzi','Vanilla Haze','Eau de Parfum'],
  ['Theodoros Kalotinis','Gardénia','Eau de Parfum'],['Theodoros Kalotinis','Coffee Addict','Eau de Parfum'],
  ['Chanel','N°5','Eau de Parfum'],['Chanel','Coco Mademoiselle','Eau de Parfum'],
  ['Chanel','Bleu de Chanel','Eau de Toilette'],['Dior','Sauvage','Eau de Toilette'],
  ['Dior','J\'adore','Eau de Parfum'],['Dior','Homme Intense','Eau de Parfum'],
  ['Guerlain','Shalimar','Eau de Parfum'],['Guerlain','Sillage','Eau de Parfum'],
  ['Altra Maison','Sillage','Eau de Parfum'],['Guerlain','L\'Homme Idéal','Eau de Parfum'],
  ['Hermès','Terre d\'Hermès','Eau de Toilette'],['Hermès','Un Jardin sur le Nil','Eau de Toilette'],
  ['Yves Saint Laurent','Libre','Eau de Parfum'],['Yves Saint Laurent','Black Opium','Eau de Parfum'],
  ['Armani','Acqua di Giò','Eau de Toilette'],['Armani','Sì','Eau de Parfum'],
  ['Givenchy','Pour Homme Blue Label','Eau de Toilette'],['Rancé','Le Vainqueur','Eau de Parfum'],
  ['Nasomatto','Black Afgano','Extrait de Parfum'],['Nasomatto','Duro','Extrait de Parfum'],
  ['Xerjoff','Naxos','Eau de Parfum'],['Xerjoff','Erba Pura','Eau de Parfum'],
  ['Creed','Aventus','Eau de Parfum'],['Creed','Green Irish Tweed','Eau de Parfum'],
  ['Maison Francis Kurkdjian','Baccarat Rouge 540','Eau de Parfum'],
  ['Maison Francis Kurkdjian','Grand Soir','Eau de Parfum'],
  ['Le Labo','Santal 33','Eau de Parfum'],['Le Labo','Thé Noir 29','Eau de Parfum'],
  ['Byredo','Gypsy Water','Eau de Parfum'],['Byredo','Bal d\'Afrique','Eau de Parfum'],
  ['Diptyque','Philosykos','Eau de Toilette'],['Diptyque','Tam Dao','Eau de Parfum'],
  ['Frederic Malle','Portrait of a Lady','Eau de Parfum'],['Frederic Malle','Musc Ravageur','Eau de Parfum'],
  ['Amouage','Reflection Man','Eau de Parfum'],['Amouage','Interlude Man','Eau de Parfum'],
  ['Tom Ford','Oud Wood','Eau de Parfum'],['Tom Ford','Tobacco Vanille','Eau de Parfum'],
  ['Jo Malone','Wood Sage & Sea Salt','Cologne'],['Jo Malone','Lime Basil & Mandarin','Cologne'],
  ['Atelier Cologne','Orange Sanguine','Cologne'],['Maison Esempio','Blood Orange','Eau de Parfum'],
  ['Maison Esempio','Sangue e Rosa','Eau de Parfum'],['Etat Libre d\'Orange','Fat Electrician','Eau de Parfum'],
  ['L\'Artisan Parfumeur','Mûre et Musc','Eau de Toilette'],['Serge Lutens','Féminité du Bois','Eau de Parfum'],
  ['Initio','Oud for Greatness','Eau de Parfum'],['Parfums de Marly','Layton','Eau de Parfum'],
  ['Roja Parfums','Elysium Pour Homme','Eau de Parfum'],['Clive Christian','1872 Masculine','Eau de Parfum'],
  ['Atkinsons','Gold Fair in Mayfair','Eau de Parfum'],['Bois 1920','Cannabis','Eau de Parfum'],
  ['Dolce&Gabbana','Velvet Desire','Eau de Parfum'],['Areej Le Doré','Siberian Musk','Extrait de Parfum'],
];
const rows = CAT.map(([brand, nome, concentrazione], i) =>
  ({ id: i + 1, brand, nome, concentrazione, source: 'catalogo' }));
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const typo = (s) => { const w = s.split(' '); const i = w.findIndex((x) => x.length >= 6);
  if (i < 0) return null; w[i] = w[i].slice(0, 3) + w[i].slice(4); return w.join(' '); };

// Query: {cat, brand, nome, atteso: [brand,nome]|null}
const Q = [];
for (const [b, n, c] of CAT) {
  Q.push({ cat: 'esatto maison+nome', brand: '', nome: `${b} ${n}`, atteso: [b, n] });
  Q.push({ cat: 'nome solo', brand: '', nome: n, atteso: [b, n] });
  Q.push({ cat: 'token invertiti', brand: '', nome: `${n} ${b}`, atteso: [b, n] });
  Q.push({ cat: 'accenti/apostrofi', brand: '', nome: fold(`${b} ${n}`).replace(/'/g, ' '), atteso: [b, n] });
  Q.push({ cat: 'concentrazione', brand: b, nome: n, conc: c, atteso: [b, n] });
  const t = typo(`${b} ${n}`); if (t) Q.push({ cat: 'typo', brand: '', nome: t, atteso: [b, n] });
}
for (const b of [...new Set(CAT.map((x) => x[0]))])
  Q.push({ cat: 'maison sola', brand: '', nome: b, atteso: [b, null] });
Q.push({ cat: 'numeri', brand: '', nome: 'Chanel No 5', atteso: ['Chanel', 'N°5'] });
Q.push({ cat: 'numeri', brand: '', nome: 'Baccarat Rouge 540', atteso: ['Maison Francis Kurkdjian', 'Baccarat Rouge 540'] });
Q.push({ cat: 'numeri', brand: '', nome: 'Santal 33', atteso: ['Le Labo', 'Santal 33'] });
Q.push({ cat: 'omonimi', brand: '', nome: 'Angel Dust', atteso: [null, 'Angel Dust'] });
Q.push({ cat: 'omonimi', brand: '', nome: 'Sillage', atteso: [null, 'Sillage'] });
Q.push({ cat: 'negativo sangue', brand: '', nome: 'sangue', atteso: ['Maison Esempio', 'Sangue e Rosa'] });
for (const q of ['Zqxwv Kjjhg', 'Profumo Inesistente XYZ', 'Fugazzi Nome Inventato', 'Chanel Angel Dust'])
  Q.push({ cat: 'assente (FP)', brand: '', nome: q, atteso: null });

function run(mod) {
  const byCat = new Map(); let fp = 0, fpN = 0;
  const t0 = performance.now();
  for (const q of Q) {
    const r = mod.evaluateCatalogCandidates(rows, q.brand, q.nome, q.conc || null);
    const hit = (c) => q.atteso && (!q.atteso[0] || c.brand === q.atteso[0]) && (!q.atteso[1] || c.nome === q.atteso[1]);
    const e = byCat.get(q.cat) || { n: 0, top1: 0, top3: 0, nessuno: 0 };
    e.n++;
    if (q.atteso === null) { fpN++; if (r.candidati.length && r.stato === 'forte') fp++; }
    else {
      if (r.candidati[0] && hit(r.candidati[0])) e.top1++;
      if (r.candidati.some(hit)) e.top3++;
      if (!r.candidati.length) e.nessuno++;
    }
    byCat.set(q.cat, e);
  }
  const ms = (performance.now() - t0) / Q.length;
  return { byCat, fp, fpN, ms };
}
for (const [label, mod] of [['VECCHIO', vecchio], ['NUOVO', nuovo]]) {
  const { byCat, fp, fpN, ms } = run(mod);
  console.log(`\n${label} — ${Q.length} query, latenza media ${ms.toFixed(2)} ms/query, falsi forti su assenti ${fp}/${fpN}`);
  for (const [cat, e] of byCat)
    console.log(`  ${cat.padEnd(22)} n=${e.n} top1=${e.top1} top3=${e.top3} nessuno=${e.nessuno}`);
}
