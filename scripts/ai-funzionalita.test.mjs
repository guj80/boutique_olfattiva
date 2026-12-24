import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(f)=>fs.readFileSync(new URL(`../${f}`,import.meta.url),'utf8');
test('piramide lineare mai distribuita per volatilita',()=>{
  assert.doesNotMatch(read('app/api/extract/route.ts'),/distribuiscile nei 3 strati per volatilità/);
  assert.doesNotMatch(read('lib/ultranicchia-enrich.ts'),/distribuisci esattamente quelle note nei 3 strati per volatilita/);
  assert.match(read('lib/ultranicchia-enrich.ts'),/note_lineari_non_piramide/);
});
test('enrich multi-fonte dichiarato: casa prima, negozio/riferimento mai ufficiali',()=>{
  const s=read('lib/ultranicchia-enrich.ts');
  assert.match(s,/classifyImportSourceUrl/);
  assert.match(s,/diritti_quarantena/);
  assert.match(s,/promuovibile: false/);
});
test('bottle-image SSRF: DNS, redirect manuali, streaming, niente proxy terzi',()=>{
  const s=read('app/api/bottle-image/route.ts');
  assert.match(s,/lookup\(host/); assert.match(s,/redirect: 'manual'/); assert.match(s,/getReader/);
  assert.doesNotMatch(s,/wsrv\.nl/); assert.doesNotMatch(s,/image\/svg/);
});
test('approva bozze bloccato se non completa/promuovibile',()=>{
  assert.match(read('components/UltranicchiaDrafts.tsx'),/status\.tone !== 'complete'/);
});
test('famiglie non approssimate da powdery/sweet/tabacco/resina',()=>{
  for(const f of ['lib/families.ts','lib/supabase.ts','app/api/extract/route.ts']){
    const s=read(f); assert.doesNotMatch(s,/powdery.*Muschiata|sweet.*Gourmand|tabacc.*Cuoiata/,f);
  }
});
test('scout client: accordi veri, errori propagati',()=>{
  assert.doesNotMatch(read('lib/scout-logic.ts'),/accordi \?\? item\.famiglia/);
  assert.match(read('lib/scout-logic.ts'),/if \(!res\.ok\) throw/);
});
