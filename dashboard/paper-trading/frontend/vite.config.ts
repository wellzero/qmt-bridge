import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 部署在子路径（如反代 /papertrading/）时用 PAPER_WEB_BASE 指定 base；
// 默认为 /papertrading/ 以匹配生产部署，根路径部署可 PAPER_WEB_BASE=/ npm run build
export default defineConfig({
  base: process.env.PAPER_WEB_BASE ?? '/papertrading/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8501',
      '/papertrading': {
        target: 'http://localhost:8501',
        rewrite: (p) => p.replace(/^\/papertrading/, ''),
      },
    },
  },
})
