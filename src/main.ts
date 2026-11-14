import './style.css'
import { initAnalytics, track } from './analytics'
import { Game, type Shape } from './game'
import { median, Voice, type VoiceMode } from './voice'

initAnalytics()

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const ui = {
  selfie: $<HTMLVideoElement>('selfie'),
  hud: $('hud'),
  meterFill: $('meter-fill'),
  modeLabel: $('mode-label'),
  pitchLabel: $('pitch-label'),
  lives: $('lives'),
  livesBox: document.querySelector<HTMLElement>('.lives')!,
  score: $('score'),
  menu: $('menu'),
  menuError: $('menu-error'),
  selfieToggle: $<HTMLInputElement>('selfie-toggle'),
  calibration: $('calibration'),
  calTitle: $('cal-title'),
  calHint: $('cal-hint'),
  calFill: $('cal-fill'),
  calPitch: $('cal-pitch'),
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

const voice = new Voice()
const savedSplit = Number(storage.get('splitHz'))
if (savedSplit > 0) voice.splitHz = savedSplit

let inputMethod: 'mic' | 'keyboard' = 'mic'
let screen: 'menu' | 'calibrating' | 'playing' | 'over' = 'menu'

const game = new Game($<HTMLCanvasElement>('scene'), {
  onScore: (s) => (ui.score.textContent = String(s)),
  onLives: (l) => {
    if (Number(ui.lives.textContent) > l) {
      ui.livesBox.classList.remove('hit')
      void ui.livesBox.offsetWidth
      ui.livesBox.classList.add('hit')
    }
    ui.lives.textContent = String(l)
  },
  onGameOver: (stats) => {
    screen = 'over'
    const best = Math.max(stats.score, Number(storage.get('best')) || 0)
    storage.set('best', String(best))
    ui.finalScore.textContent = String(stats.score)
    ui.best.textContent = stats.score >= best && stats.score > 0 ? 'New best!' : `Best: ${best}`
    setTimeout(() => show('over'), 700)
    track('game_over', {
      score: stats.score,
      seconds: Math.round(stats.seconds),
      input: inputMethod,
      bridge_crashes: stats.crashes.bridge,
      gap_crashes: stats.crashes.gap,
    })
  },
})

// Keyboard: hold Down for flat (bass), Up for thin (treble). Works alongside the mic.
const keys = new Set<string>()
addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'w', 's'].includes(e.key)) {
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
let currentMode: VoiceMode = 'none'
game.getShape = () => SHAPE_FOR[currentMode]

function show(which: 'menu' | 'calibration' | 'over' | 'hud') {
  ui.menu.hidden = which !== 'menu'
  ui.calibration.hidden = which !== 'calibration'
  ui.over.hidden = which !== 'over'
  ui.hud.hidden = which !== 'hud' && which !== 'over'
}

// HUD + calibration tick
const calibration = { step: 0 as 0 | 1 | 2, samples: [] as number[], low: 0 }
const CAL_SAMPLES = 40

function tick() {
  const reading = voice.read()
  const km = keyMode()
  currentMode = km !== 'none' ? km : reading.mode
  const level = km !== 'none' ? 0.8 : reading.level

  ui.meterFill.style.width = `${Math.round(Math.max(level, currentMode === 'none' ? 0 : 0.15) * 100)}%`
  ui.meterFill.className = `fill ${currentMode === 'none' ? '' : currentMode}`
  ui.modeLabel.textContent =
    currentMode === 'bass' ? 'BASS: flat' : currentMode === 'treble' ? 'TREBLE: thin' : 'treble or bass'
  ui.pitchLabel.textContent = reading.pitch ? `${Math.round(reading.pitch)} Hz` : ''

  if (screen === 'calibrating') calibrationTick(reading.pitch)
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)

function calibrationTick(pitch: number | null) {
  ui.calPitch.textContent = pitch ? `${Math.round(pitch)} Hz` : ' '
  if (pitch) calibration.samples.push(pitch)
  ui.calFill.style.width = `${Math.min(100, (calibration.samples.length / CAL_SAMPLES) * 100)}%`
  if (calibration.samples.length < CAL_SAMPLES) return

  const m = median(calibration.samples)
  calibration.samples = []
  if (calibration.step === 1) {
    calibration.low = m
    calibration.step = 2
    ui.calTitle.textContent = 'Now a high sound'
    ui.calHint.textContent = 'Hold a squeaky "eeee" until the bar fills'
    ui.calFill.style.background = 'var(--treble)'
    return
  }

  const high = m
  if (high <= calibration.low * 1.25) {
    // Too close together: try again with a bigger difference
    calibration.step = 1
    ui.calTitle.textContent = 'Go further apart'
    ui.calHint.textContent = 'Those sounded alike. Try a deeper low sound, then a much higher one.'
    ui.calFill.style.background = 'var(--bass)'
    return
  }
  voice.splitHz = Math.round(Math.sqrt(calibration.low * high))
  storage.set('splitHz', String(voice.splitHz))
  track('calibrated', { low_hz: Math.round(calibration.low), high_hz: Math.round(high), split_hz: voice.splitHz })
  screen = 'menu'
  show('menu')
  setError(`Tuned. Below ${voice.splitHz} Hz counts as deep, above counts as high.`, false)
}

function setError(msg: string, isError = true) {
  ui.menuError.textContent = msg
  ui.menuError.style.color = isError ? '' : 'var(--muted)'
  ui.menuError.hidden = !msg
}

async function ensureMic() {
  try {
    await voice.start()
    return true
  } catch (err) {
    track('mic_denied', { reason: err instanceof Error ? err.name : 'unknown' })
    setError('Couldn’t use the microphone. Allow mic access in your browser settings, or play with arrow keys.')
    return false
  }
}

let cameraStream: MediaStream | null = null
async function applySelfie() {
  const want = ui.selfieToggle.checked
  if (want && !cameraStream) {
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } })
      ui.selfie.srcObject = cameraStream
    } catch (err) {
      track('camera_denied', { reason: err instanceof Error ? err.name : 'unknown' })
      ui.selfieToggle.checked = false
    }
  }
  if (!ui.selfieToggle.checked && cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop())
    cameraStream = null
    ui.selfie.srcObject = null
  }
  const on = cameraStream !== null
  ui.selfie.hidden = !on
  game.setSelfieBackground(on)
}

