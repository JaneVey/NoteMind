import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/common'

/**
 * 全站唯一的 Markdown → HTML 出口。
 *
 * 这是设计文档要求的收口点：笔记正文、AI 回答、文档解析结果最终都经 v-html 渲染，
 * 而后两者是不可信输入。所有产出都过一遍 DOMPurify，即便将来某个渲染分支忘了转义，
 * 也不至于把脚本带进页面。
 *
 * 注意「转义在先」这条约定不能放松：下面的渲染器都是先 escapeHtml 再拼固定标签，
 * 所以正常情况下 DOMPurify 什么都不会改；它是纵深防御，不是唯一防线。
 */

/**
 * 允许的标签即「本模块可能产出的全部结构」。
 *
 * 用显式白名单而不是 DOMPurify 的默认值：默认值很宽，而这里该有什么是确定的。
 * 将来渲染器若要产出新标签，必须同时加到这里 —— 忘了加的表现是标签被剥掉，看得见。
 *
 * span 上的 contenteditable 是富文本编辑器的双链 chip 需要的，剥掉它 chip 就散架了。
 */
const ALLOWED_TAGS = [
  'h1', 'h2', 'h3', 'p', 'br', 'hr',
  'strong', 'em', 's', 'code', 'pre',
  'span', 'blockquote', 'ul', 'ol', 'li',
  'mark', 'u', 'a', 'img', 'sup',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'section',
]

const ALLOWED_ATTR = [
  'class', 'contenteditable', 'href', 'target', 'rel', 'data-target', 'data-checked', 'data-note-target', 'title',
  'src', 'alt', 'width', 'data-embed', 'data-tex', 'data-anchor', 'role', 'aria-checked',
  'id', 'data-footnote', 'data-footnote-id', 'data-block-id', 'data-tag',
]

/** 清洗一段 HTML。全站所有 v-html 的输入都应经过它 */
export function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR })
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * 双链 chip：显示末段标题，完整目标放在 data-target。
 * 编辑回写时若只读 textContent，会把 `[[文件夹/标题]]` 丢成 `[[标题]]`。
 *
 * <p>`[[笔记|别名]]` 显示别名；`#` 后面是标题或块 id，单独存一份，
 * 点击时先打开笔记再滚到锚点。
 */
function wikilinkHtml(target: string, alias?: string): string {
  const hashIndex = target.indexOf('#')
  const note = hashIndex >= 0 ? target.slice(0, hashIndex) : target
  const anchor = hashIndex >= 0 ? target.slice(hashIndex + 1) : ''
  const fallback = note.split('/').filter(Boolean).pop() || anchor || target
  const display = alias?.trim() || fallback
  const safeTarget = attrValue(target)
  return `<span class="wikilink-chip" data-target="${safeTarget}" data-note-target="${attrValue(note)}"`
    + ` data-anchor="${attrValue(anchor)}" title="${safeTarget}" contenteditable="false">${display}</span>`
}

export interface CommentSegment {
  text: string
  comment: boolean
  from: number
  to: number
}

/**
 * 切分注释。`%%…%%` 与 `<!-- … -->` 都算注释；没写收尾时一直延续到文末。
 *
 * <p>行内码与围栏里的 `%%` / `<!--` 不算注释：HTML 示例里 `<!-- -->` 很常见，
 * 被当成注释会整段变色。
 */
export function scanComments(value: string, startsOpen = false): CommentSegment[] {
  const segments: CommentSegment[] = []
  let comment = startsOpen
  let inCode = false
  let inFence = false
  let start = 0
  let index = 0

  const cut = (end: number, nextComment: boolean): void => {
    if (end > start) {
      segments.push({ text: value.slice(start, end), comment, from: start, to: end })
    }
    start = end
    comment = nextComment
  }

  // 第一行也可能是围栏
  if (/^ {0,3}```/.test(value)) inFence = true

  while (index < value.length) {
    const char = value[index]

    if (comment) {
      if (char === '%' && value[index + 1] === '%') {
        index += 2
        cut(index, false)
        continue
      }
      if (value.startsWith('-->', index)) {
        index += 3
        cut(index, false)
        continue
      }
      index += 1
      continue
    }

    if (char === '\n') {
      inCode = false
      index += 1
      if (/^ {0,3}```/.test(value.slice(index))) inFence = !inFence
      continue
    }

    if (char === '`') {
      if (!inFence) inCode = !inCode
      index += 1
      continue
    }

    if (!inCode && !inFence) {
      if (char === '%' && value[index + 1] === '%') {
        cut(index, true)
        index += 2
        continue
      }
      if (value.startsWith('<!--', index)) {
        cut(index, true)
        index += 4
        continue
      }
    }

    index += 1
  }

  if (value.length > start) {
    segments.push({ text: value.slice(start), comment, from: start, to: value.length })
  }
  return segments
}

