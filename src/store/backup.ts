import type { Table } from 'dexie'
import { csvCell } from '../csv'
import { db } from '../db'
import { BACKUP_VERSION, requireCompatibleReplacement, type BackupPreview } from '../finance/backup'
import { validateFinance } from '../finance/validation'
import { exportFile } from '../native/files'
import { normalizePaymentNetworks, validPaymentNetworks } from '../paymentNetworks'
import { readSyncSnapshot } from '../sync/local'
import {
  DEFAULT_TITLE, PAYMENT_TYPES, TYPE_EXPENSE, TYPE_INCOME, newId, now,
  type AccountTransfer,
  type Budget,
  type CardStatement,
  type CashAccount,
  type Category,
  type Expense,
  type ExpenseRefund,
  type ExpenseSplit,
  type Member,
  type PaymentMethod,
  type PaymentType,
  type PrepaidCharge,
  type RecurringTemplate,
  type Settlement,
  type SyncBase,
} from '../types'
import type { Store } from './contract'

/** Loaded only when the user exports or imports, so it does not slow the first screen. */
type Ledger = Pick<Store, 'accountTransfers' | 'budgets' | 'cardStatements' | 'cashAccounts' | 'categories' | 'expenseRefunds'
  | 'expenses' | 'members' | 'paymentMethods' | 'prepaidCharges' | 'recurringTemplates' | 'settlements' | 'splits'>

const p = (n: number) => String(n).padStart(2, '0')
const dateStamp = (d: Date) => `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`

