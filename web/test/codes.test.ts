import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseCodes } from '../src/data/codes.ts'

const source = readFileSync(new URL('../../contracts/hub/src/errors.rs', import.meta.url), 'utf8')
const codes = parseCodes(source)
const desk = parseCodes(readFileSync(new URL('../../contracts/desk/src/errors.rs', import.meta.url), 'utf8'))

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

test('every refusal a visitor can meet is said in plain words', () => {
  // 5xx refuse what an owner sets from the command line: the docs name those.
  for (const c of [...codes.filter(c => c.code < 500), ...desk]) {
    assert.notEqual(c.say, c.name, `${c.code} ${c.name}`)
    assert.doesNotMatch(c.say, /pocket|spoke|hub|obligation|flight|quarantin|mandate/i, `${c.code}: ${c.say}`)
  }
  assert.ok(desk.every(c => c.law === 'Desk'))
})
