import { initAnalytics, track } from './analytics'
import { KEYBOARD_CONTROLS } from './config'
import { renderShare } from './share'
import { DIFFICULTY, Game, type Difficulty, type ObstacleKind, type Shape } from './game'
import { median, Voice, type VoiceMode } from './voice'

initAnalytics()

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const ui = {
  hud: $('hud'),
  meterFill: $('meter-fill'),
  modeLabel: $('mode-label'),
  lives: $('lives'),
  score: $('score'),
  menu: $('menu'),
  menuNote: $('menu-note'),
  startKeys: $('start-keys'),
  calibration: $('calibration'),
  calStep: $('cal-step'),
  calTitle: $('cal-title'),
  calHint: $('cal-hint'),
  calFill: $('cal-fill'),
  calPitch: $('cal-pitch'),
  calLevel: $('cal-level'),
  paused: $('paused'),
  over: $('over'),
  finalScore: $('final-score'),
  best: $('best-score'),
}

const storage = {
  get(key: string) {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value)
    } catch {
      // private mode etc.; fine to forget
    }
  },
}

const params = new URLSearchParams(location.search)

// Arrow keys: off unless switched on in config.ts (dev can add ?keys to test). Never on phones.
const touchOnly = matchMedia('(hover: none) and (pointer: coarse)').matches
const keyboardOn = (KEYBOARD_CONTROLS || (import.meta.env.DEV && params.has('keys'))) && !touchOnly
if (!keyboardOn) ui.startKeys.remove()

const voice = new Voice()
const savedSplit = Number(storage.get('splitHz'))
if (savedSplit > 0) voice.splitHz = savedSplit

const DEFAULT_NOTE = ui.menuNote.textContent ?? ''
let inputMethod: 'mic' | 'keyboard' = 'mic'
let screen: 'menu' | 'calibrating' | 'playing' | 'paused' | 'over' = 'menu'
let livesShown = 3

const savedDifficulty = storage.get('difficulty')
let difficulty: Difficulty = savedDifficulty && savedDifficulty in DIFFICULTY ? (savedDifficulty as Difficulty) : 'normal'
document.querySelectorAll<HTMLInputElement>('input[name="difficulty"]').forEach((input) => {
  input.checked = input.value === difficulty
  input.addEventListener('change', () => {
    difficulty = input.value as Difficulty
    storage.set('difficulty', difficulty)
  })
})

const CAR_ICON =
  '<svg viewBox="-22 -26 44 28" aria-hidden="true"><use href="#car" x="-22" y="-26" width="44" height="28" /></svg>'

const game = new Game($<HTMLCanvasElement>('scene'), {
  onScore: (s) => (ui.score.textContent = String(s)),
  onLives: (l) => {
    // A fresh run: draw one car per life
    if (l === DIFFICULTY[difficulty].lives) {
      ui.lives.innerHTML = CAR_ICON.repeat(l)
      livesShown = l
    }
    const cars = ui.lives.querySelectorAll('svg')
    cars.forEach((car, i) => {
      car.classList.toggle('lost', i >= l)
      car.classList.toggle('just-lost', i >= l && i < livesShown)
    })
    livesShown = l
    ui.lives.setAttribute('aria-label', `${l} ${l === 1 ? 'life' : 'lives'} left`)
  },
  onGameOver: (stats) => {
    screen = 'over'
    const best = Math.max(stats.score, Number(storage.get('best')) || 0)
    storage.set('best', String(best))
    ui.finalScore.textContent = String(stats.score)
    const isBest = stats.score >= best && stats.score > 0
    ui.best.textContent = isBest ? 'That’s a new best!' : `Your best: ${best}`
    // Sharing must never get in the way of the game-over screen
    try {
      renderShare($('share-row'), stats.score, difficulty, isBest)
    } catch {
      $('share-row').closest<HTMLElement>('.share')!.hidden = true
    }
    setTimeout(() => show('over'), 700)
    track('game_over', {
      score: stats.score,
      seconds: Math.round(stats.seconds),
      input: inputMethod,
      difficulty,
      bridge_crashes: stats.crashes.bridge,
      gap_crashes: stats.crashes.gap,
    })
  },
})