async function startGame(method: 'mic' | 'keyboard') {
  setError('')
  if (method === 'mic' && !(await ensureMic())) return
  inputMethod = method
  await applySelfie()
  screen = 'playing'
  show('hud')
  game.start()
  track('game_start', { input: method, selfie: cameraStream !== null, tuned: storage.get('splitHz') !== null })
}

$('start-mic').addEventListener('click', () => void startGame('mic'))
$('start-keys').addEventListener('click', () => void startGame('keyboard'))
$('again').addEventListener('click', () => void startGame(inputMethod))
$('to-menu').addEventListener('click', () => {
  screen = 'menu'
  game.stop()
  show('menu')
})

$('calibrate').addEventListener('click', async () => {
  setError('')
  if (!(await ensureMic())) return
  calibration.step = 1
  calibration.samples = []
  ui.calTitle.textContent = 'Make a deep sound'
  ui.calHint.textContent = 'Hold a low "ohhh" until the bar fills'
  ui.calFill.style.background = 'var(--bass)'
  screen = 'calibrating'
  show('calibration')
})
$('cal-cancel').addEventListener('click', () => {
  screen = 'menu'
  show('menu')
})

// Dev only: /?pose=flat&walls=bridge:-1,gap:-30 freezes a transparent still for share images
const params = new URLSearchParams(location.search)
const poseShape = params.get('pose') as Shape | null
if (import.meta.env.DEV && poseShape) {
  show('hud')
  ui.hud.hidden = true
  game.setSelfieBackground(true)
  const walls = (params.get('walls') ?? '')
    .split(',')
    .filter(Boolean)
    .map((w) => {
      const [kind, z] = w.split(':')
      return { kind: kind as 'bridge' | 'gap', z: Number(z) }
    })
  game.pose(poseShape, walls)
}
