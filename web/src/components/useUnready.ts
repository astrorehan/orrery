import { useEffect, useRef, useState } from 'react'
import { usdcOf } from '../data/signer.ts'
import { isStrkey } from '../data/xdr.ts'

/** Stellar accounts that cannot receive USDC yet. A warning, since a payee can add the trustline later. */
export function useUnready(addresses: string[]): Set<string> {
  const [mute, setMute] = useState(new Set<string>())
  const asked = useRef(new Set<string>())
  const list = addresses.map(to => to.trim()).filter(to => isStrkey(to, 'G')).join()
  useEffect(() => {
    for (const to of list.split(',').filter(Boolean)) {
      if (asked.current.has(to)) continue
      asked.current.add(to)
      usdcOf(to).then(held => { if (held === undefined) setMute(old => new Set(old).add(to)) }, () => asked.current.delete(to))
    }
  }, [list])
  return mute
}
