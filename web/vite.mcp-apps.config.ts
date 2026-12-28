// The answer card that AI apps show for the company agent's `ask` (MCP Apps): a page of its own, built by
// scripts/build-mcp-apps.ts into one self-contained HTML file (the host loads it from resources/read, with no other
// request allowed). Same React, Tailwind and markdown as the web app.
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vite'

export const MCP_APPS_TMP = path.resolve(import.meta.dirname, 'node_modules', '.mycel-mcp-apps')

export default defineConfig({
  tsconfig: path.resolve(import.meta.dirname, 'tsconfig.json'),
  root: path.resolve(import.meta.dirname, 'mcp-apps', 'ask-answer'),
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: path.join(MCP_APPS_TMP, 'ask-answer'),
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    modulePreload: false,
    chunkSizeWarningLimit: 3000,
    rollupOptions: { output: { codeSplitting: false } },
  },
})
