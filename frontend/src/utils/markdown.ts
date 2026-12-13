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
  'mark', 'u', 'a', 'img',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
]

const ALLOWED_ATTR = [
  'class', 'contenteditable', 'href', 'target', 'rel', 'data-target', 'data-checked', 'data-note-target', 'title',
  'src', 'alt', 'width', 'data-embed', 'data-tex', 'data-anchor', 'role', 'aria-checked',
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
 */
function wikilinkHtml(target: string): string {
  const display = target.split('/').filter(Boolean).pop() ?? target
  const safeTarget = target.replace(/"/g, '&quot;')
  return `<span class="wikilink-chip" data-target="${safeTarget}" title="${safeTarget}" contenteditable="false">${display}</span>`
}

function isExternalUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim())
}

/**
 * 名字 → 图片地址的解析器，由图片 store 在初始化时注册。
 *
 * <p>`![[文件名]]` 里的名字能不能解析出地址，取决于用户资产清单里有没有这张图，
 * 所以渲染层不自己拼 URL，而是问解析器要。返回 null 一律按「找不到」渲染。
 * 用注册回调而不是直接 import store，是为了避免工具层反向依赖状态层。
 */
let imageResolver: ((name: string) => string | null) | null = null

export function setImageResolver(resolver: ((name: string) => string | null) | null): void {
  imageResolver = resolver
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

/** 属性值只需要防住双引号：其余字符在进入这里之前已经过 escapeHtml */
function attrValue(value: string): string {
  return value.replace(/"/g, '&quot;')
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
    .replace(/&lt;span class="((?:pc|hc)-[0-9a-f]{6})"&gt;/gi, '<span class="$1">')
    .replace(/&lt;\/span&gt;/gi, '</span>')
}

/** 行内标记：双链、高亮、图片、链接、粗体、删除线、行内码、斜体 */
function buildInline(value: string): string {
  return withSafeInlineTags(escapeHtml(value))
    .replace(/!\[\[([^\[\]|\n]+?)(?:\|(\d+))?\]\]/g, (_match, target: string, width?: string) => {
      const name = target.trim()
      return IMAGE_FILE.test(name) ? imageEmbedHtml(name, width) : wikilinkHtml(name)
    })
    .replace(/\[\[(.*?)\]\]/g, (_match, target: string) => wikilinkHtml(target))
    // 图片要排在链接前面，否则 ![alt](url) 会先被链接规则吃掉，留下一个多余的感叹号
    .replace(/!\[(.*?)\]\((.*?)\)/g, (_match, alt: string, url: string) => `<img src="${attrValue(url)}" alt="${attrValue(alt)}">`)
    .replace(/\[(.*?)\]\((.*?)\)/g, (_match, text: string, url: string) => linkHtml(text, url))
    .replace(/&lt;((?:https?|mailto):[^\s<>]+)&gt;/g, (_match, url: string) => autoLinkHtml(url))
    .replace(/==(.*?)==/g, '<mark>$1</mark>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/~~(.*?)~~/g, '<s>$1</s>')
    .replace(/`(.*?)`/g, '<code>$1</code>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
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
  const split = (line: string): string[] =>
    line.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim())
  if (!split(rows[1]).every((cell) => /^:?-{2,}:?$/.test(cell))) return null

  const header = split(rows[0]).map((cell) => `<th>${format(cell) || '&nbsp;'}</th>`).join('')
  const body = rows.slice(2)
    .map((row) => `<tr>${split(row).map((cell) => `<td>${format(cell) || '&nbsp;'}</td>`).join('')}</tr>`)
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

/** 富文本编辑器用：标题 / 待办 / 无序列表 / 有序列表 / 引用 / 表格 / 段落 */
export function renderRichHtml(value: string): string {
  const lines = value.split('\n')
  const blocks: string[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) {
      index += 1
      continue
    }
    const fence = line.match(/^```(\w*)\s*$/)
    if (fence) {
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
      const level = heading[1].length
      blocks.push(`<h${level}>${buildInline(heading[2])}</h${level}>`)
      index += 1
      continue
    }
    if (/^\|.*\|$/.test(line)) {
      const rows: string[] = []
      while (index < lines.length && /^\|.*\|$/.test(lines[index].trim())) {
        rows.push(lines[index].trim())
        index += 1
      }
      const table = renderTable(rows, buildInline)
      if (table) blocks.push(table)
      else rows.forEach((row) => blocks.push(`<p>${buildInline(row)}</p>`))
      continue
    }
    if (/^(-\s*){3,}$/.test(line.trim()) || /^(\*\s*){3,}$/.test(line.trim())) {
      blocks.push('<hr>')
      index += 1
      continue
    }
    if (line.startsWith('- ')) {
      // 待办要排在普通无序列表前面：- [ ] 也满足 `- ` 的前缀
      if (/^- \[[ xX]\]/.test(line)) {
        const items: string[] = []
        while (index < lines.length && /^- \[[ xX]\]/.test(lines[index])) {
          const match = lines[index].match(/^- \[([ xX])\]\s?(.*)$/)
          if (!match) break
          items.push(`<li class="task">${taskBoxHtml(match[1].toLowerCase() === 'x')} ${buildInline(match[2])}</li>`)
          index += 1
        }
        blocks.push(`<ul class="task-list">${items.join('')}</ul>`)
        continue
      }
      const items: string[] = []
      while (index < lines.length && lines[index].startsWith('- ')) {
        items.push(`<li>${buildInline(lines[index].slice(2))}</li>`)
        index += 1
      }
      blocks.push(`<ul>${items.join('')}</ul>`)
      continue
    }
    if (/^\d+\.\s/.test(line)) {
      const items: string[] = []
      while (index < lines.length && /^\d+\.\s/.test(lines[index])) {
        items.push(`<li>${buildInline(lines[index].replace(/^\d+\.\s/, ''))}</li>`)
        index += 1
      }
      blocks.push(`<ol>${items.join('')}</ol>`)
      continue
    }
    if (line.startsWith('> ')) {
      // 连续多行引用合成一个 blockquote，否则每行各有一段竖线、上下断开
      const parts: string[] = []
      while (index < lines.length && lines[index].startsWith('> ')) {
        parts.push(buildInline(lines[index].slice(2)))
        index += 1
      }
      blocks.push(`<blockquote>${parts.join('<br>')}</blockquote>`)
      continue
    }
    blocks.push(`<p>${buildInline(line)}</p>`)
    index += 1
  }
  return sanitizeHtml(blocks.join(''))
}

/** 阅读模式用：相对上面的版本更宽松，列表项直接产出裸 li */
export function renderMarkdown(value: string): string {
  if (!value) return ''

  // 按 ``` 切分：偶数段是正文，奇数段是代码块。代码块内不再做任何行内替换，
  // 否则代码里的 `*`、`_` 会被当成强调标记破坏掉。
  const segments = value.split('```')
  const html = segments
    .map((segment, index) => {
      if (index % 2 === 1) return renderCodeBlock(segment)
      // 正文段里再按 $$ 切：奇数段是块级公式，交给 KaTeX 后处理
      return segment
        .split('$$')
        .map((part, partIndex) => (partIndex % 2 === 1 ? mathBlockHtml(part) : renderTextBlock(part)))
        .join('')
    })
    .join('')
  return sanitizeHtml(html)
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

function renderTextBlock(value: string): string {
  const lines = escapeHtml(value).trim().split('\n')
  if (lines.length === 1 && !lines[0]) return ''

  const html: string[] = []
  let paragraph: string[] = []
  let bullets: string[] | null = null
  let numbers: string[] | null = null
  let tasks: { checked: boolean; text: string }[] | null = null
  let tableRows: string[] | null = null
  let quotes: string[] | null = null

  const flushParagraph = (): void => {
    if (paragraph.length) {
      html.push(`<p>${paragraph.map(inline).join('<br>')}</p>`)
      paragraph = []
    }
  }
  const flushBullets = (): void => {
    if (bullets) {
      html.push(`<ul>${bullets.map((item) => `<li>${inline(item)}</li>`).join('')}</ul>`)
      bullets = null
    }
  }
  const flushNumbers = (): void => {
    if (numbers) {
      html.push(`<ol>${numbers.map((item) => `<li>${inline(item)}</li>`).join('')}</ol>`)
      numbers = null
    }
  }
  const flushTasks = (): void => {
    if (tasks) {
      html.push(`<ul class="task-list">${tasks
        .map((task) => `<li class="task">${taskBoxHtml(task.checked)} ${inline(task.text)}</li>`)
        .join('')}</ul>`)
      tasks = null
    }
  }
  const flushTable = (): void => {
    if (!tableRows) return
    const rows = tableRows
    tableRows = null
    const table = renderTable(rows, inline)
    if (table) html.push(table)
    else rows.forEach((row) => html.push(`<p>${inline(row)}</p>`))
  }
  const flushQuotes = (): void => {
    if (!quotes) return
    html.push(`<blockquote>${quotes.map(inline).join('<br>')}</blockquote>`)
    quotes = null
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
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
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`)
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
function inline(text: string): string {
  return withSafeInlineTags(text)
    .replace(/!\[\[([^\[\]|\n]+?)(?:\|(\d+))?\]\]/g, (_match, target: string, width?: string) => {
      const name = target.trim()
      return IMAGE_FILE.test(name) ? imageEmbedHtml(name, width) : wikilinkHtml(name)
    })
    .replace(/\[\[(.*?)\]\]/g, (_match, target: string) => wikilinkHtml(target))
    .replace(/!\[(.*?)\]\((.*?)\)/g, (_match, alt: string, url: string) => `<img src="${attrValue(url)}" alt="${attrValue(alt)}">`)
    .replace(/\[(.*?)\]\((.*?)\)/g, (_match, text2: string, url: string) => linkHtml(text2, url))
    .replace(/&lt;((?:https?|mailto):[^\s<>]+)&gt;/g, (_match, url: string) => autoLinkHtml(url))
    .replace(/==(.*?)==/g, '<mark>$1</mark>')
    .replace(/`(.*?)`/g, '<code>$1</code>')
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
}
