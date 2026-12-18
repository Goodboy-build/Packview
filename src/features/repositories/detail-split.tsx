import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'

import { clampDetailWidth, defaultDetailWidth, dividerWidth, maxDetailWidth, minDetailWidth, resizeWithKey } from './detail-split-sizing'

interface DetailSplitProps {
  overview: ReactNode
  detail: ReactNode
  preferredWidth: number | null
  onResize: (width: number) => void
}

interface DetailDrag {
  pointerId: number
  startX: number
  startWidth: number
  width: number
}

export function DetailSplit({ overview, detail, preferredWidth, onResize }: DetailSplitProps) {
  const panelId = useId()
  const container = useRef<HTMLDivElement>(null)
  const drag = useRef<DetailDrag | null>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const [maximum, setMaximum] = useState(() => maxDetailWidth(Infinity))
  const width = clampDetailWidth(preview ?? preferredWidth ?? defaultDetailWidth, maximum)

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

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || drag.current) {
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
    if (!current || current.pointerId !== event.pointerId) {
      return
    }

    current.width = clampDetailWidth(current.startWidth + current.startX - event.clientX, maximum)
    setPreview(current.width)
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) {
      return
    }

    drag.current = null
    setPreview(null)
    if (event.type === 'pointerup' && current.width !== current.startWidth) {
      onResize(clampDetailWidth(current.width, maximum))
    }
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    const next = resizeWithKey(event.key, width, maximum)
    if (next !== undefined) {
      event.preventDefault()
      onResize(next)
    }
  }

  return (
    <div
      ref={container}
      className='relative flex min-h-0 min-w-0 flex-1'
    >
      {overview}
      {detail && (
        <>
          <div
            role='separator'
            tabIndex={0}
            aria-label='Resize detail pane'
            aria-controls={panelId}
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
            id={panelId}
            className='absolute inset-0 z-10 flex min-h-0 min-w-0 flex-col overflow-hidden bg-detail min-[1000px]:static min-[1000px]:shrink-0'
            style={{ flexBasis: width }}
          >
            {detail}
          </div>
        </>
      )}
    </div>
  )
}