/** 阅读模式：注释整段隐藏 */
export function stripComments(value: string): string {
  return scanComments(value)
    .filter((segment) => !segment.comment)
    .map((segment) => segment.text)
    .join('')
}

/** 实时预览：注释换成占位符，渲染完再还原成灰色文本 */
function maskComments(value: string, startsOpen: boolean): { masked: string; parts: string[] } {
  const parts: string[] = []
  let masked = ''
  let cursor = 0
  for (const segment of scanComments(value, startsOpen)) {
    if (!segment.comment) continue
    masked += value.slice(cursor, segment.from) + `\u0002${parts.length}\u0002`
    parts.push(segment.text)
    cursor = segment.to
  }
  masked += value.slice(cursor)
  return { masked, parts }
}

export interface FootnoteContext {
  /** 脚注 id → 显示序号，按正文第一次引用的先后排 */
  numbers: Map<string, number>
  /** 脚注 id → 定义内容 */
  defs: Map<string, string>
}

const FOOTNOTE_DEF_LINE = /^\[\^([^\]\s]+)\]:[ \t]*(.*)$/

/**
 * 统计脚注。
 *
 * <p>数字 id 直接用 id 当显示序号：源码里写 `[^2]` 就显示 2，读和写对得上。
 * 非数字 id 按首次引用的先后接在最大的数字序号后面；没被引用的定义再补在后面。
 */
export function collectFootnotes(value: string): FootnoteContext {
  // 代码块和注释里的 [^x] 不是脚注，先去掉再统计
  const plain = stripComments(value).replace(/```[\s\S]*?```/g, '')

  const defs = new Map<string, string>()
  for (const line of plain.split('\n')) {
    const match = line.match(FOOTNOTE_DEF_LINE)
    if (match && !defs.has(match[1])) defs.set(match[1], match[2])
  }

  const numbers = new Map<string, number>()
  let next = 1
  defs.forEach((_text, id) => {
    const numeric = Number.parseInt(id, 10)
    if (String(numeric) === id && numeric > 0) {
      numbers.set(id, numeric)
      next = Math.max(next, numeric + 1)
    }
  })

  const body = plain.replace(/^\[\^[^\]\s]+\]:.*$/gm, '')
  body.replace(/\[\^([^\]\s]+)\]/g, (_match, id: string) => {
    // 没有定义的引用保持原样，不能凭空编号
    if (defs.has(id) && !numbers.has(id)) numbers.set(id, next++)
    return ''
  })
  defs.forEach((_text, id) => {
    if (!numbers.has(id)) numbers.set(id, next++)
  })
  return { numbers, defs }
}

function footnoteRefHtml(id: string, footnotes: FootnoteContext): string | null {
  const number = footnotes.numbers.get(id)
  if (!number) return null
  const safeId = attrValue(id)
  return `<sup class="footnote-ref" data-footnote="${safeId}"><a href="${attrValue(`#fn-${id}`)}">${number}</a></sup>`
}

/** 行内标签画成 chip；点击后按标签去搜索面板过滤 */
function tagChipHtml(tag: string): string {
  return `<span class="tag-chip" data-tag="${attrValue(tag)}">#${tag}</span>`
}

/**
 * `#标签` 的边界：行首或空白/常见标点之后。
 *
 * <p>不能把 `"` 当边界：链接的 `href="#锚点"` 也长这样，会被误认成标签。
 * 也不能把 `;` 当边界：转义实体（`&amp;`）刚好以它结尾。
 */
