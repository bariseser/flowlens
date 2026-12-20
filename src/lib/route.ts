import { useEffect, useState } from 'react'

export type AdminSection = 'system' | 'services' | 'parameters' | 'reporting' | 'registry' | 'users'
export const ADMIN_SECTIONS: AdminSection[] = ['system', 'services', 'parameters', 'reporting', 'registry', 'users']

export type Route =
  | { view: 'overview' }
  | { view: 'queues' }
  | { view: 'logs'; file?: string }
  | { view: 'admin'; section: AdminSection; select?: string }
  | { view: 'flow'; groupId: string; select?: string }

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, '')
  const [path, query = ''] = h.split('?')
  const q = new URLSearchParams(query)
  const parts = path.split('/').filter(Boolean)
  if (parts[0] === 'flow') {
    const select = q.get('select') ?? undefined
    return { view: 'flow', groupId: decodeURIComponent(parts[1] ?? 'root'), select }
  }
  if (parts[0] === 'queues') return { view: 'queues' }
  if (parts[0] === 'logs') return { view: 'logs', file: q.get('file') ?? undefined }
  if (parts[0] === 'admin') {
    const section = (ADMIN_SECTIONS as string[]).includes(parts[1]) ? (parts[1] as AdminSection) : 'system'
    return { view: 'admin', section, select: q.get('select') ?? undefined }
  }
  return { view: 'overview' }
}

export function routeToHash(r: Route): string {
  switch (r.view) {
    case 'flow':
      return `#/flow/${encodeURIComponent(r.groupId)}${r.select ? `?select=${encodeURIComponent(r.select)}` : ''}`
    case 'queues':
      return '#/queues'
    case 'logs':
      return `#/logs${r.file ? `?file=${encodeURIComponent(r.file)}` : ''}`
    case 'admin':
      return `#/admin/${r.section}${r.select ? `?select=${encodeURIComponent(r.select)}` : ''}`
    default:
      return '#/overview'
  }
}

export function navigate(r: Route, replace = false) {
  const hash = routeToHash(r)
  if (replace) history.replaceState(null, '', hash)
  else history.pushState(null, '', hash)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash))
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash))
    window.addEventListener('hashchange', on)
    window.addEventListener('popstate', on)
    return () => {
      window.removeEventListener('hashchange', on)
      window.removeEventListener('popstate', on)
    }
  }, [])
  return route
}
