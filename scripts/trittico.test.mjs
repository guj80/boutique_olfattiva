import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAMILY_ACCORDS, PURE_FAMILY_NAMES, assessCompleteExact, selectExactCandidates, phraseMatchesExact } from '../lib/trittico-exatto.mjs';

const pairKey = (brand, name) => `${String(brand).toLowerCase()}|${String(name).toLowerCase()}`;
const brands = ['Designer Casa', 'Nicchia Casa', 'Artistico Casa'];
function completeRow(family, brand, extra = {}) {
  return {
    brand, name: `${family} ${brand}`, main_accords: FAMILY_ACCORDS[family][0],
    top_notes: 'Bergamot, Green Leaves', middle_notes: 'Iris, Rose', base_notes: 'Cedarwood, Vetiver', ...extra,
  };
}

test('matrice: tutte le 12 famiglie trovano 3 schede complete reali per criterio', () => {
  assert.equal(PURE_FAMILY_NAMES.length, 12);
  for (const family of PURE_FAMILY_NAMES) {
    const rows = brands.map((brand) => completeRow(family, brand));
    // Distrattori: incompleta, fuori famiglia, senza note.
    rows.push(completeRow(family, 'Incompleta', { base_notes: '', middle_notes: '' }));
    const other = PURE_FAMILY_NAMES.find((f) => f !== family);
    rows.push(completeRow(other, 'Fuori Famiglia'));
    rows.push(completeRow(family, 'Senza Note', { top_notes: '', middle_notes: '', base_notes: '' }));
    const found = selectExactCandidates(rows, { family, pairKey });
    assert.equal(found.length, 3, family);
    assert.ok(found.every((row) => assessCompleteExact(row).eligible), family);
  }
});

test('Verde screenshot: solo green/green notes, earthy/mossy/chypre non approssimati', () => {
  const rows = ['green', 'green notes', 'earthy', 'mossy', 'chypre'].map((accord, i) => completeRow('Verde', `Casa ${i}`, { main_accords: accord }));
  assert.equal(selectExactCandidates(rows, { family: 'Verde', pairKey }).length, 2);
  assert.equal(assessCompleteExact(rows[0]).eligible, true);
});

test('note includi/escludi esatte: sangue≠blood orange, neve≠snowdrop, vaniglia esclusa', () => {
  const sangue = completeRow('Verde', 'Sangue', { middle_notes: 'Blood, Iris' });
  const arancia = completeRow('Verde', 'Arancia', { top_notes: 'Blood Orange, Bergamot' });
  const neve = completeRow('Verde', 'Neve', { middle_notes: 'Snow, Iris' });
  const bucaneve = completeRow('Verde', 'Bucaneve', { middle_notes: 'Snowdrop, Iris' });
  const vaniglia = completeRow('Verde', 'Vaniglia', { base_notes: 'Vanilla, Musk' });
  const rows = [sangue, arancia, neve, bucaneve, vaniglia];
  assert.deepEqual(selectExactCandidates(rows, { family: 'Verde', includeGroups: [['sangue', 'blood', 'blood accord']], pairKey }).map((r) => r.brand), ['Sangue']);
  assert.deepEqual(selectExactCandidates(rows, { family: 'Verde', includeGroups: [['neve', 'snow', 'snow accord']], pairKey }).map((r) => r.brand), ['Neve']);
  assert.ok(!selectExactCandidates(rows, { family: 'Verde', excludeGroups: [['vaniglia', 'vanilla']], pairKey }).some((r) => r.brand === 'Vaniglia'));
  assert.equal(phraseMatchesExact('Blood Orange', 'blood'), false);
  assert.equal(phraseMatchesExact('Snowdrop', 'snow'), false);
  assert.equal(phraseMatchesExact('Damask Rose', 'rose'), true);
});

test('completezza esatta: 3 note distinte su 2 livelli, accordi e famiglia obbligatori', () => {
  assert.equal(assessCompleteExact(completeRow('Verde', 'Ok')).eligible, true);
  assert.equal(assessCompleteExact(completeRow('Verde', 'Due Note', { top_notes: 'Bergamot', middle_notes: 'Iris', base_notes: '' })).eligible, false);
  assert.equal(assessCompleteExact(completeRow('Verde', 'Un Livello', { top_notes: 'Bergamot, Iris, Musk', middle_notes: '', base_notes: '' })).eligible, false);
  assert.equal(assessCompleteExact(completeRow('Verde', 'Ripetute', { top_notes: 'Iris', middle_notes: 'Iris', base_notes: 'Iris' })).eligible, false);
  assert.equal(assessCompleteExact(completeRow('Verde', 'Senza Accordi', { main_accords: '' })).eligible, false);
  assert.equal(assessCompleteExact(completeRow('Verde', 'Accordo Ignoto', { main_accords: 'fresh', base_notes: 'Cedar, Vetiver' })).eligible, false);
});