const TAG_PATTERN = /(^|[\s（(【\[,，。！？、])#([\p{L}\p{N}_\-\/]+)/gu

function isExternalUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim())
}

type ImageResolver = (name: string) => string | null

/**
 * 名字 → 图片地址的解析器，由图片 store 在初始化时注册。
 *
 * <p>`![[文件名]]` 里的名字能不能解析出地址，取决于用户资产清单里有没有这张图，
 * 所以渲染层不自己拼 URL，而是问解析器要。返回 null 一律按「找不到」渲染。
 * 用注册回调而不是直接 import store，是为了避免工具层反向依赖状态层。
 *
 * <p>开发时本模块会被热更新重新执行，模块级变量随之清空，而 store 实例还活着，
 * 不会重新注册 —— 表现就是清单里有图、正文却全变成「找不到」。
 * 存进 `hot.data` 才能在热更新后沿用上一份注册。
 */
const hot = import.meta.hot
let imageResolver: ImageResolver | null = hot?.data?.imageResolver ?? null

export function setImageResolver(resolver: ImageResolver | null): void {
  imageResolver = resolver
  if (hot) hot.data.imageResolver = resolver
}

/** 解析图片地址；没有注册解析器或名字不在清单里都返回 null */
export function resolveImage(name: string): string | null {
  return imageResolver?.(name) ?? null
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|bmp)$/i

/**
 * `![[图片.png]]` / `![[图片.png|800]]` 渲染成图片，`|800` 是宽度。
 *
 * <p>不是图片后缀的目标（`![[某篇笔记]]`）当普通双链处理 —— 笔记嵌入不支持。
 * 图片加载失败时由渲染后的 DOM 监听把 `<img>` 换成「找不到」提示。
 */
function imageEmbedHtml(name: string, width?: string): string {
  const label = name.split('/').filter(Boolean).pop() ?? name
  const src = resolveImage(name)
  if (!src) {
    return `<span class="image-missing" data-embed="${attrValue(name)}">找不到“${label}”。</span>`
  }
  const size = width ? ` width="${Number(width)}"` : ''
  return `<img src="${attrValue(src)}" alt="${attrValue(label)}" data-embed="${attrValue(name)}"${size}>`
}

/**
 * `[文字](目标)` 的目标分三种：`#标题` 是本文档内的锚点，http/https 是外部网址，
 * 其余当成笔记名。
 *
 * <p>锚点链接带 `data-anchor`，点击时在当前文档里滚到同名标题；
 * 内部链接带 `data-note-target`，点击它去打开/新建对应笔记。
 */
function linkHtml(text: string, target: string): string {
  const safe = attrValue(target)
  if (isExternalUrl(target)) {
    return `<a href="${safe}" target="_blank" rel="noopener" class="external-link" contenteditable="false">${text}</a>`
  }
  if (target.startsWith('#')) {
    return `<a class="anchor-link" data-anchor="${attrValue(target.slice(1))}" contenteditable="false">${text}</a>`
  }
  return `<a class="note-link" data-note-target="${safe}" contenteditable="false">${text}</a>`
}

/** `<https://example.com>` 形式的自动链接 */
function autoLinkHtml(url: string): string {
  return `<a href="${attrValue(url)}" target="_blank" rel="noopener" class="external-link" contenteditable="false">${url}</a>`
}

/**
 * 属性值只需要防住双引号：其余字符在进入这里之前已经过 escapeHtml。
 *
 * <p>`#` 额外编码成实体：标签规则最后的兜底扫描靠 `#` 认标签，
 * 不编码的话 `title="笔记 #标签"` 这种属性值会被插入一个 `<span>`，把标签结构劈开。
 * 浏览器解析属性时会还原成 `#`，不影响取值。
 */
