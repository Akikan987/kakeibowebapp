import assert from 'node:assert/strict'
import test from 'node:test'
import { homeLayoutStorageKey, homeSectionRows, initialHomeLayout, moveHomeSection, readHomeLayout } from '../src/domain/homeLayout.ts'

test('既定のホームは明細と予定、月の切り替え、収支、日別と品目別の順に並ぶ', () => {
  assert.deepEqual(homeSectionRows(initialHomeLayout()), [
    ['recent', 'schedule'], ['month'], ['balance'], ['daily', 'categories'],
  ])
})

test('表示順を移動・保存・読込しても、元の順番と他の表示設定を保てる', () => {
  const original = initialHomeLayout()
  const order = moveHomeSection(original.order, 'schedule', -1)
  assert.deepEqual(original.order, ['recent', 'schedule', 'month', 'balance', 'daily', 'categories'])
  assert.equal(moveHomeSection(order, 'schedule', -1), order)
  const restored = readHomeLayout(JSON.stringify({ order, hidden: ['balance'] }))
  assert.deepEqual(restored, { order, hidden: ['balance'] })
  assert.deepEqual(homeSectionRows(restored), [['schedule', 'recent'], ['month'], ['daily', 'categories']])
})

test('保存内容が壊れていても元に戻し、未知の項目や重複を除く', () => {
  assert.deepEqual(readHomeLayout('invalid'), initialHomeLayout())
  assert.deepEqual(readHomeLayout(null), initialHomeLayout())
  assert.deepEqual(readHomeLayout(JSON.stringify({
    order: ['daily', 'unknown', 'daily', null], hidden: ['month', 'unknown', 'recent', 'recent'],
  })), {
    order: ['daily', 'recent', 'schedule', 'month', 'balance', 'categories'], hidden: ['recent'],
  })
})

test('すべての任意項目を隠しても月の切り替えを使える', () => {
  const layout = readHomeLayout(JSON.stringify({ hidden: initialHomeLayout().order }))
  assert.deepEqual(homeSectionRows(layout), [['month']])
})

test('ゲストと各アカウントの表示設定の保存先を分ける', () => {
  assert.equal(new Set([
    homeLayoutStorageKey(), homeLayoutStorageKey('guest'), homeLayoutStorageKey('first'), homeLayoutStorageKey('second'),
  ]).size, 4)
})
