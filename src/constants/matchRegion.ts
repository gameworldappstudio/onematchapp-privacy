export type MatchHubRegion = 'HK' | 'TW';

export const MATCH_REGION_LABEL: Record<MatchHubRegion, string> = {
  HK: '香港',
  TW: '台灣',
};

export const MATCH_REGION_ORDER: MatchHubRegion[] = ['HK', 'TW'];

/** Firestore / 舊資料：無欄位或非 TW 時視為香港 */
export function normalizeMatchRegion(value: unknown): MatchHubRegion {
  return value === 'TW' ? 'TW' : 'HK';
}
