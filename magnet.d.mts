export function normalizeMagnet(raw: string): string | null
export function extractMagnetName(raw: string): string
export function parseMagnet(raw: string): { type?: 'movie' | 'series'; term?: string; year?: number }