function attrValue(value: string): string {
  return value.replace(/"/g, '&quot;').replace(/#/g, '&#35;')
}

/**
 * 放行少数几个行内 HTML 标签。
 *
 * <p>Markdown 本身没有下划线和文字颜色，工具栏那三个按钮只能写 HTML。
 * 这里只把 escapeHtml 转义过的 `<u>`、`<mark>`、`<span class="pc-xxxxxx">` 还原回来，
 * 其余标签仍然保持转义；即使还原错了，DOMPurify 还会再兜一次。
 */
function withSafeInlineTags(html: string): string {
  return html
    .replace(/&lt;(\/?)u&gt;/gi, '<$1u>')
    .replace(/&lt;(\/?)mark&gt;/gi, '<$1mark>')
    // 表格格子里用 <br> 表示格内换行；不还原的话阅读模式会显示成字面 <br>
    .replace(/&lt;br\s*\/?&gt;/gi, '<br>')
    .replace(/&lt;span class="((?:pc|hc)-[0-9a-f]{6})"&gt;/gi, '<span class="$1">')
    .replace(/&lt;\/span&gt;/gi, '</span>')
}

const HIGHLIGHT_EMOJI_COLOR: Record<string, string> = {
  '🔴': 'red',
  '🟠': 'orange',
  '🟡': 'yellow',
  '🟢': 'green',
  '🔵': 'blue',
  '🟣': 'purple',
}

/** `==文字==` 默认高亮；`==🟡文字==` 按颜色圆点给出对应底色，渲染时圆点本身不显示 */
function highlightHtml(content: string): string {
  const emoji = content.match(/^(🔴|🟠|🟡|🟢|🔵|🟣)/u)?.[0]
  const color = emoji ? HIGHLIGHT_EMOJI_COLOR[emoji] : ''
  const text = emoji ? content.slice(emoji.length) : content
  return color ? `<mark class="hl-${color}">${text}</mark>` : `<mark>${text}</mark>`
}

/**
 * 行内标记的统一实现，输入是**已转义**的文本。
 *
 * <p>行内码先摘出来占位：反引号里的 `#`、`==`、`**` 都是普通字符，
 * 不摘的话 `#include` 会被当成标签。
 */
function renderInlineSource(html: string, footnotes?: FootnoteContext): string {
  const codes: string[] = []
  let out = html.replace(/`([^`\n]*)`/g, (_match, code: string) => {
    codes.push(`<code>${code}</code>`)
    return `\u0001${codes.length - 1}\u0001`
  })

  out = out
    .replace(/!\[\[([^\[\]|\n]+?)(?:\|(\d+))?\]\]/g, (_match, target: string, width?: string) => {
      const name = target.trim()
      return IMAGE_FILE.test(name) ? imageEmbedHtml(name, width) : wikilinkHtml(name)
    })
    .replace(/\[\[([^\[\]|\n]+?)(?:\|([^\[\]\n]*))?\]\]/g, (_match, target: string, alias?: string) => wikilinkHtml(target.trim(), alias))
    .replace(/\[\^([^\]\s]+)\]/g, (match, id: string) => (footnotes ? footnoteRefHtml(id, footnotes) : null) ?? match)
    // 图片要排在链接前面，否则 ![alt](url) 会先被链接规则吃掉，留下一个多余的感叹号
    .replace(/!\[(.*?)\]\((.*?)\)/g, (_match, alt: string, url: string) => `<img src="${attrValue(url)}" alt="${attrValue(alt)}">`)
    .replace(/\[(.*?)\]\((.*?)\)/g, (_match, text: string, url: string) => linkHtml(text, url))
    .replace(/&lt;((?:https?|mailto):[^\s<>]+)&gt;/g, (_match, url: string) => autoLinkHtml(url))
    .replace(/==(.*?)==/g, (_match, content: string) => highlightHtml(content))
    // 三星号先处理，否则会被 ** 截成半边
    .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/~~(.*?)~~/g, '<s>$1</s>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(TAG_PATTERN, (_match, prefix: string, tag: string) =>
      (/\p{L}/u.test(tag) ? prefix + tagChipHtml(tag) : `${prefix}#${tag}`))

  return out.replace(/\u0001(\d+)\u0001/g, (_match, index: string) => codes[Number(index)])
}

/** 行内标记（原文入口） */
function buildInline(value: string, footnotes?: FootnoteContext): string {
  return renderInlineSource(withSafeInlineTags(escapeHtml(value)), footnotes)
}

export function renderInlineMarkdown(value: string): string {
  return sanitizeHtml(buildInline(value))
}

