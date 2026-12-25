export type CamillaKind = 'ricerca'|'scanner_foto'|'scanner_link'|'scanner_barcode'|'import_link'|'import_brand'|'note'|'simili'|'trittico'|'gusto'|'collezione'|'wishlist'|'segnalazione'|'azione'|'aiuto'|'sconosciuto';
export interface CamillaCandidate { id: unknown; brand: string|null; name: string|null; concentration: string|null; identityKey: string; notes: { levels: Record<string, unknown>; original: string[]; italian: string[]; quarantine: string[] }; accords: string[]; family: string|null; photo: unknown; source: unknown; provenance: Record<string, unknown>; rights: string; missing: string[]; complete: boolean; saveable: boolean; status: string; }
export interface CamillaPorts {
  reserveCap?: (input: {scope:'ai'|'web'; userId:string; operationId:string; assistant:'CAMILLA'}) => Promise<{ok:boolean; reason?:string}>;
  searchCatalog?: (query:string) => Promise<unknown[]>;
  searchWeb?: (query:string) => Promise<unknown[]>;
  identifyPhoto?: (attachment:unknown) => Promise<{brand?:string; name?:string; concentration?:string}|null>;
  readLink?: (link:unknown) => Promise<unknown>;
  lookupBarcode?: (ean:string) => Promise<{brand?:string; name?:string; concentration?:string}|null>;
  discoverBrand?: (brand:string) => Promise<{items:unknown[]; truncated?:boolean; totalDeclared?:number}>;
  findSimilar?: (query:string, ctx:{userId:string}) => Promise<{seed:unknown; items:unknown[]}>;
  trittico?: (ctx:{userId:string}) => Promise<{items:unknown[]}>;
  tasteProfile?: (ctx:{userId:string}) => Promise<unknown>;
  listPersonal?: (input:{userId:string; destination:string}) => Promise<unknown[]>;
  isDuplicate?: (input:{userId:string; candidate:CamillaCandidate; destination:string}) => Promise<boolean>;
  executeAction?: (input:{userId:string; action:unknown; idempotencyKey:string}) => Promise<unknown>;
}
export declare function createCamillaService(ports?: CamillaPorts, options?: {now?:()=>number; idGen?:()=>string; secret?:string}): {
  handle(input: Record<string, unknown>, userId: string): Promise<Record<string, unknown>>;
  confirm(userId: string, token: string): Promise<Record<string, unknown>>;
};
export declare function createCamillaHandler(input:{service:ReturnType<typeof createCamillaService>; requireUser:(request:unknown)=>Promise<{id:string}|null>}): (request:unknown)=>Promise<{status:number; body:Record<string,unknown>}>;
