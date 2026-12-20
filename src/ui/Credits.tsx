// Project credits shown in the app footer and on the sign-in screen.
export const AUTHOR = { name: 'Baris Eser', handle: 'bariseser', profile: 'https://github.com/bariseser' }
export const REPO_URL = 'https://github.com/bariseser/flowlens'

declare const __APP_VERSION__: string

export function Credits({ compact }: { compact?: boolean }) {
  return (
    <span className="credits">
      {!compact && <span>Flowlens v{__APP_VERSION__}</span>}
      <span>
        by {AUTHOR.name} ·{' '}
        <a href={AUTHOR.profile} target="_blank" rel="noreferrer">
          @{AUTHOR.handle}
        </a>
      </span>
      <a href={REPO_URL} target="_blank" rel="noreferrer">
        github.com/bariseser/flowlens
      </a>
    </span>
  )
}
