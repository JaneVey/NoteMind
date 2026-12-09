<template>
  <!--
    整个工具栏在 mousedown 阶段阻止默认行为：否则点按钮时焦点会离开正文，
    选区随之丢失 —— 加粗只作用于光标处、待办只能追加到末尾。
    下拉菜单用的是 click，不受影响。
  -->
  <div class="editor-toolbar" @mousedown.prevent>
    <button
      class="format-button"
      :class="formatState.commands.undo ? 'format-button-strong' : ''"
      :disabled="!formatState.commands.undo"
      title="撤销"
      @click="emit('run-command', 'undo')"
    ><Undo2 class="h-4 w-4" /></button>
    <button
      class="format-button"
      :class="formatState.commands.redo ? 'format-button-strong' : ''"
      :disabled="!formatState.commands.redo"
      title="重做"
      @click="emit('run-command', 'redo')"
    ><Redo2 class="h-4 w-4" /></button>
    <button
      class="format-button"
      :class="formatPainterActive ? 'format-button-on' : ''"
      title="格式刷：选中一段文字后单击复制格式，双击进入连续模式"
      @mousedown.prevent
      @click="emit('toggle-format-painter', false)"
      @dblclick="emit('toggle-format-painter', true)"
    ><Paintbrush class="h-4 w-4" /></button>
    <button class="format-button" title="清除格式" @click="emit('clear-format')"><Eraser class="h-4 w-4" /></button>
    <span class="toolbar-divider" />
    <ToolbarMenu>
      <template #trigger="{ isOpen, toggle }">
        <button class="format-select" :class="isOpen ? 'format-select-active' : ''" title="插入" @click="toggle"><CirclePlus class="h-4 w-4" />插入 <ChevronDown class="h-3.5 w-3.5" /></button>
      </template>
      <template #panel="{ close }">
        <div class="insert-menu" @mouseleave="closeTablePicker">
          <button
            class="insert-menu-item"
            @mouseenter="scheduleTablePicker"
            @click="tablePickerOpen = !tablePickerOpen"
          >
            <Table2 class="h-4 w-4" />表格
            <span class="insert-menu-arrow">›</span>
          </button>
          <button class="insert-menu-item" @mouseenter="closeTablePicker" @click="emit('format-block', 'pre'); close()"><Code2 class="h-4 w-4" />代码块</button>
          <button class="insert-menu-item" @mouseenter="closeTablePicker" @click="emit('insert-horizontal-rule'); close()"><Minus class="h-4 w-4" />分割线</button>
          <div class="toolbar-menu-divider" />
          <button class="insert-menu-item" @mouseenter="closeTablePicker" @click="emit('insert-wiki-link'); close()"><Link2 class="h-4 w-4" />双向链接</button>
          <button class="insert-menu-item" @mouseenter="closeTablePicker" @click="emit('insert-markdown-link'); close()"><Link class="h-4 w-4" />外部链接</button>

          <div v-if="tablePickerOpen" class="table-picker" @mouseenter="cancelTablePicker">
            <p class="table-picker-label">{{ hoverRows ? `${hoverRows} × ${hoverCols}` : '插入表格' }}</p>
            <div class="table-picker-grid" @mouseleave="hoverRows = 0; hoverCols = 0">
              <button
                v-for="cell in TABLE_GRID"
                :key="`${cell.row}-${cell.col}`"
                class="table-picker-cell"
                :class="cell.row <= hoverRows && cell.col <= hoverCols ? 'table-picker-cell-on' : ''"
                @mouseenter="hoverRows = cell.row; hoverCols = cell.col"
                @click="pickTable(close)"
              />
            </div>
          </div>
        </div>
      </template>
    </ToolbarMenu>
    <span class="toolbar-divider" />
    <button class="format-button font-bold" :class="formatState.commands.bold ? 'format-button-on' : ''" title="加粗" @click="emit('run-command', 'bold')">B</button>
    <button class="format-button font-serif text-base italic" :class="formatState.commands.italic ? 'format-button-on' : ''" title="斜体" @click="emit('run-command', 'italic')">I</button>
    <button class="format-button underline" :class="formatState.commands.underline ? 'format-button-on' : ''" title="下划线" @click="emit('run-command', 'underline')">U</button>
    <button class="format-button" :class="formatState.commands.strikeThrough ? 'format-button-on' : ''" title="删除线" @click="emit('run-command', 'strikeThrough')"><Strikethrough class="h-4 w-4" /></button>
    <ToolbarMenu>
      <template #trigger="{ isOpen, toggle }">
        <button
          class="format-button highlight-button"
          :class="[isOpen ? 'format-button-active' : '', highlightActive ? 'format-button-on' : '']"
          :style="{ '--highlight-color': highlightBar }"
          title="高亮"
          @click="toggle"
        ><Highlighter class="h-4 w-4" /></button>
      </template>
      <template #panel="{ close }">
        <div class="color-menu"><p>背景颜色</p><button class="color-reset" @click="emit('apply-color', 'hiliteColor', 'transparent'); close()">无颜色</button><div class="color-grid"><button v-for="color in paletteColors" :key="color" :style="{ background: color }" :title="color" @click="emit('apply-color', 'hiliteColor', color); close()" /></div></div>
      </template>
    </ToolbarMenu>
    <ToolbarMenu>
      <template #trigger="{ isOpen, toggle }">
        <button
          class="format-button text-color-button"
          :class="isOpen ? 'format-button-active' : ''"
          :style="{ '--editor-color': formatState.color || '#3f3f46' }"
          title="文字颜色"
          @click="toggle"
        >A</button>
      </template>
      <template #panel="{ close }">
        <div class="color-menu"><p>文字颜色</p><button class="color-reset" @click="emit('apply-color', 'foreColor', '#3f3f46'); close()">默认颜色</button><div class="color-grid"><button v-for="color in paletteColors" :key="color" :style="{ background: color }" :title="color" @click="emit('apply-color', 'foreColor', color); close()" /></div></div>
      </template>
    </ToolbarMenu>
    <ToolbarMenu>
      <template #trigger="{ isOpen, toggle }">
        <button class="format-select" :class="isOpen ? 'format-select-active' : ''" title="切换格式" @click="toggle">{{ currentBlockLabel }} <ChevronDown class="h-3.5 w-3.5" /></button>
      </template>
      <template #panel="{ close }">
        <div class="block-menu"><button v-for="block in blockOptions" :key="block.tag" :class="[`block-menu-${block.tag}`, formatState.block === block.tag ? 'block-menu-item-active' : '']" @click="emit('select-block', block.tag); close()">{{ block.label }}</button></div>
      </template>
    </ToolbarMenu>
    <span class="toolbar-divider" />
    <ToolbarMenu>
      <template #trigger="{ isOpen, toggle }">
        <button class="format-button" :class="isOpen ? 'format-button-active' : ''" title="对齐方式" @click="toggle"><component :is="currentAlign.icon" class="h-4 w-4" /></button>
      </template>
      <template #panel="{ close }">
        <div class="align-menu"><button v-for="align in alignOptions" :key="align.value" :class="formatState.commands[align.value] ? 'align-menu-item-active' : ''" :title="align.label" @click="emit('align', align.value); close()"><component :is="align.icon" class="h-4 w-4" /></button></div>
      </template>
    </ToolbarMenu>
    <button class="format-button" :class="formatState.commands.task ? 'format-button-on' : ''" title="待办列表" @click="emit('insert-todo')"><ListTodo class="h-4 w-4" /></button>
    <button class="format-button" :class="formatState.commands.insertUnorderedList ? 'format-button-on' : ''" title="项目符号" @click="emit('run-command', 'insertUnorderedList')"><List class="h-4 w-4" /></button>
    <button class="format-button" :class="formatState.commands.insertOrderedList ? 'format-button-on' : ''" title="数字符号" @click="emit('run-command', 'insertOrderedList')"><ListOrdered class="h-4 w-4" /></button>
    <button class="format-button" title="减少缩进" @click="emit('run-command', 'outdent')"><IndentDecrease class="h-4 w-4" /></button>
    <button class="format-button" title="增加缩进" @click="emit('run-command', 'indent')"><IndentIncrease class="h-4 w-4" /></button>
    <button class="format-button" title="查找和替换" @click="emit('toggle-find')"><FileSearch class="h-4 w-4" /></button>

    <div class="ml-auto flex items-center gap-1">
      <button class="mode-button" :class="viewMode === 'writing' ? 'mode-button-active' : ''" :title="viewMode === 'writing' ? '切换到阅读模式' : '切换到编辑模式'" @click="emit('toggle-mode')"><PenLine v-if="viewMode === 'writing'" class="h-4 w-4" /><Eye v-else class="h-4 w-4" /></button>
      <ToolbarMenu class="ml-1">
        <template #trigger="{ toggle }">
          <button class="icon-button" title="更多操作" @click="toggle"><MoreHorizontal class="h-[19px] w-[19px]" /></button>
        </template>
        <template #panel="{ close }">
          <div class="more-menu">
            <button class="more-menu-item" @click="emit('export-markdown'); close()"><Download class="h-4 w-4" />导出 Markdown</button>
          </div>
        </template>
      </ToolbarMenu>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, ChevronDown, CirclePlus, Code2, Download, Eraser, Eye,
  FileSearch, Highlighter, IndentDecrease, IndentIncrease, Link, Link2, List, ListOrdered, ListTodo,
  Minus, MoreHorizontal, Paintbrush, PenLine, Redo2,
  Strikethrough, Table2, Undo2,
} from 'lucide-vue-next'
import type { EditorFormatState, ViewMode } from './types'
import ToolbarMenu from './ToolbarMenu.vue'

