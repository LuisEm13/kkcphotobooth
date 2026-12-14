let context
export function unlock() {
  if (!window.AudioContext) return
  context ??= new AudioContext()
  if (context.state === 'suspended') context.resume().catch(() => {})
}
export function tone(volume, freq = 740, duration = 0.14) {
  if (!context || !volume) return
  const t = context.currentTime,
    g = context.createGain(),
    o = context.createOscillator()
  o.frequency.value = freq
  g.gain.setValueAtTime(volume * 0.24, t)
  g.gain.exponentialRampToValueAtTime(0.001, t + duration)
  o.connect(g).connect(context.destination)
  o.start()
  o.stop(t + duration)
}
export function shutter(volume) {
  if (!context) return
  const buffer = context.createBuffer(
    1,
    Math.floor(context.sampleRate * 0.22),
    context.sampleRate,
  )
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) {
    const t = i / context.sampleRate
    data[i] =
      (Math.random() - 0.5) *
      volume *
      (Math.exp(-t * 75) + (t > 0.085 ? Math.exp(-(t - 0.085) * 42) : 0))
  }
  const source = context.createBufferSource()
  source.buffer = buffer
  source.connect(context.destination)
  source.start()
  tone(volume, 137, 0.11)
}
export function music(vol) {
  let i = 0
  const notes = [
    659, 659, 659, 0, 659, 659, 659, 0, 659, 784, 523, 587, 659, 0, 0, 0, 698,
    698, 698, 698, 698, 659, 659, 659, 659, 587, 587, 659, 587, 0, 784, 0,
  ]
  const timer = setInterval(() => {
    const n = notes[i++ % notes.length]
    if (n) tone(vol * 0.2, n, 0.45)
  }, 410)
  return () => clearInterval(timer)
}
