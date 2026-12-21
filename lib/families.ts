// lib/families.ts
// Fonte unica e oggettiva per famiglie olfattive canoniche (12),
// proiezione verso i 6 assi dello Scent DNA e risoluzione cromatica Aura.

export const PURE_FAMILIES = [
  'Agrumata',
  'Aromatica',
  'Marina',
  'Floreale',
  'Fruttata',
  'Verde',
  'Speziata',
  'Legnosa',
  'Ambrata',
  'Gourmand',
  'Cuoiata',
  'Muschiata',
] as const;

export type PureFamily = (typeof PURE_FAMILIES)[number];

export type ScentAxisKey =
  | 'agrumatoFresco'
  | 'florealeFruttato'
  | 'legnosoTerroso'
  | 'ambratoOrientale'
  | 'gourmandDolce'
  | 'cuoiatoAnimale';

export interface FamilyAuraPalette {
  primary: string;
  secondary: string;
  familyLabel: string;
}

interface CanonicalFamilyDefinition {
  family: PureFamily;
  stems: readonly string[];
  axis: ScentAxisKey;
  aura: FamilyAuraPalette;
}

export const CANONICAL_FAMILY_DEFS: ReadonlyArray<CanonicalFamilyDefinition> = [
  {
    family: 'Agrumata',
    stems: ['agrum', 'citrus', 'esperid', 'bergamot', 'limon', 'neroli', 'yuzu'],
    axis: 'agrumatoFresco',
    aura: { primary: '#34D399', secondary: '#114232', familyLabel: 'Agrumata' },
  },
  {
    family: 'Aromatica',
    stems: ['aromatic', 'fouger', 'fougèr', 'lavand', 'salvia', 'rosmarin', 'erbace'],
    axis: 'agrumatoFresco',
    aura: { primary: '#38BDF8', secondary: '#172554', familyLabel: 'Aromatica' },
  },
  {
    family: 'Marina',
    stems: ['marin', 'acquat', 'aquat', 'acque', 'ozon', 'sale', 'salin'],
    axis: 'agrumatoFresco',
    aura: { primary: '#22D3EE', secondary: '#0C2D48', familyLabel: 'Marina' },
  },
  {
    family: 'Verde',
    stems: ['verd', 'green', 'forestal', 'chypre', 'terros', 'earth'],
    axis: 'agrumatoFresco',
    aura: { primary: '#10B981', secondary: '#0A2E22', familyLabel: 'Verde' },
  },
  {
    family: 'Floreale',
    stems: ['floreal', 'fiorit', 'floral', 'rosa', 'gelsomin', 'iris', 'tuber', 'polveros', 'powdery', 'talc'],
    axis: 'florealeFruttato',
    aura: { primary: '#F472B6', secondary: '#4A0E2E', familyLabel: 'Floreale' },
  },
  {
    family: 'Fruttata',
    stems: ['fruttat', 'fruity', 'tropical', 'tropic'],
    axis: 'florealeFruttato',
    aura: { primary: '#FB923C', secondary: '#431407', familyLabel: 'Fruttata' },
  },
  {
    family: 'Legnosa',
    stems: ['legnos', 'woody', 'bois', 'oud', 'sandal', 'vetiver', 'patchouli'],
    axis: 'legnosoTerroso',
    aura: { primary: '#D97706', secondary: '#271306', familyLabel: 'Legnosa' },
  },
  {
    family: 'Muschiata',
    stems: ['musk', 'pulit', 'clean'],
    axis: 'legnosoTerroso',
    aura: { primary: '#A78BFA', secondary: '#231347', familyLabel: 'Muschiata' },
  },
  {
    family: 'Ambrata',
    stems: ['ambrat', 'amber', 'oriental', 'resin', 'balsam', 'incens', 'mirra', 'labdan'],
    axis: 'ambratoOrientale',
    aura: { primary: '#F97316', secondary: '#3B0D11', familyLabel: 'Ambrata' },
  },
  {
    family: 'Speziata',
    stems: ['spezi', 'spic', 'pepe', 'cannell', 'cardamom', 'zafferan'],
    axis: 'ambratoOrientale',
    aura: { primary: '#FB7185', secondary: '#4C1127', familyLabel: 'Speziata' },
  },
  {
    family: 'Gourmand',
    stems: ['gourmand', 'vanigl', 'vanilla', 'dolc', 'sweet', 'lattonic', 'cremos', 'creamy', 'liquor', 'boozy', 'vino'],
    axis: 'gourmandDolce',
    aura: { primary: '#EAB308', secondary: '#2E1A09', familyLabel: 'Gourmand' },
  },
  {
    family: 'Cuoiata',
    stems: ['cuoi', 'leath', 'animal', 'tabacc', 'fum', 'smok', 'affumicat', 'metall', 'ferros', 'sintetic'],
    axis: 'cuoiatoAnimale',
    aura: { primary: '#C084FC', secondary: '#2E1065', familyLabel: 'Cuoiata' },
  },
];

