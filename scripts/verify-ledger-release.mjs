import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

function format(html) {
  const tag = html.match(/<meta\s+name="kakeibo-ledger-format"[^>]*>/gi) ?? []
  if (!tag.length) return 1
  const match = tag.length === 1 && tag[0].match(/\bcontent="([1-9]\d*)"/)
  if (!match || !Number.isSafeInteger(Number(match[1]))) throw new Error('端末データ形式の表示が不正です')
  return Number(match[1])
}

export function verifyLedgerRelease(current, candidate) {
  const minimum = Math.max(2, format(current))
  const next = format(candidate)
  if (next < minimum) throw new Error(`端末データ形式 ${next} には戻せません。形式 ${minimum} 以上のイメージが必要です`)
  return next
}

function shellFromImage(image) {
  if (!image || image.startsWith('-')) throw new Error('稼働中と候補のローカルイメージIDを指定してください')
  return execFileSync('docker', ['run', '--pull=never', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--entrypoint=/bin/cat', image, '/usr/share/nginx/html/index.html'], { encoding: 'utf8' })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [current, candidate] = process.argv.slice(2)
  if (!current || !candidate) throw new Error('利用方法: node scripts/verify-ledger-release.mjs CURRENT_IMAGE CANDIDATE_IMAGE')
  console.log('端末データ形式を確認しました:', verifyLedgerRelease(shellFromImage(current), shellFromImage(candidate)))
}
