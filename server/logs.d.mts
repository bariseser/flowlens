import type { IncomingMessage, ServerResponse } from 'node:http'
export function createLogService(opts: { dir?: string; container?: string; nifiUrl?: string }): (req: IncomingMessage, res: ServerResponse, next?: () => void) => Promise<void>
