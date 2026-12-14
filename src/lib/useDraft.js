import { useEffect, useRef, useCallback } from 'react'
import { put, remove } from './store'

// Keep only the most recent edit. Flush on route changes and when a tab
// becomes hidden; cancel a pending flush before a successful save/discard.
export function useDraft(key, value, report) {
  const pending = useRef(null)
  const flush = useCallback(() => {
    const current = pending.current
    if (!current) return
    pending.current = null
    put(key, current).catch(report)
  }, [key, report])
  useEffect(() => {
    pending.current = value
    if (!value) return
    const timer = setTimeout(flush, 300)
    return () => clearTimeout(timer)
  }, [value, flush])
  useEffect(() => {
    const hide = () => {
      if (document.hidden) flush()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', hide)
      flush()
    }
  }, [flush])
  return () => {
    pending.current = null
    return remove(key)
  }
}