// Keyboard: hold Down to squish, Up to squeak. Works alongside the mic.
const keys = new Set<string>()
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
    togglePause()
    return
  }
  if (keyboardOn && ['ArrowUp', 'ArrowDown', 'w', 's'].includes(e.key)) {
    keys.add(e.key)
    e.preventDefault()
  }
})
addEventListener('keyup', (e) => keys.delete(e.key))
addEventListener('blur', () => keys.clear())

function keyMode(): VoiceMode {
  if (keys.has('ArrowDown') || keys.has('s')) return 'bass'
  if (keys.has('ArrowUp') || keys.has('w')) return 'treble'
  return 'none'
}

const SHAPE_FOR: Record<VoiceMode, Shape> = { none: 'normal', bass: 'flat', treble: 'thin' }
const MODE_TEXT: Record<VoiceMode, string> = { none: 'Go low or high', bass: 'Squish!', treble: 'Squeak!' }
let currentMode: VoiceMode = 'none'
game.getShape = () => SHAPE_FOR[currentMode]

function show(which: 'menu' | 'calibration' | 'over' | 'hud' | 'paused') {
  ui.menu.hidden = which !== 'menu'
  ui.calibration.hidden = which !== 'calibration'
  ui.over.hidden = which !== 'over'
  ui.paused.hidden = which !== 'paused'
  ui.hud.hidden = which !== 'hud' && which !== 'over' && which !== 'paused'
}

function togglePause() {
  if (screen === 'playing') {
    game.pause()
    screen = 'paused'
    show('paused')
    track('paused', { difficulty })
  } else if (screen === 'paused') {
    resume()
  }
}

function resume() {
  screen = 'playing'
  show('hud')
  game.resume()
}

// Leaving the tab or locking the phone pauses the run
document.addEventListener('visibilitychange', () => {
  if (document.hidden && screen === 'playing') togglePause()
})

// HUD + calibration tick. Only touches the DOM when something changed.
const calibration = { step: 1 as 1 | 2, samples: [] as number[], low: 0 }
const CAL_SAMPLES = 30
let shownMode: VoiceMode | null = null
let shownLevel = -1

function tick() {
  if (screen === 'playing' || screen === 'calibrating') {
    const reading = voice.read()
    const km = keyMode()
    currentMode = km !== 'none' ? km : reading.mode
    const level = km !== 'none' ? 0.8 : Math.max(reading.level, currentMode === 'none' ? 0 : 0.2)
    const rounded = Math.round(level * 20) / 20

    if (rounded !== shownLevel) {
      ui.meterFill.style.transform = `scaleX(${rounded})`
      shownLevel = rounded
    }
    if (currentMode !== shownMode) {
      ui.meterFill.className = `fill ${currentMode}`
      ui.modeLabel.className = `chip mode ${currentMode}`
      ui.modeLabel.textContent = MODE_TEXT[currentMode]
      shownMode = currentMode
    }
    if (screen === 'calibrating') calibrationTick(reading.pitch, reading.level)
  }
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)

let lastCalSample = 0
function calibrationTick(pitch: number | null, level: number) {
  ui.calLevel.style.transform = `scaleX(${Math.min(1, level * 2).toFixed(2)})`
  ui.calPitch.textContent = pitch
    ? `Hearing you at ${Math.round(pitch)} Hz`
    : level > 0.12
      ? 'I hear you. Hold one steady note.'
      : 'Listening…'
  ui.calPitch.classList.toggle('heard', pitch !== null)
  // Step 2 only counts notes clearly above the low one, so a held-over low sound can't spoil it
  const tooLow = calibration.step === 2 && pitch !== null && pitch < calibration.low * 1.3
  if (tooLow) ui.calPitch.textContent = `${Math.round(pitch)} Hz. Go higher!`
  const now = performance.now()
  if (pitch && !tooLow && now - lastCalSample >= 40) {
    calibration.samples.push(pitch)
    lastCalSample = now
  }
  ui.calFill.style.width = `${Math.min(100, (calibration.samples.length / CAL_SAMPLES) * 100)}%`
  if (calibration.samples.length < CAL_SAMPLES) return

  const m = median(calibration.samples)
  calibration.samples = []
  if (calibration.step === 1) {
    calibration.low = m
    setCalStep(2, 'Now a high sound', 'Hold a squeaky “eeee” until the bar fills')
    return
  }

  const high = m
  if (high <= calibration.low * 1.25) {
    setCalStep(1, 'Try a bigger gap', 'Those sounded alike. Go deeper for the low one, then much higher.')
    return
  }
  voice.splitHz = Math.round(Math.sqrt(calibration.low * high))
  storage.set('splitHz', String(voice.splitHz))
  track('calibrated', { low_hz: Math.round(calibration.low), high_hz: Math.round(high), split_hz: voice.splitHz })
  screen = 'menu'
  show('menu')
  setNote(`Tuned to your voice. Below ${voice.splitHz} Hz squishes, above squeaks.`)
}

