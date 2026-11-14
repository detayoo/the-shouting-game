import { inject, track as vercelTrack } from '@vercel/analytics'

/**
 * Vercel Web Analytics. Page views are recorded automatically once the site is
 * deployed on Vercel with Analytics enabled. Custom events (below) show up under
 * Analytics → Events; they need a plan that includes custom events.
 * In local dev the script runs in debug mode and only logs to the console.
 */
export function initAnalytics() {
  inject({ mode: import.meta.env.PROD ? 'production' : 'development' })
}

type Props = Record<string, string | number | boolean | null>

export function track(event: string, props?: Props) {
  try {
    vercelTrack(event, props)
  } catch {
    // Analytics must never break the game
  }
}
