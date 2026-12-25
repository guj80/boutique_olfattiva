// Link ammessi per la prova d'identita: casa nota o rivenditore noto.
// Nessuno scraping: si usa solo lo slug dell'URL, mai testi o immagini altrui.
const OFFICIAL: Record<string,string> = {
  'lorenzopazzaglia.com':'Lorenzo Pazzaglia','borntostandout.com':'BORNTOSTANDOUT',
  'nasomatto.com':'Nasomatto','ortoparisi.com':'Orto Parisi','xerjoff.com':'Xerjoff',
  'ex-nihilo-paris.com':'Ex Nihilo','stephanehumbertlucas.com':'Stephane Humbert Lucas',
  'pekji.com':'Pekji','francescabianchiperfumes.com':'Francesca Bianchi',
  'meofusciuni.com':'Meo Fusciuni','filipposorcinelli.com':'Filippo Sorcinelli',
  'nishane.com':'Nishane','amouage.com':'Amouage','diptyqueparis.com':'Diptyque',
  'sergelutens.com':'Serge Lutens','byredo.com':'Byredo','lelabofragrances.com':'Le Labo',
  'franciskurkdjian.com':'Maison Francis Kurkdjian','parfums-de-marly.com':'Parfums de Marly',
  'initioparfums.com':'Initio Parfums Prives','creedfragrance.com':'Creed',
  'fredericmalle.com':'Frederic Malle','profumum.com':'Profumum Roma',
  'mendittorosa.com':'Mendittorosa','masquemilano.com':'Masque Milano',
  'zoologistperfumes.com':'Zoologist Perfumes','artisanparfumeur.com':"L'Artisan Parfumeur",
  'penhaligons.com':"Penhaligon's",'acquadiparma.com':'Acqua di Parma',
  'tomfordbeauty.com':'Tom Ford','guerlain.com':'Guerlain','dior.com':'Dior',
  'chanel.com':'Chanel','hermes.com':'Hermes','maisoncrivelli.com':'Maison Crivelli',
  'marcoccia.com':'Marcoccia','streetorigins.com':'Street Origins','fugazzifragrances.com':'Fugazzi',
};
// Match host esatto o sottodominio vero, mai sottostringa:
// sephora.evil.com non e' un rivenditore, fragrantica.evil.com non passa.
const RETAILERS = ['sephora.it','sephora.fr','sephora.com','sephora.de','sephora.es','douglas.it','douglas.de','douglas.fr','pinalli.it','luckyscent.com','jovoyparis.com','noseparis.com','bloomperfume.co.uk','mazzolari.com','olfattorio.com','profumix.com','50-ml.com','ausliebezumduft.de','essenza-nobile.de','firstinfragrance.com'];
const REFERENCE = ['fragrantica.com','fragrantica.it','fragrantica.fr','fragrantica.es','fragrantica.de','fragrantica.pt','fragrantica.pl','parfumo.com','parfumo.net'];
const BLOCKED = ['amazon.it','amazon.com','amazon.de','amazon.fr','amazon.es','amazon.co.uk','ebay.it','ebay.com','ebay.de','ebay.fr','ebay.es','ebay.co.uk','notino.it','notino.com','notino.de','notino.fr','notino.es','fragrantica.com','fragrantica.it','fragrantica.fr','fragrantica.es','fragrantica.de','fragrantica.pt','fragrantica.pl','parfumo.com','parfumo.net','basenotes.net','basenotes.com','wikipedia.org','youtube.com','instagram.com','facebook.com','tiktok.com','reddit.com','massoedition.com','ginembassy.com'];
const KNOWN_LABELS = new Set(['parfumo','fragrantica','basenotes','wikipedia','sephora','douglas','pinalli','notino','amazon','ebay','luckyscent']);
function hostMatches(host:string,domain:string){return host===domain||host.endsWith('.'+domain);}
function isBlockedHost(host:string){
  if(BLOCKED.some(d=>hostMatches(host,d))) return true;
  // Nome noto come sottodominio di altro dominio: sospetto, non ammesso.
  return host.split('.').slice(0,-2).some(label=>KNOWN_LABELS.has(label));
}
const NOISE = new Set(['it','en','fr','de','es','shop','store','product','products','prodotto','prodotti','fragrance','fragrances','perfume','perfumes','parfum','profumo','profumi','collection','collezione','eau','de','parfum','toilette','extrait','edp','edt','ml','html']);
export interface LinkIdentity { ok:boolean; sourceType:'casa'|'rivenditore'|null; brand:string|null; nome:string|null; concentrazione:string|null; host:string; reason:string; }
function title(s:string){return s.split(' ').filter(Boolean).map(w=>w.length<=3?w.toUpperCase():w[0].toUpperCase()+w.slice(1)).join(' ');}
export function parseAllowedLink(raw:string):LinkIdentity{
  let u:URL; try{u=new URL(raw.trim());}catch{return{ok:false,sourceType:null,brand:null,nome:null,concentrazione:null,host:'',reason:'Link non valido.'};}
  const host=u.hostname.toLowerCase().replace(/^www\./,'');
  if(u.protocol!=='https:'||u.username||u.password||(u.port&&u.port!=='443')) return{ok:false,sourceType:null,brand:null,nome:null,concentrazione:null,host,reason:'Link non valido: serve https senza credenziali ne porta non standard.'};
  if(isBlockedHost(host)) return{ok:false,sourceType:null,brand:null,nome:null,concentrazione:null,host,reason:'Fonte non ammessa: usa casa, rivenditore autorizzato o ricerca a mano.'};
  const official=Object.entries(OFFICIAL).find(([d])=>host===d||host.endsWith('.'+d));
  const retailer=RETAILERS.some(d=>hostMatches(host,d));
  if(!official&&!retailer) return{ok:false,sourceType:null,brand:null,nome:null,concentrazione:null,host,reason:'Dominio non riconosciuto come casa o rivenditore ammesso: usa ricerca a mano.'};
  const segments=u.pathname.split('/').filter(Boolean).map(seg=>{try{return decodeURIComponent(seg)}catch{return seg}})
    .map(seg=>seg.replace(/\.html?$/i,'').replace(/[-_+]/g,' ').replace(/\b\d{2,4}\s*ml\b/gi,' ').replace(/\s+/g,' ').trim())
    .filter(seg=>seg.length>=2&&!NOISE.has(seg.toLowerCase()));
  const last=segments[segments.length-1]||'';
  const words=last.split(' ').filter(w=>!NOISE.has(w.toLowerCase())&&!/^\d+$/.test(w));
  const conc=/extrait/i.test(u.pathname)?'Extrait de Parfum':/eau-de-parfum|edp/i.test(u.pathname)?'Eau de Parfum':/eau-de-toilette|edt/i.test(u.pathname)?'Eau de Toilette':null;
  if(official){
    const brand=official[1];
    const brandWords=new Set(brand.toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(' '));
    const nameWords=words.filter(w=>!brandWords.has(w.toLowerCase()));
    return{ok:nameWords.length>0,sourceType:'casa',brand,nome:nameWords.length?title(nameWords.join(' ')):null,concentrazione:conc,host,reason:nameWords.length?'Identita dallo slug della casa; nessun testo o immagine copiati.':'Link casa senza nome prodotto leggibile nello slug.'};
  }
  // Rivenditore: slug intero come query, maison dal catalogo se univoca.
  return{ok:words.length>=2,sourceType:'rivenditore',brand:null,nome:words.length?title(words.join(' ')):null,concentrazione:conc,host,reason:words.length>=2?'Identita dallo slug del rivenditore; nessun testo o immagine copiati.':'Link rivenditore senza nome prodotto leggibile nello slug.'};
}