export async function saveCsvFile({ accountTransfers, cashAccounts, expenseRefunds, expenses, paymentMethods }: Ledger) {
  const methodNames = new Map(paymentMethods.map((method) => [method.id, method.name]))
  const rows = [
    ['日時', '種類', 'タイトル', '金額（円）', '品目', '決済方法'],
    ...[...expenses]
      .sort((a, b) => b.purchasedAtMillis - a.purchasedAtMillis)
      .map((expense) => [
        new Date(expense.purchasedAtMillis).toLocaleString('ja-JP'),
        expense.type === TYPE_INCOME ? '収入' : '支出',
        expense.title,
        expense.amountYen,
        expense.category,
        methodNames.get(expense.paymentMethodId) ?? '',
      ]),
    ...expenseRefunds.map((row) => [new Date(row.refundedAtMillis).toLocaleString('ja-JP'), '返金（支出減額）', expenses.find((expense) => expense.id === row.expenseId)?.title ?? row.note, -row.amountYen, row.category, methodNames.get(row.paymentMethodId) ?? '']),
    ...accountTransfers.map((row) => [new Date(row.transferredAtMillis).toLocaleString('ja-JP'), '振替（収支対象外）', row.note, row.amountYen, '', `${cashAccounts.find((a) => a.id === row.fromAccountId)?.name ?? ''} → ${cashAccounts.find((a) => a.id === row.toAccountId)?.name ?? ''}`]),
  ]
  const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`
  await exportFile(csv, `kakeibo-${dateStamp(new Date())}.csv`, 'text/csv;charset=utf-8')
}

export async function saveJsonFile({
  accountTransfers, budgets, cardStatements, cashAccounts, categories, expenseRefunds, expenses, members,
  paymentMethods, prepaidCharges, recurringTemplates, settlements, splits,
}: Ledger) {
  const payload = {
    app: 'kakeibo',
    version: BACKUP_VERSION,
    cashAccounts, accountTransfers, expenseRefunds,
    expenses: expenses.map((e) => ({
      id: e.id,
      title: e.title,
      amountYen: e.amountYen,
      purchasedAtMillis: e.purchasedAtMillis,
      category: e.category,
      source: e.source,
      type: e.type,
      paymentMethodId: e.paymentMethodId,
      cashAccountId: e.cashAccountId ?? '',
    })),
    members: members.map(({ id, name, linkedUid }) => ({ id, name, linkedUid })),
    categories: categories.map(({ id, name, position }) => ({ id, name, position })),
    expenseSplits: splits.map(({ id, expenseId, memberId, amountYen }) => ({
      id,
      expenseId,
      memberId,
      amountYen,
    })),
    settlements: settlements.map(({ id, memberId, amountYen, dateMillis, cashAccountId }) => ({
      cashAccountId: cashAccountId ?? '',
      id,
      memberId,
      amountYen,
      dateMillis,
    })),
    paymentMethods: paymentMethods.map(
      ({ id, name, type, closingDay, paymentDay, cardLastFour, cashAccountId, paymentNetworks }) => ({
        id,
        name,
        type,
        closingDay,
        paymentDay,
        cardLastFour: cardLastFour ?? '',
        paymentNetworks: normalizePaymentNetworks(paymentNetworks),
        cashAccountId: cashAccountId ?? '',
      }),
    ),
    prepaidCharges: prepaidCharges.map(
      ({
        id,
        prepaidMethodId,
        fundingMethodId,
        amountYen,
        chargedAtMillis,
        note,
        cashAccountId,
      }) => ({
        id,
        prepaidMethodId,
        fundingMethodId,
        amountYen,
        chargedAtMillis,
        note,
        cashAccountId: cashAccountId ?? '',
      }),
    ),
    recurringTemplates: recurringTemplates.map(
      ({ id, title, amountYen, category, type, paymentMethodId, dayOfMonth, active, autoPostFromMillis }) => ({
        id,
        title,
        amountYen,
        category,
        type,
        paymentMethodId,
        dayOfMonth,
        active,
        autoPostFromMillis: autoPostFromMillis ?? 0,
      }),
    ),
    budgets: budgets.map(({ id, monthKey, category, amountYen }) => ({
      id,
      monthKey,
      category,
      amountYen,
    })),
    cardStatements: cardStatements.map(
      ({ id, paymentMethodId, withdrawalAtMillis, actualAmountYen, status, note, cashAccountId, paidAtMillis }) => ({
        id,
        paymentMethodId,
        withdrawalAtMillis,
        actualAmountYen,
        status,
        note,
        cashAccountId: cashAccountId ?? '', paidAtMillis: paidAtMillis ?? 0,
      }),
    ),
  }
  const d = new Date()
  await exportFile(JSON.stringify(payload, null, 2), `kakeibo-${dateStamp(d)}-${p(d.getHours())}${p(d.getMinutes())}.json`, 'application/json')
}

/** Writes a checked backup into this device's ledger and returns how many entries it held. */
export async function writeBackup(preview: BackupPreview) {
  const { replace, full: isFullBackup, rows } = preview
  const items = rows.expenses
  const ts = now()
  const expenseRows: Expense[] = items.map((o: Record<string, unknown>) => ({
    id: String(o.id ?? newId()),
    title: String(o.title ?? DEFAULT_TITLE),
    amountYen: Number(o.amountYen ?? 0),
    purchasedAtMillis: Number(o.purchasedAtMillis ?? ts),
    category: String(o.category ?? DEFAULT_TITLE),
    source: String(o.source ?? 'manual'),
    type: String(o.type ?? TYPE_EXPENSE),
    paymentMethodId: String(o.paymentMethodId ?? ''),
    cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId),
    updatedAt: ts,
    deleted: false,
  }))
  const objects = (key: keyof BackupPreview['rows']) => rows[key] ?? []
  const memberRows: Member[] = objects('members').map((o) => ({
    id: String(o.id ?? newId()),
    name: String(o.name ?? ''),
    linkedUid: '', // Sharing permissions are server-owned, never imported from a file.
    updatedAt: ts,
    deleted: false,
  }))
  const categoryRows: Category[] = objects('categories').map((o) => ({
    id: String(o.id ?? newId()),
    name: String(o.name ?? DEFAULT_TITLE),
    position: Number(o.position ?? 0),
    updatedAt: ts,
    deleted: false,
  }))
  const splitRows: ExpenseSplit[] = objects('expenseSplits').map((o) => ({
    id: String(o.id ?? newId()),
    expenseId: String(o.expenseId ?? ''),
    memberId: String(o.memberId ?? ''),
    amountYen: Number(o.amountYen ?? 0),
    updatedAt: ts,
    deleted: false,
  }))
  const settlementRows: Settlement[] = objects('settlements').map((o) => ({
    id: String(o.id ?? newId()),
    memberId: String(o.memberId ?? ''),
    amountYen: Number(o.amountYen ?? 0),
    dateMillis: Number(o.dateMillis ?? ts),
    cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId ?? ''),
    updatedAt: ts,
    deleted: false,
  }))
  const paymentMethodRows: PaymentMethod[] = objects('paymentMethods').map(
    (o) => {
      const rawType = String(o.type ?? 'other')
      const type = PAYMENT_TYPES.includes(rawType as PaymentType)
        ? (rawType as PaymentType)
        : 'other'
      if (o.paymentNetworks !== undefined && !validPaymentNetworks(o.paymentNetworks)) {
        throw new Error('バックアップのタッチ決済情報が不正です。ファイルを確認してください')
      }
      return {
        id: String(o.id ?? newId()),
        name: String(o.name ?? ''),
        type,
        closingDay: Number(o.closingDay ?? 0),
        paymentDay: Number(o.paymentDay ?? 0),
        cardLastFour: /^([0-9]{4})?$/.test(String(o.cardLastFour ?? '')) ? String(o.cardLastFour ?? '') : '',
        paymentNetworks: ['credit', 'debit', 'prepaid'].includes(type) ? normalizePaymentNetworks(o.paymentNetworks) : [],
        paymentNetworksKnown: o.paymentNetworks !== undefined,
        cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId),
        updatedAt: ts,
        deleted: false,
      }
    },
  )
  const prepaidChargeRows: PrepaidCharge[] = objects('prepaidCharges').map(
    (o) => ({
      id: String(o.id ?? newId()),
      prepaidMethodId: String(o.prepaidMethodId ?? ''),
      fundingMethodId: String(o.fundingMethodId ?? ''),
      amountYen: Number(o.amountYen ?? 0),
      chargedAtMillis: Number(o.chargedAtMillis ?? ts),
      cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId),
      note: String(o.note ?? ''),
      updatedAt: ts,
      deleted: false,
    }),
  )
  const recurringTemplateRows: RecurringTemplate[] = objects('recurringTemplates').map(
    (o) => ({
      id: String(o.id ?? newId()),
      title: String(o.title ?? DEFAULT_TITLE),
      amountYen: Number(o.amountYen ?? 0),
      category: String(o.category ?? DEFAULT_TITLE),
      type: String(o.type ?? TYPE_EXPENSE),
      paymentMethodId: String(o.paymentMethodId ?? ''),
      dayOfMonth: Number(o.dayOfMonth ?? 1),
      active: Boolean(o.active ?? true),
      autoPostFromMillis: Number(o.autoPostFromMillis ?? 0) || 0,
      updatedAt: ts,
      deleted: false,
    }),
  )
  const budgetRows: Budget[] = objects('budgets').map((o) => ({
    id: String(o.id ?? newId()),
    monthKey: String(o.monthKey ?? ''),
    category: String(o.category ?? ''),
    amountYen: Number(o.amountYen ?? 0),
    updatedAt: ts,
    deleted: false,
  }))
  const cardStatementRows: CardStatement[] = objects('cardStatements').map((o) => ({
    id: String(o.id ?? newId()),
    paymentMethodId: String(o.paymentMethodId ?? ''),
    withdrawalAtMillis: Number(o.withdrawalAtMillis ?? ts),
    actualAmountYen: Number(o.actualAmountYen ?? 0),
    status: String(o.status ?? 'confirmed') === 'paid' ? 'paid' : 'confirmed',
    cashAccountId: o.cashAccountId === undefined ? undefined : String(o.cashAccountId),
    paidAtMillis: o.paidAtMillis === undefined ? undefined : Number(o.paidAtMillis),
    note: String(o.note ?? ''),
    updatedAt: ts,
    deleted: false,
  }))

  const cashAccountRows: CashAccount[] = objects('cashAccounts').map((o) => ({ id: String(o.id ?? newId()), name: String(o.name ?? ''), kind: o.kind === 'wallet' ? 'wallet' : o.kind === 'other' ? 'other' : 'bank', openingBalanceYen: Number(o.openingBalanceYen ?? 0), openedAtMillis: Number(o.openedAtMillis ?? ts), updatedAt: ts, deleted: false }))
  const transferRows: AccountTransfer[] = objects('accountTransfers').map((o) => ({ id: String(o.id ?? newId()), fromAccountId: String(o.fromAccountId ?? ''), toAccountId: String(o.toAccountId ?? ''), amountYen: Number(o.amountYen ?? 0), transferredAtMillis: Number(o.transferredAtMillis ?? ts), note: String(o.note ?? ''), updatedAt: ts, deleted: false }))
  const refundRows: ExpenseRefund[] = objects('expenseRefunds').map((o) => ({ id: String(o.id ?? newId()), expenseId: String(o.expenseId ?? ''), amountYen: Number(o.amountYen ?? 0), refundedAtMillis: Number(o.refundedAtMillis ?? ts), category: String(o.category ?? DEFAULT_TITLE), paymentMethodId: String(o.paymentMethodId ?? ''), cashAccountId: String(o.cashAccountId ?? ''), cardWithdrawalAtMillis: Number(o.cardWithdrawalAtMillis ?? 0), note: String(o.note ?? ''), updatedAt: ts, deleted: false }))

  await db.transaction(
    'rw',
    [
      db.expenses,
      db.members,
      db.categories,
      db.expenseSplits,
      db.settlements,
      db.paymentMethods,
      db.prepaidCharges,
      db.recurringTemplates,
      db.budgets,
      db.cardStatements,
      db.cashAccounts, db.accountTransfers, db.expenseRefunds,
    ],
    async () => {
      if (replace) {
        if (preview.version < BACKUP_VERSION) requireCompatibleReplacement(preview, await readSyncSnapshot())
        const [allExpenses, allSplits] = await Promise.all([
          db.expenses.toArray(),
          db.expenseSplits.toArray(),
        ])
        if (allExpenses.length)
          await db.expenses.bulkPut(
            allExpenses.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
          )
        if (allSplits.length)
          await db.expenseSplits.bulkPut(
            allSplits.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
          )
        if (isFullBackup) {
          for (const table of [db.cashAccounts, db.accountTransfers, db.expenseRefunds]) {
            const rows = await table.toArray()
            if (rows.length) await (table as Table<SyncBase, string>).bulkPut(rows.map((row) => ({ ...row, deleted: true, updatedAt: ts })))
          }
          const [allMembers, allCategories, allSettlements, allMethods, allCharges, allRecurring, allBudgets, allStatements] =
            await Promise.all([
              db.members.toArray(),
              db.categories.toArray(),
              db.settlements.toArray(),
              db.paymentMethods.toArray(),
              db.prepaidCharges.toArray(),
              db.recurringTemplates.toArray(),
              db.budgets.toArray(),
              db.cardStatements.toArray(),
            ])
          if (allMembers.length)
            await db.members.bulkPut(
              allMembers.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
            )
          if (allCategories.length)
            await db.categories.bulkPut(
              allCategories.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
            )
          if (allSettlements.length)
            await db.settlements.bulkPut(
              allSettlements.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
            )
          if (allMethods.length)
            await db.paymentMethods.bulkPut(
              allMethods.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
            )
          if (allCharges.length)
            await db.prepaidCharges.bulkPut(
              allCharges.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
            )
          if (allRecurring.length)
            await db.recurringTemplates.bulkPut(
              allRecurring.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
            )
          if (allBudgets.length)
            await db.budgets.bulkPut(
              allBudgets.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
            )
          if (allStatements.length)
            await db.cardStatements.bulkPut(
              allStatements.map((row) => ({ ...row, deleted: true, updatedAt: ts })),
            )
        }
      }
      // Legacy files must not silently clear the new historical account snapshots.
      for (const [table, rows] of [[db.expenses, expenseRows], [db.settlements, settlementRows], [db.paymentMethods, paymentMethodRows], [db.prepaidCharges, prepaidChargeRows], [db.cardStatements, cardStatementRows]] as const) {
        for (const row of rows) {
          const existing = await table.get(row.id)
          if (row.cashAccountId === undefined && (table !== db.settlements || existing?.cashAccountId !== undefined)) {
            row.cashAccountId = existing?.cashAccountId ?? ''
          }
          if ('paidAtMillis' in row && row.paidAtMillis === undefined && existing && 'paidAtMillis' in existing) row.paidAtMillis = existing.paidAtMillis
        }
      }
      if (expenseRows.length) await db.expenses.bulkPut(expenseRows)
      if (memberRows.length) await db.members.bulkPut(memberRows)
      if (categoryRows.length) await db.categories.bulkPut(categoryRows)
      if (splitRows.length) await db.expenseSplits.bulkPut(splitRows)
      if (settlementRows.length) await db.settlements.bulkPut(settlementRows)
      if (paymentMethodRows.length)
        await db.paymentMethods.bulkPut(paymentMethodRows)
      if (prepaidChargeRows.length)
        await db.prepaidCharges.bulkPut(prepaidChargeRows)
      if (recurringTemplateRows.length)
        await db.recurringTemplates.bulkPut(recurringTemplateRows)
      if (budgetRows.length) await db.budgets.bulkPut(budgetRows)
      if (cardStatementRows.length)
        await db.cardStatements.bulkPut(cardStatementRows)
      if (cashAccountRows.length) await db.cashAccounts.bulkPut(cashAccountRows)
      if (transferRows.length) await db.accountTransfers.bulkPut(transferRows)
      if (refundRows.length) await db.expenseRefunds.bulkPut(refundRows)
      validateFinance(await readSyncSnapshot())
    },
  )
  return expenseRows.length
}