const DEF_BY_FAMILY = new Map<PureFamily, CanonicalFamilyDefinition>(
  CANONICAL_FAMILY_DEFS.map((d) => [d.family, d])
);

export function normalizeFamily(raw?: string | null): PureFamily | null {
  const matches = extractCanonicalFamilies(raw);
  return matches.length > 0 ? matches[0] : null;
}


const EXTRA_STEMS: Partial<Record<PureFamily, string[]>> = {
  Agrumata: ['orange','aranc','grapefruit','pompelmo','mandarin','lime','petitgrain','citron','yuzu','kumquat','bergamot','bergamotto','cedro'],
  Aromatica: ['herbal','herb','lavender','sage','salvia','rosemary','rosmarin','thyme','timo','basil','basilico','mint','menta','eucalypt','camphor','canfora','angelica','artemisia','absinth','assenzio','tarragon','dragoncello','myrtle','mirto','laurel','alloro','juniper','ginepro','pine','pino','fir','abete','cypress','cipresso','conifer'],
  Marina: ['salt','seaweed','alg','brine','salamoia','miner','ozonic','aquatic','marine'],
  Floreale: ['rose','jasmine','violet','violett','peony','peonia','freesia','gardenia','magnolia','lily','giglio','lilac','lilla','hyacinth','giacinto','narcissus','narciso','honeysuckle','caprifoglio','orchid','orchidea','lotus','loto','carnation','garofano','cipriat','powdery'],
  Fruttata: ['cherry','cilieg','amarena','berry','bacch','raspberry','lampon','strawberry','fragol','blackberry','mora','currant','ribes','cassis','plum','prugn','peach','pesca','apricot','albicocc','pear','pera','apple','mela','fig','fico','pineapple','ananas','mango','lychee','litchi','melon','melone','coconut','cocco','banana','grape','uva','pomegranate','melograno','kiwi','guava','papaya','passion','maracuja','quince','cotogna','rhubarb','rabarbaro','cranberry','blueberry','mirtillo'],
  Verde: ['moss','muschio vegetale','muschio di quercia','oakmoss','leaf','fogli','grass','erba','hay','fieno','ivy','edera','tomato','galbanum','galbano','lentisco','mastic','mastice'],
  Speziata: ['chiodi di garofano','cloves','cinnamon','pepper','pepe','ginger','zenzero','clove','chiodi','nutmeg','noce moscata','saffron','zafferan','cardamom','coriander','coriandolo','cumin','cumino','anise','anice','fennel','finocchio','licorice','liquirizia','paprika','chili','peperoncino','turmeric','curcuma'],
  Legnosa: ['cedar','legno di cedro','cedro dell','cedro bianc','cedro della','agarwood','rosewood','palissandro','ebony','ebano','birch','betulla','guaiac','gaiac','cashmere','driftwood','teak','mahogany','mogano','walnut wood','legno di noce','bamboo','bambu','olive','olivo'],
  Ambrata: ['benzoin','benzoino','labdanum','labdan','styrax','storace','tolu','peru','opoponax','elemi','copal','cistus','cisto','ambergris','ambra grigia','ambroxan','ambrossano'],
  Gourmand: ['caramel','caramell','chocolate','cioccolat','cacao','cocoa','coffee','caffe','honey','miele','almond','mandorl','hazelnut','nocciol','nutty','tonka','praline','pralina','sugar','zuccher','milk','latte','butter','burro','bread','pane','rice','riso','rum','cognac','whisky','wine','vino','liqueur','liquor','boozy','vanilla','vanigl'],
  Cuoiata: ['tobacco','suede','scamosciat','castoreum','castoreo','civet','zibetto','hyraceum','iraceo','catrame','tar','smoke','fum','smok','affumicat','ash','cenere','rubber','gomma'],
  Muschiata: ['muschiat','musk','muschio bianco','white musk','ambrette','ambretta','soapy','sapon','clean','pulit','skin','pelle','cotton','cotone','linen','lino','muschio'],
};
for (const def of CANONICAL_FAMILY_DEFS) (def.stems as string[]).push(...(EXTRA_STEMS[def.family] ?? []));