/**
 * 编辑器顶部工具栏。
 *
 * <p>本身不做编辑动作，只把用户意图用事件上抛给 `NoteEditor`；
 * 六个下拉菜单（插入 / 高亮 / 文字颜色 / 切换格式 / 对齐 / 更多）统一由
 * `ToolbarMenu` 承载，开关与「点击外部关闭」在里面走 `useDropdown`。
 *
 * <p>`activeCommands` 由编辑器按当前光标位置算出来，用来点亮加粗、列表、对齐等按钮。
 */
const props = withDefaults(defineProps<{
  viewMode: ViewMode
  formatState?: EditorFormatState
  /** 格式刷已取好样式，等待选中目标 */
  formatPainterActive?: boolean
}>(), {
  formatState: () => ({ commands: {}, block: 'p', color: '#3f3f46', highlight: 'transparent' }),
  formatPainterActive: false,
})

const emit = defineEmits<{
  'run-command': [command: string, value?: string]
  'clear-format': []
  'toggle-format-painter': [sticky: boolean]
  'format-block': [tag: string]
  'select-block': [tag: string]
  align: [command: string]
  'apply-color': [command: string, color: string]
  'insert-table': [payload: { rows: number; cols: number }]
  'export-markdown': []
  'insert-wiki-link': []
  'insert-markdown-link': []
  'insert-todo': []
  'insert-horizontal-rule': []
  'toggle-find': []
  'toggle-mode': []
}>()

