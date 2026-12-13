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
    <span class="toolbar-divider" />
    <ToolbarMenu>
      <template #trigger="{ isOpen, toggle }">
        <button
          class="format-select"
          :class="isOpen ? 'format-select-active' : ''"
          :disabled="insertDisabled"
          :title="insertDisabled ? '编辑表格时不能插入块级内容' : '插入'"
          @click="toggleInsert(toggle)"
        ><CirclePlus class="h-4 w-4" />插入 <ChevronDown class="h-3.5 w-3.5" /></button>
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
          <button class="insert-menu-item" @mouseenter="closeTablePicker" @click="emit('insert-math'); close()"><Sigma class="h-4 w-4" />数学公式</button>
          <button class="insert-menu-item" @mouseenter="closeTablePicker" @click="emit('insert-footnote'); close()"><Superscript class="h-4 w-4" />脚注</button>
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
    <button class="format-button" :class="formatState.commands.strikeThrough ? 'format-button-on' : ''" title="删除线" @click="emit('run-command', 'strikeThrough')"><Strikethrough class="h-4 w-4" /></button>
    <button class="format-button" :class="formatState.commands.inlineCode ? 'format-button-on' : ''" title="行内代码" @click="emit('run-command', 'inlineCode')"><Code class="h-4 w-4" /></button>
    <ToolbarMenu>
      <template #trigger="{ isOpen, toggle }">
        <button
          class="format-button"
          :class="[isOpen ? 'format-button-active' : '', highlightActive ? 'format-button-on' : '']"
          title="高亮"
          @click="toggle"
        ><Highlighter class="h-4 w-4" /></button>
      </template>
      <template #panel="{ close }">
        <div class="highlight-menu">
          <button
            class="highlight-item"
            :class="formatState.highlight === 'default' ? 'highlight-item-active' : ''"
            @click="emit('run-command', 'highlight', ''); close()"
          >
            <span class="highlight-dot highlight-dot-default" />
            <span>默认</span>
            <Check v-if="formatState.highlight === 'default'" class="ml-auto h-4 w-4" />
          </button>
          <button
            v-for="color in highlightColors"
            :key="color.key"
            class="highlight-item"
            :class="formatState.highlight === color.key ? 'highlight-item-active' : ''"
            @click="emit('run-command', 'highlight', color.key); close()"
          >
            <span class="highlight-dot" :style="{ background: color.hex }" />
            <span>{{ color.label }}</span>
            <Check v-if="formatState.highlight === color.key" class="ml-auto h-4 w-4" />
          </button>
        </div>
      </template>
    </ToolbarMenu>
    <button class="format-button" :class="formatState.commands.comment ? 'format-button-on' : ''" title="注释" @click="emit('run-command', 'comment')"><MessageSquareText class="h-4 w-4" /></button>
    <ToolbarMenu>
      <template #trigger="{ isOpen, toggle }">
        <button class="format-select" :class="isOpen ? 'format-select-active' : ''" title="切换格式" @click="toggle">{{ currentBlockLabel }} <ChevronDown class="h-3.5 w-3.5" /></button>
      </template>
      <template #panel="{ close }">
        <div class="block-menu"><button v-for="block in blockOptions" :key="block.tag" :class="[`block-menu-${block.tag}`, formatState.block === block.tag ? 'block-menu-item-active' : '']" @click="emit('select-block', block.tag); close()">{{ block.label }}</button></div>
      </template>
    </ToolbarMenu>
    <span class="toolbar-divider" />
    <button class="format-button" :class="formatState.commands.task ? 'format-button-on' : ''" title="待办列表" @click="emit('insert-todo')"><ListTodo class="h-4 w-4" /></button>
    <button class="format-button" :class="formatState.commands.insertUnorderedList ? 'format-button-on' : ''" title="项目符号" @click="emit('run-command', 'insertUnorderedList')"><List class="h-4 w-4" /></button>
    <button class="format-button" :class="formatState.commands.insertOrderedList ? 'format-button-on' : ''" title="数字符号" @click="emit('run-command', 'insertOrderedList')"><ListOrdered class="h-4 w-4" /></button>
    <button class="format-button" title="减少缩进" @click="emit('run-command', 'outdent')"><IndentDecrease class="h-4 w-4" /></button>
    <button class="format-button" title="增加缩进" @click="emit('run-command', 'indent')"><IndentIncrease class="h-4 w-4" /></button>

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
  Check, ChevronDown, CirclePlus, Code, Code2, Download, Eye,
  Highlighter, IndentDecrease, IndentIncrease, Link, Link2, List, ListOrdered, ListTodo,
  MessageSquareText, Minus, MoreHorizontal, PenLine, Redo2,
  Sigma, Strikethrough, Superscript, Table2, Undo2,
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
  /** 光标在表格格子里：禁止插入块级内容，否则会落到表格外面 */
  insertDisabled?: boolean
}>(), {
  formatState: () => ({ commands: {}, block: 'p', highlight: 'transparent' }),
  insertDisabled: false,
})

