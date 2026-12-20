# Flowlens

**A modern management console for Apache NiFi® 2.x** — a dashboard, a readable flow canvas, queue and provenance tools, admin screens, live logs and a flow-as-code CLI, on top of NiFi's existing REST API. Nothing changes on the server: run it next to NiFi's own UI and use whichever fits the task.

[![CI](https://github.com/bariseser/flowlens/actions/workflows/ci.yml/badge.svg)](https://github.com/bariseser/flowlens/actions/workflows/ci.yml)
[![Demo](https://github.com/bariseser/flowlens/actions/workflows/pages.yml/badge.svg)](https://bariseser.github.io/flowlens/)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

**[▶ Try the live demo](https://bariseser.github.io/flowlens/)**: runs entirely in your browser against a simulated NiFi, so you can click everything without a cluster.

![Flowlens dashboard](docs/dashboard.png)

> **Status: early.** Everything works against the simulated NiFi and follows the NiFi 2.x REST API, but it has seen little testing against real clusters yet. Trying it on your NiFi and [opening an issue](https://github.com/bariseser/flowlens/issues) when something breaks is the most useful contribution right now.

## What it does

**Dashboard (home)**

- Live tiles: output and input per 5 minutes (with change against an hour ago), queued, active threads, errors in the last 5 minutes, heap
- Charts from NiFi's own status history (last hour / 6 hours / 24 hours): throughput in vs out, queued flowfiles, bytes read and written, active threads. Hover for exact values, or switch any chart to a table
- Queued and output per process group, busiest processors, component health, things that need attention, repository usage and recent errors

**Queues**

- Every connection in the flow in one sortable table: fill %, queued count and size, in/out per 5 minutes, group. Filter by text or group; click to jump to the queue on the canvas

**Admin**

- **System**: heap, garbage collection, FlowFile/content/provenance repository usage, uptime, load, the timer-driven thread pool (editable) and cluster nodes
- **Controller services**: all services in every group plus management-level ones, with state, scope and what uses them; enable/disable with clear reasons when NiFi refuses
- **Parameter contexts**: view, edit and add parameters (sensitive values stay masked) with NiFi's update request and live progress
- **Reporting tasks** (start/stop), **registry clients**, **users, groups and policies** (read-only)

**Logs**

- Tail and live-stream `nifi-app.log`, `nifi-user.log`, `nifi-request.log` and rotated files, or a Docker container's output
- Level filters with counts, text or regex search, stack traces folded under their entry, and one click from a log line to the processor it mentions

**Flow canvas**

- Processors, process groups, ports, funnels, labels and connections at NiFi's own positions
- Queue badges on every connection with count, size and a back-pressure bar (green, amber, red); busy queues animate
- Double-click a group to enter it, breadcrumb or <kbd>Backspace</kbd> to go up, drag to reposition (saved to NiFi)
- Start or stop a whole group from the toolbar

**Inspector (side panel, no modal dialogs)**

- Processor: start / stop / disable, a plain-language "why it can't run" list from validation errors, 5-minute stats
- Properties with filter, required markers, EL and controller-service hints, dropdowns for allowable values, masked sensitive values, dynamic properties
- Scheduling and relationships (auto-terminate, see where each relationship goes), all edits batched into one **Apply** with a change counter and per-field revert
- Editing is blocked while running, with a one-click "Stop to edit"
- Connection: queue depth against both thresholds, back-pressure explanation, jump to source or destination
- Process group: counts, queued, in/out, start or stop all

**Operations**

- **Queues**: list the flowfiles waiting in any connection, read their attributes and content (JSON pretty-printed), and empty a queue with a confirmation that says exactly what will be dropped
- **Provenance**: recent events of a processor (failures only, if you like), attribute changes, and **replay** a flowfile through the processor
- **Bulk start/stop**: shift-click components on the canvas, or tick sub-flow cards, then start or stop them together
- **Suggested fixes**: known problems (throttling, missing settings, unreachable hosts, TLS, credentials, out of memory, full disks, bad data, back pressure) are recognised in validation errors, bulletins and error log lines, with concrete steps
- **Capacity forecast**: repository usage is sampled over time and a trend says how many days are left before a disk fills

**Building flows**

- Add processors (searchable picker with tags and descriptions), process groups, input/output ports and funnels from the canvas toolbar
- Drag from a component's edge onto another to connect; pick relationships, or the port when connecting into or out of a group
- Delete components with checks that explain what has to happen first (stop it, empty the queue, remove connections)
- Export any group as a NiFi flow definition (JSON) and import one as a new group

**Everywhere**

- <kbd>Ctrl/⌘ K</kbd> or <kbd>/</kbd> opens a command palette that searches the whole flow (names, types, property values, IDs) through NiFi's search API and jumps straight to the result
- Dark and light themes, deep links (`#/flow/<groupId>?select=<componentId>`)
- **Demo mode**: an in-browser simulated NiFi with a realistic flow (queues filling up behind stopped processors, an invalid processor to fix, error bulletins), so you can try everything without a cluster

## Screenshots

| Flow canvas with inspector and suggested fixes | Live NiFi logs |
| --- | --- |
| ![Flow canvas](docs/flow.png) | ![Logs](docs/logs.png) |
| **Controller services** | |
| ![Admin](docs/admin.png) | |

## Quick start

```bash
npm install
npm run dev            # http://localhost:5173
```

Pick **Explore with a simulated NiFi** to try it without a cluster.

To use a real NiFi, point the dev proxy at it (default `https://localhost:8443`):

```bash
NIFI_URL=https://my-nifi:8443 npm run dev
```

Then sign in with a NiFi username and password. The dev server proxies `/nifi-api` to NiFi and ignores self-signed certificates, so the browser sees one origin and needs no CORS setup.

## Flow-as-code CLI

`cli/flowlens.mjs` (no dependencies) keeps flows in Git and checks them in CI:

```bash
export NIFI_URL=https://nifi:8443 NIFI_USERNAME=me NIFI_PASSWORD=…   # or NIFI_TOKEN; NIFI_INSECURE=1 for self-signed certs
npm run cli -- status
npm run cli -- ls                                  # group tree with ids
npm run cli -- export <groupId> -o flows/orders.json
npm run cli -- diff flows/orders.json --live <groupId>   # what's running vs what's in Git
npm run cli -- diff old.json new.json              # review a change; exit code 1 when different
npm run cli -- import flows/orders.json --parent <groupId> --name "Orders (staging)"
```

Exports are normalised (volatile instance ids dropped, keys and components sorted) so Git diffs show real changes. `diff` compares by meaning: components added or removed, property and scheduling changes, connections by what they connect, parameter values (sensitive ones only as "changed"). It pairs components by id and falls back to type + name, so a flow imported into another environment still lines up.

A CI check that fails when production drifts from Git:

```yaml
- run: node cli/flowlens.mjs diff flows/orders.json --live $ORDERS_GROUP_ID
  env: { NIFI_URL: ${{ secrets.NIFI_URL }}, NIFI_TOKEN: ${{ secrets.NIFI_TOKEN }} }
```

## Releases

Releases are made from tags. Bump the version and push the tag:

```bash
npm version minor          # or patch / major; updates package.json and creates the tag v0.2.0
git push --follow-tags
```

The tag starts two workflows:

- **Release** checks that the tag matches `package.json`, runs type-check, tests and both builds, then creates the GitHub Release with generated notes and these downloads: `flowlens-vX.Y.Z.zip` (static UI, log service, CLI), `flowlens-demo-vX.Y.Z.html` (the demo as one offline file) and `SHA256SUMS.txt`. Versions `0.x` and tags with a suffix (`v1.0.0-rc.1`) are marked as pre-releases.
- **Demo on GitHub Pages** rebuilds the demo, so [the public demo](https://bariseser.github.io/flowlens/) always shows the latest release. It can also be run by hand from the Actions tab.

One-time setup on GitHub: Settings → Pages → Source: **GitHub Actions**, and Settings → Environments → **github-pages** → Deployment branches and tags → add a tag rule **`v*`** (by default only the main branch may deploy to Pages).

## Logs

NiFi's REST API does not serve log files, so Flowlens ships a small log service (`server/logs.mjs`, no dependencies). It only answers people who are signed in to NiFi: every request is checked by calling NiFi's `/flow/current-user` with the caller's own token or cookies. It only reads `*.log` files inside the configured directory.

Add one of these to `.env` and restart `npm run dev`:

```bash
NIFI_LOG_DIR=/opt/nifi/nifi-current/logs   # NiFi installed on this machine
NIFI_DOCKER_CONTAINER=nifi                 # or NiFi in Docker (uses `docker logs`)
```

In production run it next to NiFi with `npm run log-server` (listens on `127.0.0.1:8099`, change with `LOG_SERVER_PORT` / `LOG_SERVER_HOST`) and route `/flowlens-api/` to it.

## Deploying

`npm run build` produces static files in `dist/`. Serve them from the **same origin** as NiFi's API, for example with nginx:

```nginx
server {
  listen 443 ssl;
  server_name flowlens.example.com;

  root /opt/flowlens/dist;
  location / { try_files $uri /index.html; }

  location /flowlens-api/ {
    proxy_pass http://127.0.0.1:8099;
    proxy_buffering off;          # live log streaming
  }

  location /nifi-api/ {
    proxy_pass https://nifi.internal:8443/nifi-api/;
    proxy_set_header Host $host;
    proxy_set_header X-ProxyScheme https;
    proxy_set_header X-ProxyHost $host;
    proxy_set_header X-ProxyPort 443;
    proxy_ssl_verify off;   # or configure proper trust
  }
}
```

NiFi rejects unknown host headers, so add the proxy's host to `nifi.web.proxy.host` in `nifi.properties` (for example `flowlens.example.com:443`).

`npm run build:demo` builds a single self-contained HTML file in `dist-demo/` that always runs in demo mode, which is handy for sharing.

## Authentication

| NiFi setup | How Flowlens signs in |
| --- | --- |
| Single-user, LDAP or Kerberos login provider | Username and password form (`POST /access/token`), then a bearer token |
| OIDC or SAML | Sign in through NiFi on the same origin; the existing session cookie is detected on load |
| Unsecured (HTTP) | Detected automatically |

For cookie-based sessions the client echoes NiFi's `__Secure-Request-Token` cookie in the `Request-Token` header, which NiFi's CSRF protection requires.

## Architecture

```
src/
  api/
    types.ts       NiFi 2.x REST entities (same field names as the DTOs)
    client.ts      NiFiClient interface + HttpNiFiClient (live)
    demo.ts        DemoNiFiClient: in-browser simulation with NiFi's rules
                   (revisions, stop-before-edit, invalid can't start)
  canvas/          React Flow canvas, node and queue-edge renderers, flow -> graph mapping
  inspector/       side panel for processors, connections, groups, ports
  ops/             Dashboard, Queues page and status flattening
  admin/           System, controller services, parameters, reporting tasks, registry, users
  logs/            Logs page and NiFi log line parser
cli/
  flowlens.mjs  flow-as-code CLI (status, ls, export, import, diff)
  flowdiff.mjs     flow definition normaliser and semantic diff
server/
  logs.mjs         log service (directory or Docker), used by Vite in dev and by log-server.mjs
  ui/              command palette, login, icons
  lib/             polling, routing, formatting
```

- React 18 + TypeScript + Vite, [React Flow](https://reactflow.dev) for the canvas, no other runtime dependencies
- Everything goes through the `NiFiClient` interface, so the UI cannot tell the demo from a real NiFi. New features should add a method there and implement it in both clients.
- Revisions are always sent from the latest known entity; a `409` reloads the component and tells the user someone else changed it.
- Polling every 5 s, paused while the tab is hidden.

```bash
npm test          # unit tests (mapping, flattening, demo NiFi rules)
npm run typecheck
```

## Roadmap

Good first contributions are marked with ★.

- [ ] Terraform provider
- [ ] Copy / paste and multi-select move on the canvas
- [ ] Provenance lineage graph
- [ ] Controller services: edit properties, create services, inline "create service" from a property
- [ ] Parameter contexts: create contexts, delete parameters, see where a parameter is used
- [ ] Users and policies: add users, edit policies
- [ ] Flow registry: version status, commit, revert, show local changes as a diff
- [ ] ★ Port start / stop, label editing, connection configuration
- [ ] ★ Keyboard shortcut help overlay
- [ ] Cluster view (nodes, connect / disconnect)
- [ ] Policies and users
- [ ] i18n

## Compatibility

Written against the NiFi 2.x REST API. NiFi 1.x mostly shares these endpoints, but login and CSRF handling differ and it is not tested.

**Not yet verified against a live NiFi.** The client follows the public API, and the demo enforces the same rules, but the first job for a contributor with a NiFi 2.x instance is to run it end to end and report issues.

## License

[Apache License 2.0](LICENSE). Contributions welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Trademarks

Apache®, Apache NiFi, NiFi and the NiFi logo are trademarks of the [Apache Software Foundation](https://www.apache.org/). Flowlens is an independent community project; it is not affiliated with, endorsed by or sponsored by the ASF. The names are used only to say which software Flowlens works with.