function setCalStep(step: 1 | 2, title: string, hint: string) {
  calibration.step = step
  calibration.samples = []
  ui.calStep.textContent = `Step ${step} of 2`
  ui.calTitle.textContent = title
  ui.calHint.textContent = hint
  ui.calFill.style.width = '0%'
  ui.calFill.style.background = step === 1 ? 'var(--squish)' : 'var(--squeak)'
}

function setNote(msg: string, isError = false) {
  ui.menuNote.textContent = msg || DEFAULT_NOTE
  ui.menuNote.classList.toggle('error', isError)
}

async function ensureMic() {
  try {
    await voice.start()
    return true
  } catch (err) {
    track('mic_denied', { reason: err instanceof Error ? err.name : 'unknown' })
    setNote(
      touchOnly || !keyboardOn
        ? 'Couldn’t use the microphone. Allow it in your browser settings and try again.'
        : 'Couldn’t use the microphone. Allow it in your browser settings, or use the arrow keys.',
      true,
    )
    return false
  }
}

async function startGame(method: 'mic' | 'keyboard') {
  setNote('')
  if (method === 'mic' && !(await ensureMic())) return
  inputMethod = method
  screen = 'playing'
  show('hud')
  game.start(difficulty)
  track('game_start', { input: method, difficulty, tuned: storage.get('splitHz') !== null })
}

$('start-mic').addEventListener('click', () => void startGame('mic'))
ui.startKeys.addEventListener('click', () => void startGame('keyboard'))
$('again').addEventListener('click', () => void startGame(inputMethod))
function toMenu() {
  screen = 'menu'
  game.stop()
  show('menu')
}
$('to-menu').addEventListener('click', toMenu)
$('pause').addEventListener('click', togglePause)
$('resume').addEventListener('click', resume)
$('restart').addEventListener('click', () => void startGame(inputMethod))
$('pause-menu').addEventListener('click', toMenu)

// How to play: a modal with the demo video. Only opens from the menu.
const howTo = $<HTMLDialogElement>('how-to')
const howToVideo = $<HTMLVideoElement>('how-to-video')
$('how-to-open').addEventListener('click', () => {
  if (typeof howTo.showModal === 'function') howTo.showModal()
  else howTo.setAttribute('open', '')
  // The click counts as a user gesture, so the video may start with sound
  howToVideo.play().catch(() => {})
  track('how_to_play')
})
function closeHowTo() {
  howToVideo.pause()
  if (typeof howTo.close === 'function') howTo.close()
  else howTo.removeAttribute('open')
}
$('how-to-close').addEventListener('click', closeHowTo)
$('how-to-done').addEventListener('click', closeHowTo)
// Esc closes the dialog natively; make sure the video stops too
howTo.addEventListener('close', () => howToVideo.pause())
// Tap outside the panel to close
howTo.addEventListener('click', (e) => {
  if (e.target === howTo) closeHowTo()
})

$('calibrate').addEventListener('click', async () => {
  setNote('')
  if (!(await ensureMic())) return
  setCalStep(1, 'Make a low sound', 'Hold a deep “ohhh” until the bar fills')
  screen = 'calibrating'
  show('calibration')
})
$('cal-cancel').addEventListener('click', () => {
  screen = 'menu'
  show('menu')
})

// Dev only: /?pose=flat&walls=bridge:-1,gap:-30 freezes a transparent still for share images
const poseShape = params.get('pose') as Shape | null
if (import.meta.env.DEV && poseShape) {
  show('hud')
  ui.hud.hidden = true
  game.setTransparent(true)
  const walls = (params.get('walls') ?? '')
    .split(',')
    .filter(Boolean)
    .map((w) => {
      const [kind, z] = w.split(':')
      return { kind: kind as ObstacleKind, z: Number(z) }
    })
  game.pose(poseShape, walls)
}
