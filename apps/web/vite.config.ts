import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => {
  const target = mode === 'docker' ? 'http://api:3000' : 'http://127.0.0.1:3000'
  const proxy = {
    '^/api/': { target, rewrite: (path: string) => path.slice(4) },
    '/socket.io': { target, ws: true },
  }
  return { server: { proxy }, preview: { proxy } }
})
