#!/usr/bin/env node
// Flowlens CLI: flow-as-code for Apache NiFi 2.x.
//
//   flowlens status
//   flowlens ls [groupId]
//   flowlens export <groupId> [-o file.json]
//   flowlens import <file.json> --parent <groupId> [--name "Name"] [--x 0 --y 0]
//   flowlens diff <a.json> <b.json>
//   flowlens diff <file.json> --live <groupId>
//
// Connection: NIFI_URL (default https://localhost:8443), and NIFI_TOKEN or NIFI_USERNAME +
// NIFI_PASSWORD. Self-signed certificates: NIFI_INSECURE=1 or --insecure. A .env file in the
// current directory is read too. No dependencies; Node 18+.

import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import crypto from 'node:crypto'
import { diffFlows, formatDiff, normalize } from './flowdiff.mjs'

// ------------------------------------------------------------------ args & env

const argv = process.argv.slice(2)
const flags = {}
const pos = []
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]
  if (a.startsWith('--')) {
    const [k, v] = a.slice(2).split('=')
    if (v !== undefined) flags[k] = v
    else if (argv[i + 1] && !argv[i + 1].startsWith('-')) flags[k] = argv[++i]
    else flags[k] = true
  } else if (a === '-o') flags.out = argv[++i]
  else pos.push(a)
}

if (fs.existsSync('.env'))
  for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }

const BASE = new URL(process.env.NIFI_URL || 'https://localhost:8443')
const INSECURE = flags.insecure || process.env.NIFI_INSECURE === '1'
const agent = BASE.protocol === 'https:' ? new https.Agent({ rejectUnauthorized: !INSECURE }) : undefined
const CLIENT_ID = crypto.randomUUID()
const color = process.stdout.isTTY && !process.env.NO_COLOR

function die(msg, code = 2) {
  console.error(`flowlens: ${msg}`)
  process.exit(code)
}

// ------------------------------------------------------------------ HTTP

function request(method, path, { body, headers = {}, raw = false } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL('/nifi-api' + path, BASE)
    const lib = url.protocol === 'https:' ? https : http
    const r = lib.request(url, { method, agent, headers: { accept: 'application/json, text/plain, */*', ...headers } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        if (res.statusCode >= 400) return reject(new Error(`${method} ${path} → ${res.statusCode} ${text.slice(0, 300)}`))
        if (raw) return resolve(text)
        resolve(text && (res.headers['content-type'] ?? '').includes('json') ? JSON.parse(text) : text)
      })
    })
    r.on('error', (e) => reject(e.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || e.code === 'SELF_SIGNED_CERT_IN_CHAIN' ? new Error(`${e.message} — use NIFI_INSECURE=1 for a self-signed certificate`) : e))
    if (body) r.write(body)
    r.end()
  })
}

let token = process.env.NIFI_TOKEN
async function auth() {
  if (token || !process.env.NIFI_USERNAME) return
  const body = new URLSearchParams({ username: process.env.NIFI_USERNAME, password: process.env.NIFI_PASSWORD ?? '' }).toString()
  token = await request('POST', '/access/token', { body, headers: { 'content-type': 'application/x-www-form-urlencoded' }, raw: true })
}
const authz = () => (token ? { authorization: `Bearer ${token}` } : {})
const get = async (p, raw = false) => (await auth(), request('GET', p, { headers: authz(), raw }))

// ------------------------------------------------------------------ commands

async function status() {
  const [{ controllerStatus: s }, { about }] = await Promise.all([get('/flow/status'), get('/flow/about')])
  console.log(`${about.title} ${about.version} at ${BASE.origin}`)
  console.log(`  queued      ${s.queued}`)
  console.log(`  threads     ${s.activeThreadCount}`)
  console.log(`  running     ${s.runningCount}   stopped ${s.stoppedCount}   invalid ${s.invalidCount}   disabled ${s.disabledCount}`)
}

