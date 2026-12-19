import { type RefObject, useEffect, useEffectEvent, useMemo, useRef } from 'react'

import type { FeedItem } from './feed-items'
import type { VisiblePullCheck } from '@/features/repositories/visible-pull-checks'

const pullRowSelector = '[data-pull-row]'

export function useVisiblePullRows(
  scroll: RefObject<HTMLDivElement | null>,
  items: readonly FeedItem[],
  selectedItemId: string | null,
  enabled: boolean,
  onVisiblePullChecks?: (targets: VisiblePullCheck[]) => void
) {
  const targets = useMemo(() => {
    const byId = new Map<string, VisiblePullCheck>()
    for (const item of items) {
      if (item.kind === 'pull' && item.number !== null && item.repositoryId !== undefined) {
        byId.set(item.id, {
          id: item.id,
          repo: item.repo,
          repositoryId: item.repositoryId,
          number: item.number,
          headSha: item.headSha ?? null,
          updatedAt: item.updatedAt
        })
      }
    }

    return byId
  }, [items])

  useVisibleFeedRows(scroll, pullRowSelector, targets, selectedItemId, enabled, onVisiblePullChecks)
}

export function useVisibleFeedRows<T>(
  scroll: RefObject<HTMLDivElement | null>,
  selector: string,
  targets: ReadonlyMap<string, T>,
  selectedItemId: string | null,
  enabled: boolean,
  onVisibleRows?: (targets: T[]) => void
) {
  const intersections = useRef(new Map<HTMLElement, string>())
  const publish = useEffectEvent(() => {
    const detailOverlay = selectedItemId && !window.matchMedia('(min-width: 1000px)').matches
    if (!enabled || detailOverlay || document.visibilityState === 'hidden') {
      onVisibleRows?.([])
      return
    }

    const visible = new Set(intersections.current.values())
    onVisibleRows?.(Array.from(visible).flatMap(id => {
      const target = targets.get(id)
      return target ? [target] : []
    }))
  })

  useEffect(() => {
    const root = scroll.current
    if (!enabled || !root || typeof IntersectionObserver === 'undefined') {
      return
    }

    const inView = intersections.current
    const observedRows = new Map<HTMLElement, string>()
    const media = window.matchMedia('(min-width: 1000px)')
    const updateVisibility = () => publish()
    const viewport = new IntersectionObserver(entries => {
      let changed = false
      for (const { target, isIntersecting, intersectionRatio } of entries) {
        if (target instanceof HTMLElement) {
          const id = observedRows.get(target)
          if (!id) {
            continue
          }

          if (isIntersecting && intersectionRatio > 0) {
            if (inView.get(target) !== id) {
              inView.set(target, id)
              changed = true
            }
          } else if (inView.delete(target)) {
            changed = true
          }
        }
      }

      if (changed) {
        publish()
      }
    }, {
      root,
      threshold: 0.01,
      rootMargin: '-32px 0px 0px'
    })

    function reconcileRow(row: HTMLElement) {
      const id = row.matches(selector) && root?.contains(row)
        ? row.dataset.pullId ?? row.dataset.itemId
        : undefined

      if (observedRows.get(row) === id) {
        return
      }

      if (observedRows.delete(row)) {
        viewport.unobserve(row)
        inView.delete(row)
      }

      if (id) {
        observedRows.set(row, id)
        viewport.observe(row)
      }
    }

    function reconcileSubtree(node: Node) {
      if (node instanceof HTMLElement) {
        reconcileRow(node)
        node.querySelectorAll<HTMLElement>(selector).forEach(reconcileRow)
      }
    }

    root.querySelectorAll<HTMLElement>(selector).forEach(reconcileRow)
    const changes = new MutationObserver(records => {
      const previousCount = inView.size
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof HTMLElement) {
          reconcileRow(record.target)
        }

        record.addedNodes.forEach(reconcileSubtree)
        record.removedNodes.forEach(reconcileSubtree)
      }

      if (inView.size !== previousCount) {
        publish()
      }
    })

    changes.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-pull-row', 'data-pull-id', 'data-issue-row', 'data-item-id']
    })

    media.addEventListener('change', updateVisibility)
    document.addEventListener('visibilitychange', updateVisibility)
    return () => {
      changes.disconnect()
      viewport.disconnect()
      observedRows.clear()
      inView.clear()
      publish()
      media.removeEventListener('change', updateVisibility)
      document.removeEventListener('visibilitychange', updateVisibility)
    }
  }, [enabled, scroll, selector])

  useEffect(() => {
    publish()
  }, [enabled, targets, selectedItemId])
}
