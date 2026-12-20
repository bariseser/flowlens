// Disk-full forecast for NiFi's repositories. NiFi only reports current usage, so samples are
// kept in this browser (one per 10 minutes, up to 30 days) and a linear trend is fitted.

export interface Sample {
  t: number
  used: number
  total: number
}

export interface Forecast {
  state: 'collecting' | 'stable' | 'shrinking' | 'growing'
  perDay?: number
  daysToFull?: number
  since?: number
}

const KEY = 'flowlens.capacity.'
const STEP = 10 * 60_000
const KEEP = 30 * 24 * 6

export function loadSamples(scope: string, repo: string): Sample[] {
  try {
    return JSON.parse(localStorage.getItem(KEY + scope + '.' + repo) ?? '[]') as Sample[]
  } catch {
    return []
  }
}

export function recordSample(scope: string, repo: string, s: Sample): Sample[] {
  const list = loadSamples(scope, repo)
  const last = list.at(-1)
  if (!last || s.t - last.t >= STEP) {
    list.push(s)
    if (list.length > KEEP) list.splice(0, list.length - KEEP)
    try {
      localStorage.setItem(KEY + scope + '.' + repo, JSON.stringify(list))
    } catch {
      /* storage full or unavailable: forecast uses what it has */
    }
  }
  return list
}

/** Least-squares trend over the samples; needs at least 6 hours of history. */
export function forecast(samples: Sample[]): Forecast {
  if (samples.length < 4 || samples.at(-1)!.t - samples[0].t < 6 * 3600_000) return { state: 'collecting', since: samples[0]?.t }
  const n = samples.length
  const t0 = samples[0].t
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  for (const s of samples) {
    const x = (s.t - t0) / 86_400_000
    sx += x
    sy += s.used
    sxx += x * x
    sxy += x * s.used
  }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1) // bytes per day
  const last = samples.at(-1)!
  const noise = last.total * 0.001
  if (Math.abs(slope) < noise) return { state: 'stable', perDay: slope, since: t0 }
  if (slope < 0) return { state: 'shrinking', perDay: slope, since: t0 }
  return { state: 'growing', perDay: slope, daysToFull: (last.total - last.used) / slope, since: t0 }
}
