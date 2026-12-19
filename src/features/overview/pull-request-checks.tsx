import { useEffect, useId, useRef, useState } from 'react'
import { Check, CircleHelp, Clock, Minus, X } from 'lucide-react'

import type { PullRequestCheckState } from '@/lib/bindings'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { type CheckTone, summarizePullRequestChecks } from './pull-request-check-summary'

const toneStyles = {
  success: {
    Icon: Check,
    color: 'text-(--live)'
  },
  failure: {
    Icon: X,
    color: 'text-destructive'
  },
  pending: {
    Icon: Clock,
    color: 'text-(--warning)'
  },
  neutral: {
    Icon: Minus,
    color: 'text-muted-foreground'
  },
  unknown: {
    Icon: CircleHelp,
    color: 'text-muted-foreground'
  },
  stale: {
    Icon: Clock,
    color: 'text-muted-foreground'
  }
} satisfies Record<CheckTone, { Icon: typeof Check, color: string }>

interface PullRequestChecksProps {
  checks?: PullRequestCheckState | null
  loading?: boolean
}

interface ChecksTooltipProps {
  summary: NonNullable<ReturnType<typeof summarizePullRequestChecks>>
}

export function PullRequestChecks({ checks, loading }: PullRequestChecksProps) {
  const summary = summarizePullRequestChecks(checks)
  if (summary) {
    return <ChecksTooltip summary={summary} />
  }

  return loading
    ? (
      <span
        data-slot='pull-request-checks-skeleton'
        className='inline-flex shrink-0 items-center'
      >
        <span className='sr-only'>Loading CI checks</span>
        <span
          aria-hidden='true'
          className='inline-flex items-center gap-1 motion-safe:animate-pulse'
        >
          <span className='size-3 rounded-sm bg-muted-foreground/30' />
          <span className='h-2 w-[3ch] rounded-sm bg-muted-foreground/30' />
        </span>
      </span>
    )
    : null
}

function ChecksTooltip({ summary }: ChecksTooltipProps) {
  const { jobs, passed, total, stale, tone } = summary
  const triggerId = useId()
  const tooltipId = useId()
  const trigger = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const { Icon, color } = toneStyles[tone]

  useEffect(() => {
    const row = trigger.current?.closest('button, [role="button"]')
    if (!row) {
      return
    }

    const onFocus = () => {
      if (row.matches(':focus-visible')) {
        setOpen(true)
      }
    }

    const dismiss = () => setOpen(false)
    row.addEventListener('focus', onFocus)
    row.addEventListener('blur', dismiss)
    row.addEventListener('pointerdown', dismiss)
    row.addEventListener('click', dismiss)
    return () => {
      row.removeEventListener('focus', onFocus)
      row.removeEventListener('blur', dismiss)
      row.removeEventListener('pointerdown', dismiss)
      row.removeEventListener('click', dismiss)
    }
  }, [])

  useEffect(() => {
    if (!open) {
      return
    }

    const row = trigger.current?.closest('button, [role="button"]')
    if (!row) {
      return
    }

    const ids = row.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean) ?? []
    row.setAttribute('aria-describedby', [...ids, tooltipId].join(' '))
    return () => {
      const remainingIds = row.getAttribute('aria-describedby')?.split(/\s+/).filter(id => id && id !== tooltipId)
      if (remainingIds?.length) {
        row.setAttribute('aria-describedby', remainingIds.join(' '))
      } else {
        row.removeAttribute('aria-describedby')
      }
    }
  }, [open, tooltipId])

  return (
    <Tooltip
      open={open}
      onOpenChange={setOpen}
      triggerId={triggerId}
    >
      <TooltipTrigger
        id={triggerId}
        render={<span ref={trigger} />}
        data-slot='pull-request-checks'
        className='inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-medium tabular-nums text-muted-foreground'
      >
        <Icon
          className={cn('size-3 shrink-0', color)}
          aria-hidden='true'
        />
        <span aria-hidden='true'>{passed}/{total}</span>
        <span className='sr-only'>{stale ? 'Last known checks' : 'Checks'}: {passed} of {total} passed</span>
      </TooltipTrigger>
      <TooltipContent
        id={tooltipId}
        side='right'
        align='start'
        sideOffset={7}
        className='grid w-72 max-w-[calc(100vw-1rem)] gap-1 border border-border bg-(--popover) px-0 py-2 text-foreground shadow-lg [&>[data-side]]:bg-(--popover)'
        onClick={event => event.stopPropagation()}
      >
        <p className='px-3 font-semibold'>Checks</p>
        {stale && <p className='px-3 text-muted-foreground'>Showing last known results</p>}
        <ul className='max-h-[min(16rem,40vh)] overflow-y-auto overscroll-contain px-3'>
          {jobs.map(({ name, workflow, label, tone }, index) => {
            const status = toneStyles[tone]
            return (
              <li
                key={index}
                className='flex items-start gap-2 border-b border-border py-1.5 last:border-0'
              >
                <status.Icon
                  className={cn('mt-0.5 size-3.5 shrink-0', status.color)}
                  aria-hidden='true'
                />
                <div
                  className='min-w-0 flex-1 wrap-anywhere'
                  dir='auto'
                >
                  <p>{name}</p>
                  {workflow && <p className='text-muted-foreground'>{workflow}</p>}
                </div>
                <span className={cn('max-w-[42%] text-right', status.color)}>{label}</span>
              </li>
            )
          })}
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}
