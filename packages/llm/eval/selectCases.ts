// --only <id,id>：選出這次要考的題目，沒給就全部都考。
// 題目打錯字就直接停下，不要默默少考幾題
export function selectCases<Case extends { id: string }>(
  cases: Case[],
  only: string | undefined,
): Case[] {
  if (only === undefined) return cases

  const selectedIds = only.split(',').map((id) => id.trim())
  const unknownIds = selectedIds.filter((id) => !cases.some((evalCase) => evalCase.id === id))
  if (unknownIds.length > 0) throw new Error(`沒有這些題目：${unknownIds.join('、')}`)
  return cases.filter((evalCase) => selectedIds.includes(evalCase.id))
}