/**
 * 待办复选框。
 *
 * <p>空 span 由 CSS 画成方框（勾中时填色并补一个白色对勾），不用字符也不用
 * `<input>`：字符在不同字体下大小不一，input 在可编辑区里是原子元素、会断选区。
 */
export function taskBoxHtml(checked: boolean): string {
  return `<span class="task-box" data-checked="${checked}" role="checkbox" aria-checked="${checked}" contenteditable="false"></span>`
}

/**
 * 连续的 `| a | b |` 行渲染成表格。
 *
 * <p>第二行必须是分隔行（`| --- | --- |`），否则当普通段落处理 ——
 * 不这么判的话，正文里随便打一行带竖线的字就会被当成表格。
 */
function renderTable(rows: string[], format: (cell: string) => string): string | null {
  if (rows.length < 2) return null
  // `\|` 是格子里转义过的竖线，不能当分隔符
  const split = (line: string): string[] =>
    line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'))
  const separator = split(rows[1])
  if (!separator.every((cell) => /^:?-{2,}:?$/.test(cell))) return null

  // 对齐只看分隔行：`:---:` 居中、`---:` 右对齐，`:---` 本来就是默认左对齐
  const alignClasses = separator.map((cell) => {
    if (cell.startsWith(':') && cell.endsWith(':')) return ' class="ta-center"'
    if (cell.endsWith(':')) return ' class="ta-right"'
    return ''
  })

  const header = split(rows[0])
    .map((cell, index) => `<th${alignClasses[index] ?? ''}>${format(cell) || '&nbsp;'}</th>`)
    .join('')
  const body = rows.slice(2)
    .map((row) => `<tr>${split(row)
      .map((cell, index) => `<td${alignClasses[index] ?? ''}>${format(cell) || '&nbsp;'}</td>`)
      .join('')}</tr>`)
    .join('')
  return `<table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table>`
}

/** 围栏里写的是文件后缀，高亮库要的是语言 id，这里做一次归一 */
const LANGUAGE_ALIASES: Record<string, string> = {
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  rs: 'rust',
  cs: 'csharp',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  htm: 'html',
  cxx: 'cpp',
  golang: 'go',
}

/** 展示给人看的语言名 */
const LANGUAGE_LABELS: Record<string, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  rust: 'Rust',
  csharp: 'C#',
  bash: 'Shell',
  yaml: 'YAML',
  markdown: 'Markdown',
  html: 'HTML',
  css: 'CSS',
  json: 'JSON',
  sql: 'SQL',
  java: 'Java',
  go: 'Go',
  cpp: 'C++',
  c: 'C',
  xml: 'XML',
  kotlin: 'Kotlin',
  php: 'PHP',
  ruby: 'Ruby',
  swift: 'Swift',
}

export function normalizeLanguage(raw: string | null | undefined): string {
  const key = (raw ?? '').trim().toLowerCase()
  return LANGUAGE_ALIASES[key] ?? key
}

/** 围栏后面写 `cpp`，显示成 `C++`；不认识的按大写原样显示 */
export function languageLabel(raw: string | null | undefined): string {
  const key = normalizeLanguage(raw)
  return LANGUAGE_LABELS[key] ?? (raw ?? '').trim().toUpperCase()
}

