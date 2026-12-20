const XT_RE = /^urn:(btih:([a-f0-9]{40}|[a-z2-7]{32})|btmh:1220[a-f0-9]{64})$/i
const CONTROL_RE = /[\x00-\x1f\x7f]/
const LEADING_GROUP_RE = /^\[[^\]]+\]\s*(?=[A-Za-z])/
const SERIES_RE = /\b(?:S\d{1,2}(?:E\d{1,3})?|\d{1,2}x\d{2}|Season\s*\d{1,2}|Complete\s+Series|Mini-?Series|Episode\s*\d{1,3}|E\d{2,3})\b| - \d{2,3}\b/i
const MOVIE_TAG_RE = /\b(?:blu-?ray|remux|dvdrip)\b/i
const YEAR_RE = /\b((?:19|20)\d{2})\b/g
const CUT_RE = /\b(?:S\d{1,2}(?:E\d{1,3})?|\d{1,2}x\d{2}|Season\s*\d{1,2}|Complete\s+Series|Mini-?Series|Episode\s*\d{1,3}|E\d{2,3}|(?:19|20)\d{2}|\d{3,4}p|blu-?ray|web-?dl|webrip|hdtv|remux|dvdrip|x26[45]|hevc)\b| - \d{2,3}\b/gi

/**
 * Validates and normalizes a magnet URI. Returns null if invalid.
 * Rejects ASCII control characters to prevent injection into newline-delimited
 * API payloads (e.g. qBittorrent's `urls` field) and encodes literal spaces.
 */
export function normalizeMagnet(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || CONTROL_RE.test(trimmed) || !/^magnet:\?/i.test(trimmed)) return null
  const uri = trimmed.replaceAll(' ', '%20')
  try {
    const url = new URL(uri)
    if (url.protocol !== 'magnet:') return null
    return url.searchParams.getAll('xt').some(x => XT_RE.test(x)) ? uri : null
  } catch {
    return null
  }
}

/**
 * Extracts the raw display name (`dn`) or keyword topic (`kt`) from a magnet URI.
 */
export function extractMagnetName(raw) {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  const q = trimmed.indexOf('?')
  if (q === -1) return ''
  const params = new URLSearchParams(trimmed.slice(q + 1))
  return (params.get('dn') || params.get('kt') || '').trim()
}

/**
 * Extracts a suggested media type, search title, and optional release year
 * from a magnet's `dn` (or `kt`) parameter. Omits fields when missing or ambiguous.
 */
export function parseMagnet(raw) {
  const name = extractMagnetName(raw)
  if (!name) return {}
  const clean = name.replace(/[._]+/g, ' ').trim().replace(LEADING_GROUP_RE, '').trim()
  if (!clean) return {}

  let year
  YEAR_RE.lastIndex = 0
  for (const match of clean.matchAll(YEAR_RE)) {
    if (match.index > 0) {
      year = Number(match[1])
      break
    }
  }

  const isSeries = SERIES_RE.test(clean)
  const type = isSeries ? 'series' : (year !== undefined || MOVIE_TAG_RE.test(clean) ? 'movie' : undefined)

  let cutIndex = clean.length
  CUT_RE.lastIndex = 0
  for (const match of clean.matchAll(CUT_RE)) {
    if (match.index > 0) {
      cutIndex = match.index
      break
    }
  }
  const term = clean.slice(0, cutIndex).replace(/[\s(\[-]+$/, '').trim()

  const result = {}
  if (type) result.type = type
  if (term) result.term = term
  if (year !== undefined) result.year = year
  return result
}
