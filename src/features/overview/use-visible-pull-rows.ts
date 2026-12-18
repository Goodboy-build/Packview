import { type RefObject, useEffect, useEffectEvent, useRef } from 'react'

import type { FeedItem } from './feed-items'
import type { VisiblePullCheck } from '@/features/repositories/visible-pull-checks'

export function useVisiblePullRows(
  scroll: RefObject<HTMLDivElement | null>,
  items: readonly FeedItem[],
  selectedItemId: string | null,
  enabled: boolean,
  onVisiblePullChecks?: (targets: VisiblePullCheck[]) => void
) {
  const intersections = useRef(new Set<string>())
  const observedRows = useRef(new Map<string, HTMLElement>())
  const observer = useRef<IntersectionObserver | null>(null)
  const rowKey = items.filter(item => item.kind === 'pull').map(item => item.id).join('\n')
  const publish = useEffectEvent(() => {
    const detailOverlay = selectedItemId && !window.matchMedia('(min-width: 1000px)').matches
    if (!enabled || detailOverlay || document.visibilityState === 'hidden') {
      onVisiblePullChecks?.([])
      return
    }

    onVisiblePullChecks?.(items.flatMap(item => item.kind === 'pull' && item.number !== null
      && item.repositoryId !== undefined && intersections.current.has(item.id)
      ? [{
        id: item.id,
        repo: item.repo,
        repositoryId: item.repositoryId,
        number: item.number,
        headSha: item.headSha ?? null,
        updatedAt: item.updatedAt
      }]
      : []))
  })

  useEffect(() => {
    const root = scroll.current
    if (!enabled || !root || typeof IntersectionObserver === 'undefined') {
      return
    }

    const inView = intersections.current
    const rows = observedRows.current
    const media = window.matchMedia('(min-width: 1000px)')
    const updateVisibility = () => publish()
    const viewport = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.itemId
        if (id && rows.get(id) === entry.target) {
          if (entry.isIntersecting && entry.intersectionRatio > 0) {
            inView.add(id)
          } else {
            inView.delete(id)
          }
        }
      }

      publish()
    }, {
      root,
      threshold: 0.01,
      rootMargin: '-32px 0px 0px'
    })

    observer.current = viewport
    media.addEventListener('change', updateVisibility)
    document.addEventListener('visibilitychange', updateVisibility)
    return () => {
      viewport.disconnect()
      observer.current = null
      rows.clear()
      inView.clear()
      publish()
      media.removeEventListener('change', updateVisibility)
      document.removeEventListener('visibilitychange', updateVisibility)
    }
  }, [enabled, scroll])

  useEffect(() => {
    const viewport = observer.current
    if (!viewport) {
      return
    }

    const previousRows = observedRows.current
    const nextRows = new Map<string, HTMLElement>()
    for (const row of scroll.current?.querySelectorAll<HTMLElement>('[data-pull-row]') ?? []) {
      const id = row.dataset.itemId
      if (id) {
        nextRows.set(id, row)
      }
    }

    for (const [id, row] of previousRows) {
      if (nextRows.get(id) !== row) {
        viewport.unobserve(row)
        previousRows.delete(id)
        intersections.current.delete(id)
      }
    }

    for (const [id, row] of nextRows) {
      if (!previousRows.has(id)) {
        previousRows.set(id, row)
        viewport.observe(row)
      }
    }

    publish()
  }, [enabled, rowKey, scroll])

  useEffect(() => {
    publish()
  }, [enabled, items, selectedItemId])
}
