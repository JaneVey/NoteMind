/**
 * 渲染出来的图片加一层交互：单击选中（加粗描边），选中后再点一下全屏查看；
 * 选中时右下角出现缩放手柄，拖拽改写 `![[名字|宽度]]`。
 *
 * <p>和代码块的复制按钮一样，这些都是模块里手动建的 DOM，不经过 Vue。
 */

const RESIZE_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13v7H9"/></svg>'

export interface ImageWidgetOptions {
  /** 拖拽结束后把新宽度写回文档；index 是第几张 `![[…]]` 图片 */
  onResize?: (image: HTMLImageElement, index: number, width: number) => void
}

/** 给容器里还没包装过的图片挂上交互 */
export function decorateImages(root: HTMLElement, options: ImageWidgetOptions = {}): void {
  const images = Array.from(root.querySelectorAll<HTMLImageElement>('img'))
    .filter((image) => !image.closest('.cm-image'))

  let embedIndex = 0
  for (const image of images) {
    const isEmbed = Boolean(image.dataset.embed)
    decorate(image, isEmbed ? embedIndex : 0, options)
    if (isEmbed) embedIndex += 1
  }
}

function decorate(image: HTMLImageElement, index: number, options: ImageWidgetOptions): void {
  const box = document.createElement('span')
  box.className = 'cm-image'
  image.replaceWith(box)
  box.appendChild(image)

  if (options.onResize && image.dataset.embed) {
    box.appendChild(createResizeHandle(box, image, index, options.onResize))
  }

  // 点图片不冒泡到「点块进源码」：第一次选中，再点一次看大图
  box.addEventListener('mousedown', (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (box.classList.contains('cm-image-selected')) {
      openLightbox(image.src)
      return
    }
    selectImage(box)
  })
}

export function selectImage(box: HTMLElement): void {
  box.closest('.cm-md-block, .reading-content')
    ?.querySelectorAll('.cm-image-selected')
    .forEach((element) => element.classList.remove('cm-image-selected'))
  box.classList.add('cm-image-selected')

  const clear = (event: Event): void => {
    const target = event.target
    if (target instanceof Node && box.contains(target)) return
    box.classList.remove('cm-image-selected')
    document.removeEventListener('mousedown', clear, true)
    document.removeEventListener('keydown', clearKey, true)
  }
  const clearKey = (event: Event): void => {
    if (event instanceof KeyboardEvent && event.key === 'Escape') clear(event)
  }

  // 当前这次点击还没走完，等这一轮事件结束再挂，否则立刻就被自己清掉
  window.setTimeout(() => {
    document.addEventListener('mousedown', clear, true)
    document.addEventListener('keydown', clearKey, true)
  }, 0)
}

function createResizeHandle(
  box: HTMLElement,
  image: HTMLImageElement,
  index: number,
  onResize: NonNullable<ImageWidgetOptions['onResize']>,
): HTMLElement {
  const handle = document.createElement('span')
  handle.className = 'cm-image-resize'
  handle.title = '拖拽调整大小'
  handle.innerHTML = RESIZE_ICON

  handle.addEventListener('mousedown', (event) => {
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = image.getBoundingClientRect().width
    box.classList.add('cm-image-resizing')

    const move = (moveEvent: MouseEvent): void => {
      const width = Math.max(60, Math.round(startWidth + (moveEvent.clientX - startX)))
      image.style.width = `${width}px`
    }
    const finish = (): void => {
      document.removeEventListener('mousemove', move, true)
      document.removeEventListener('mouseup', finish, true)
      box.classList.remove('cm-image-resizing')
      onResize(image, index, Math.round(image.getBoundingClientRect().width))
    }

    document.addEventListener('mousemove', move, true)
    document.addEventListener('mouseup', finish, true)
  })

  return handle
}

/** 全屏查看：点任意处或按 Esc 关闭 */
function openLightbox(src: string): void {
  const overlay = document.createElement('div')
  overlay.className = 'cm-image-lightbox'
  const image = document.createElement('img')
  image.src = src
  overlay.appendChild(image)

  const close = (): void => {
    overlay.remove()
    document.removeEventListener('keydown', onKey)
  }
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') close()
  }
  overlay.addEventListener('click', close)
  document.addEventListener('keydown', onKey)
  document.body.appendChild(overlay)
}
