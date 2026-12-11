import { defineConfig } from '@rsbuild/core'
import { pluginReact } from '@rsbuild/plugin-react'
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss'

/**
 * Ebox is served under /ebox/ on the main site, so the browser sends
 * the site's session cookie to /ebox-api/ without any cross-site setup.
 * In development the API goes to a local agent server.
 */
export default defineConfig({
  plugins: [pluginReact(), pluginTailwindcss()],
  source: { entry: { index: './src/main.tsx' } },
  resolve: { alias: { '@': './src' } },
  output: {
    assetPrefix: '/ebox/',
    distPath: { root: 'dist' },
  },
  html: {
    title: 'Ebox',
    favicon: './public/favicon.ico',
    meta: {
      viewport: 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content',
      'theme-color': '#f4f4f6',
      'apple-mobile-web-app-capable': 'yes',
      'apple-mobile-web-app-status-bar-style': 'default',
      'apple-mobile-web-app-title': 'Ebox',
    },
    tags: [
      { tag: 'link', attrs: { rel: 'manifest', href: 'manifest.webmanifest' } },
      { tag: 'link', attrs: { rel: 'apple-touch-icon', href: 'apple-touch-icon.png' } },
    ],
  },
  server: {
    base: '/ebox',
    historyApiFallback: { index: '/ebox/index.html' },
    proxy: {
      '/ebox-api': {
        target: process.env.EBOX_API_URL || 'http://127.0.0.1:3200',
        changeOrigin: true,
      },
      // The team pages call the gateway's /api/workspace directly, as they do in production.
      '/api': {
        target: process.env.EBOX_GATEWAY_URL || 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
})