test('owned/excluded e combinazioni note AND senza rilassamento silenzioso', () => {
  const both = completeRow('Verde', 'Entrambe', { middle_notes: 'Blood, Snow' });
  const one = completeRow('Verde', 'Una', { middle_notes: 'Blood, Iris' });
  const groups = [['sangue', 'blood'], ['neve', 'snow']];
  assert.deepEqual(selectExactCandidates([both, one], { family: 'Verde', includeGroups: groups, pairKey }).map((r) => r.brand), ['Entrambe']);
  assert.equal(selectExactCandidates([both], { family: 'Verde', ownedKeys: new Set([pairKey(both.brand, both.name)]), pairKey }).length, 0);
  assert.equal(selectExactCandidates([both], { family: 'Verde', excludedKeys: new Set([pairKey(both.brand, both.name)]), pairKey }).length, 0);
});
test('negativi audit: placeholder, traduzioni duplicate, vocabolario accordi', () => {
  assert.equal(assessCompleteExact(completeRow('Verde', 'Placeholder', { top_notes: 'Top Notes, Notes', middle_notes: 'Heart Notes', base_notes: 'Base Notes' })).eligible, false);
  assert.equal(assessCompleteExact(completeRow('Verde', 'Tradotte', { top_notes: 'Rose', middle_notes: 'Rosa', base_notes: 'Musk' })).eligible, false);
  for (const [family, accord] of [['Gourmand','gourmand'],['Ambrata','oriental'],['Agrumata','citrusy'],['Speziata','soft spicy'],['Marina','marine'],['Verde','green notes']]) {
    assert.equal(selectExactCandidates([completeRow(family, 'Vocabolario', { main_accords: accord })], { family, pairKey }).length, 1, `${family}/${accord}`);
  }
});

test('Muschiata/Ambrata lessicali da nota esatta, mai approssimate', () => {
  const mk = (brand, base) => completeRow('Verde', brand, { main_accords: 'green', base_notes: base });
  const rows = [mk('Musk','White Musk, Cedar'), mk('Muschio','Muschio Bianco, Cedar'), mk('Ambra','Amber, Cedar'), mk('AmbraGrigia','Ambra Grigia, Cedar'), mk('Ambergris','Ambergris, Cedar'),
    mk('Oak','Oakmoss, Cedar'), mk('Quercia','Muschio di Quercia, Cedar'), mk('Moss','Moss, Cedar'), mk('Muscat','Muscat Grape, Cedar'),
    mk('Powdery','Powdery, Cedar'), mk('Resina','Labdanum, Benzoin'), mk('Ambrette','Ambrette, Cedar'), mk('Ambroxan','Ambroxan, Cedar')];
  assert.deepEqual(selectExactCandidates(rows,{family:'Muschiata',pairKey}).map(r=>r.brand), ['Musk','Muschio']);
  assert.deepEqual(selectExactCandidates(rows,{family:'Ambrata',pairKey}).map(r=>r.brand), ['Ambra','AmbraGrigia','Ambergris']);
});

import { familyDominance, expertShortlist, dataQualityFlags } from '../lib/trittico-exatto.mjs';
test('esperto: presenza != dominanza (Bandit presente, Clive forte, Kavianca dominante)', () => {
  const bandit = { brand:'Robert Piguet', name:'Bandit', main_accords:'leather, green, animalic', top_notes:'Aldehydes, Bergamot', middle_notes:'Carnation, Jasmine', base_notes:'Oakmoss, Leather, Civet, Vetiver, Patchouli, Myrrh, Musk, Amber, Coconut' };
  const clive = { brand:'Clive Christian', name:'No 1', main_accords:'floral, powdery', top_notes:'Bergamot', middle_notes:'Rose, Jasmine', base_notes:'Vanilla, Sandalwood, Amber, Tonka, Benzoin, Cedarwood, Musk' };
  const kav = { brand:'Henry Jacques', name:'Kavianca', main_accords:'floral, powdery', top_notes:'Bergamot', middle_notes:'Rose', base_notes:'Musk, Amber, Vanilla' };
  assert.equal(familyDominance(bandit,'Ambrata').tier,'presente');
  assert.equal(familyDominance(clive,'Ambrata').tier,'forte');
  assert.equal(familyDominance(kav,'Muschiata').tier,'dominante');
  // Shortlist esperta: mai un presente se esiste forte/dominante
  assert.deepEqual(expertShortlist([bandit,clive],'Ambrata').map(x=>x.row.brand),['Clive Christian']);
});
test('esperto: accordo guida dominante, terzo accordo presente, concorrenti dichiarate', () => {
  const lead = completeRow('Verde','Guida',{main_accords:'green, woody, citrus'});
  const third = completeRow('Verde','Terzo',{main_accords:'woody, citrus, green'});
  assert.equal(familyDominance(lead,'Verde').tier,'dominante');
  const d = familyDominance(third,'Verde');
  assert.equal(d.tier,'presente'); assert.deepEqual(d.competingBefore,['Legnosa','Agrumata']);
  assert.deepEqual(expertShortlist([third,lead],'Verde').map(x=>x.row.brand),['Guida']);
});
test('qualita dati: bandiere dichiarate, nessuna correzione inventata', () => {
  assert.ok(dataQualityFlags({brand:'X',name:'Y',top_notes:'Iris',middle_notes:'Iris',base_notes:'Iris'}).includes('nota_ripetuta_tre_livelli'));
  assert.ok(dataQualityFlags({brand:'X',name:'Y'}).includes('fonte_catalogo_assente'));
});
