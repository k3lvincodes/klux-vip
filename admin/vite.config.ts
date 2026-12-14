import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const diditApiKey = env.DIDIT_API_KEY || ''

  return {
    plugins: [react()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      host: 'localhost',
      hmr: {
        overlay: false,
        host: 'localhost',
        protocol: 'ws',
      },
      proxy: diditApiKey
        ? {
            '/api/didit': {
              target: 'https://verification.didit.me/v3/session',
              changeOrigin: true,
              rewrite: (p) => p.replace(/^\/api\/didit/, ''),
              headers: {
                'x-api-key': diditApiKey,
              },
            },
          }
        : undefined,
    },
  }
})