/** 调色板：9 列 × 6 行，第一行是标准色，往下依次是浅色与深色 */
const paletteColors = [
  '#ffffff', '#000000', '#1a73e8', '#00bcd4', '#22b14c', '#e53935', '#f9a825', '#8e24aa', '#d81b60',
  '#f7f7f7', '#434343', '#d2e3fc', '#b2ebf2', '#c8e6c9', '#ffcdd2', '#fff9c4', '#e1bee7', '#f8bbd0',
  '#e6e6e6', '#666666', '#aecbfa', '#80deea', '#a5d6a7', '#ef9a9a', '#fff176', '#ce93d8', '#f48fb1',
  '#c4c4c4', '#8c8c8c', '#8ab4f8', '#4dd0e1', '#81c784', '#e57373', '#ffd54f', '#ba68c8', '#f06292',
  '#9e9e9e', '#b7b7b7', '#669df6', '#26c6da', '#66bb6a', '#ef5350', '#ffca28', '#ab47bc', '#ec407a',
  '#757575', '#d9d9d9', '#4285f4', '#00acc1', '#43a047', '#d32f2f', '#ffb300', '#7b1fa2', '#c2185b',
]
const blockOptions = [
  { tag: 'h1', label: '标题' },
  { tag: 'h2', label: '标题 1' },
  { tag: 'h3', label: '标题 2' },
  { tag: 'p', label: '正文 1' },
  { tag: 'div', label: '正文 2' },
]
const alignOptions = [
  { value: 'justifyLeft', label: '左对齐', icon: AlignLeft },
  { value: 'justifyCenter', label: '居中', icon: AlignCenter },
  { value: 'justifyRight', label: '右对齐', icon: AlignRight },
  { value: 'justifyFull', label: '两端对齐', icon: AlignJustify },
]

