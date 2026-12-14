export const hex = (bytes) =>
  Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
export const hash = async (s) =>
  hex(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)),
    ),
  )
export const validId = (v) =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)
export const validToken = (v) =>
  typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
export const checkSlots = (a) =>
  Array.isArray(a) &&
  a.length > 0 &&
  a.length <= 16 &&
  a.every(
    (p) =>
      p &&
      p.w > 0 &&
      p.h > 0 &&
      p.radius >= 0 &&
      ['x', 'y', 'w', 'h', 'radius', 'angle'].every(
        (k) => Number.isFinite(p[k]) && Math.abs(p[k]) <= 32000,
      ),
  )
