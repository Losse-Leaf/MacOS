import { describe, expect, it } from 'vitest'
import type { Transaction } from '../../types/api'
import { presentTransaction, resolveTransactionIconKey } from '../transactionDisplay'

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 1,
    amount: 280,
    type: 'expense',
    category: '其他',
    title: '微信支付自动记账',
    note: '自动记账 (微信支付 - 其他): 微信支付 [3条]微信支付: 已支付¥2.80',
    payment_method: '微信支付',
    occurred_at: '2026-12-01T14:25:00+08:00',
    ...overrides,
  }
}

describe('transactionDisplay', () => {
  it('strips folded notification noise and redundant boilerplate on auto-recorded entries', () => {
    const res = presentTransaction(makeTx({}))
    expect(res.isAutoRecorded).toBe(true)
    expect(res.displayTitle).toBe('微信支付消费')
    expect(res.cleanNote).toBe('')
    expect(res.needsCategorization).toBe(true)
    expect(res.showCategoryChip).toBe(true)
    expect(res.timeText).toBe('14:25')
    expect(res.iconKey).toBe('other')
  })

  it('preserves meaningful merchant details inside auto-ledger notes', () => {
    const res = presentTransaction(
      makeTx({
        title: '星巴克',
        category: '餐饮',
        amount: 2800,
        payment_method: '支付宝',
        note: '自动记账 (支付宝 - 餐饮): 支付宝向星巴克付款28.00元（含红包）',
      }),
    )
    expect(res.isAutoRecorded).toBe(true)
    expect(res.displayTitle).toBe('星巴克')
    expect(res.cleanNote).toBe('支付宝向星巴克付款28.00元（含红包）')
    expect(res.needsCategorization).toBe(false)
    expect(res.iconKey).toBe('dining')
  })

  it('deduplicates manual entries whose title equals their category', () => {
    const res = presentTransaction(
      makeTx({
        title: '餐饮',
        category: '餐饮',
        note: '',
      }),
    )
    expect(res.isAutoRecorded).toBe(false)
    expect(res.needsCategorization).toBe(false)
    expect(res.showCategoryChip).toBe(false)
  })

  it('strips space-separated channel prefixes like "微信支付 已支付¥54.00" and replaces bare 其他 title', () => {
    const autoNoColon = presentTransaction(
      makeTx({
        title: '微信支付自动记账',
        category: '餐饮',
        amount: 5400,
        note: '自动记账 (微信支付 - 餐饮): 微信支付 已支付¥54.00',
      }),
    )
    expect(autoNoColon.cleanNote).toBe('')

    const res = presentTransaction(
      makeTx({
        title: '其他',
        category: '其他',
        type: 'income',
        note: '',
      }),
    )
    expect(res.displayTitle).toBe('微信支付收款')
    expect(res.needsCategorization).toBe(true)
    expect(resolveTransactionIconKey('订阅')).toBe('subscription')
    expect(resolveTransactionIconKey('工资')).toBe('salary')
  })
})
