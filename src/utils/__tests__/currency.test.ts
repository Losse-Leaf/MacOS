import { describe, expect, it } from 'vitest'
import {
  computeExchangeRate,
  convertToCnyCents,
  formatCurrencyAmount,
  formatEditableCurrencyAmount,
  formatRate,
  isForeignCurrency,
  normalizeCurrency,
  parseQuickMultiCurrencyInput,
} from '../currency'

describe('currency utilities', () => {
  it('normalizes currency codes and detects foreign currencies', () => {
    expect(normalizeCurrency(undefined)).toBe('CNY')
    expect(normalizeCurrency('  ')).toBe('CNY')
    expect(normalizeCurrency(' usd ')).toBe('USD')
    expect(isForeignCurrency(undefined)).toBe(false)
    expect(isForeignCurrency('cny')).toBe(false)
    expect(isForeignCurrency('JPY')).toBe(true)
  })

  it('converts foreign amounts and computes implied exchange rates deterministically', () => {
    expect(convertToCnyCents(2000, 7.25)).toBe(14500)
    expect(convertToCnyCents(150000, 0.048)).toBe(7200)
    expect(convertToCnyCents(0, 7.25)).toBe(0)
    expect(computeExchangeRate(14620, 2000)).toBe(7.31)
    expect(formatRate(7.25)).toBe('7.25')
    expect(formatRate(0.048)).toBe('0.048')
  })

  it('formats zero-decimal and standard currencies cleanly', () => {
    expect(formatCurrencyAmount(2000, 'USD')).toBe('$20.00')
    expect(formatCurrencyAmount(8850, 'HKD')).toBe('HK$88.50')
    expect(formatCurrencyAmount(150000, 'JPY')).toBe('JP¥1,500')
    expect(formatCurrencyAmount(5000000, 'KRW')).toBe('₩50,000')
    expect(formatEditableCurrencyAmount(150000, 'JPY')).toBe('1500')
    expect(formatEditableCurrencyAmount(2000, 'USD')).toBe('20.00')
  })

  it('parses multi-currency quick input strings accurately', () => {
    const rates = { CNY: 1, USD: 7.25, HKD: 0.93, JPY: 0.048, EUR: 7.85 }

    expect(parseQuickMultiCurrencyInput('42.5 咖啡', rates, 'CNY')).toMatchObject({
      amountCents: 4250,
      originalAmount: 4250,
      currency: 'CNY',
      exchangeRate: 1,
      title: '咖啡',
      type: 'expense',
    })

    expect(parseQuickMultiCurrencyInput('$20 Claude', rates, 'CNY')).toMatchObject({
      amountCents: 14500,
      originalAmount: 2000,
      currency: 'USD',
      exchangeRate: 7.25,
      title: 'Claude',
      type: 'expense',
    })

    expect(parseQuickMultiCurrencyInput('1500日元 拉面', rates, 'CNY')).toMatchObject({
      amountCents: 7200,
      originalAmount: 150000,
      currency: 'JPY',
      exchangeRate: 0.048,
      title: '拉面',
      type: 'expense',
    })

    expect(parseQuickMultiCurrencyInput('+200USD 稿费', rates, 'CNY')).toMatchObject({
      amountCents: 145000,
      originalAmount: 20000,
      currency: 'USD',
      exchangeRate: 7.25,
      title: '稿费',
      type: 'income',
    })

    expect(parseQuickMultiCurrencyInput('100 晚餐', rates, 'HKD')).toMatchObject({
      amountCents: 9300,
      originalAmount: 10000,
      currency: 'HKD',
      exchangeRate: 0.93,
      title: '晚餐',
      type: 'expense',
    })
  })
})
