import assert from 'node:assert/strict'
import test from 'node:test'
import { csvCell } from '../src/csv.ts'

test('spreadsheet formula prefixes in names and notes are exported as literal text', () => {
  for (const text of ['=1', '+1', '-1', '@memo', '  \t=1', '　＋1', '\uFEFF＠memo']) {
    assert.equal(csvCell(text), "'" + text)
  }
  assert.equal(csvCell('\n=1'), '"\'\n=1"')
})

test('CSV keeps actual yen amounts numeric and escapes quotes, delimiters and newlines', () => {
  assert.equal(csvCell(-100), '-100')
  assert.equal(csvCell(0), '0')
  assert.equal(csvCell('昼ごはん'), '昼ごはん')
  assert.equal(csvCell('店, "支店"\n2F'), '"店, ""支店""\n2F"')
})
