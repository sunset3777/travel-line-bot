/** 整理成可以印出的文字。編譯錯誤寫在指令的 stdout，只印 error.message 會看不到原因 */
export function describeError(error: unknown): string {
  // 丟出來的不一定是 Error，也可能是 null，所以用 ?? 保護
  const { stdout, stderr } = (error ?? {}) as { stdout?: unknown; stderr?: unknown }
  const outputs = [stdout, stderr].filter((output) => typeof output === 'string' && output !== '')
  return [String(error), ...outputs].join('\n')
}
