import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseCodes } from '../src/data/codes.ts'

const source = readFileSync(new URL('../../contracts/hub/src/errors.rs', import.meta.url), 'utf8')
const codes = parseCodes(source)

test('every code in errors.rs is read, with its meaning', () => {
  const entries = source.match(/^\s*[A-Z][A-Za-z0-9]*\s*=\s*\d+,?\s*$/gm) ?? []
  assert.equal(codes.length, entries.length)
  for (const c of codes) assert.ok(c.meaning.length > 0, `${c.code} has a doc comment`)
})

test('codes sit in their law’s hundred', () => {
  const byCode = new Map(codes.map(c => [c.code, c]))
  assert.equal(byCode.get(101)?.name, 'UnknownPocket')
  assert.equal(byCode.get(101)?.law, 'Perimeter')
  assert.equal(byCode.get(301)?.law, 'Convergence')
  assert.equal(byCode.get(405)?.name, 'BadAmount')
  assert.equal(new Set(codes.map(c => c.code)).size, codes.length)
})

test('413 names both things it limits', () => {
  const meaning = codes.find(c => c.code === 413)?.meaning ?? ''
  assert.match(meaning, /report/)
  assert.match(meaning, /checkpoint/)
})