function toggleInsert(toggle: () => void): void {
  if (props.insertDisabled) return
  toggle()
}

const emit = defineEmits<{
  'run-command': [command: string, value?: string]
  'format-block': [tag: string]
  'select-block': [tag: string]
  'insert-table': [payload: { rows: number; cols: number }]
  'export-markdown': []
  'insert-wiki-link': []
  'insert-markdown-link': []
  'insert-todo': []
  'insert-horizontal-rule': []
  'insert-math': []
  'insert-footnote': []
  'toggle-mode': []
}>()

const blockOptions = [
  { tag: 'h1', label: '标题 1' },
  { tag: 'h2', label: '标题 2' },
  { tag: 'h3', label: '标题 3' },
  { tag: 'p', label: '正文' },
  { tag: 'blockquote', label: '引用' },
]

const blockLabels: Record<string, string> = {
  h1: '标题 1', h2: '标题 2', h3: '标题 3', p: '正文', blockquote: '引用', pre: '代码块',
}

const currentBlockLabel = computed(() => blockLabels[props.formatState.block] ?? '正文')

const highlightActive = computed(() => props.formatState.highlight !== 'transparent')

/** 彩色高亮的调色板：颜色圆点写进 `==` 标记里，不是 HTML */
const highlightColors = [
  { key: 'red', label: '红色', hex: '#ef4444' },
  { key: 'orange', label: '橙色', hex: '#f97316' },
  { key: 'yellow', label: '黄色', hex: '#eab308' },
  { key: 'green', label: '绿色', hex: '#22c55e' },
  { key: 'blue', label: '蓝色', hex: '#3b82f6' },
  { key: 'purple', label: '紫色', hex: '#8b5cf6' },
]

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
.editor-toolbar { display: flex; min-height: 54px; flex-shrink: 0; flex-wrap: wrap; align-items: center; gap: 2px; border-bottom: 1px solid #e8e8e8; background: #fff; padding: 6px 18px; }
.format-button { height: 28px; width: 28px; font-size: 14px; }
.format-select { display: inline-flex; height: 28px; align-items: center; gap: 4px; border-radius: 5px; padding: 0 8px; font-size: 12px; color: #52525b; }
.format-select:hover, .format-select-active, .format-button-active { background: #f0f0ee; color: #27272a; }
.format-select:disabled { opacity: .4; cursor: default; }
.format-select:disabled:hover { background: transparent; color: #52525b; }
.format-button-on { background: #e8f5ee; color: #247456; }
.format-button-strong { color: #27272a; }
.format-button:disabled { opacity: .35; cursor: default; }
.format-button:disabled:hover { background: transparent; color: #71717a; }
.toolbar-divider { height: 18px; width: 1px; margin: 0 5px; background: #e4e4e7; }
.insert-menu, .block-menu, .align-menu, .highlight-menu { position: absolute; z-index: 50; top: calc(100% + 7px); left: 0; background: #fff; box-shadow: 0 12px 28px rgba(24, 24, 27, .14); }
.insert-menu { width: 196px; border-radius: 16px; padding: 8px 0; }.insert-menu-item { display: flex; width: 100%; align-items: center; gap: 12px; padding: 8px 15px; text-align: left; color: #3f3f46; font-size: 14px; }.insert-menu-item:hover { background: #f3f8f5; color: #247456; }.insert-menu-arrow { margin-left: auto; color: #a1a1aa; font-size: 18px; line-height: 1; }
.toolbar-menu-divider { height: 1px; margin: 5px 12px; background: #e8e8e8; }
.table-picker { position: absolute; z-index: 51; top: 6px; left: calc(100% + 8px); width: 300px; border: 1px solid #ececec; border-radius: 16px; background: #ffffff; padding: 16px; box-shadow: 0 14px 32px rgba(24, 24, 27, .14); }
/* 透明桥接：8px 的空隙也要算在子菜单里，否则鼠标穿过去就算离开了整个菜单，子菜单会先一步关掉 */
.table-picker::before { position: absolute; top: 0; left: -10px; height: 100%; width: 10px; content: ''; }
.table-picker-label { margin-bottom: 12px; color: #71717a; font-size: 15px; }
.table-picker-grid { display: grid; grid-template-columns: repeat(10, 1fr); gap: 5px; }
.table-picker-cell { height: 20px; border: 1px solid #e0e0e3; border-radius: 4px; background: #ffffff; }
.table-picker-cell-on { border-color: #8fd0b2; background: #e8f5ee; }
.block-menu { width: 150px; overflow: hidden; border-radius: 14px; padding: 8px; }
.highlight-menu { width: 172px; overflow: hidden; border-radius: 14px; padding: 8px; }
.highlight-item { display: flex; width: 100%; align-items: center; gap: 9px; border-radius: 6px; padding: 7px 9px; text-align: left; color: #27272a; font-size: 13px; }
.highlight-item:hover, .highlight-item-active { background: #e8f5ee; color: #247456; }
.highlight-dot { height: 14px; width: 14px; flex-shrink: 0; border-radius: 50%; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .08); }
.highlight-dot-default { background: linear-gradient(135deg, #f4f4f5 50%, #d4d4d8 50%); }.block-menu button { display: block; width: 100%; border-radius: 6px; padding: 6px 9px; text-align: left; color: #27272a; }.block-menu button:hover { background: #e8f5ee; color: #247456; }.block-menu button.block-menu-item-active { background: #e8f5ee; color: #247456; font-weight: 600; }.block-menu-h1 { font-size: 25px; font-weight: 700; }.block-menu-h2 { font-size: 21px; font-weight: 700; }.block-menu-h3 { font-size: 17px; font-weight: 700; }.block-menu-p, .block-menu-div { font-size: 14px; }
.align-menu { width: 56px; overflow: hidden; border-radius: 14px; padding: 7px; }.align-menu button { display: flex; width: 100%; height: 30px; align-items: center; justify-content: center; border-radius: 5px; color: #52525b; }.align-menu button:hover { background: #e8f5ee; color: #247456; }.align-menu button.align-menu-item-active { background: #e8f5ee; color: #247456; }
.more-menu { position: absolute; z-index: 40; top: calc(100% + 6px); right: 0; width: 166px; border: 1px solid #e4e4e7; border-radius: 7px; background: #fff; padding: 4px; box-shadow: 0 10px 24px rgba(24,24,27,.1); }
.more-menu-item { display: flex; width: 100%; align-items: center; gap: 8px; border-radius: 5px; padding: 8px; text-align: left; font-size: 13px; color: #52525b; }
.more-menu-item:hover { background: #f4f4f5; }
</style>
