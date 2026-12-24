export function discoverBrand(opts: {
  brand: string;
  inputUrl?: string;
  sources?: Array<{ url: string; sourceType?: string; label?: string }>;
  fetchPage: (url: string, host: string) => Promise<any>;
  maxProducts?: number;
  maxSitemaps?: number;
  maxCollections?: number;
}): Promise<any>;
export function parseProductPage(html: string, url: string, brand: string, source?: any): any;
export function mergeCandidates(candidates: any[]): any[];
export function dedupeCandidates(candidates: any[]): any[];
export function exclusionReason(text: string): string | null;
