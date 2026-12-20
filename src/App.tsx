import { useCallback, useEffect, useMemo, useState } from 'react'
import { HttpNiFiClient, type NiFiClient } from './api/client'
import { DemoNiFiClient } from './api/demo'
import { ClientContext, ToastContext, useClient as useContextClient, usePolling, type Toast } from './lib/hooks'
import { navigate, useRoute } from './lib/route'
import { Overview } from './ops/Overview'
import { FlowView } from './canvas/FlowView'
import { QueuesView } from './ops/QueuesView'
import { AdminView } from './admin/AdminView'
import { LogsView } from './logs/LogsView'
import { CommandPalette } from './ui/CommandPalette'
import { Login } from './ui/Login'
import { Logo } from './ui/Logo'
import { Icon } from './ui/Icon'
import { formatCount } from './lib/format'
import { Credits, REPO_URL } from './ui/Credits'

declare const __DEMO_BUILD__: boolean
declare const __APP_VERSION__: string

type Theme = 'dark' | 'light'
function initialTheme(): Theme {
  try {
    const t = localStorage.getItem('flowlens.theme')
    if (t === 'dark' || t === 'light') return t
  } catch {
    /* ignore */
  }
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export default function App() {
  const live = useMemo(() => new HttpNiFiClient(), [])
  const [client, setClient] = useState<NiFiClient | null>(() => (__DEMO_BUILD__ ? new DemoNiFiClient() : null))
  const [checking, setChecking] = useState(!__DEMO_BUILD__)
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const [toasts, setToasts] = useState<Toast[]>([])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('flowlens.theme', theme)
    } catch {
      /* ignore */
    }
  }, [theme])

  // Pick up an existing NiFi session (cookie, OIDC, or an unsecured instance).
  useEffect(() => {
    if (__DEMO_BUILD__) return
    live
      .checkSession()
      .then((ok) => ok && setClient(live))
      .catch(() => {})
      .finally(() => setChecking(false))
  }, [live])

  useEffect(() => {
    const on = () => {
      if (client?.mode === 'live') setClient(null)
    }
    window.addEventListener('nifi:unauthorized', on)
    return () => window.removeEventListener('nifi:unauthorized', on)
  }, [client])

  const toastApi = useMemo(
    () => ({
      push: (kind: Toast['kind'], text: string) => {
        const id = Date.now() + Math.random()
        setToasts((t) => [...t.slice(-3), { id, kind, text }])
        setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 3500)
      },
    }),
    [],
  )

  return (
    <ToastContext.Provider value={toastApi}>
      {client ? (
        <ClientContext.Provider value={client}>
          <Shell
            theme={theme}
            onTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            onLogout={async () => {
              await client.logout()
              setClient(__DEMO_BUILD__ ? new DemoNiFiClient() : null)
              navigate({ view: 'overview' }, true)
            }}
          />
        </ClientContext.Provider>
      ) : (
        <Login
          checking={checking}
          onDemo={() => setClient(new DemoNiFiClient())}
          onLogin={async (u, p) => {
            await live.login(u, p)
            setClient(live)
          }}
        />
      )}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

function Shell({ theme, onTheme, onLogout }: { theme: Theme; onTheme: () => void; onLogout: () => void }) {
  const route = useRoute()
  const [palette, setPalette] = useState(false)
  const [lastGroup, setLastGroup] = useState('root')
  const client = useContextClient()
  const about = usePolling(() => client.about(), [client], 60000)
  const user = usePolling(() => client.currentUser(), [client], 60000)
  const status = usePolling(() => client.getControllerStatus(), [client])

  useEffect(() => {
    if (route.view === 'flow') setLastGroup(route.groupId)
  }, [route])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette((p) => !p)
      } else if (e.key === '/' && !(e.target as HTMLElement).closest('input,textarea,select')) {
        e.preventDefault()
        setPalette(true)
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])

  const commands = useCallback(
    () => [
      { title: 'Go to Dashboard', kind: 'Command', icon: 'activity', run: () => navigate({ view: 'overview' }) },
      { title: 'Go to Queues', kind: 'Command', icon: 'queue', run: () => navigate({ view: 'queues' }) },
      { title: 'Go to Logs', kind: 'Command', icon: 'logs', run: () => navigate({ view: 'logs' }) },
      { title: 'Admin · System', kind: 'Command', icon: 'gear', run: () => navigate({ view: 'admin', section: 'system' }) },
      { title: 'Admin · Controller services', kind: 'Command', icon: 'gear', run: () => navigate({ view: 'admin', section: 'services' }) },
      { title: 'Admin · Parameter contexts', kind: 'Command', icon: 'gear', run: () => navigate({ view: 'admin', section: 'parameters' }) },
      { title: 'Admin · Reporting tasks', kind: 'Command', icon: 'gear', run: () => navigate({ view: 'admin', section: 'reporting' }) },
      { title: 'Admin · Users & policies', kind: 'Command', icon: 'gear', run: () => navigate({ view: 'admin', section: 'users' }) },
      { title: 'Go to root canvas', kind: 'Command', icon: 'canvas', run: () => navigate({ view: 'flow', groupId: 'root' }) },
      { title: `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`, kind: 'Command', icon: theme === 'dark' ? 'sun' : 'moon', run: onTheme },
      { title: 'Sign out', kind: 'Command', icon: 'logout', run: onLogout },
    ],
    [theme, onTheme, onLogout],
  )

  const s = status.data
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo size={24} />
          <span>Flowlens</span>
          <span className="version" title="Flowlens version">v{__APP_VERSION__}</span>
          {client.mode === 'demo' && <span className="demo-badge" title="Data comes from an in-browser simulation">Demo</span>}
          {__DEMO_BUILD__ && (
            <a className="gh-link" href={REPO_URL} target="_blank" rel="noreferrer" title="Source code on GitHub">
              GitHub ↗
            </a>
          )}
        </div>
        <nav className="views">
          <button className={route.view === 'overview' ? 'on' : ''} onClick={() => navigate({ view: 'overview' })}>
            <Icon name="activity" size={15} /> Dashboard
          </button>
          <button className={route.view === 'flow' ? 'on' : ''} onClick={() => navigate({ view: 'flow', groupId: lastGroup })}>
            <Icon name="canvas" size={15} /> Flow
          </button>
          <button className={route.view === 'queues' ? 'on' : ''} onClick={() => navigate({ view: 'queues' })}>
            <Icon name="queue" size={15} /> Queues
          </button>
          <button className={route.view === 'logs' ? 'on' : ''} onClick={() => navigate({ view: 'logs' })}>
            <Icon name="logs" size={15} /> Logs
          </button>
          <button className={route.view === 'admin' ? 'on' : ''} onClick={() => navigate({ view: 'admin', section: 'system' })}>
            <Icon name="gear" size={15} /> Admin
          </button>
        </nav>
        <button className="search-trigger" onClick={() => setPalette(true)}>
          <Icon name="search" size={14} />
          <span>Search the flow…</span>
          <kbd>{navigator.platform?.includes('Mac') ? '⌘' : 'Ctrl'} K</kbd>
        </button>
        <span className="spacer" />
        {s && (
          <div className="status-strip" title="Cluster-wide status">
            <span title="Active threads">
              <b>{s.activeThreadCount}</b> threads
            </span>
            <span title="Queued flowfiles">
              <b>{formatCount(s.flowFilesQueued)}</b> queued
            </span>
            <span className="running" title="Running">
              <Icon name="play" size={10} /> {s.runningCount}
            </span>
            <span className="stopped" title="Stopped">
              <Icon name="stop" size={10} /> {s.stoppedCount}
            </span>
            <span className={`invalid ${s.invalidCount ? 'on' : ''}`} title="Invalid">
              <Icon name="warn" size={10} /> {s.invalidCount}
            </span>
          </div>
        )}
        <button className="icon-btn" onClick={onTheme} title="Toggle theme">
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
        </button>
        <div className="user" title={about.data ? `${about.data.title} ${about.data.version}` : ''}>
          <span className="avatar">{(user.data ?? '?').slice(0, 1).toUpperCase()}</span>
          <span className="user-name">{user.data ?? ''}</span>
        </div>
        <button className="icon-btn" onClick={onLogout} title="Sign out">
          <Icon name="logout" size={16} />
        </button>
      </header>
      <main className="content">
        {route.view === 'overview' && <Overview />}
        {route.view === 'flow' && <FlowView key="flow" groupId={route.groupId} select={route.select} />}
        {route.view === 'queues' && <QueuesView />}
        {route.view === 'logs' && <LogsView file={route.file} />}
        {route.view === 'admin' && <AdminView section={route.section} select={route.select} />}
      </main>
      <footer className="app-footer">
        <Credits />
        <span className="spacer" />
        <a href={`${REPO_URL}/issues`} target="_blank" rel="noreferrer">
          Report an issue
        </a>
        <span className="muted">Apache NiFi is a trademark of the ASF; Flowlens is not affiliated with it.</span>
      </footer>
      <CommandPalette open={palette} onClose={() => setPalette(false)} commands={commands()} />
    </div>
  )
}

