import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { Dialog } from '@base-ui/react/dialog'

import './detail-split.css'

import { clampDetailWidth, defaultDetailWidth, dividerWidth, maxDetailWidth, minDetailWidth, resizeWithKey } from './detail-split-sizing'

interface DetailSplitProps {
  overview: ReactNode
  detail: ReactNode
  linkedDetail?: ReactNode
  drawerItemId?: string
  overlay?: boolean
  closing?: boolean
  onClose?: () => void
  onCloseComplete?: () => void
  returnFocus?: () => HTMLElement | null
  detailTitleId?: string
  preferredWidth: number | null
  onResize: (width: number) => void
}

interface DetailDrag {
  pointerId: number
  startX: number
  startWidth: number
  width: number
}

export function DetailSplit({
  overview, detail, linkedDetail, drawerItemId, overlay = false, closing = false, onClose, onCloseComplete, returnFocus, detailTitleId, preferredWidth, onResize
}: DetailSplitProps) {
  const panelId = useId()
  const container = useRef<HTMLDivElement>(null)
  const drawer = useRef<HTMLDivElement>(null)
  const drag = useRef<DetailDrag | null>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const [maximum, setMaximum] = useState(() => maxDetailWidth(Infinity))
  const width = clampDetailWidth(preview ?? preferredWidth ?? defaultDetailWidth, maximum)
  const splitHotkeys = useHotkeys<HTMLDivElement>('escape', event => {
    if (event.currentTarget instanceof HTMLDivElement) {
      event.stopPropagation()
      onClose?.()
    }
  }, {
    enabled: !overlay && Boolean(detail && onClose),
    enableOnFormTags: true,
    enableOnContentEditable: true,
    ignoreModifiers: true,
    useKey: true
  }, [onClose])

  useEffect(() => {
    const element = container.current
    if (!element) {
      return
    }

    const observer = new ResizeObserver(([entry]) => {
      setMaximum(maxDetailWidth(entry.contentRect.width))
    })

    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (drawerItemId && !closing) {
      drawer.current?.querySelector<HTMLElement>('[data-detail-close]')?.focus({ preventScroll: true })
    }
  }, [closing, drawerItemId])

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (closing || event.button !== 0 || drag.current) {
      return
    }

    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: width,
      width
    }

    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (closing || !current || current.pointerId !== event.pointerId) {
      return
    }

    current.width = clampDetailWidth(current.startWidth + current.startX - event.clientX, maximum)
    setPreview(current.width)
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (closing || !current || current.pointerId !== event.pointerId) {
      return
    }

    drag.current = null
    setPreview(null)
    if (event.type === 'pointerup' && current.width !== current.startWidth) {
      onResize(clampDetailWidth(current.width, maximum))
    }
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (closing) {
      return
    }

    const next = resizeWithKey(event.key, width, maximum)
    if (next !== undefined) {
      event.preventDefault()
      onResize(next)
    }
  }

  const paneStyle = { '--detail-stack-width': `${width + dividerWidth}px` } as CSSProperties
  function renderPane(content: ReactNode, contentId: string) {
    return content && (
      <>
        <div
          role='separator'
          tabIndex={0}
          aria-label='Resize detail pane'
          aria-controls={contentId}
          aria-orientation='vertical'
          aria-valuemin={minDetailWidth}
          aria-valuemax={maximum}
          aria-valuenow={width}
          title='Drag to resize detail pane'
          className='group z-10 hidden shrink-0 cursor-col-resize touch-none place-items-center border-x border-border bg-card outline-none select-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring min-[1000px]:grid'
          style={{ width: dividerWidth }}
          onPointerDown={startDrag}
          onPointerMove={moveDrag}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onKeyDown={handleKey}
          onDoubleClick={() => onResize(clampDetailWidth(defaultDetailWidth, maximum))}
        >
          <span className='h-7 w-px rounded-full bg-input group-hover:bg-primary group-focus-visible:bg-primary' />
        </div>
        <div
          id={contentId}
          className='flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-detail'
        >
          {content}
        </div>
      </>
    )
  }

  const drawerDetail = linkedDetail ?? (overlay ? detail : null)

  return (
    <div
      ref={container}
      className='relative flex min-h-0 min-w-0 flex-1'
    >
      <div className='flex min-h-0 min-w-0 flex-1'>{overview}</div>
      {!overlay && detail && (
        <div
          ref={splitHotkeys}
          className='detail-stack detail-panel absolute inset-0 z-10 flex min-h-0 min-w-0'
          style={paneStyle}
        >{renderPane(detail, panelId)}</div>
      )}
      <Dialog.Root
        open={Boolean(drawerDetail) && !closing}
        onOpenChange={open => {
          if (!open) {
            onClose?.()
          }
        }}
        onOpenChangeComplete={open => {
          if (!open && closing) {
            drag.current = null
            setPreview(null)
            onCloseComplete?.()
          }
        }}
      >
        <Dialog.Portal container={container}>
          <Dialog.Backdrop className='detail-drawer-backdrop fixed inset-0 z-30 bg-black/55' />
          <Dialog.Viewport className='detail-drawer-viewport pointer-events-none absolute inset-0 z-40 overflow-clip'>
            <Dialog.Popup
              ref={drawer}
              className='detail-stack detail-drawer pointer-events-auto absolute inset-0 flex min-h-0 min-w-0 bg-detail'
              aria-labelledby={detailTitleId}
              aria-modal='true'
              style={paneStyle}
              initialFocus={() => drawer.current?.querySelector<HTMLElement>('[data-detail-close]') ?? true}
              finalFocus={() => returnFocus?.() || container.current?.querySelector<HTMLElement>('input.pack-feed-search') || true}
            >
              {renderPane(drawerDetail, `${panelId}-drawer`)}
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
