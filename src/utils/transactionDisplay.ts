import type { Transaction } from '../types/api'
import { parseOccurredDate } from './format'

export type TransactionIconKey =
  | 'dining'
  | 'transit'
  | 'shopping'
  | 'housing'
  | 'subscription'
  | 'leisure'
  | 'medical'
  | 'study'
  | 'salary'
  | 'side'
  | 'invest'
  | 'refund'
  | 'other'

export interface TransactionPresentation {
  displayTitle: string
  isAutoRecorded: boolean
  needsCategorization: boolean
  cleanNote: string
  rawNote: string
  timeText: string
  showCategoryChip: boolean
  iconKey: TransactionIconKey
}

const GENERIC_AUTO_TITLES = new Set([
  '微信支付自动记账',
  '支付宝自动记账',
  '银行卡自动记账',
  '自动记账',
  '自动记账: 收到款项',
  '自动记账：收到款项',
])

const BOILERPLATE_NOTE_REGEX =
  /^(?:已支付|已付款|付款成功|支付成功|已收款|收款|微信支付收款|支付宝收款|支付宝支付成功|微信转账已收钱|微信转账|支付宝转账成功)\s*[¥￥$]?\s*\d*(?:\.\d{1,2})?\s*元?$/

export function resolveTransactionIconKey(category: string, type?: string): TransactionIconKey {
  const cat = (category ?? '').trim()
  switch (cat) {
    case '餐饮':
    case '咖啡饮品':
    case '买菜生鲜':
    case '零食水果':
    case '日常饮食':
    case '美食':
      return 'dining'
    case '交通':
    case '出行':
      return 'transit'
    case '购物':
    case '日用百货':
    case '服饰美妆':
    case '数码器材':
    case '好物购置':
      return 'shopping'
    case '居家':
    case '住房':
    case '水电燃气':
    case '通讯网费':
      return 'housing'
    case '订阅':
    case '订阅会员':
      return 'subscription'
    case '娱乐':
    case '旅行度假':
    case '运动健康':
    case '宠物':
    case '休闲':
      return 'leisure'
    case '医疗':
    case '利息手续费':
    case '健康':
      return 'medical'
    case '学习':
    case '办公':
    case '教育':
      return 'study'
    case '工资':
    case '工资收入':
    case '薪资':
    case '月薪':
    case '奖金':
      return 'salary'
    case '副业':
    case '兼职':
    case '兼职副业':
    case '稿酬设计':
      return 'side'
    case '理财':
    case '投资理财':
    case '投资收益':
      return 'invest'
    case '退款':
    case '退款报销':
    case '二手回血':
      return 'refund'
    default:
      if (type === 'income' && cat === '其他') return 'salary'
      return 'other'
  }
}

function cleanAutoTitle(rawTitle: string, tx: Pick<Transaction, 'type' | 'payment_method' | 'category'>): string {
  const t = rawTitle.trim()
  const isIncome = tx.type === 'income'
  const pm = (tx.payment_method ?? '').trim()
  const cleanPm = pm && pm !== '其他' ? pm : ''

  if (t === '微信支付自动记账') return isIncome ? '微信支付收款' : '微信支付消费'
  if (t === '支付宝自动记账') return isIncome ? '支付宝收款' : '支付宝消费'
  if (t === '银行卡自动记账') return isIncome ? '银行卡入账' : '银行卡消费'
  if (t === '自动记账' || t === '自动记账: 收到款项' || t === '自动记账：收到款项') {
    if (cleanPm) {
      return isIncome ? `${cleanPm}收款` : `${cleanPm}消费`
    }
    return isIncome ? '自动入账' : '自动消费'
  }
  if (!t || t === '其他' || t === '其他收入') {
    if (cleanPm) {
      return isIncome ? `${cleanPm}收款` : `${cleanPm}消费`
    }
    return tx.category || (isIncome ? '未命名入账' : '未命名消费')
  }
  return t
}

function cleanAutoNote(rawNote: string): string {
  let text = rawNote.trim()
  if (!text) return ''

  // 去掉 "自动记账 (微信支付 - 其他):" 前缀
  text = text.replace(/^自动记账\s*(?:\([^)]*\))?\s*[:：]\s*/, '').trim()
  if (!text) return ''

  // 去掉微信/支付宝折叠通知头与重复渠道前缀（必须后跟空格、冒号或 [N条]，不误伤「支付宝向星巴克…」等完整语句）
  text = text
    .replace(
      /^(?:(?:微信支付|支付宝|财付通|云闪付|银联|银行卡)(?:\s+|[:：]\s*|(?=\[\d+条\]))|\[\d+条\]\s*)+/,
      '',
    )
    .trim()
  if (!text) return ''

  // 若剩余只是复读金额/支付状态的模板词（例如 "已支付¥2.80"），直接省略以避免视觉噪声
  if (BOILERPLATE_NOTE_REGEX.test(text)) {
    return ''
  }

  return text
}

export function presentTransaction(tx: Transaction): TransactionPresentation {
  const rawNote = (tx.note ?? '').trim()
  const rawTitle = (tx.title ?? '').trim()
  const isAutoRecorded =
    /^自动记账\s*(?:\([^)]*\))?\s*[:：]/.test(rawNote) || GENERIC_AUTO_TITLES.has(rawTitle)

  const displayTitle = cleanAutoTitle(rawTitle, tx)
  const cleanNote = isAutoRecorded ? cleanAutoNote(rawNote) : rawNote
  const parsed = parseOccurredDate(tx.occurred_at)
  const cat = (tx.category ?? '').trim() || '其他'
  const isGenericCategory = cat === '其他' || cat === '其他收入'
  const needsCategorization =
    isGenericCategory && (isAutoRecorded || !rawTitle || rawTitle === cat)

  // 当标题本身就是分类名（如手工未填摘要导致 title === category === "餐饮"）时，隐藏重复分类胶囊
  const showCategoryChip = needsCategorization || displayTitle !== cat

  return {
    displayTitle,
    isAutoRecorded,
    needsCategorization,
    cleanNote,
    rawNote,
    timeText: parsed.valid ? parsed.time : '',
    showCategoryChip,
    iconKey: resolveTransactionIconKey(cat, tx.type),
  }
}