// --- Politica fonti per import e arricchimento ultra-nicchia ---
// Ammesse solo casa nota o rivenditore noto. Aggregatori tagliati ovunque.
export const RETAILER_HOSTS = [
  'sephora.it','douglas.it','pinalli.it','luckyscent.com','jovoyparis.com',
  'noseparis.com','bloomperfume.co.uk','mazzolari.com','olfattorio.com',
  'profumix.com','50-ml.com','ausliebezumduft.de','essenza-nobile.de',
  'firstinfragrance.com',
];
export interface SourceClass { ok:boolean; sourceType:'casa'|'rivenditore'|null; brand:string|null; host:string; reason:string; }
export function classifySourceUrl(raw:string):SourceClass{
  let u:URL; try{u=new URL(raw.trim());}catch{return{ok:false,sourceType:null,brand:null,host:'',reason:'Link non valido.'};}
  const host=u.hostname.toLowerCase().replace(/^www\./,'');
  if(u.protocol!=='https:'||u.username||u.password||(u.port&&u.port!=='443')) return{ok:false,sourceType:null,brand:null,host,reason:'Link non valido: serve https senza credenziali ne porta non standard.'};
  if(isBlockedHost(host)) return{ok:false,sourceType:null,brand:null,host,reason:'Fonte non ammessa: usa casa o rivenditore autorizzato.'};
  const official=Object.entries(OFFICIAL).find(([d])=>host===d||host.endsWith('.'+d));
  if(official) return{ok:true,sourceType:'casa',brand:official[1],host,reason:'Fonte casa.'};
  if(RETAILERS.some(d=>hostMatches(host,d))) return{ok:true,sourceType:'rivenditore',brand:null,host,reason:'Fonte rivenditore autorizzato.'};
  return{ok:false,sourceType:null,brand:null,host,reason:'Dominio non riconosciuto come casa o rivenditore ammesso.'};
}
function foldBrand(s:string){return s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();}
export function officialHostForBrand(brand:string):string|null{
  const key=foldBrand(brand||'');
  if(!key) return null;
  for(const [host,name] of Object.entries(OFFICIAL)){
    if(foldBrand(name)===key) return host;
  }
  return null;
}


