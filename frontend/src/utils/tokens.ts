/**
 * token 数量的粗估。
 *
 * <p>只用在「发送之前」：已经完成的回答在 metadata 里带了真实的 promptTokens，不需要估。
 * 中文按字、其余按 4 字符 1 token 的误差在 10%~20%，判断上下文余量够用；
 * 精确计数要带一份分词器词表，各家模型还用得不一样，对判断余量没有意义。
 */
export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0
  const cjk = (text.match(/[　-〿一-龥＀-￯]/g) ?? []).length
  return Math.ceil(cjk + (text.length - cjk) / 4)
}
