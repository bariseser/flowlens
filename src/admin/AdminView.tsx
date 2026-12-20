import type { ReactNode } from 'react'
import { navigate, type AdminSection } from '../lib/route'
import { Icon } from '../ui/Icon'
import { SystemSection } from './SystemSection'
import { ServicesSection } from './ServicesSection'
import { ParametersSection } from './ParametersSection'
import { ReportingSection, RegistrySection, UsersSection } from './MiscSections'

const NAV: { key: AdminSection; label: string; icon: string; hint: string }[] = [
  { key: 'system', label: 'System', icon: 'activity', hint: 'JVM, repositories, cluster, threads' },
  { key: 'services', label: 'Controller services', icon: 'cmd', hint: 'Connections, readers, credentials' },
  { key: 'parameters', label: 'Parameter contexts', icon: 'queue', hint: 'Environment settings & secrets' },
  { key: 'reporting', label: 'Reporting tasks', icon: 'out', hint: 'Metrics & monitoring exporters' },
  { key: 'registry', label: 'Registry clients', icon: 'external', hint: 'Flow version control' },
  { key: 'users', label: 'Users & policies', icon: 'folder', hint: 'Who can do what' },
]

export function AdminView({ section, select }: { section: AdminSection; select?: string }) {
  let body: ReactNode
  switch (section) {
    case 'services':
      body = <ServicesSection select={select} />
      break
    case 'parameters':
      body = <ParametersSection select={select} />
      break
    case 'reporting':
      body = <ReportingSection />
      break
    case 'registry':
      body = <RegistrySection />
      break
    case 'users':
      body = <UsersSection />
      break
    default:
      body = <SystemSection />
  }
  return (
    <div className="admin">
      <nav className="admin-nav" aria-label="Administration">
        <div className="eyebrow pad-x">Administration</div>
        {NAV.map((n) => (
          <button key={n.key} className={section === n.key ? 'on' : ''} aria-current={section === n.key ? 'page' : undefined} onClick={() => navigate({ view: 'admin', section: n.key })}>
            <Icon name={n.icon} size={15} />
            <span>
              {n.label}
              <small>{n.hint}</small>
            </span>
          </button>
        ))}
      </nav>
      <div className="admin-body">{body}</div>
    </div>
  )
}
