import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AgentCommand, AgentResponse } from '../data/agentProtocol.ts'
import { AgentError, agentStatus, manageAgent } from '../data/hostedAgent.ts'
import { preferTreasury } from '../data/personalAgent.ts'

interface Session {
  id: string
  owner: string
  token: string
  result: AgentResponse
}

/** Keep verified read-only tokens in page memory while navigating within this
 * tab, so moving between Agents and the treasury does not ask for a fresh
 * signature every time. Closing or reloading the tab drops them. */
const sessions = new Map<string, Session>()
const sessionKey = (id: string, owner?: string) => (owner ? `${id}:${owner}` : undefined)

/** The session only reads. Closing this tab drops the token and leaves the
 * service running. No action, including verification, starts from a URL. */
export function usePersonalAgent(id: string, owner?: string) {
  const key = sessionKey(id, owner)
  const [session, setSession] = useState<Session | undefined>(() => (key ? sessions.get(key) : undefined))
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState('')
  const [offline, setOffline] = useState(false)
  const [retry, setRetry] = useState(0)
  const own = session?.id === id && session.owner === owner ? session : undefined
  const cached = key ? sessions.get(key) : undefined
  const active = own ?? cached
  const token = active?.token
  const fromCache = !own && !!cached
  const request = useRef<AbortController | null>(null)

  useLayoutEffect(() => {
    return () => {
      request.current?.abort()
      request.current = null
      setBusy(undefined)
      setOffline(false)
      setError('')
    }
  }, [id, owner])

  useEffect(() => {
    if (!token || !owner) return
    const cacheKey = `${id}:${owner}`
    let next: number
    let pending: AbortController | undefined
    async function read() {
      window.clearTimeout(next)
      pending?.abort()
      if (document.hidden || !token || !owner) return
      const controller = new AbortController()
      pending = controller
      if (!request.current) {
        try {
          const result = await agentStatus(token, controller.signal)
          if (controller.signal.aborted || request.current) return
          if (result.agent && (result.agent.treasury !== id || result.agent.owner !== owner)) throw new AgentError(403, 'Ownership changed.')
          const updated: Session = { id, owner, token, result }
          if (sessions.get(cacheKey)?.token === token) sessions.set(cacheKey, updated)
          setSession(previous => (!previous || previous.token === token) ? updated : previous)
          setOffline(false)
        } catch (err) {
          if (controller.signal.aborted || request.current) return
          if (err instanceof AgentError && (err.status === 401 || err.status === 403)) {
            if (sessions.get(cacheKey)?.token === token) sessions.delete(cacheKey)
            setSession(undefined)
            setError(err.message)
          } else setOffline(true)
        }
      }
      if (!controller.signal.aborted) next = window.setTimeout(read, 15_000)
    }
    next = window.setTimeout(read, retry || fromCache ? 100 : 8_000)
    document.addEventListener('visibilitychange', read)
    return () => {
      pending?.abort()
      window.clearTimeout(next)
      document.removeEventListener('visibilitychange', read)
    }
  }, [id, owner, token, retry, fromCache])

  async function run(command: AgentCommand) {
    if (!owner || request.current) return false
    const cacheKey = `${id}:${owner}`
    const controller = new AbortController()
    request.current = controller
    setBusy('Checking the owner…')
    setError('')
    try {
      const result = await manageAgent(id, owner, command, setBusy, controller.signal)
      if (controller.signal.aborted) return false
      const next: Session = { id, owner, result, token: result.token! }
      sessions.set(cacheKey, next)
      setSession(next)
      setOffline(false)
      preferTreasury(id)
      return true
    } catch (err) {
      if (!controller.signal.aborted) {
        if (err instanceof AgentError && (err.status === 401 || err.status === 403 || err.status === 409)) {
          sessions.delete(cacheKey)
          setSession(undefined)
        }
        setError(err instanceof Error ? err.message : 'Could not save your choice.')
      }
      return false
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(undefined)
        setRetry(n => n + 1)
      }
    }
  }
  return {
    owner, agent: active?.result.agent, model: active?.result.model, available: active?.result.available,
    unlocked: !!active, busy, error, offline, run, refresh: () => setRetry(n => n + 1),
  }
}

export type Personal = ReturnType<typeof usePersonalAgent>
