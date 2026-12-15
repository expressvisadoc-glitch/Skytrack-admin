import { useEffect, useState } from 'react'

/** Phones get bottom sheets instead of anchored popovers */
export function useIsPhone(): boolean {
  const query = '(max-width: 639.98px)'
  const [isPhone, setIsPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setIsPhone(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return isPhone
}
