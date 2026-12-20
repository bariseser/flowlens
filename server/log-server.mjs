// Standalone log service for production: serve it next to NiFi and route /flowlens-api/ to it.
//   NIFI_URL=https://nifi:8443 NIFI_LOG_DIR=/opt/nifi/nifi-current/logs node server/log-server.mjs
import http from 'node:http'
import fs from 'node:fs'
import { createLogService } from './logs.mjs'

// minimal .env support (KEY=value lines), environment variables win
if (fs.existsSync('.env'))
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }

const port = Number(process.env.LOG_SERVER_PORT || 8099)
const host = process.env.LOG_SERVER_HOST || '127.0.0.1'
const handle = createLogService({ dir: process.env.NIFI_LOG_DIR, container: process.env.NIFI_DOCKER_CONTAINER, nifiUrl: process.env.NIFI_URL })

http
  .createServer((req, res) =>
    handle(req, res, () => {
      res.writeHead(404)
      res.end()
    }),
  )
  .listen(port, host, () => console.log(`Flowlens log service on http://${host}:${port}/flowlens-api/logs (source: ${process.env.NIFI_LOG_DIR || process.env.NIFI_DOCKER_CONTAINER || 'not configured'})`))
