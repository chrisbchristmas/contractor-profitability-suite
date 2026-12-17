import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import path from 'node:path'
import staticRoutes from './scripts/static-routes.mjs'

// https://vite.dev/config/
export default defineConfig({
  logLevel: 'error', // Suppress warnings, only show errors
  plugins: [react(), staticRoutes(__dirname)], // staticRoutes: one index.html per route + 404.html, so unknown URLs are real 404s
  resolve: { alias: { '@': path.resolve(__dirname, './src') } }
});