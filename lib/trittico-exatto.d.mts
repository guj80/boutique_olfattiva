export const FAMILY_ACCORDS: Record<string, string[]>;
export const PURE_FAMILY_NAMES: string[];
export function assessCompleteExact(row: any): { eligible: boolean; missing: string[]; noteCount: number; layerCount: number; accordCount: number; families: string[]; layers: any };
export function isCompleteExact(row: any): boolean;
export function selectExactCandidates(rows: any[], criteria: { family?: string | null; includeGroups?: string[][]; excludeGroups?: string[][]; ownedKeys?: Set<string>; excludedKeys?: Set<string>; pairKey: (brand: any, name: any) => string }): any[];
export function phraseMatchesExact(text: string, phrase: string): boolean;
