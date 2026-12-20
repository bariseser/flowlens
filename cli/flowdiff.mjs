// Semantic diff and normalisation of NiFi flow definitions (the JSON NiFi exports with
// "Download flow definition"). Used by the CLI for Git reviews and CI checks.

const VOLATILE = new Set(['instanceIdentifier', 'instanceGroupId', 'groupIdentifier', 'versionedFlowCoordinates'])

/** Stable JSON for Git: volatile instance ids removed, object keys sorted, arrays of components ordered. */
export function normalize(value) {
  if (Array.isArray(value)) {
    const items = value.map(normalize)
    if (items.every((x) => x && typeof x === 'object' && !Array.isArray(x) && (x.identifier || x.name)))
      items.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')) || String(a.identifier ?? '').localeCompare(String(b.identifier ?? '')))
    return items
  }
  if (value && typeof value === 'object') {
    const out = {}
    for (const k of Object.keys(value).sort()) if (!VOLATILE.has(k)) out[k] = normalize(value[k])
    return out
  }
  return value
}

const KINDS = [
  ['processors', 'processor'],
  ['inputPorts', 'input port'],
  ['outputPorts', 'output port'],
  ['funnels', 'funnel'],
  ['labels', 'label'],
  ['controllerServices', 'controller service'],
]

const shortType = (t) => (t ? String(t).split('.').pop() : '')
const label = (c, kind) => (kind === 'funnel' ? 'Funnel' : kind === 'label' ? `Label “${String(c.label ?? '').slice(0, 30)}”` : `${c.name ?? c.identifier}${c.type ? ` (${shortType(c.type)})` : ''}`)

function index(list, byName) {
  const m = new Map()
  for (const c of list ?? []) m.set(byName ? `${c.type ?? ''}|${c.name ?? ''}` : c.identifier, c)
  return m
}

/** Pairs components by identifier, falling back to type+name (flows imported elsewhere get new ids). */
function pair(a = [], b = []) {
  const ai = index(a, false)
  const bi = index(b, false)
  const pairs = []
  const restA = []
  for (const x of a) (bi.has(x.identifier) ? pairs.push([x, bi.get(x.identifier)]) : restA.push(x))
  const usedB = new Set(pairs.map(([, y]) => y))
  const restB = b.filter((y) => !usedB.has(y))
  const bn = index(restB, true)
  const removed = []
  for (const x of restA) {
    const y = bn.get(`${x.type ?? ''}|${x.name ?? ''}`)
    if (y && !usedB.has(y)) {
      pairs.push([x, y])
      usedB.add(y)
    } else removed.push(x)
  }
  const added = b.filter((y) => !usedB.has(y))
  void ai
  return { pairs, removed, added }
}

const SETTINGS = ['schedulingPeriod', 'schedulingStrategy', 'concurrentlySchedulableTaskCount', 'penaltyDuration', 'yieldDuration', 'bulletinLevel', 'runDurationMillis', 'executionNode', 'scheduledState', 'comments']
const CONN_SETTINGS = ['backPressureObjectThreshold', 'backPressureDataSizeThreshold', 'flowFileExpiration', 'loadBalanceStrategy', 'prioritizers']

const fmt = (v) => (v === undefined || v === null ? '∅' : typeof v === 'object' ? JSON.stringify(v) : JSON.stringify(String(v)))

function compareComponent(x, y, path, kind, out) {
  const where = `${path} / ${label(y, kind)}`
  if (x.name !== y.name && x.name !== undefined) out.push({ kind: 'changed', path: where, detail: `renamed ${fmt(x.name)} → ${fmt(y.name)}` })
  if (x.type !== y.type) out.push({ kind: 'changed', path: where, detail: `type ${shortType(x.type)} → ${shortType(y.type)}` })
  if (x.bundle?.version !== y.bundle?.version && x.bundle && y.bundle) out.push({ kind: 'changed', path: where, detail: `bundle version ${x.bundle.version} → ${y.bundle.version}` })
  const px = x.properties ?? {}
  const py = y.properties ?? {}
  for (const k of new Set([...Object.keys(px), ...Object.keys(py)])) {
    if (px[k] === py[k]) continue
    const sensitive = (x.propertyDescriptors?.[k] ?? y.propertyDescriptors?.[k])?.sensitive
    out.push({ kind: 'changed', path: where, detail: sensitive ? `property “${k}” (sensitive) changed` : `property “${k}”: ${fmt(px[k])} → ${fmt(py[k])}` })
  }
  for (const k of SETTINGS) if (JSON.stringify(x[k]) !== JSON.stringify(y[k]) && !(x[k] === undefined && y[k] === undefined)) out.push({ kind: 'changed', path: where, detail: `${k}: ${fmt(x[k])} → ${fmt(y[k])}` })
  const ax = [...(x.autoTerminatedRelationships ?? [])].sort().join(',')
  const ay = [...(y.autoTerminatedRelationships ?? [])].sort().join(',')
  if (ax !== ay) out.push({ kind: 'changed', path: where, detail: `auto-terminated: [${ax}] → [${ay}]` })
}

