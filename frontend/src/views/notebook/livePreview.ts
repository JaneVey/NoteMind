import { EditorState, StateEffect, StateField, type Range } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { parseBlocks, isValidTable, type MdBlock } from '@/utils/markdownBlocks'
import {
  collectFootnotes,
  highlightCode,
  languageLabel,
  renderInlineMarkdown,
  renderRichHtml,
  scanComments,
  type FootnoteContext,
} from '@/utils/markdown'
import { applyPaletteClasses, renderMathBlock, renderMathIn } from '@/utils/richDom'
import { decorateImages } from './imageWidgets'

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

/** 把用户写的锚点文本安全地拼进正则 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 短暂高亮一个脚注定义；重复点击时重启动画 */
function flashFootnote(element: HTMLElement): void {
  element.classList.remove('cm-footnote-flash')
  void element.offsetWidth
  element.classList.add('cm-footnote-flash')
  window.setTimeout(() => element.classList.remove('cm-footnote-flash'), 1600)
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

/** 方向键在表格里对应的行列位移 */
const ARROW_STEPS: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
}

/** 行内成对标记：换行点要避开它们，否则会把标记劈成两半、渲染成半截文本 */
const INLINE_PAIRS: [string, string][] = [
  ['[[', ']]'],
  ['**', '**'],
  ['~~', '~~'],
  ['==', '=='],
  ['`', '`'],
]

/** 把一行 `| a | b |` 拆成单元格文本；`\|` 是转义的竖线，不参与拆分 */
function splitCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'))
}

/**
 * 表格的渲染态：格子是可编辑的输入框，离开整张表时一次性写回源码。
 *
 * <p>用 `<input>` 而不是 contenteditable：输入框的 value 不在 DOM 文本里，
 * CodeMirror 的 DOM 观察器不会把它当成正文变化。
 *
 * <p>加行加列、删除都直接改 DOM，只有离开表格时才写回一次文档 ——
 * 每改一处就 dispatch 会触发整块重建，焦点和光标都会丢。
 */
