import { track } from './analytics'
import { ICONS } from './share-icons'

export type Network = 'x' | 'threads' | 'facebook'

/**
 * The link people share. The page's own og:url tag holds the production address
 * (filled in from SITE_URL at build time), so shares from a preview deploy or
 * localhost still point players at the real site. Falls back to the current origin.
 */
export function siteUrl() {
  const og = document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.content ?? ''
  return /^https?:\/\//.test(og) ? og : `${location.origin}/`
}

const LEVEL: Record<string, string> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' }

export function brag(score: number, difficulty: string, isBest: boolean) {
  if (score === 0) return 'I just crashed into a wall in Squish & Squeak, the racing game you play by shouting 🗣️🚗 Bet you can’t do better.'
  const walls = `${score} ${score === 1 ? 'wall' : 'walls'}`
  const best = isBest ? ' New personal best!' : ''
  return `I squished and squeaked past ${walls} on ${LEVEL[difficulty] ?? 'Normal'} in Squish & Squeak, the racing game you play by shouting 🗣️🚗${best} Can you beat me?`
}

export function shareUrl(network: Network, text: string, url: string) {
  const e = encodeURIComponent
  switch (network) {
    case 'x':
      return `https://x.com/intent/post?text=${e(text)}&url=${e(url)}`
    case 'threads':
      // Threads takes text only, so the link goes inside the text
      return `https://www.threads.com/intent/post?text=${e(`${text} ${url}`)}`
    case 'facebook':
      // Facebook ignores custom text; the post shows the page's share image and title
      return `https://www.facebook.com/sharer/sharer.php?u=${e(url)}`
  }
}

const LABEL: Record<Network, string> = { x: 'X', threads: 'Threads', facebook: 'Facebook' }

/** Fill the share row on the game-over card. Safe to call on every game over. */
export function renderShare(container: HTMLElement, score: number, difficulty: string, isBest: boolean) {
  const url = siteUrl()
  const text = brag(score, difficulty, isBest)
  container.replaceChildren()

  for (const network of ['x', 'threads', 'facebook'] as const) {
    const a = document.createElement('a')
    a.className = `share-btn ${network}`
    a.href = shareUrl(network, text, url)
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.setAttribute('aria-label', `Share your score on ${LABEL[network]}`)
    a.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[network]}"/></svg>`
    a.addEventListener('click', () => track('share', { network, score, difficulty }))
    container.append(a)
  }

  const copy = document.createElement('button')
  copy.className = 'share-btn copy'
  copy.type = 'button'
  copy.textContent = 'Copy'
  copy.setAttribute('aria-label', 'Copy your score and the link')
  copy.addEventListener('click', async () => {
    const ok = await copyText(`${text} ${url}`)
    copy.textContent = ok ? 'Copied!' : 'Couldn’t copy'
    setTimeout(() => (copy.textContent = 'Copy'), 1800)
    track('share', { network: 'copy', score, difficulty })
  })
  container.append(copy)
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older browsers / non-secure contexts
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    let ok = false
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    area.remove()
    return ok
  }
}
