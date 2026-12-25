import { useEffect, useState } from 'react'
import { usdcOf } from '../data/signer.ts'

/** An account's test USDC, read when it is shown and whenever `again` changes. */
export function useUsdc(address?: string, again?: unknown): bigint | undefined {
  const [held, setHeld] = useState<{ of: string; usdc: bigint }>()
  useEffect(() => {
    if (!address) return
    const controller = new AbortController()
    usdcOf(address, controller.signal).then(usdc => setHeld({ of: address, usdc: usdc ?? 0n }), () => {})
    return () => controller.abort()
  }, [address, again])
  return held && held.of === address ? held.usdc : undefined
}
