import katex from 'katex'

/**
 * 渲染产物里的两类后处理：颜色类展开成内联样式、公式交给 KaTeX。
 *
 * <p>都是在 DOMPurify 清洗之后做的。字符串里只留 `pc-xxxxxx` 这样的类名，
 * 十六进制由这里校验后写进 `style`，避免把 `style` 属性本身开放给正文。
 */

const INLINE_MATH = /\$([^$\n]+)\$/g
const PALETTE_CLASS = /(?:^|\s)(pc|hc)-([0-9a-f]{6})(?=\s|$)/i

/** 把 `pc-`/`hc-` 调色板类名展开成实际颜色 */
export function applyPaletteClasses(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('span[class]').forEach((element) => {
    const match = PALETTE_CLASS.exec(element.className)
    if (!match) return
    const color = `#${match[2]}`
    if (match[1].toLowerCase() === 'pc') element.style.color = color
    else element.style.backgroundColor = color
  })
}

export function renderMathBlock(tex: string): string {
  return katex.renderToString(tex, { throwOnError: false, displayMode: true })
}

/**
 * 扫描文本节点，把 `$...$` 换成 KaTeX 输出。
 *
 * <p>不动代码块和已有公式：反引号里写 `$` 是常见情形，替换掉就改错了。
 */
export function renderMathIn(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-tex]').forEach((element) => {
    element.innerHTML = katex.renderToString(element.dataset.tex ?? '', {
      throwOnError: false,
      displayMode: true,
    })
  })

  const targets: Text[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node) {
    const text = node.textContent ?? ''
    const parent = node.parentElement
    if (text.includes('$') && parent && !parent.closest('code, pre, .katex')) {
      targets.push(node as Text)
    }
    node = walker.nextNode()
  }
  targets.forEach(replaceMath)
}

function replaceMath(node: Text): void {
  const value = node.textContent ?? ''
  const fragment = document.createDocumentFragment()
  let cursor = 0
  INLINE_MATH.lastIndex = 0
  let match = INLINE_MATH.exec(value)
  if (!match) return

  while (match) {
    if (match.index > cursor) {
      fragment.appendChild(document.createTextNode(value.slice(cursor, match.index)))
    }
    const tex = match[1].trim()
    if (tex) {
      const span = document.createElement('span')
      span.className = 'math-inline'
      span.innerHTML = katex.renderToString(tex, { throwOnError: false, displayMode: false })
      fragment.appendChild(span)
    } else {
      fragment.appendChild(document.createTextNode(match[0]))
    }
    cursor = match.index + match[0].length
    match = INLINE_MATH.exec(value)
  }

  if (cursor < value.length) {
    fragment.appendChild(document.createTextNode(value.slice(cursor)))
  }
  node.parentNode?.replaceChild(fragment, node)
}
