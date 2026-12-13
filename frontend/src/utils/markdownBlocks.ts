/**
 * Markdown 文档的块划分。
 *
 * <p>实时预览按「块」切换状态：光标覆盖的块露原文，其余块整块渲染。
 * 这里只负责切块，渲染在 `livePreview.ts` 里做。
 *
 * <p>偏移量都是相对整篇文档的字符下标，块首尾对齐到行首/行尾，
 * 因为 CodeMirror 的块级替换装饰必须落在行边界上。
 */

export type BlockKind = 'paragraph' | 'heading' | 'list' | 'quote' | 'fence' | 'table' | 'rule' | 'math' | 'footnote'

export interface MdBlock {
  kind: BlockKind
  /** 块首（行首）偏移 */
  from: number
  /** 块尾（末行行尾）偏移 */
  to: number
  /** 标题级别 1~6 */
  level?: number
  /** 围栏语言 */
  language?: string
  /** 数学块的内容（不含 $$） */
  tex?: string
}

interface Line {
  text: string
  from: number
  to: number
}

function splitLines(text: string): Line[] {
  const lines: Line[] = []
  let pos = 0
  for (const raw of text.split('\n')) {
    lines.push({ text: raw, from: pos, to: pos + raw.length })
    pos += raw.length + 1
  }
  return lines
}

const RE_FENCE = /^\s{0,3}```\s*([\w+#.-]*)\s*$/
const RE_FENCE_END = /^\s{0,3}```\s*$/
const RE_RULE = /^\s{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
const RE_HEADING = /^\s{0,3}(#{1,6})\s+/
const RE_QUOTE = /^\s{0,3}>/
const RE_TABLE = /^\s{0,3}\|/
const RE_LIST = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/
const RE_MATH = /^\s{0,3}\$\$/
const RE_FOOTNOTE_DEF = /^\s{0,3}\[\^[^\]\s]+\]:/

/** 这一行是否开启一个新的块（段落遇到它就该收尾） */
function startsBlock(text: string): boolean {
  return RE_FENCE.test(text)
    || RE_HEADING.test(text)
    || RE_QUOTE.test(text)
    || RE_TABLE.test(text)
    || RE_MATH.test(text)
    || RE_FOOTNOTE_DEF.test(text)
    || RE_RULE.test(text)
    || RE_LIST.test(text)
}

export function parseBlocks(text: string): MdBlock[] {
  const lines = splitLines(text)
  const blocks: MdBlock[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    if (!line.text.trim()) {
      i += 1
      continue
    }

    const fence = line.text.match(RE_FENCE)
    if (fence) {
      let j = i + 1
      while (j < lines.length && !RE_FENCE_END.test(lines[j].text)) j += 1
      const end = Math.min(j, lines.length - 1)
      blocks.push({ kind: 'fence', from: line.from, to: lines[end].to, language: fence[1] })
      i = end + 1
      continue
    }

    if (RE_MATH.test(line.text)) {
      // 单行 $$x$$ 与跨行块都支持，结束条件是再次出现 $$
      const sameLine = line.text.trim().slice(2)
      if (sameLine.endsWith('$$')) {
        blocks.push({ kind: 'math', from: line.from, to: line.to, tex: sameLine.slice(0, -2).trim() })
        i += 1
        continue
      }
      let j = i + 1
      while (j < lines.length && !lines[j].text.includes('$$')) j += 1
      const end = Math.min(j, lines.length - 1)
      // 开头的 $$ 后面可能已经写了内容，不能丢
      const body = sameLine.trim() ? [sameLine] : []
      body.push(...lines.slice(i + 1, end).map((item) => item.text))
      const tail = lines[end].text.replace(/\$\$.*$/, '')
      if (tail.trim()) body.push(tail)
      blocks.push({ kind: 'math', from: line.from, to: lines[end].to, tex: body.join('\n').trim() })
      i = end + 1
      continue
    }

    if (RE_FOOTNOTE_DEF.test(line.text)) {
      blocks.push({ kind: 'footnote', from: line.from, to: line.to })
      i += 1
      continue
    }

    const heading = line.text.match(RE_HEADING)
    if (heading) {
      blocks.push({ kind: 'heading', from: line.from, to: line.to, level: heading[1].length })
      i += 1
      continue
    }

    if (RE_RULE.test(line.text)) {
      blocks.push({ kind: 'rule', from: line.from, to: line.to })
      i += 1
      continue
    }

    if (RE_TABLE.test(line.text)) {
      let j = i
      while (j + 1 < lines.length && RE_TABLE.test(lines[j + 1].text)) j += 1
      blocks.push({ kind: 'table', from: line.from, to: lines[j].to })
      i = j + 1
      continue
    }

    if (RE_QUOTE.test(line.text)) {
      let j = i
      while (j + 1 < lines.length && RE_QUOTE.test(lines[j + 1].text)) j += 1
      blocks.push({ kind: 'quote', from: line.from, to: lines[j].to })
      i = j + 1
      continue
    }

    if (RE_LIST.test(line.text)) {
      let j = i
      while (j + 1 < lines.length) {
        const next = lines[j + 1].text
        if (!next.trim()) break
        // 列表项的续行是缩进的普通文本，也归进同一个列表块
        if (RE_LIST.test(next) || /^\s{2,}\S/.test(next)) {
          j += 1
          continue
        }
        break
      }
      blocks.push({ kind: 'list', from: line.from, to: lines[j].to })
      i = j + 1
      continue
    }

    let j = i
    while (j + 1 < lines.length) {
      const next = lines[j + 1]
      if (!next.text.trim() || startsBlock(next.text)) break
      j += 1
    }
    blocks.push({ kind: 'paragraph', from: line.from, to: lines[j].to })
    i = j + 1
  }

  return blocks
}

/** 取某一偏移量所在的块；落在空行上时返回 null */
export function blockAt(blocks: MdBlock[], pos: number): MdBlock | null {
  for (const block of blocks) {
    if (pos >= block.from && pos <= block.to) return block
  }
  return null
}

/**
 * 是不是一张真正能渲染的表格：至少两行，且第二行全是分隔符。
 *
 * <p>只写了一行 `| a |` 的时候还不是表格，那种块要允许继续编辑源码；
 * 判断标准和 `renderTable` 保持一致。
 */
export function isValidTable(source: string): boolean {
  const rows = source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^\|.*\|$/.test(line))
  if (rows.length < 2) return false
  const separator = rows[1]
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())
  return separator.length > 0 && separator.every((cell) => /^:?-{2,}:?$/.test(cell))
}
