// Freeze one public, unsigned testnet reading for two builds. Keep it outside
// the site. The two histories end at the same committed archive.
import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import deployed from '../../deployments.json' with { type: 'json' }
import stellar from '../../chains/stellar.json' with { type: 'json' }
import { invocation, scval } from '../src/data/xdr.ts'

const reader = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'
const archive = name => JSON.parse(fs.readFileSync(new URL(`../public/archive/${name}.json`, import.meta.url)))
export const club = deployed.hub.contractId
export const example = deployed.desk.examples[0]

/** The desk's pages and the labels past payouts need. Never send a transaction. */
export async function snapshot(file) {
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file))
  const calls = {}
  const read = async (id, fn, ...args) => {
    const transaction = invocation(reader, deployed.desk.contractId, fn, [{ address: id }, ...args])
    const response = await fetch(stellar.rpc, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'simulateTransaction', params: { transaction } }),
    })
    const { result } = await response.json()
    if (!result?.results?.[0]?.xdr) throw Error(`Could not read ${fn} for ${id}`)
    // The renderer only needs the public return value. Drop the simulated
    // authorizations, resource estimates and transaction metadata.
    const xdr = result.results[0].xdr
    calls[transaction] = { latestLedger: result.latestLedger, results: [{ xdr }] }
    return scval(xdr)
  }
  for (const id of [...deployed.desk.examples, club]) {
    const { labels } = await read(id, 'page')
    const past = archive(id).events.filter(e => ['paid', 'cancelled', 'vetoed'].includes(scval(e.topic[0]))).map(e => String(scval(e.topic[1])))
    const ids = [...new Set(past)].filter(n => !(n in labels)).slice(-60)
    if (ids.length) await read(id, 'labels', { vec: ids.map(n => ({ u64: BigInt(n) })) })
  }
  if (file) fs.writeFileSync(file, JSON.stringify(calls, null, 2) + '\n')
  return calls
}

/** All remote reads finish after the same delay. No activity after the archive,
 *  no new Circle messages and a constant balance on the other networks. */
export async function replay(page, calls) {
  const requests = []
  const latestLedger = archive(club).to
  const cursor = (BigInt(latestLedger) << 32n) + '-0'
  const heads = new Map(Object.entries(archive('payments').spokes).map(([name, spoke]) => {
    const chain = JSON.parse(fs.readFileSync(new URL(`../../chains/${name}.json`, import.meta.url)))
    return [new URL(chain.rpc).host, spoke.to]
  }))
  const errors = new Set()
  await page.route('https://**/*', async route => {
    const req = route.request()
    const { id, method, params } = req.postDataJSON() ?? {}
    requests.push(method ?? 'Circle')
    let result
    switch (method) {
      case 'getHealth': result = { latestLedger, oldestLedger: latestLedger - 100_000 }; break
      case 'getEvents': result = { events: [], latestLedger, cursor }; break
      case 'simulateTransaction':
        result = calls[params.transaction]
        if (!result) errors.add('Unrecorded simulation')
        break
      case 'eth_blockNumber': result = '0x' + heads.get(new URL(req.url()).host).toString(16); break
      case 'eth_call': result = '0x5b8d80'; break
      case 'eth_getLogs': result = []; break
      case undefined: result = { messages: [] }; break
      default: errors.add(method)
    }
    await delay(100)
    await route.fulfill({ json: method ? { jsonrpc: '2.0', id, result } : result, headers: { 'access-control-allow-origin': '*' } })
  })
  return { requests, errors }
}