/** 用 highlight.js 给容器里的代码块上色。只改显示，不影响 textContent 的往返 */
export function highlightCode(root: HTMLElement | null): void {
  if (!root) return
  // 正在编辑的代码块显示的是原始围栏文本，不能被高亮重写
  root.querySelectorAll<HTMLElement>('pre:not([data-editing="true"]) code').forEach((block) => {
    // 语言优先取 pre 上的 data-language：编辑时 code 的 class 容易被打散
    const raw = block.parentElement?.dataset.language
      || block.className.match(/language-([\w+#-]+)/)?.[1]
    const language = normalizeLanguage(raw)
    if (!language || !hljs.getLanguage(language)) return
    block.innerHTML = hljs.highlight(block.textContent ?? '', { language }).value
    block.classList.add('hljs')
  })
}

/** 实时预览用：标题 / 待办 / 无序列表 / 有序列表 / 引用 / 表格 / 段落 */
export function renderRichHtml(value: string, footnotes?: FootnoteContext, startsInComment = false): string {
  const { masked, parts } = maskComments(value, startsInComment)
  let source = masked
  let blockId = ''
  const idMatch = source.match(/(?:^|\n)([^\n]*?)[ \t]\^([\w-]+)[ \t]*$/)
  if (idMatch) {
    blockId = idMatch[2]
    source = source.slice(0, idMatch.index) + idMatch[1]
  }

  const lines = source.split('\n')
  const blocks: string[] = []
  let index = 0
  let paragraph: string[] = []

  // 连续几行普通文本属于同一段，行间用 <br>；每行各成一个 <p> 会让行距大得离谱
  const flushParagraph = (): void => {
    if (!paragraph.length) return
    blocks.push(`<p>${paragraph.map((line) => buildInline(line, footnotes)).join('<br>')}</p>`)
    paragraph = []
  }

  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) {
      flushParagraph()
      index += 1
      continue
    }
    const fence = line.match(/^```(\w*)\s*$/)
    if (fence) {
      flushParagraph()
      const code: string[] = []
      index += 1
      while (index < lines.length && !/^```\s*$/.test(lines[index])) {
        code.push(lines[index])
        index += 1
      }
      index += 1
      const language = fence[1]
      const classAttr = language ? ` class="language-${escapeHtml(language)}"` : ''
      const dataAttr = language ? ` data-language="${escapeHtml(language)}"` : ''
      blocks.push(`<pre${dataAttr}><code${classAttr}>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }
    const heading = line.match(/^(#{1,3})\s+(.*)$/)
    if (heading) {
      flushParagraph()
      const level = heading[1].length
      blocks.push(`<h${level}>${buildInline(heading[2], footnotes)}</h${level}>`)
      index += 1
      continue
    }
    if (/^\|.*\|$/.test(line)) {
      flushParagraph()
      const rows: string[] = []
      while (index < lines.length && /^\|.*\|$/.test(lines[index].trim())) {
        rows.push(lines[index].trim())
        index += 1
      }
      const table = renderTable(rows, (cell) => buildInline(cell, footnotes))
      if (table) blocks.push(table)
      else rows.forEach((row) => blocks.push(`<p>${buildInline(row, footnotes)}</p>`))
      continue
    }
    if (/^(-\s*){3,}$/.test(line.trim()) || /^(\*\s*){3,}$/.test(line.trim())) {
      flushParagraph()
      blocks.push('<hr>')
      index += 1
      continue
    }
    if (line.startsWith('- ')) {
      flushParagraph()
      // 待办要排在普通无序列表前面：- [ ] 也满足 `- ` 的前缀
      if (/^- \[[ xX]\]/.test(line)) {
        const items: string[] = []
        while (index < lines.length && /^- \[[ xX]\]/.test(lines[index])) {
          const match = lines[index].match(/^- \[([ xX])\]\s?(.*)$/)
          if (!match) break
          items.push(`<li class="task">${taskBoxHtml(match[1].toLowerCase() === 'x')} ${buildInline(match[2], footnotes)}</li>`)
          index += 1
        }
        blocks.push(`<ul class="task-list">${items.join('')}</ul>`)
        continue
      }
      const items: string[] = []
      while (index < lines.length && lines[index].startsWith('- ')) {
        items.push(`<li>${buildInline(lines[index].slice(2), footnotes)}</li>`)
        index += 1
      }
      blocks.push(`<ul>${items.join('')}</ul>`)
      continue
    }
    if (/^\d+\.\s/.test(line)) {
      flushParagraph()
      const items: string[] = []
      while (index < lines.length && /^\d+\.\s/.test(lines[index])) {
        items.push(`<li>${buildInline(lines[index].replace(/^\d+\.\s/, ''), footnotes)}</li>`)
        index += 1
      }
      blocks.push(`<ol>${items.join('')}</ol>`)
      continue
    }
    if (line.startsWith('> ')) {
      flushParagraph()
      // 连续多行引用合成一个 blockquote，否则每行各有一段竖线、上下断开
      const parts: string[] = []
      while (index < lines.length && lines[index].startsWith('> ')) {
        parts.push(buildInline(lines[index].slice(2), footnotes))
        index += 1
      }
      blocks.push(`<blockquote>${parts.join('<br>')}</blockquote>`)
      continue
    }
    paragraph.push(line)
    index += 1
  }
  flushParagraph()

  if (blockId && blocks.length) {
    const last = blocks.length - 1
    blocks[last] = blocks[last].replace(/^<([a-z0-9]+)/, `<$1 data-block-id="${attrValue(blockId)}"`)
  }
  const html = blocks.join('').replace(/\u0002(\d+)\u0002/g, (_match, index: string) =>
    `<span class="md-comment">${escapeHtml(parts[Number(index)])}</span>`)
  return sanitizeHtml(html)
}

/** 阅读模式用：相对上面的版本更宽松，列表项直接产出裸 li */
export function renderMarkdown(value: string): string {
  if (!value) return ''

  // 按 ``` 切分：偶数段是正文，奇数段是代码块。代码块内不再做任何行内替换，
  // 否则代码里的 `*`、`_` 会被当成强调标记破坏掉。
  const segments = value.split('```')
  // 注释与脚注只在正文段里生效，代码块保持原样
  const cleaned = segments.map((segment, index) => (index % 2 === 1 ? segment : stripComments(segment)))
  const footnotes = collectFootnotes(cleaned.filter((_segment, index) => index % 2 === 0).join('\n'))

  const html = cleaned
    .map((segment, index) => {
      if (index % 2 === 1) return renderCodeBlock(segment)
      // 定义行已经收进脚注区，正文里删掉
      const body = segment.replace(/^\[\^[^\]\s]+\]:.*$/gm, '')
      // 正文段里再按 $$ 切：奇数段是块级公式，交给 KaTeX 后处理
      return body
        .split('$$')
        .map((part, partIndex) => (partIndex % 2 === 1 ? mathBlockHtml(part) : renderTextBlock(part, footnotes)))
        .join('')
    })
    .join('')
  return sanitizeHtml(html + footnoteSectionHtml(footnotes))
}

function footnoteSectionHtml(footnotes: FootnoteContext): string {
  if (!footnotes.defs.size) return ''
  const items = Array.from(footnotes.numbers.entries())
    .sort((left, right) => left[1] - right[1])
    .filter(([id]) => footnotes.defs.has(id))
    .map(([id]) => `<li id="fn-${attrValue(id)}">${buildInline(footnotes.defs.get(id) ?? '', footnotes)}</li>`)
  if (!items.length) return ''
  return `<section class="footnote-section"><hr><ol>${items.join('')}</ol></section>`
}

/** 块级公式只留一个占位节点，KaTeX 在 DOM 落地后再填；用 p 是因为 div 不在白名单里 */
function mathBlockHtml(tex: string): string {
  return `<p class="math-block" data-tex="${attrValue(escapeHtml(tex.trim()))}"></p>`
}

/** 代码块：首行是语言标识，其余是代码 */
function renderCodeBlock(segment: string): string {
  const lines = segment.split('\n')
  const language = lines[0].trim()
  const code = lines.slice(1).join('\n').replace(/^\n+/, '').replace(/\n+$/, '')
  const classAttr = language ? ` class="language-${escapeHtml(language)}"` : ''
  return `<pre><code${classAttr}>${escapeHtml(code)}</code></pre>`
}

function renderTextBlock(value: string, footnotes?: FootnoteContext): string {
  const format = (text: string): string => inline(text, footnotes)
  const lines = escapeHtml(value).trim().split('\n')
  if (lines.length === 1 && !lines[0]) return ''

  const html: string[] = []
  let paragraph: string[] = []
  let paragraphId = ''
  let bullets: string[] | null = null
  let numbers: string[] | null = null
  let tasks: { checked: boolean; text: string }[] | null = null
  let tableRows: string[] | null = null
  let quotes: string[] | null = null

  const flushParagraph = (): void => {
    if (paragraph.length) {
      const attr = paragraphId ? ` data-block-id="${attrValue(paragraphId)}"` : ''
      html.push(`<p${attr}>${paragraph.map(format).join('<br>')}</p>`)
      paragraph = []
    }
    paragraphId = ''
  }
  const flushBullets = (): void => {
    if (bullets) {
      html.push(`<ul>${bullets.map((item) => `<li>${format(item)}</li>`).join('')}</ul>`)
      bullets = null
    }
  }
  const flushNumbers = (): void => {
    if (numbers) {
      html.push(`<ol>${numbers.map((item) => `<li>${format(item)}</li>`).join('')}</ol>`)
      numbers = null
    }
  }
  const flushTasks = (): void => {
    if (tasks) {
      html.push(`<ul class="task-list">${tasks
        .map((task) => `<li class="task">${taskBoxHtml(task.checked)} ${format(task.text)}</li>`)
        .join('')}</ul>`)
      tasks = null
    }
  }
  const flushTable = (): void => {
    if (!tableRows) return
    const rows = tableRows
    tableRows = null
    const table = renderTable(rows, format)
    if (table) html.push(table)
    else rows.forEach((row) => html.push(`<p>${format(row)}</p>`))
  }
  const flushQuotes = (): void => {
    if (!quotes) return
    html.push(`<blockquote>${quotes.map(format).join('<br>')}</blockquote>`)
    quotes = null
  }

  for (const rawLine of lines) {
    let line = rawLine.trim()
    let lineBlockId = ''
    // 行尾的 ^id 是块锚点，不显示；挂到这一行产出的元素上
    const idTail = line.match(/^(.*?)[ \t]\^([\w-]+)$/)
    if (idTail) {
      line = idTail[1].trimEnd()
      lineBlockId = idTail[2]
    }
    if (line && /^\|.*\|$/.test(line)) {
      flushParagraph()
      flushBullets()
      flushNumbers()
      flushTasks()
      ;(tableRows ??= []).push(line)
      continue
    }
    flushTable()
    flushQuotes()

    if (!line) {
      flushParagraph()
      flushBullets()
      flushNumbers()
      flushTasks()
      continue
    }

    // 待办要排在普通无序列表前面：- [ ] 也满足 `[-*] ` 的前缀
    const task = line.match(/^[-*] \[([ xX])\] (.*)$/)
    if (task) {
      flushParagraph()
      flushBullets()
      flushNumbers()
      ;(tasks ??= []).push({ checked: task[1].toLowerCase() === 'x', text: task[2] })
      continue
    }

    const bullet = line.match(/^[-*] (.*)$/)
    if (bullet) {
      flushParagraph()
      flushNumbers()
      flushTasks()
      ;(bullets ??= []).push(bullet[1])
      continue
    }

    const numbered = line.match(/^\d+\. (.*)$/)
    if (numbered) {
      flushParagraph()
      flushBullets()
      flushTasks()
      ;(numbers ??= []).push(numbered[1])
      continue
    }

    const heading = line.match(/^(#{1,3}) (.*)$/)
    if (heading) {
      flushParagraph()
      flushBullets()
      flushNumbers()
      flushTasks()
      const level = heading[1].length
      const attr = lineBlockId ? ` data-block-id="${attrValue(lineBlockId)}"` : ''
      html.push(`<h${level}${attr}>${format(heading[2])}</h${level}>`)
      continue
    }

    // 文本已先 escapeHtml，所以 `>` 在这里是 `&gt;`
    if (line.startsWith('&gt; ')) {
      flushParagraph()
      flushBullets()
      flushNumbers()
      flushTasks()
      ;(quotes ??= []).push(line.slice(5))
      continue
    }

    if (/^(-\s*){3,}$/.test(line) || /^(\*\s*){3,}$/.test(line)) {
      flushParagraph()
      flushBullets()
      flushNumbers()
      flushTasks()
      html.push('<hr>')
      continue
    }

    flushBullets()
    flushNumbers()
    flushTasks()
    paragraph.push(line)
    if (lineBlockId) paragraphId = lineBlockId
  }

  flushParagraph()
  flushBullets()
  flushNumbers()
  flushTasks()
  flushTable()
  flushQuotes()
  return html.join('')
}

/** 行内标记。文本已经过 escapeHtml */
function inline(text: string, footnotes?: FootnoteContext): string {
  return renderInlineSource(withSafeInlineTags(text), footnotes)
}
