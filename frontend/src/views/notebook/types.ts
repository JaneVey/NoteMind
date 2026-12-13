import type { Id } from '@/types/common'

/**
 * 笔记本页（`views/Notebook.vue`）的私有视图模型。
 *
 * <p>它与 `@/types/note.ts` 是两个模型：后者描述后端接口形状（正文叫 `contentMd`、
 * 时间是 ISO-8601 字符串），这里是原型阶段的本地 mock 数据（正文叫 `content`、
 * 时间是用于比较的数值、列表文案是预生成的 `updatedLabel`），强行合并会改变页面行为。
 *
 * <p>后端笔记接口接通后，整体替换为 `@/types/note` 的 `Note` / `Folder`。
 */

/** 侧栏 Tab */
export type SideTab = 'folders' | 'recent' | 'search' | 'images'

/** 编辑器视图模式 */
export type ViewMode = 'writing' | 'source' | 'reading'

/** 排序方式 */
export type SortOption =
  | 'titleAsc'
  | 'titleDesc'
  | 'updatedDesc'
  | 'updatedAsc'
  | 'createdDesc'
  | 'createdAsc'

/** 「最近编辑」的分组标题 */
export type RecentGroupLabel = '今天' | '过去 7 天' | '过去 30 天'

/** 侧栏列表里的一条笔记 */
export interface NotebookNote {
  id: Id
  title: string
  content: string
  folderId: Id | null
  updatedLabel: string
  recentGroup: RecentGroupLabel
  updatedAt: number
  createdAt: number
  /** 搜索结果里由后端算好的命中次数 */
  matchCount?: number
}

/** 笔记本页的文件夹；时间用于和笔记共用同一套排序 */
export interface NotebookFolder {
  id: Id
  name: string
  parentId: Id | null
  updatedAt: number
  createdAt: number
}

/** 递归目录树的节点：文件夹 + 子文件夹 + 直属笔记（已排序） */
export interface FolderNode {
  folder: NotebookFolder
  children: FolderNode[]
  notes: NotebookNote[]
}

/** 选中项右下角菜单的动作 */
export type ItemAction = 'move' | 'merge' | 'rename' | 'delete'

/** 移动弹窗里的文件夹选项，path 是带上层级的展示文本 */
export interface MoveFolderOption {
  id: Id | null
  path: string
}

/** 编辑器上方的标签页 */
export interface NoteTab {
  id: Id
  title: string
}

/** 目录树里的一组：文件夹 + 其下笔记（已排序） */
export interface FolderGroup {
  folder: NotebookFolder
  notes: NotebookNote[]
}

/** 排序菜单项 */
export interface SortOptionItem {
  value: SortOption
  label: string
  dividerAfter: boolean
}

/** 双链候选：标题、所在文件夹路径、是否在笔记本内重名 */
export interface LinkCandidate {
  id: Id
  title: string
  path: string
  duplicate: boolean
}

/** 编辑器当前光标处的格式状态，用于点亮工具栏 */
export interface EditorFormatState {
  /** 行内命令是否生效：bold / italic / strikeThrough / inlineCode / 列表 */
  commands: Record<string, boolean>
  /** 当前块级格式：h1 / h2 / h3 / p / blockquote / pre */
  block: string
  /** 当前高亮：transparent / default / red / orange / yellow / green / blue / purple */
  highlight: string
}
