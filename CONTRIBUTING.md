# Contributing to Flowlens

Thanks for helping. Flowlens is a community project and every kind of contribution counts: trying it against your NiFi and reporting what breaks is the most valuable one right now.

## Run it

```bash
npm install
npm run dev            # http://localhost:5173 — pick "Explore with a simulated NiFi", or sign in to your NiFi
npm test               # unit tests
npm run typecheck
```

Point the dev server at your NiFi with `NIFI_URL` in `.env` (see `.env.example`).

## How the code is laid out

Everything the UI needs from NiFi goes through the `NiFiClient` interface in `src/api/client.ts`. There are two implementations:

- `HttpNiFiClient` talks to a real NiFi 2.x
- `DemoNiFiClient` (`src/api/demo*.ts`) simulates one in the browser and enforces the same rules (revisions, stop-before-edit, invalid components can't start)

A new feature adds a method to the interface and implements it in **both**, so it can be tried in the demo and tested without a cluster.

## Pull requests

- Keep them focused; one feature or fix per PR
- Add or update tests in `src/__tests__/` for logic (mapping, parsing, diffing, demo rules)
- Run `npm run typecheck && npm test` before pushing; CI runs the same
- For UI changes, include a screenshot (the demo mode is fine)
- When you report a bug against a real NiFi, include the NiFi version and the failing request from the browser's network tab (remove tokens)

## Names and trademarks

Apache NiFi and NiFi are trademarks of the Apache Software Foundation. Refer to it as "Apache NiFi" in text, and don't use "NiFi" or "Apache" in names of Flowlens features, packages or logos.