export function extractCanonicalFamilies(raw?: string | string[] | null): PureFamily[] {
  if (!raw) return [];

  let segments: string[];
  if (Array.isArray(raw)) {
    segments = raw.map((s) => String(s || '').trim()).filter(Boolean);
  } else {
    const trimmed = String(raw).trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          segments = parsed.map((s) => String(s || '').trim()).filter(Boolean);
        } else {
          segments = [trimmed];
        }
      } catch {
        segments = trimmed.split(/[/,|;•]+/);
      }
    } else {
      segments = trimmed.split(/[/,|;•]+/);
    }
  }

  const found: PureFamily[] = [];
  for (const seg of segments) {
    const lower = seg.toLowerCase().trim();
    if (!lower) continue;
    const matches = CANONICAL_FAMILY_DEFS.map((def, order) => ({
      family: def.family, order,
      at: Math.min(...def.stems.map((stem) => lower.indexOf(stem)).filter((i) => i >= 0)), len: Math.max(0, ...def.stems.filter((stem) => lower.includes(stem)).map((stem) => stem.length)),
    })).filter((m) => Number.isFinite(m.at));
    const specific = matches.filter((m, i) => !matches.some((o, j) => j !== i && o.len > m.len && m.at >= o.at && m.at < o.at + o.len)); specific.sort((a, b) => a.at - b.at || a.order - b.order);
    for (const m of specific) if (!found.includes(m.family)) found.push(m.family);
      }
  return found;
}

export function getFamilyDefinition(family: PureFamily): CanonicalFamilyDefinition {
  return DEF_BY_FAMILY.get(family)!;
}

export function getAxisForFamily(family: PureFamily): ScentAxisKey {
  return DEF_BY_FAMILY.get(family)!.axis;
}

export function getAuraForFamily(family: PureFamily): FamilyAuraPalette {
  return DEF_BY_FAMILY.get(family)!.aura;
}

export function isWarmEveningFamily(raw?: string | null): boolean {
  const fams = extractCanonicalFamilies(raw);
  return fams.some((f) => f === 'Ambrata' || f === 'Cuoiata' || f === 'Speziata' || f === 'Gourmand');
}

export function isColdWeatherFamily(raw?: string | null): boolean {
  const fams = extractCanonicalFamilies(raw);
  return fams.some(
    (f) => f === 'Ambrata' || f === 'Legnosa' || f === 'Speziata' || f === 'Gourmand' || f === 'Cuoiata'
  );
}

export function isWarmWeatherFamily(raw?: string | null): boolean {
  const fams = extractCanonicalFamilies(raw);
  return fams.some((f) => f === 'Agrumata' || f === 'Marina' || f === 'Verde' || f === 'Aromatica');
}