// Import brand: casa preferita, non obbligatoria. Rivenditori e riferimenti
// dichiarati sono fonti di staging da confermare; dominio ignoto resta
// dichiarato/in revisione, mai promosso a ufficiale dal solo link.
export interface ImportSourceClass {
  ok: boolean;
  sourceType: 'casa' | 'rivenditore' | 'riferimento' | 'sconosciuta';
  brand: string | null;
  host: string;
  verified: boolean;
  reason: string;
}
export function classifyImportSourceUrl(raw: string): ImportSourceClass {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return { ok:false, sourceType:'sconosciuta', brand:null, host:'', verified:false, reason:'Link non valido.' }; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) {
    return { ok:false, sourceType:'sconosciuta', brand:null, host, verified:false, reason:'Serve https senza credenziali o porte non standard.' };
  }
  const official = Object.entries(OFFICIAL).find(([d]) => hostMatches(host, d));
  if (official) return { ok:true, sourceType:'casa', brand:official[1], host, verified:true, reason:'Casa nota.' };
  if (RETAILERS.some((d) => hostMatches(host, d))) return { ok:true, sourceType:'rivenditore', brand:null, host, verified:true, reason:'Rivenditore noto.' };
  if (REFERENCE.some((d) => hostMatches(host, d))) return { ok:true, sourceType:'riferimento', brand:null, host, verified:true, reason:'Riferimento dichiarato, non ufficiale.' };
  if (isBlockedHost(host)) return { ok:false, sourceType:'sconosciuta', brand:null, host, verified:false, reason:'Fonte non ammessa.' };
  return { ok:true, sourceType:'sconosciuta', brand:null, host, verified:false, reason:'Dominio dichiarato, da confermare.' };
}
export const REFERENCE_HOSTS = [...REFERENCE];
