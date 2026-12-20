/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { createLogService } from './server/logs.mjs'

// NIFI_URL: where the dev server proxies /nifi-api to (default: a local NiFi 2.x on 8443).
// NIFI_LOG_DIR or NIFI_DOCKER_CONTAINER: turns on the log service at /flowlens-api/logs.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const target = env.NIFI_URL || 'https://localhost:8443'
  const demo = mode === 'demo'
  return {
    plugins: [
      react(),
      ...(demo ? [viteSingleFile()] : []),
      {
        name: 'flowlens-logs',
        configureServer(server) {
          server.middlewares.use(createLogService({ dir: env.NIFI_LOG_DIR, container: env.NIFI_DOCKER_CONTAINER, nifiUrl: target }))
        },
      },
    ],
    define: {
      __DEMO_BUILD__: JSON.stringify(demo),
      __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version),
    },
    // the demo is one self-contained file with relative URLs, so it works under any path (GitHub Pages)
    base: demo ? './' : '/',
    build: demo ? { outDir: 'dist-demo' } : {},
    server: {
      proxy: {
        '/nifi-api': { target, changeOrigin: true, secure: false },
      },
    },
    test: { environment: 'node' },
  }
})