function createTableDom(block: MdBlock, source: string, view: EditorView): HTMLElement {
  const shell = document.createElement('div')
  shell.className = 'cm-table-shell'

  // 横向滚动交给外层容器：这样"加一行"的窄带能待在表格和滚动条之间
  const scroller = document.createElement('div')
  scroller.className = 'cm-table-body'
  shell.appendChild(scroller)

  const table = document.createElement('table')
  table.className = 'cm-md-table'
  // 固定布局不看单元格的 min-width，列宽只能靠 colgroup 显式声明
  const colgroup = document.createElement('colgroup')
  const thead = document.createElement('thead')
  const tbody = document.createElement('tbody')
  table.append(colgroup, thead, tbody)
  scroller.appendChild(table)

  const tableLines = source.split('\n').filter((line) => /^\|.*\|$/.test(line.trim()))
  const separatorCells = splitCells(tableLines[1] ?? '')

  /** 拖完框选后紧跟的那次 click 不该把格子带进编辑态 */
  let suppressClick = false

  /**
   * 单元格平时显示渲染结果（粗体、行内码、双链都能看见），点一下才露出输入框。
   *
   * <p>格子内换行用 `<textarea>` + `Shift+Enter`；Markdown 表格里不能有真实换行，
   * 写回时换成 `<br>`，读回来时再还原成换行。
   */
  /** 分隔行的对齐标记：`:---:` 居中、`---:` 右对齐，剩下的都是默认左对齐 */
  const alignOf = (index: number): string => {
    const cell = separatorCells[index] ?? ''
    if (cell.startsWith(':') && cell.endsWith(':')) return 'center'
    if (cell.endsWith(':')) return 'right'
    return ''
  }

  const makeCell = (text: string, header: boolean, colIndex: number): HTMLTableCellElement => {
    const cell = document.createElement(header ? 'th' : 'td')
    const align = alignOf(colIndex)
    if (align) cell.style.textAlign = align
    const view = document.createElement('span')
    view.className = 'cm-table-cell-view'
    const input = document.createElement('textarea')
    input.className = 'cm-table-input'
    input.rows = 1
    input.spellcheck = false
    input.value = text.replace(/<br\s*\/?>/gi, '\n')
    cell.append(view, input)

    const paint = (): void => {
      const lines = input.value.split('\n')
      const html = lines.map((line) => renderInlineMarkdown(line)).join('<br>')
      // 末尾是空行时要补一个零宽字符：浏览器会把收尾的 <br> 折叠掉，
      // 结果渲染层不长高、输入框里那行光标就被裁掉了
      view.innerHTML = lines[lines.length - 1] === '' ? `${html}&#8203;` : html
    }
    paint()

    input.addEventListener('focus', () => cell.classList.add('cm-cell-editing'))
    input.addEventListener('blur', () => {
      cell.classList.remove('cm-cell-editing')
      paint()
    })
    // 换行要即时反映到视图上，否则格子不会跟着长高
    input.addEventListener('input', paint)
    cell.addEventListener('click', () => {
      if (suppressClick) return
      if (document.activeElement === input) return
      cell.classList.add('cm-cell-editing')
      void input.offsetWidth // 先让 display 生效，再 focus
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    })
    return cell
  }

  const makeRow = (cells: string[], header: boolean): HTMLTableRowElement => {
    const tr = document.createElement('tr')
    cells.forEach((text, index) => tr.appendChild(makeCell(text, header, index)))
    return tr
  }

  thead.appendChild(makeRow(splitCells(tableLines[0] ?? ''), true))
  tableLines.slice(2).forEach((line) => {
    tbody.appendChild(makeRow(splitCells(line), false))
  })

  const rowsOf = (): HTMLTableRowElement[] =>
    Array.from(table.rows).filter((tr) => !tr.closest('tfoot'))
  const columnCount = (): number => table.rows[0]?.children.length ?? 0

  /** 由后面的窄带逻辑赋值，结构变化后重新量一次窄带位置 */
  let syncStrips: () => void = () => {}

  /** 结构变化后重排行列号，Tab 与焦点定位都靠它 */
  const reindex = (): void => {
    rowsOf().forEach((tr, rowIndex) => {
      Array.from(tr.children).forEach((child, colIndex) => {
        const cell = child as HTMLElement
        cell.dataset.row = String(rowIndex)
        cell.dataset.col = String(colIndex)
        const input = cell.querySelector<HTMLTextAreaElement>('.cm-table-input')
        if (input) {
          input.dataset.row = String(rowIndex)
          input.dataset.col = String(colIndex)
        }
      })
    })
    // 每列最少 120px：列多了整张表超出可视区，由外层容器横向滚动
    const count = columnCount()
    while (colgroup.children.length > count) colgroup.lastElementChild?.remove()
    while (colgroup.children.length < count) {
      const col = document.createElement('col')
      col.style.width = '120px'
      colgroup.appendChild(col)
    }
    syncStrips()
  }
  reindex()

  const focusInput = (input: HTMLTextAreaElement | null): void => {
    if (!input) return
    // 输入框平时是隐藏的，先切到编辑态再聚焦，否则 focus() 不生效
    input.closest('th, td')?.classList.add('cm-cell-editing')
    void input.offsetWidth
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
  }

  const inputAt = (row: number, col: number): HTMLTextAreaElement | null =>
    table.querySelector<HTMLTextAreaElement>(`.cm-table-input[data-row="${row}"][data-col="${col}"]`)

  /** 在第 rowIndex 行之后插一行空行（表头行之后就插在正文最前面） */
  const addRowAfter = (rowIndex: number): void => {
    const tr = makeRow(new Array(columnCount()).fill(''), false)
    if (rowIndex === 0) {
      tbody.insertBefore(tr, tbody.firstChild)
    } else {
      const current = table.rows[rowIndex]
      if (current) current.after(tr)
      else tbody.appendChild(tr)
    }
    reindex()
  }

  const addColumn = (): void => {
    rowsOf().forEach((tr, rowIndex) => {
      tr.appendChild(makeCell('', rowIndex === 0, tr.children.length))
    })
    separatorCells.push('---')
    reindex()
  }

  const commit = (): void => {
    // 文档已经变了说明这块已经被重建过，交给新的那次渲染处理
    if (view.state.doc.sliceString(block.from, block.to) !== source) return
    const rows = rowsOf().map((tr) =>
      Array.from(tr.querySelectorAll<HTMLTextAreaElement>('.cm-table-input'))
        // 只去掉首尾的空格/制表符：换行是格子里的真实内容，要跟着一起写回，
        // 否则失焦后高度会突然缩回去
        .map((input) => input.value
          .replace(/^[ \t]+|[ \t]+$/g, '')
          .replace(/\n/g, '<br>')
          .replace(/\|/g, '\\|')),
    )
    const width = rows[0]?.length ?? 0
    if (!width) return
    const separator = Array.from({ length: width }, (_, index) => separatorCells[index] ?? '---')
    const next = [
      `| ${rows[0].join(' | ')} |`,
      `| ${separator.join(' | ')} |`,
      ...rows.slice(1).map((cells) => `| ${cells.join(' | ')} |`),
    ].join('\n')
    if (next === source) return
    view.dispatch({ changes: { from: block.from, to: block.to, insert: next } })
  }

  // ---------- 多选与删除 ----------

  let selection: { top: number; left: number; bottom: number; right: number } | null = null
  /** 左键按下时记录的起点；拖到别的格子才开始形成选区 */
  let dragStart: { row: number; col: number } | null = null

  const tools = document.createElement('div')
  tools.className = 'cm-table-tools'
  tools.innerHTML = '<button type="button" data-action="clear">清空</button>'
    + '<button type="button" data-action="delete">删除</button>'
  shell.appendChild(tools)

  const paintSelection = (): void => {
    table.querySelectorAll<HTMLElement>('th, td').forEach((cell) => {
      const row = Number(cell.dataset.row)
      const col = Number(cell.dataset.col)
      const inside = selection !== null
        && row >= selection.top && row <= selection.bottom
        && col >= selection.left && col <= selection.right
      cell.classList.toggle('cm-cell-selected', inside)
    })
    if (!selection) {
      tools.style.display = 'none'
      return
    }
    const first = table.querySelector<HTMLElement>('.cm-cell-selected')
    if (!first) return
    const shellRect = shell.getBoundingClientRect()
    const cellRect = first.getBoundingClientRect()
    tools.style.display = 'flex'
    tools.style.left = `${Math.max(0, cellRect.left - shellRect.left)}px`
    tools.style.top = `${cellRect.top - shellRect.top - 34}px`
  }

  const clearSelection = (): void => {
    selection = null
    paintSelection()
  }

  /**
   * 按住左键拖过几个格子 = 框选。
   *
   * <p>单击仍然只是聚焦输入框（不改 DOM 默认行为），只有指针真的拖到别的格子上
   * 才开始形成选区，这样"编辑"和"框选"不会互相打架。
   */
  shell.addEventListener('mousedown', (event) => {
    const target = event.target as HTMLElement
    if (event.button !== 0) return
    suppressClick = false
    if (target.closest('.cm-table-tools') || target.closest('.cm-table-add')) return
    // 窄带是"加一行/一列"的触发器，手柄是拖拽排序，都不参与框选
    if (target.closest('.cm-table-row-strip') || target.closest('.cm-table-col-strip')) return
    if (target.closest('.cm-table-grip')) return
    const cell = target.closest<HTMLElement>('th, td')
    if (!cell) return

    dragStart = { row: Number(cell.dataset.row), col: Number(cell.dataset.col) }
    clearSelection()

    const cellUnder = (moveEvent: MouseEvent): HTMLElement | null => {
      const element = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)
      const found = element instanceof HTMLElement ? element.closest<HTMLElement>('th, td') : null
      return found && table.contains(found) ? found : null
    }

    const onMove = (moveEvent: MouseEvent): void => {
      if (!dragStart) return
      const over = cellUnder(moveEvent)
      if (!over) return
      const row = Number(over.dataset.row)
      const col = Number(over.dataset.col)
      if (row === dragStart.row && col === dragStart.col && !selection) return
      // 拖出起点之后要挡住浏览器自己的拖拽/选字行为
      moveEvent.preventDefault()
      selection = {
        top: Math.min(dragStart.row, row),
        bottom: Math.max(dragStart.row, row),
        left: Math.min(dragStart.col, col),
        right: Math.max(dragStart.col, col),
      }
      paintSelection()
    }

    const onUp = (): void => {
      document.removeEventListener('mousemove', onMove, true)
      document.removeEventListener('mouseup', onUp, true)
      dragStart = null
      // 只在同一个格子里按下又松开：不算框选
      if (selection && selection.top === selection.bottom && selection.left === selection.right) {
        clearSelection()
      } else if (selection) {
        suppressClick = true
      }
    }

    document.addEventListener('mousemove', onMove, true)
    document.addEventListener('mouseup', onUp, true)
  }, true)

  /** 清空选区里的格子：输入框与它的渲染视图都要抹掉 */
  const clearSelected = (): void => {
    if (!selection) return
    const range = selection
    table.querySelectorAll<HTMLElement>('th, td').forEach((cell) => {
      const row = Number(cell.dataset.row)
      const col = Number(cell.dataset.col)
      if (row < range.top || row > range.bottom || col < range.left || col > range.right) return
      const input = cell.querySelector('input')
      const view = cell.querySelector<HTMLElement>('.cm-table-cell-view')
      if (input) input.value = ''
      if (view) view.innerHTML = ''
    })
  }

  const deleteSelected = (): void => {
    const range = selection
    if (!range) return
    const totalRows = rowsOf().length
    const totalCols = columnCount()
    const wholeRows = range.left === 0 && range.right === totalCols - 1
    const wholeCols = range.top === 0 && range.bottom === totalRows - 1

    if (wholeRows && wholeCols) {
      // 整张表都选中：删掉整张表，而不是退化成清空
      view.dispatch({ changes: { from: block.from, to: block.to, insert: '' } })
      return
    }

    if (wholeRows) {
      // 整行删除；表头行只能清空，Markdown 表格必须有表头
      for (let row = range.bottom; row >= range.top; row -= 1) {
        if (row === 0) {
          Array.from(table.rows[0].children).forEach((child) => {
            const input = child.querySelector<HTMLTextAreaElement>('.cm-table-input')
            const view = child.querySelector<HTMLElement>('.cm-table-cell-view')
            if (input) input.value = ''
            if (view) view.innerHTML = ''
          })
        } else {
          rowsOf()[row]?.remove()
        }
      }
    } else if (wholeCols && !wholeRows) {
      // 整列删除，但至少保留一列
      const width = range.right - range.left + 1
      if (totalCols - width >= 1) {
        rowsOf().forEach((tr) => {
          for (let col = range.right; col >= range.left; col -= 1) tr.children[col]?.remove()
        })
        separatorCells.splice(range.left, width)
      } else {
        clearSelected()
      }
    } else {
      clearSelected()
    }

    reindex()
    clearSelection()
    commit()
  }

  tools.addEventListener('click', (event) => {
    const action = (event.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action
    event.preventDefault()
    event.stopPropagation()
    if (action === 'clear') {
      clearSelected()
      clearSelection()
      commit()
    } else if (action === 'delete') {
      deleteSelected()
    }
  })

  // ---------- 悬停加行列 ----------

  // 加号本身只是视觉提示，点击由整条窄带接管
  const addRowBtn = document.createElement('button')
  addRowBtn.type = 'button'
  addRowBtn.className = 'cm-table-add'
  addRowBtn.textContent = '+'

  const addColBtn = document.createElement('button')
  addColBtn.type = 'button'
  addColBtn.className = 'cm-table-add'
  addColBtn.textContent = '+'

  // 下方窄带用 tfoot 的一整行来做：宽度天然等于整张表，跟着横向滚动一起走
  const foot = document.createElement('tfoot')
  const footRow = document.createElement('tr')
  const footCell = document.createElement('td')
  footCell.className = 'cm-table-row-strip'
  footCell.colSpan = Math.max(1, columnCount())
  footCell.appendChild(addRowBtn)
  footRow.appendChild(footCell)
  foot.appendChild(footRow)
  table.appendChild(foot)

  // 右侧窄带贴在表格右边外侧，只在横向滚到最右时出现
  const colStrip = document.createElement('div')
  colStrip.className = 'cm-table-col-strip'
  colStrip.appendChild(addColBtn)
  shell.appendChild(colStrip)

  /** 新增后把光标送到新行的第一列 / 新列的第一行 */
  const addRowAtEnd = (): void => {
    addRowAfter(rowsOf().length - 1)
    focusInput(inputAt(rowsOf().length - 1, 0))
  }
  const addColumnAtEnd = (): void => {
    addColumn()
    focusInput(inputAt(0, columnCount() - 1))
  }

  /** 整条窄带都是点击区，点哪儿都算数；加号只是鼠标进来时的提示 */
  const bindStrip = (
    strip: HTMLElement,
    button: HTMLElement,
    title: string,
    action: () => void,
  ): void => {
    strip.title = title
    strip.addEventListener('mouseenter', () => { button.style.display = 'inline-flex' })
    strip.addEventListener('mouseleave', () => { button.style.display = 'none' })
    strip.addEventListener('mousedown', (event) => event.preventDefault())
    strip.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      action()
    })
  }
  bindStrip(footCell, addRowBtn, '在下方新增行', addRowAtEnd)
  bindStrip(colStrip, addColBtn, '在右侧新增列', addColumnAtEnd)

  // ---------- 行列拖动排序 ----------

  const ROW_GRIP = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">'
    + '<circle cx="8" cy="5.5" r="2"/><circle cx="16" cy="5.5" r="2"/>'
    + '<circle cx="8" cy="12" r="2"/><circle cx="16" cy="12" r="2"/>'
    + '<circle cx="8" cy="18.5" r="2"/><circle cx="16" cy="18.5" r="2"/></svg>'
  const COL_GRIP = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">'
    + '<circle cx="5.5" cy="8" r="2"/><circle cx="12" cy="8" r="2"/><circle cx="18.5" cy="8" r="2"/>'
    + '<circle cx="5.5" cy="16" r="2"/><circle cx="12" cy="16" r="2"/><circle cx="18.5" cy="16" r="2"/></svg>'

  const rowHandle = document.createElement('button')
  rowHandle.type = 'button'
  rowHandle.className = 'cm-table-grip cm-table-grip-row'
  rowHandle.title = '拖动调整行顺序'
  rowHandle.innerHTML = ROW_GRIP

  const colHandle = document.createElement('button')
  colHandle.type = 'button'
  colHandle.className = 'cm-table-grip cm-table-grip-col'
  colHandle.title = '拖动调整列顺序'
  colHandle.innerHTML = COL_GRIP

  // 手柄只在这两条留白里出现：表格左侧一条、表头上方一条；
  // 悬停在格子上不会出手柄，避免满屏六点图标
  const rowGutter = document.createElement('div')
  rowGutter.className = 'cm-table-gutter cm-table-gutter-row'
  rowGutter.appendChild(rowHandle)

  const colGutter = document.createElement('div')
  colGutter.className = 'cm-table-gutter cm-table-gutter-col'
  colGutter.appendChild(colHandle)

  const dropLine = document.createElement('div')
  dropLine.className = 'cm-table-drop-line'
  shell.append(rowGutter, colGutter, dropLine)

  let dragging = false

  rowGutter.addEventListener('mousemove', (event) => {
    if (dragging) return
    const rows = Array.from(tbody.children)
    const gutterTop = rowGutter.getBoundingClientRect().top
    let target = -1
    rows.forEach((tr, index) => {
      const rect = tr.getBoundingClientRect()
      if (event.clientY >= rect.top && event.clientY < rect.bottom) target = index
    })
    if (target < 0) {
      rowHandle.style.display = 'none'
      return
    }
    const rect = rows[target].getBoundingClientRect()
    rowHandle.dataset.row = String(target + 1)
    rowHandle.style.display = 'inline-flex'
    rowHandle.style.top = `${Math.round(rect.top - gutterTop)}px`
    rowHandle.style.height = `${Math.round(rect.height)}px`
  })
  rowGutter.addEventListener('mouseleave', () => {
    if (!dragging) rowHandle.style.display = 'none'
  })

  colGutter.addEventListener('mousemove', (event) => {
    if (dragging) return
    const cells = Array.from(table.rows[0].children)
    const gutterLeft = colGutter.getBoundingClientRect().left
    let target = -1
    cells.forEach((cell, index) => {
      const rect = cell.getBoundingClientRect()
      if (event.clientX >= rect.left && event.clientX < rect.right) target = index
    })
    if (target < 0) {
      colHandle.style.display = 'none'
      return
    }
    const rect = cells[target].getBoundingClientRect()
    colHandle.dataset.col = String(target)
    colHandle.style.display = 'inline-flex'
    colHandle.style.left = `${Math.round(rect.left - gutterLeft)}px`
    colHandle.style.width = `${Math.round(rect.width)}px`
  })
  colGutter.addEventListener('mouseleave', () => {
    if (!dragging) colHandle.style.display = 'none'
  })

  /** 把第 from 行/列插到 insertAt 这个位置（insertAt 是插入点，不是目标索引） */
  const applyMove = (kind: 'row' | 'col', from: number, insertAt: number): void => {
    if (insertAt === from || insertAt === from + 1) return
    if (kind === 'row') {
      const rows = Array.from(tbody.children)
      const moving = rows[from]
      if (!moving) return
      moving.remove()
      const rest = Array.from(tbody.children)
      tbody.insertBefore(moving, rest[insertAt > from ? insertAt - 1 : insertAt] ?? null)
    } else {
      const rows = rowsOf()
      const movingCells = rows.map((tr) => tr.children[from])
      rows.forEach((tr) => { tr.children[from]?.remove() })
      const target = insertAt > from ? insertAt - 1 : insertAt
      rows.forEach((tr, index) => {
        tr.insertBefore(movingCells[index], tr.children[target] ?? null)
      })
      const [separator] = separatorCells.splice(from, 1)
      if (separator !== undefined) separatorCells.splice(target, 0, separator)
    }
    reindex()
  }

  const beginDrag = (kind: 'row' | 'col', from: number, event: MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    rowHandle.style.display = 'none'
    colHandle.style.display = 'none'
    dragging = true
    dropLine.style.display = 'block'

    let insertAt = from

    const paint = (): void => {
      const base = shell.getBoundingClientRect()
      if (kind === 'row') {
        const rects = Array.from(tbody.children).map((tr) => tr.getBoundingClientRect())
        const anchor = rects[Math.min(insertAt, rects.length - 1)]
        if (!anchor) return
        const top = insertAt >= rects.length ? anchor.bottom : anchor.top
        dropLine.style.top = `${Math.round(top - base.top) - 1}px`
        dropLine.style.left = `${Math.round(anchor.left - base.left)}px`
        dropLine.style.width = `${Math.round(table.getBoundingClientRect().width)}px`
        dropLine.style.height = '2px'
      } else {
        const headerRow = table.rows[0]
        const rects = Array.from(headerRow.children).map((cell) => cell.getBoundingClientRect())
        const anchor = rects[Math.min(insertAt, rects.length - 1)]
        if (!anchor) return
        const left = insertAt >= rects.length ? anchor.right : anchor.left
        dropLine.style.left = `${Math.round(left - base.left) - 1}px`
        dropLine.style.top = `${Math.round(headerRow.getBoundingClientRect().top - base.top)}px`
        dropLine.style.width = '2px'
        dropLine.style.height = `${Math.round(tbody.getBoundingClientRect().height)}px`
      }
    }

    const update = (moveEvent: MouseEvent): void => {
      const rowRects = kind === 'row'
        ? Array.from(tbody.children).map((tr) => tr.getBoundingClientRect())
        : Array.from(table.rows[0].children).map((cell) => cell.getBoundingClientRect())
      const pointer = kind === 'row' ? moveEvent.clientY : moveEvent.clientX
      insertAt = rowRects.length
      for (let index = 0; index < rowRects.length; index += 1) {
        const rect = rowRects[index]
        const middle = kind === 'row' ? rect.top + rect.height / 2 : rect.left + rect.width / 2
        if (pointer < middle) {
          insertAt = index
          break
        }
      }
      paint()
    }

    const finish = (): void => {
      document.removeEventListener('mousemove', update, true)
      document.removeEventListener('mouseup', finish, true)
      dropLine.style.display = 'none'
      dragging = false
      applyMove(kind, from, insertAt)
      // 拖拽不会让格子获得焦点，等不到 focusout，这里主动写回一次
      commit()
    }

    document.addEventListener('mousemove', update, true)
    document.addEventListener('mouseup', finish, true)
    paint()
  }

  rowHandle.addEventListener('mousedown', (event) => {
    const rowIndex = Number(rowHandle.dataset.row)
    if (rowIndex > 0) beginDrag('row', rowIndex - 1, event)
  })
  colHandle.addEventListener('mousedown', (event) => {
    beginDrag('col', Number(colHandle.dataset.col ?? '0'), event)
  })

  syncStrips = (): void => {
    footCell.colSpan = Math.max(1, columnCount())
    // 右侧窄带只盖表格本身：减掉下方窄带与横向滚动条的高度
    const scrollbar = scroller.offsetHeight - scroller.clientHeight
    colStrip.style.bottom = `${Math.round(footCell.getBoundingClientRect().height + scrollbar)}px`
    const atRight = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 1
    colStrip.style.display = atRight ? 'flex' : 'none'

    // 两条留白：左侧盖住正文各行的高度，上方盖住可见的表格宽度
    const base = shell.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    const tableRect = table.getBoundingClientRect()
    rowGutter.style.top = `${Math.round(tableRect.top - base.top)}px`
    rowGutter.style.height = `${Math.round(tbody.getBoundingClientRect().height)}px`
    colGutter.style.left = `${Math.round(scrollerRect.left - base.left)}px`
    colGutter.style.width = `${Math.round(scrollerRect.width)}px`
    // 右侧窄带的顶边跟表格顶边对齐：外壳顶部留了放列手柄的位置，不能从 0 开始
    colStrip.style.top = `${Math.round(tableRect.top - base.top)}px`
  }
  scroller.addEventListener('scroll', () => syncStrips())
  syncStrips()
  // 构建时节点还没进文档，量不到真实尺寸；挂上去之后补量一次
  requestAnimationFrame(() => {
    if (shell.isConnected) syncStrips()
  })

  // ---------- 键盘 ----------

  table.addEventListener('keydown', (event) => {
    const input = event.target
    if (!(input instanceof HTMLTextAreaElement)) return

    // Shift + Enter 在格子内换行；但不能把行内标记从中间劈开，
    // 否则 `[[你好]]` 会渲染成 `[[你好]` + `]` 两截
    if (event.key === 'Enter' && event.shiftKey) {
      const pos = input.selectionStart
      const end = input.selectionEnd
      if (pos !== null && pos === end) {
        for (const [openToken, closeToken] of INLINE_PAIRS) {
          // 从光标左侧找开标记：起点不能落在光标之后，否则会把收尾标记当成开头的
          const open = input.value.lastIndexOf(openToken, pos - openToken.length)
          if (open < 0) continue
          const close = input.value.indexOf(closeToken, open + openToken.length)
          if (close < 0) continue
          // 光标落在开闭标记之间：把换行点挪到标记之后
          if (pos > open && pos < close + closeToken.length) {
            input.setSelectionRange(close + closeToken.length, close + closeToken.length)
            break
          }
        }
      }
      return
    }

    // 方向键换格：只有光标已经贴到该方向的边界才跳，正常编辑文字不受影响
    const step = ARROW_STEPS[event.key]
    if (step && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const start = input.selectionStart ?? 0
      const end = input.selectionEnd ?? 0
      const value = input.value
      let atEdge = false
      if (event.key === 'ArrowLeft') atEdge = start === 0 && end === 0
      else if (event.key === 'ArrowRight') atEdge = start === value.length && end === value.length
      else if (event.key === 'ArrowUp') atEdge = !value.slice(0, start).includes('\n')
      else atEdge = !value.slice(end).includes('\n')

      if (atEdge) {
        const next = inputAt(
          Number(input.dataset.row) + step[0],
          Number(input.dataset.col) + step[1],
        )
        if (next) {
          event.preventDefault()
          focusInput(next)
          return
        }
      }
    }

    // Enter（不带 Shift）新增一行
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      const row = Number(input.dataset.row)
      const col = Number(input.dataset.col)
      addRowAfter(row)
      focusInput(inputAt(row + 1, col))
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      commit()
      input.blur()
      return
    }
    if (event.key !== 'Tab') return
    event.preventDefault()
    const row = Number(input.dataset.row)
    const col = Number(input.dataset.col) + (event.shiftKey ? -1 : 1)
    if (!event.shiftKey && col >= columnCount()) {
      // 行尾再按 Tab：补一列
      addColumn()
      focusInput(inputAt(row, columnCount() - 1))
      return
    }
    focusInput(inputAt(row, col))
  })

  table.addEventListener('focusout', (event) => {
    const next = event.relatedTarget as Node | null
    if (next && shell.contains(next)) return
    commit()
  })

  return shell
}

