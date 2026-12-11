import { defineConfig } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss'

/**
 * BoxAI Agent is served under /agent/ on the main site, so the browser sends
 * the site's session cookie to /agent-api/ without any cross-site setup.
 * In development the API goes to a local agent server.
 */
export default defineConfig({
  plugins: [pluginReact(), pluginTailwindcss()],
  source: { entry: { index: './src/main.tsx' } },
  resolve: { alias: { '@': './src' } },
  output: {
    assetPrefix: '/agent/',
    distPath: { root: 'dist' },
  },
  html: {
    title: 'BoxAI Agent',
    favicon: './public/favicon.ico',
    meta: {
      viewport: 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content',
      'theme-color': '#f4f4f6',
      'apple-mobile-web-app-capable': 'yes',
      'apple-mobile-web-app-status-bar-style': 'default',
      'apple-mobile-web-app-title': 'BoxAI Agent',
    },
    tags: [
      { tag: 'link', attrs: { rel: 'manifest', href: 'manifest.webmanifest' } },
      { tag: 'link', attrs: { rel: 'apple-touch-icon', href: 'apple-touch-icon.png' } },
    ],
  },
  server: {
    base: '/agent',
    historyApiFallback: { index: '/agent/index.html' },
    proxy: {
      '/agent-api': {
        target: process.env.AGENT_API_URL || 'http://127.0.0.1:3200',
        changeOrigin: true,
      },
    },
  },
})
