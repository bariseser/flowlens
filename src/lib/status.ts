import type { ProcessorEntity, PortEntity } from '../api/types'

export type VisualState = 'running' | 'stopped' | 'invalid' | 'disabled' | 'validating'

export function processorState(p: ProcessorEntity): VisualState {
  const c = p.component
  if (c.state === 'DISABLED') return 'disabled'
  if (c.state === 'RUNNING') return 'running'
  if (c.validationStatus === 'INVALID') return 'invalid'
  if (c.validationStatus === 'VALIDATING') return 'validating'
  return 'stopped'
}

export function portState(p: PortEntity): VisualState {
  if (p.component.state === 'DISABLED') return 'disabled'
  if (p.component.validationErrors?.length) return 'invalid'
  return p.component.state === 'RUNNING' ? 'running' : 'stopped'
}

export const STATE_ICON: Record<VisualState, string> = {
  running: 'play',
  stopped: 'stop',
  invalid: 'warn',
  disabled: 'ban',
  validating: 'refresh',
}

export const STATE_LABEL: Record<VisualState, string> = {
  running: 'Running',
  stopped: 'Stopped',
  invalid: 'Invalid',
  disabled: 'Disabled',
  validating: 'Validating',
}