class BlockWidget extends WidgetType {
  private readonly footnoteKey: string

  constructor(
    private readonly block: MdBlock,
    private readonly source: string,
    private readonly footnotes: FootnoteContext,
    /** 整块都在注释里：不再按标题/表格解析，整段显示成灰色 */
    private readonly wholeComment: boolean,
    /** 注释从上一块延续进来；本块开头那段也是注释 */
    private readonly startsInComment: boolean,
  ) {
    super()
    this.footnoteKey = Array.from(footnotes.numbers).map(([id, number]) => `${id}:${number}`).join('|')
  }

  eq(other: BlockWidget): boolean {
    return other.source === this.source
      && other.block.kind === this.block.kind
      && other.footnoteKey === this.footnoteKey
      && other.wholeComment === this.wholeComment
      && other.startsInComment === this.startsInComment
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
      // 图片有自己的选中态与工具栏
      if (target?.closest('.cm-image')) return

      const anchor = target?.closest<HTMLElement>('.anchor-link')
      if (anchor) {
        event.preventDefault()
        this.scrollToAnchor(view, anchor.dataset.anchor ?? '')
        return
      }

      // 标签：交给页面去打开搜索面板
      const tag = target?.closest<HTMLElement>('.tag-chip')
      if (tag) {
        event.preventDefault()
        const name = tag.dataset.tag ?? ''
        if (name) view.dom.dispatchEvent(new CustomEvent('nm:search-tag', { detail: name, bubbles: true }))
        return
      }

      // 脚注引用：滚到对应的定义块并闪一下，避免一堆脚注时分不清是哪一个
      const footnote = target?.closest<HTMLElement>('.footnote-ref')
      if (footnote) {
        event.preventDefault()
        const id = footnote.dataset.footnote ?? ''
        if (id) this.scrollToFootnote(view, id)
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
        const noteTarget = link.dataset.noteTarget ?? ''
        const anchorTarget = link.dataset.anchor ?? ''
        if (!noteTarget && anchorTarget) {
          view.dom.dispatchEvent(new CustomEvent('nm:scroll-anchor', { detail: anchorTarget, bubbles: true }))
          return
        }
        const targetNote = noteTarget || (link.dataset.target ?? '')
        if (targetNote) {
          const detail = anchorTarget ? `${targetNote}#${anchorTarget}` : targetNote
          view.dom.dispatchEvent(new CustomEvent('nm:open-link', { detail, bubbles: true }))
        }
        return
      }

      // 表格里剩下的点击（格子、加号、操作条）自己处理，不进源码编辑
      if (target?.closest('.cm-table-shell')) return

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

  /** 脚注引用：按源码位置滚到定义行。远处的块还没渲染成 DOM，不能直接查节点 */
  private scrollToFootnote(view: EditorView, id: string): void {
    const doc = view.state.doc
    const pattern = new RegExp(`^\\[\\^${escapeRegExp(id)}\\]:`)
    for (let number = 1; number <= doc.lines; number += 1) {
      const line = doc.line(number)
      if (!pattern.test(line.text)) continue
      view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: 'center' }) })
      // 滚动后等一帧让块渲染出来，再找到定义节点闪一下
      window.setTimeout(() => {
        const definition = Array.from(view.dom.querySelectorAll<HTMLElement>('[data-footnote-id]'))
          .find((element) => element.dataset.footnoteId === id)
        if (definition) flashFootnote(definition)
      }, 80)
      return
    }
  }

  /** 锚点链接：先在当前文档里找同名标题，再找 `^块id`，找到就挪光标并滚到可见处 */
  private scrollToAnchor(view: EditorView, anchor: string): void {
    const text = anchor.trim().replace(/^\^/, '')
    if (!text) return
    const doc = view.state.doc
    for (let number = 1; number <= doc.lines; number += 1) {
      const line = doc.line(number)
      // 写法与 renderTextBlock / renderRichHtml 里剥块 id 的规则保持一致
      if (!new RegExp(`(?:^|[ \\t])\\^${escapeRegExp(text)}[ \\t]*$`).test(line.text)) continue
      const pos = line.from + Math.max(0, line.text.lastIndexOf(`^${text}`))
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 60 }),
      })
      view.focus()
      return
    }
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

  /**
   * 拖拽改宽后写回 `![[名字|宽度]]`。
   *
   * <p>按「第几个同名 embed」定位：块里可能有多张图，只靠名字区分不了。
   */
  private applyImageWidth(
    view: EditorView,
    image: HTMLImageElement,
    index: number,
    width: number,
  ): void {
    const name = image.dataset.embed ?? ''
    if (!name) return
    const pattern = /!\[\[([^\[\]|\n]+?)(?:\|(\d+))?\]\]/g
    let seen = 0
    let match = pattern.exec(this.source)
    while (match) {
      if (match[1].trim() === name) {
        if (seen === index) {
          const from = this.block.from + match.index
          view.dispatch({
            changes: { from, to: from + match[0].length, insert: `![[${match[1]}|${width}]]` },
          })
          return
        }
        seen += 1
      }
      match = pattern.exec(this.source)
    }
  }

  private paint(wrap: HTMLElement, view: EditorView): void {
    if (this.wholeComment) {
      const paragraph = document.createElement('p')
      const span = document.createElement('span')
      span.className = 'md-comment'
      span.textContent = this.source
      paragraph.appendChild(span)
      wrap.appendChild(paragraph)
      return
    }

    if (this.block.kind === 'footnote') {
      const match = this.source.match(/^\[\^([^\]\s]+)\]:[ \t]*(.*)$/)
      const id = match?.[1] ?? ''
      const number = this.footnotes.numbers.get(id) ?? '?'
      const def = document.createElement('div')
      def.className = 'cm-footnote-def'
      def.dataset.footnoteId = id
      const label = document.createElement('span')
      label.className = 'cm-footnote-label'
      label.textContent = `[${number}]`
      const body = document.createElement('span')
      body.innerHTML = renderInlineMarkdown(match?.[2] ?? '')
      def.append(label, body)
      wrap.appendChild(def)
      return
    }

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

    if (this.block.kind === 'table' && isValidTable(this.source)) {
      wrap.appendChild(createTableDom(this.block, this.source, view))
      return
    }

    wrap.innerHTML = renderRichHtml(this.source, this.footnotes, this.startsInComment)
    applyPaletteClasses(wrap)
    renderMathIn(wrap)

    // error 不冒泡，只能在捕获阶段接：`![[名字]]` 找不到时换成提示块
    wrap.addEventListener('error', (event) => {
      const target = event.target
      if (!(target instanceof HTMLImageElement)) return
      const name = target.dataset.embed
      if (!name) return
      const placeholder = missingImage(name)
      const shell = target.closest('.cm-image')
      if (shell) shell.replaceWith(placeholder)
      else target.replaceWith(placeholder)
    }, true)

    decorateImages(wrap, {
      onResize: (image, index, width) => this.applyImageWidth(view, image, index, width),
    })

    // 图片是异步加载的：高度确定得比块高测量晚，不重测的话块会停在旧高度上
    wrap.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
      if (image.complete) return
      const remeasure = (): void => view.requestMeasure()
      image.addEventListener('load', remeasure, { once: true })
      image.addEventListener('error', remeasure, { once: true })
    })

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
  const footnotes = collectFootnotes(text)
  // 注释在编辑态是灰色文本，不是隐藏；先算出每块与注释区间的重叠关系
  const comments = scanComments(text).filter((segment) => segment.comment)
  const ranges = state.selection.ranges
  const decorations: Range<Decoration>[] = []

  for (const block of blocks) {
    const source = text.slice(block.from, block.to)
    // 表格一旦成形就永远保持渲染态：编辑在格子里做，不再回落到源码
    const renderedTable = block.kind === 'table' && isValidTable(source)
    // 任一选区碰到这块就保持源码，否则整块替换
    const active = !renderedTable
      && ranges.some((range) => range.from <= block.to && range.to >= block.from)
    if (active) continue
    const wholeComment = comments.some((segment) => segment.from <= block.from && segment.to >= block.to)
    const startsInComment = !wholeComment
      && comments.some((segment) => segment.from < block.from && segment.to > block.from)
    decorations.push(
      Decoration.replace({
        block: true,
        widget: new BlockWidget(block, source, footnotes, wholeComment, startsInComment),
      })
        .range(block.from, block.to),
    )
  }

  return Decoration.set(decorations, true)
}

/** 强制重建一次装饰：图片清单变化后要让 `![[图片]]` 重新渲染 */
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
