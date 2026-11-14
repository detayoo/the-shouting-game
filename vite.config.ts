import { defineConfig } from 'vite'
import basicSsl from '@vitejs/plugin-basic-ssl'

// `npm run dev:phone` serves over HTTPS on your local network.
// Phones only allow microphone access on HTTPS (or localhost).
export default defineConfig(({ mode }) => ({
  plugins: mode === 'phone' ? [basicSsl()] : [],
}))
