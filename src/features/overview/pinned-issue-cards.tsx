import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@base-ui/react/button'
import { ChevronLeft, ChevronRight, Pin } from 'lucide-react'

import type { FeedItem } from './feed-items'
import type { LinkedPullRequest } from '@/lib/bindings'

import { LabelBadge } from '@/features/detail/label-badge'

import { FeedStatus } from './feed-status'
import { IssueLinkedPulls } from './issue-linked-pulls'

interface PinnedIssueCardsProps {
  items: readonly FeedItem[]
  issueLinks?: ReadonlyMap<string, readonly LinkedPullRequest[]>
  selectedItemId: string | null
  onSelect: (id: string, origin: HTMLButtonElement) => void
  onFilterLabel: (name: string) => void
  onOpenLinkedPullRequest?: (link: LinkedPullRequest, origin: HTMLButtonElement) => Promise<void>
}

export function PinnedIssueCards({ items, issueLinks, selectedItemId, onSelect, onFilterLabel, onOpenLinkedPullRequest }: PinnedIssueCardsProps) {
  const titleId = useId()
  const scroller = useRef<HTMLUListElement>(null)
  const [edges, setEdges] = useState({
    previous: false,
    next: false
  })

  useEffect(() => {
    const list = scroller.current
    if (!list) {
      return
    }

    function updateEdges() {
      if (!list) {
        return
      }

      const previous = list.scrollLeft > 1
      const next = list.scrollLeft + list.clientWidth < list.scrollWidth - 1
      setEdges(current => current.previous === previous && current.next === next
        ? current
        : {
          previous,
          next
        })
    }

    const observer = new ResizeObserver(updateEdges)
    observer.observe(list)
    list.addEventListener('scroll', updateEdges, { passive: true })
    updateEdges()

    return () => {
      observer.disconnect()
      list.removeEventListener('scroll', updateEdges)
    }
  }, [items.length])

  function scrollCards(direction: -1 | 1) {
    const list = scroller.current
    if (list) {
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      list.scrollBy({
        left: direction * list.clientWidth,
        behavior: motion ? 'instant' : 'smooth'
      })
    }
  }

  if (!items.length) {
    return null
  }

  return (
    <section
      className='pack-pinned-issues border-b border-border px-3 py-3'
      aria-labelledby={titleId}
    >
      <div className='mb-2 flex min-h-6 items-center justify-between gap-2'>
        <h2
          id={titleId}
          className='flex items-center gap-1.5 text-xs font-medium text-muted-foreground'
        >
          <Pin
            aria-hidden='true'
            className='size-3 text-(--warning)'
          />
          Pinned issues
          {(edges.previous || edges.next) && <span
            aria-hidden='true'
            className='tabular-nums'
          >{items.length.toLocaleString()}</span>}
        </h2>
        {(edges.previous || edges.next) && (
          <div className='flex items-center gap-1'>
            <Button
              className='pack-feed-control grid size-6 place-items-center rounded'
              aria-label='Previous pinned issues'
              disabled={!edges.previous}
              onClick={() => scrollCards(-1)}
            >
              <ChevronLeft
                className='size-3.5'
                aria-hidden='true'
              />
            </Button>
            <Button
              className='pack-feed-control grid size-6 place-items-center rounded'
              aria-label='Next pinned issues'
              disabled={!edges.next}
              onClick={() => scrollCards(1)}
            >
              <ChevronRight
                className='size-3.5'
                aria-hidden='true'
              />
            </Button>
          </div>
        )}
      </div>
      <ul
        ref={scroller}
        className='pack-pinned-issues-grid grid gap-2 overflow-x-auto'
      >
        {items.map(item => {
          const links = issueLinks?.get(item.id)
          return (
            <li
              key={item.id}
              className='pack-pinned-issue-entry relative min-w-0'
            >
              <Button
                className='pack-pinned-issue min-w-0 items-start rounded-md border border-border px-3 py-2.5 text-left'
                data-issue-row=''
                data-item-id={item.id}
                aria-current={selectedItemId === item.id ? 'true' : undefined}
                onClick={event => onSelect(item.id, event.currentTarget)}
              >
                <span className='grid min-w-0 gap-1.5'>
                  <span className='flex h-6 min-w-0 items-center gap-1.5 pr-6 text-[11px] text-muted-foreground'>
                    <FeedStatus item={item} />
                    <span className='truncate'>{item.repo}</span>
                    <span className='shrink-0 font-mono'>#{item.number}</span>
                  </span>
                  <span
                    className='line-clamp-2 min-w-0 text-[13px] leading-snug font-medium wrap-anywhere'
                    title={item.title}
                  >{item.title}</span>
                </span>
              </Button>
              {item.labels.length > 0 && (
                <div className='pack-pinned-labels pointer-events-none relative flex min-w-0 items-start gap-1 overflow-hidden whitespace-nowrap'>
                  {item.labels.slice(0, 2).map(label => (
                    <LabelBadge
                      key={label.name}
                      label={label}
                      onFilter={onFilterLabel}
                      truncate
                    />
                  ))}
                </div>
              )}
              {links?.length && onOpenLinkedPullRequest
                ? (
                  <div className='absolute top-2 right-2'>
                    <IssueLinkedPulls
                      issueRepo={item.repo}
                      links={links}
                      onOpen={onOpenLinkedPullRequest}
                    />
                  </div>
                )
                : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
