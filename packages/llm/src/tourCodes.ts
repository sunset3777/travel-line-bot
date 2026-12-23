// 行程給 AI 看的短編號 T1、T2…，跟 FAQ 的 F1、F2 同樣的做法。
// eval 發現：AI 要一次抄好幾個 36 字元的 UUID 時，偶爾會把別的內容（例：價格 27900）寫進 tourIds。
// 編號只在這一則訊息有效，依行程第一次出現的順序給

export type TourCodes = {
  // 資料庫 id → 短編號；第一次出現就給新的編號
  codeFor: (tourId: string) => string
  // 短編號 → 資料庫 id；沒給過的編號回 undefined
  idFor: (tourCode: string) => string | undefined
}

export const TOUR_CODE_PATTERN = /^T\d+$/

export function createTourCodes(): TourCodes {
  const codeById = new Map<string, string>()
  const idByCode = new Map<string, string>()
  return {
    codeFor: (tourId) => {
      const knownCode = codeById.get(tourId)
      if (knownCode !== undefined) return knownCode

      const newCode = `T${codeById.size + 1}`
      codeById.set(tourId, newCode)
      idByCode.set(newCode, tourId)
      return newCode
    },
    idFor: (tourCode) => idByCode.get(tourCode),
  }
}