function connKey(c, names) {
  const n = (r) => names.get(r.id) ?? r.name ?? r.id
  return `${n(c.source)} → ${n(c.destination)} [${[...(c.selectedRelationships ?? [])].sort().join(', ')}]`
}

function nameMap(g, m = new Map()) {
  for (const [key] of KINDS) for (const c of g[key] ?? []) m.set(c.identifier, c.name ?? (key === 'funnels' ? 'Funnel' : c.identifier))
  for (const child of g.processGroups ?? []) {
    m.set(child.identifier, child.name)
    nameMap(child, m)
  }
  return m
}

function diffGroup(a, b, path, out, namesA, namesB) {
  for (const [key, kind] of KINDS) {
    const { pairs, removed, added } = pair(a[key], b[key])
    for (const x of removed) out.push({ kind: 'removed', path: `${path} / ${label(x, kind)}`, detail: kind })
    for (const y of added) out.push({ kind: 'added', path: `${path} / ${label(y, kind)}`, detail: kind })
    for (const [x, y] of pairs) compareComponent(x, y, path, kind, out)
  }
  // connections compare by what they connect, since ids differ between environments
  const ca = new Map((a.connections ?? []).map((c) => [connKey(c, namesA), c]))
  const cb = new Map((b.connections ?? []).map((c) => [connKey(c, namesB), c]))
  for (const [k] of ca) if (!cb.has(k)) out.push({ kind: 'removed', path: `${path} / connection ${k}`, detail: 'connection' })
  for (const [k, c] of cb) {
    const x = ca.get(k)
    if (!x) out.push({ kind: 'added', path: `${path} / connection ${k}`, detail: 'connection' })
    else for (const s of CONN_SETTINGS) if (JSON.stringify(x[s]) !== JSON.stringify(c[s])) out.push({ kind: 'changed', path: `${path} / connection ${k}`, detail: `${s}: ${fmt(x[s])} → ${fmt(c[s])}` })
  }
  const { pairs, removed, added } = pair(a.processGroups, b.processGroups)
  for (const x of removed) out.push({ kind: 'removed', path: `${path} / ${x.name}`, detail: 'process group' })
  for (const y of added) out.push({ kind: 'added', path: `${path} / ${y.name}`, detail: 'process group' })
  for (const [x, y] of pairs) {
    if (x.name !== y.name) out.push({ kind: 'changed', path: `${path} / ${y.name}`, detail: `renamed ${fmt(x.name)} → ${fmt(y.name)}` })
    diffGroup(x, y, `${path} / ${y.name}`, out, namesA, namesB)
  }
}

/** Differences between two flow definitions (objects with flowContents, or bare groups). */
export function diffFlows(a, b) {
  const ga = a.flowContents ?? a
  const gb = b.flowContents ?? b
  const out = []
  diffGroup(ga, gb, gb.name ?? 'flow', out, nameMap(ga), nameMap(gb))
  const pa = a.parameterContexts ?? {}
  const pb = b.parameterContexts ?? {}
  for (const name of new Set([...Object.keys(pa), ...Object.keys(pb)])) {
    const x = pa[name]
    const y = pb[name]
    if (!x) out.push({ kind: 'added', path: `parameter context ${name}`, detail: 'parameter context' })
    else if (!y) out.push({ kind: 'removed', path: `parameter context ${name}`, detail: 'parameter context' })
    else {
      const px = new Map((x.parameters ?? []).map((p) => [p.name, p]))
      const py = new Map((y.parameters ?? []).map((p) => [p.name, p]))
      for (const [n, p] of py) {
        const q = px.get(n)
        if (!q) out.push({ kind: 'added', path: `parameter context ${name} / ${n}`, detail: 'parameter' })
        else if (q.value !== p.value && !p.sensitive) out.push({ kind: 'changed', path: `parameter context ${name} / ${n}`, detail: `${fmt(q.value)} → ${fmt(p.value)}` })
      }
      for (const n of px.keys()) if (!py.has(n)) out.push({ kind: 'removed', path: `parameter context ${name} / ${n}`, detail: 'parameter' })
    }
  }
  return out
}

export function formatDiff(changes, color = false) {
  if (!changes.length) return 'No differences.'
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s)
  const sym = { added: c(32, '+'), removed: c(31, '-'), changed: c(33, '~') }
  const lines = changes.map((x) => `${sym[x.kind]} ${x.path}${x.kind === 'changed' ? `\n    ${x.detail}` : c(2, `  (${x.detail})`)}`)
  const n = (k) => changes.filter((x) => x.kind === k).length
  return `${lines.join('\n')}\n\n${n('added')} added, ${n('removed')} removed, ${n('changed')} changed`
}