async function ls(groupId = 'root') {
  const { processGroupStatus } = await get(`/flow/process-groups/${encodeURIComponent(groupId)}/status?recursive=true`)
  const walk = (g, depth) => {
    console.log(`${'  '.repeat(depth)}${g.name}  ${color ? '\x1b[2m' : ''}${g.id}  queued ${g.queued}${color ? '\x1b[0m' : ''}`)
    for (const c of g.processGroupStatusSnapshots ?? []) walk(c.processGroupStatusSnapshot, depth + 1)
  }
  walk(processGroupStatus.aggregateSnapshot, 0)
}

async function exportFlow(groupId) {
  if (!groupId) die('usage: flowlens export <groupId> [-o file.json]')
  const text = await get(`/process-groups/${encodeURIComponent(groupId)}/download?includeReferencedServices=true`, true)
  const json = JSON.stringify(normalize(JSON.parse(text)), null, 2) + '\n'
  if (flags.out) {
    fs.writeFileSync(flags.out, json)
    console.error(`Wrote ${flags.out} (${json.length.toLocaleString('en-US')} bytes). Sensitive values are not included in NiFi exports.`)
  } else process.stdout.write(json)
}

async function importFlow(file) {
  if (!file || !flags.parent) die('usage: flowlens import <file.json> --parent <groupId> [--name "Name"] [--x 0 --y 0]')
  const text = fs.readFileSync(file, 'utf8')
  const doc = JSON.parse(text)
  if (!doc.flowContents) die(`${file} is not a NiFi flow definition (no "flowContents")`)
  const name = flags.name || doc.flowContents.name || 'Imported flow'
  await auth()
  const boundary = '----flowlens' + crypto.randomBytes(8).toString('hex')
  const part = (k, v) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`
  const body = Buffer.concat([
    Buffer.from(part('groupName', name) + part('positionX', flags.x ?? 0) + part('positionY', flags.y ?? 0) + part('clientId', CLIENT_ID) + part('disconnectedNodeAcknowledged', 'false')),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="flow.json"\r\nContent-Type: application/json\r\n\r\n`),
    Buffer.from(text),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const r = await request('POST', `/process-groups/${encodeURIComponent(flags.parent)}/process-groups/upload`, { body, headers: { ...authz(), 'content-type': `multipart/form-data; boundary=${boundary}` } })
  console.log(`Imported “${name}” as process group ${r.id}. Components start stopped; check controller services and sensitive parameters before starting.`)
}

async function diff(a, b) {
  if (!a || (!b && !flags.live)) die('usage: flowlens diff <a.json> <b.json>  |  flowlens diff <file.json> --live <groupId>')
  const left = JSON.parse(fs.readFileSync(a, 'utf8'))
  const right = flags.live ? JSON.parse(await get(`/process-groups/${encodeURIComponent(flags.live)}/download?includeReferencedServices=true`, true)) : JSON.parse(fs.readFileSync(b, 'utf8'))
  const changes = diffFlows(left, right)
  if (flags.json) console.log(JSON.stringify(changes, null, 2))
  else console.log(formatDiff(changes, color))
  process.exitCode = changes.length ? 1 : 0
}

const HELP = `Flowlens CLI — flow-as-code for Apache NiFi 2.x

  status                                   cluster summary
  ls [groupId]                             process group tree with ids
  export <groupId> [-o file.json]          flow definition, normalised for Git
  import <file.json> --parent <groupId>    create a process group from a definition
         [--name "Name"] [--x 0 --y 0]
  diff <a.json> <b.json>                   what changed between two definitions
  diff <file.json> --live <groupId>        compare a file with what runs in NiFi
       [--json]                            machine-readable; exit code 1 when different

Environment: NIFI_URL, NIFI_TOKEN or NIFI_USERNAME/NIFI_PASSWORD, NIFI_INSECURE=1`

const [cmd, ...rest] = pos
const commands = { status, ls: () => ls(rest[0]), export: () => exportFlow(rest[0]), import: () => importFlow(rest[0]), diff: () => diff(rest[0], rest[1]) }
if (!cmd || flags.help || !commands[cmd]) {
  console.log(HELP)
  process.exit(cmd && !flags.help ? 2 : 0)
}
commands[cmd]().catch((e) => die(e.message, 3))
