import { EditorState, StateEffect, StateField, type Range } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { parseBlocks, type MdBlock } from '@/utils/markdownBlocks'
import { highlightCode, languageLabel, renderRichHtml } from '@/utils/markdown'
import { applyPaletteClasses, renderMathBlock, renderMathIn } from '@/utils/richDom'

/**
 * 实时预览：光标覆盖的块露 Markdown 原文，其余块整块替换成渲染结果。
 *
 * <p>按块而不是按行，是因为标题、列表、表格、代码块的高度都由整块决定；
 * 块级替换装饰必须落在行首/行尾，所以块解析那边已经对齐好了偏移量。
 *
 * <p>用 StateField 而不是 ViewPlugin：块级替换会改变行布局，CodeMirror 只接受
 * 来自状态字段的块装饰。
 */

/** 去掉首行围栏和结尾围栏，留下代码正文 */
function fenceBody(source: string): string {
  const lines = source.split('\n')
  lines.shift()
  if (lines.length && /^\s{0,3}```/.test(lines[lines.length - 1])) lines.pop()
  return lines.join('\n')
}

const COPY_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>'
const COPIED_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>'

/**
 * 复制到剪贴板。
 *
 * <p>走隐藏 textarea + execCommand：同步执行，不触发浏览器的剪贴板授权框。
 * `navigator.clipboard.writeText` 虽然更现代，但首次使用会弹权限询问，
 * 在一个「点一下就复制」的小按钮上多一次打扰不划算。
 * 返回 false 时说明复制失败，调用方不要切换成已复制状态。
 */
function copyToClipboard(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '-1000px'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  document.body.removeChild(area)
  return copied
}

/** 图片加载失败时替换成的提示块，样式与 Obsidian 的缺失占位一致 */
function missingImage(name: string): HTMLElement {
  const box = document.createElement('span')
  box.className = 'image-missing'
  const label = name.split('/').filter(Boolean).pop() ?? name
  box.textContent = `找不到“${label}”。`
  return box
}

class BlockWidget extends WidgetType {
  constructor(
    private readonly block: MdBlock,
    private readonly source: string,
  ) {
    super()
  }

  eq(other: BlockWidget): boolean {
    return other.source === this.source && other.block.kind === this.block.kind
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-md-block'
    wrap.dataset.kind = this.block.kind
    this.paint(wrap, view)

    // 点渲染出来的块 = 进入这块的源码编辑；先落到块首，再按点击位置校正光标
    wrap.addEventListener('mousedown', (event) => {
      const target = event.target as HTMLElement | null

      // 待办勾选框自己处理点击，不能被当成「点块进编辑」
      if (target?.closest('.task-box')) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      // 复制按钮同理
      if (target?.closest('.cm-fence-copy')) return

      const anchor = target?.closest<HTMLElement>('.anchor-link')
      if (anchor) {
        event.preventDefault()
        this.scrollToAnchor(view, anchor.dataset.anchor ?? '')
        return
      }

      const link = target?.closest<HTMLElement>('.note-link, .wikilink-chip, .external-link')
      if (link) {
        // 文档在 contenteditable 里，浏览器的默认跳转不会发生，得自己开
        event.preventDefault()
        if (link.classList.contains('external-link')) {
          const url = link.getAttribute('href') ?? ''
          if (url) window.open(url, '_blank', 'noopener,noreferrer')
          return
        }
        const noteTarget = link.dataset.noteTarget ?? link.dataset.target ?? ''
        if (noteTarget) {
          view.dom.dispatchEvent(new CustomEvent('nm:open-link', { detail: noteTarget, bubbles: true }))
        }
        return
      }

      event.preventDefault()
      const { clientX, clientY } = event
      view.focus()
      view.dispatch({ selection: { anchor: this.block.from } })
      requestAnimationFrame(() => {
        const pos = view.posAtCoords({ x: clientX, y: clientY })
        if (pos !== null && pos >= this.block.from && pos <= this.block.to) {
          view.dispatch({ selection: { anchor: pos } })
        }
      })
    })
    return wrap
  }

  ignoreEvent(): boolean {
    return true
  }

  /** 翻转块内第 index 个待办的状态，直接改 Markdown 源码里的 `[ ]` / `[x]` */
  private toggleTask(view: EditorView, index: number): void {
    const lines = this.source.split('\n')
    let seen = 0
    let offset = this.block.from
    for (const line of lines) {
      const match = line.match(/^(\s*[-*+]\s+)\[([ xX])\]/)
      if (match) {
        if (seen === index) {
          const at = offset + match[1].length + 1
          const next = match[2].toLowerCase() === 'x' ? ' ' : 'x'
          view.dispatch({ changes: { from: at, to: at + 1, insert: next } })
          return
        }
        seen += 1
      }
      offset += line.length + 1
    }
  }

  /** 锚点链接：在当前文档里找同名标题，把光标挪过去并滚到可见处 */
  private scrollToAnchor(view: EditorView, anchor: string): void {
    const text = anchor.trim()
    if (!text) return
    const doc = view.state.doc
    for (let number = 1; number <= doc.lines; number += 1) {
      const line = doc.line(number)
      const match = line.text.match(/^\s{0,3}#{1,6}\s+(.*)$/)
      if (!match || match[1].trim() !== text) continue
      const pos = line.from + (line.text.length - match[1].length)
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 60 }),
      })
      view.focus()
      return
    }
  }

  private paint(wrap: HTMLElement, view: EditorView): void {
    if (this.block.kind === 'fence') {
      const body = fenceBody(this.source)

      const shell = document.createElement('div')
      shell.className = 'cm-md-fence-shell'

      const bar = document.createElement('div')
      bar.className = 'cm-fence-bar'

      const label = languageLabel(this.block.language)
      if (label) {
        const lang = document.createElement('span')
        lang.className = 'cm-fence-lang'
        lang.textContent = label
        bar.appendChild(lang)
      }

      const copy = document.createElement('button')
      copy.type = 'button'
      copy.className = 'cm-fence-copy'
      copy.title = '复制代码'
      copy.innerHTML = COPY_ICON
      copy.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        if (!copyToClipboard(body)) return
        copy.innerHTML = COPIED_ICON
        copy.classList.add('cm-fence-copy-done')
        window.setTimeout(() => {
          copy.innerHTML = COPY_ICON
          copy.classList.remove('cm-fence-copy-done')
        }, 1200)
      })
      bar.appendChild(copy)

      const pre = document.createElement('pre')
      pre.className = 'cm-md-fence'
      if (this.block.language) pre.dataset.language = this.block.language
      const code = document.createElement('code')
      code.textContent = body
      pre.appendChild(code)
      highlightCode(pre)

      shell.appendChild(bar)
      shell.appendChild(pre)
      wrap.appendChild(shell)
      return
    }

    if (this.block.kind === 'math') {
      const div = document.createElement('div')
      div.className = 'cm-md-math'
      div.innerHTML = renderMathBlock(this.block.tex ?? '')
      wrap.appendChild(div)
      return
    }

    wrap.innerHTML = renderRichHtml(this.source)
    applyPaletteClasses(wrap)
    renderMathIn(wrap)

    // error 不冒泡，只能在捕获阶段接：`![[名字]]` 找不到时换成提示块
    wrap.addEventListener('error', (event) => {
      const target = event.target
      if (!(target instanceof HTMLImageElement)) return
      const name = target.dataset.embed
      if (name) target.replaceWith(missingImage(name))
    }, true)

    wrap.querySelectorAll<HTMLElement>('.task-box').forEach((box, index) => {
      box.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        this.toggleTask(view, index)
      })
    })
  }
}

function buildDecorations(state: EditorState): DecorationSet {
  const text = state.doc.toString()
  const blocks = parseBlocks(text)
  const ranges = state.selection.ranges
  const decorations: Range<Decoration>[] = []

  for (const block of blocks) {
    // 任一选区碰到这块就保持源码，否则整块替换
    const active = ranges.some((range) => range.from <= block.to && range.to >= block.from)
    if (active) continue
    const source = text.slice(block.from, block.to)
    decorations.push(
      Decoration.replace({ block: true, widget: new BlockWidget(block, source) })
        .range(block.from, block.to),
    )
  }

  return Decoration.set(decorations, true)
}

/** 强制重建一次装饰：图片目录前缀是异步拿到的，到货后要让 `![[图片]]` 重新渲染 */
export const refreshPreview = StateEffect.define<null>()

export const livePreview = StateField.define<DecorationSet>({
  create: (state) => buildDecorations(state),
  update: (value, tr) => (
    tr.docChanged
    || tr.selection
    || tr.effects.some((effect) => effect.is(refreshPreview))
      ? buildDecorations(tr.state)
      : value
  ),
  provide: (field) => EditorView.decorations.from(field),
})

/**
 * 编辑围栏代码块时，把它的每一行包成一块代码区。
 *
 * <p>实时预览只把「当前块」留在源码态，而源码态本来没有任何样式，
 * 三行纯文本看起来完全不像代码块。这里按行加背景与等宽字体，
 * 首末行补圆角，视觉上等同于在编辑一个代码框。
 */
function buildFenceLines(view: EditorView): DecorationSet {
  const blocks = parseBlocks(view.state.doc.toString())
  const decorations: Range<Decoration>[] = []

  for (const block of blocks) {
    if (block.kind !== 'fence') continue
    const first = view.state.doc.lineAt(block.from).number
    const last = view.state.doc.lineAt(block.to).number
    for (let number = first; number <= last; number += 1) {
      const line = view.state.doc.line(number)
      const classes = ['cm-fence-line']
      if (number === first) classes.push('cm-fence-line-start')
      if (number === last) classes.push('cm-fence-line-end')
      decorations.push(Decoration.line({ class: classes.join(' ') }).range(line.from))
    }
  }

  return Decoration.set(decorations, true)
}

export const fenceLineDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = buildFenceLines(view)
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildFenceLines(update.view)
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
)
