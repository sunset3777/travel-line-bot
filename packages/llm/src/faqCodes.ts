import type { Faq } from '@travel/core'

// FAQ 在 System Prompt 裡用短編號 F1、F2…，AI 回短編號，程式再對回資料庫的 id。
// eval 發現：要 AI 一字不差抄 36 字元的 UUID 容易抄錯（unknown_faq_id），短編號幾乎不會錯。
// 編號依 faqs 陣列順序產生；System Prompt 和對照表都用同一份 faqs，所以編號一定對得上

export function faqCode(index: number): string {
  return `F${index + 1}`
}

// 短編號 → 資料庫 id
export function buildFaqIdByCode(faqs: Faq[]): Map<string, string> {
  return new Map(faqs.map((faq, index) => [faqCode(index), faq.id]))
}
