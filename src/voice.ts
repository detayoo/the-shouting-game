export type VoiceMode = 'none' | 'bass' | 'treble'

export interface VoiceReading {
  /** Loudness, 0..1 */
  level: number
  /** Detected pitch in Hz, or null when silent / unpitched */
  pitch: number | null
  mode: VoiceMode
}

const MIN_HZ = 70
const MAX_HZ = 1100
/** Keep the last voiced mode this long after the voice drops, so the car doesn't flicker */
const HOLD_MS = 140
/** Analyse at most this often. Voice changes slower than the screen refreshes. */
const READ_EVERY_MS = 40
/** Downsample to roughly this rate before pitch detection: ~9x less work */
const TARGET_RATE = 16000

/**
 * Microphone input with pitch detection.
 * Pitch uses a normalized square difference function (McLeod pitch method),
 * which handles octave errors better than plain autocorrelation.
 */
export class Voice {
  /** Pitch (Hz) separating bass from treble */
  splitHz = 320
  /** RMS level the voice must exceed to count */
  gate = 0.025

  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private stream: MediaStream | null = null
  private buf = new Float32Array(2048)
  private small = new Float32Array(0)
  private nsdf = new Float32Array(0)
  private last: VoiceReading = { level: 0, pitch: null, mode: 'none' }
  private lastReadAt = 0
  private recent: number[] = []
  private lastMode: VoiceMode = 'none'
  private lastVoicedAt = 0

  get ready() {
    return this.analyser !== null
  }

  async start() {
    if (this.analyser) return
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
    this.ctx = new AudioContext()
    // Some browsers start the context suspended; without this the game hears nothing
    if (this.ctx.state === 'suspended') await this.ctx.resume()
    const src = this.ctx.createMediaStreamSource(this.stream)
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 2048
    src.connect(this.analyser)
    this.buf = new Float32Array(this.analyser.fftSize)
  }

  stop() {
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.ctx = null
    this.analyser = null
    this.stream = null
  }

  read(): VoiceReading {
    if (!this.analyser || !this.ctx) return { level: 0, pitch: null, mode: 'none' }
    const now = performance.now()
    if (now - this.lastReadAt < READ_EVERY_MS) return this.last
    this.lastReadAt = now
    this.analyser.getFloatTimeDomainData(this.buf)

    let sum = 0
    for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i]
    const rms = Math.sqrt(sum / this.buf.length)
    const level = Math.min(1, rms / 0.25)

    let pitch: number | null = null
    if (rms > this.gate) {
      const factor = Math.max(1, Math.round(this.ctx.sampleRate / TARGET_RATE))
      this.downsample(factor)
      const raw = this.detectPitch(this.ctx.sampleRate / factor)
      if (raw !== null) {
        this.recent.push(raw)
        if (this.recent.length > 5) this.recent.shift()
        pitch = median(this.recent)
      }
    } else {
      this.recent.length = 0
    }

    if (pitch !== null) {
      this.lastMode = pitch < this.splitHz ? 'bass' : 'treble'
      this.lastVoicedAt = now
    } else if (now - this.lastVoicedAt > HOLD_MS) {
      this.lastMode = 'none'
    }

    this.last = { level, pitch, mode: this.lastMode }
    return this.last
  }

  /** Average groups of samples: a cheap low-pass + decimate */
  private downsample(factor: number) {
    const n = Math.floor(this.buf.length / factor)
    if (this.small.length !== n) this.small = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      let acc = 0
      for (let j = 0; j < factor; j++) acc += this.buf[i * factor + j]
      this.small[i] = acc / factor
    }
  }

  private detectPitch(sampleRate: number): number | null {
    const x = this.small
    const minLag = Math.floor(sampleRate / MAX_HZ)
    const maxLag = Math.ceil(sampleRate / MIN_HZ)
    const n = x.length - maxLag
    if (n <= 0) return null
    if (this.nsdf.length !== maxLag + 2) this.nsdf = new Float32Array(maxLag + 2)
    const nsdf = this.nsdf

    for (let lag = 0; lag <= maxLag + 1; lag++) {
      let acf = 0
      let m = 0
      for (let i = 0; i < n; i++) {
        const a = x[i]
        const b = x[i + lag]
        acf += a * b
        m += a * a + b * b
      }
      nsdf[lag] = m > 0 ? (2 * acf) / m : 0
    }

    // Collect the highest peak between each pair of positive-going zero crossings
    const peaks: number[] = []
    let lag = minLag
    while (lag < maxLag && nsdf[lag] > 0) lag++ // skip the initial lobe
    while (lag < maxLag) {
      while (lag < maxLag && nsdf[lag] <= 0) lag++
      let best = -1
      while (lag < maxLag && nsdf[lag] > 0) {
        if (best < 0 || nsdf[lag] > nsdf[best]) best = lag
        lag++
      }
      if (best > 0) peaks.push(best)
    }
    if (peaks.length === 0) return null

    let highest = 0
    for (const p of peaks) highest = Math.max(highest, nsdf[p])
    if (highest < 0.45) return null // not clearly pitched

    const chosen = peaks.find((p) => nsdf[p] >= highest * 0.88) ?? peaks[0]

    // Parabolic interpolation for sub-sample accuracy
    const a = nsdf[chosen - 1]
    const b = nsdf[chosen]
    const c = nsdf[chosen + 1]
    const denom = a - 2 * b + c
    const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0
    const hz = sampleRate / (chosen + shift)
    return hz >= MIN_HZ && hz <= MAX_HZ ? hz : null
  }
}

export function median(values: number[]) {
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}
