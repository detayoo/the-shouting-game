import { defineConfig, type Plugin } from 'vite'
import basicSsl from '@vitejs/plugin-basic-ssl'

/**
 * Share previews (WhatsApp, X, iMessage…) need absolute image URLs.
 * On Vercel the production domain is provided at build time; SITE_URL overrides it.
 */
function siteUrl(): Plugin {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL
  const url = (process.env.SITE_URL ?? (vercel ? `https://${vercel}` : '')).replace(/\/$/, '')
  return {
    name: 'site-url',
    transformIndexHtml: (html) => html.replaceAll('%SITE_URL%', url),
  }
}

// `npm run dev:phone` serves over HTTPS on your local network.
// Phones only allow microphone access on HTTPS (or localhost).
export default defineConfig(({ mode }) => ({
  plugins: [siteUrl(), ...(mode === 'phone' ? [basicSsl()] : [])],
}))