/** 对齐按钮的图标跟随当前段落的对齐方式 */
const currentAlign = computed(
  () => alignOptions.find((option) => props.formatState.commands[option.value]) ?? alignOptions[0],
)

const blockLabels: Record<string, string> = {
  h1: '标题', h2: '标题 1', h3: '标题 2', p: '正文 1', div: '正文 2', blockquote: '引用', pre: '代码块',
}

const currentBlockLabel = computed(() => blockLabels[props.formatState.block] ?? '正文 1')

function isTransparent(value: string): boolean {
  return !value || value === 'transparent' || value === 'rgba(0, 0, 0, 0)'
}

const highlightActive = computed(() => !isTransparent(props.formatState.highlight))
/** 高亮按钮下方的色条：没有高亮时用中性灰，否则看起来像一直亮着 */
const highlightBar = computed(() => (highlightActive.value ? props.formatState.highlight : '#e4e4e7'))

/** 表格规格选择：10 × 10 网格，悬停高亮到当前行列 */
const TABLE_GRID = Array.from({ length: 100 }, (_, index) => ({
  row: Math.floor(index / 10) + 1,
  col: (index % 10) + 1,
}))
const tablePickerOpen = ref(false)
const hoverRows = ref(0)
const hoverCols = ref(0)
/** 悬停进入「表格」后延后一点再展开，避免鼠标路过时二级菜单乱闪 */
let tableHoverTimer: number | null = null

function cancelTablePicker(): void {
  if (tableHoverTimer !== null) {
    window.clearTimeout(tableHoverTimer)
    tableHoverTimer = null
  }
}

function scheduleTablePicker(): void {
  if (tablePickerOpen.value) return
  cancelTablePicker()
  tableHoverTimer = window.setTimeout(() => {
    tableHoverTimer = null
    tablePickerOpen.value = true
  }, 180)
}

function closeTablePicker(): void {
  cancelTablePicker()
  tablePickerOpen.value = false
  hoverRows.value = 0
  hoverCols.value = 0
}

function pickTable(close: () => void): void {
  emit('insert-table', { rows: hoverRows.value || 1, cols: hoverCols.value || 1 })
  closeTablePicker()
  close()
}
</script>

