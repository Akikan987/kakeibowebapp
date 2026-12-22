import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

test('CSP allows exactly the inline scripts in index.html', () => {
  // HTML parsers normalize CRLF before hashing, so a Windows checkout must do the same.
  const html = read('../index.html').replace(/\r\n?/g, '\n')
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map(([, body]) => `sha256-${createHash('sha256').update(body).digest('base64')}`)
  const scriptSrc = read('../security-headers.conf').match(/script-src ([^;]*)/)?.[1] ?? ''
  const allowed = [...scriptSrc.matchAll(/'(sha256-[^']+)'/g)].map(([, hash]) => hash)

  assert.ok(inline.length > 0)
  assert.deepEqual(allowed.sort(), inline.sort())
  assert.doesNotMatch(scriptSrc, /unsafe-inline/)
})