<style scoped>
.icon-button, .mode-button, .format-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  color: #71717a;
  transition: background-color .15s ease, color .15s ease;
}
.icon-button, .mode-button { height: 30px; width: 30px; }
.icon-button:hover, .mode-button:hover, .format-button:hover { background: #f0f0ee; color: #27272a; }
.mode-button-active { background: var(--mint); color: #247456; }
.editor-toolbar { display: flex; height: 54px; flex-shrink: 0; align-items: center; gap: 2px; border-bottom: 1px solid #e8e8e8; background: #fff; padding: 0 18px; }
.format-button { height: 28px; width: 28px; font-size: 14px; }
.format-select { display: inline-flex; height: 28px; align-items: center; gap: 4px; border-radius: 5px; padding: 0 8px; font-size: 12px; color: #52525b; }
.format-select:hover, .format-select-active, .format-button-active { background: #f0f0ee; color: #27272a; }
.format-button-on { background: #e8f5ee; color: #247456; }
.format-button-strong { color: #27272a; }
.format-button:disabled { opacity: .35; cursor: default; }
.format-button:disabled:hover { background: transparent; color: #71717a; }
.toolbar-divider { height: 18px; width: 1px; margin: 0 5px; background: #e4e4e7; }
.text-color-button { position: relative; font-family: Georgia, serif; font-size: 17px; }.text-color-button::after { position: absolute; right: 6px; bottom: 4px; left: 6px; height: 2px; background: var(--editor-color, #35a878); content: ''; }
.highlight-button { position: relative; }.highlight-button::after { position: absolute; right: 7px; bottom: 4px; left: 7px; height: 3px; border-radius: 2px; background: var(--highlight-color, #e4e4e7); content: ''; }
.insert-menu, .block-menu, .align-menu, .color-menu { position: absolute; z-index: 50; top: calc(100% + 7px); left: 0; background: #fff; box-shadow: 0 12px 28px rgba(24, 24, 27, .14); }
.insert-menu { width: 196px; border-radius: 16px; padding: 8px 0; }.insert-menu-item { display: flex; width: 100%; align-items: center; gap: 12px; padding: 8px 15px; text-align: left; color: #3f3f46; font-size: 14px; }.insert-menu-item:hover { background: #f3f8f5; color: #247456; }.insert-menu-arrow { margin-left: auto; color: #a1a1aa; font-size: 18px; line-height: 1; }
.toolbar-menu-divider { height: 1px; margin: 5px 12px; background: #e8e8e8; }
.table-picker { position: absolute; z-index: 51; top: 6px; left: calc(100% + 8px); width: 300px; border: 1px solid #ececec; border-radius: 16px; background: #ffffff; padding: 16px; box-shadow: 0 14px 32px rgba(24, 24, 27, .14); }
/* 透明桥接：8px 的空隙也要算在子菜单里，否则鼠标穿过去就算离开了整个菜单，子菜单会先一步关掉 */
.table-picker::before { position: absolute; top: 0; left: -10px; height: 100%; width: 10px; content: ''; }
.table-picker-label { margin-bottom: 12px; color: #71717a; font-size: 15px; }
.table-picker-grid { display: grid; grid-template-columns: repeat(10, 1fr); gap: 5px; }
.table-picker-cell { height: 20px; border: 1px solid #e0e0e3; border-radius: 4px; background: #ffffff; }
.table-picker-cell-on { border-color: #8fd0b2; background: #e8f5ee; }
.color-menu { width: 302px; border-radius: 16px; padding: 14px 16px; }.color-menu p { margin-bottom: 10px; color: #71717a; font-size: 13px; }.color-reset { width: 100%; border: 1px solid #e4e4e7; border-radius: 6px; padding: 7px; color: #52525b; font-size: 13px; }.color-reset:hover { background: #f6f6f5; }.color-grid { display: grid; grid-template-columns: repeat(9, 1fr); gap: 6px; margin-top: 12px; }.color-grid button { width: 24px; height: 22px; border: 1px solid rgba(0, 0, 0, .08); border-radius: 4px; transition: transform .12s ease; }.color-grid button:hover { outline: 2px solid #3c9270; outline-offset: 1px; transform: scale(1.05); }
.block-menu { width: 150px; overflow: hidden; border-radius: 14px; padding: 8px; }.block-menu button { display: block; width: 100%; border-radius: 6px; padding: 6px 9px; text-align: left; color: #27272a; }.block-menu button:hover { background: #e8f5ee; color: #247456; }.block-menu button.block-menu-item-active { background: #e8f5ee; color: #247456; font-weight: 600; }.block-menu-h1 { font-size: 25px; font-weight: 700; }.block-menu-h2 { font-size: 21px; font-weight: 700; }.block-menu-h3 { font-size: 17px; font-weight: 700; }.block-menu-p, .block-menu-div { font-size: 14px; }
.align-menu { width: 56px; overflow: hidden; border-radius: 14px; padding: 7px; }.align-menu button { display: flex; width: 100%; height: 30px; align-items: center; justify-content: center; border-radius: 5px; color: #52525b; }.align-menu button:hover { background: #e8f5ee; color: #247456; }.align-menu button.align-menu-item-active { background: #e8f5ee; color: #247456; }
.more-menu { position: absolute; z-index: 40; top: calc(100% + 6px); right: 0; width: 166px; border: 1px solid #e4e4e7; border-radius: 7px; background: #fff; padding: 4px; box-shadow: 0 10px 24px rgba(24,24,27,.1); }
.more-menu-item { display: flex; width: 100%; align-items: center; gap: 8px; border-radius: 5px; padding: 8px; text-align: left; font-size: 13px; color: #52525b; }
.more-menu-item:hover { background: #f4f4f5; }
</style>
