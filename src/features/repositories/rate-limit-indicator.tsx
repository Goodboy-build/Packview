import { Gauge } from 'lucide-react'

import type { RateLimits } from '@/lib/bindings'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { useRateLimits } from './use-rate-limits'

const numberFormat = new Intl.NumberFormat()

export function formatRateLimitReset(reset: number, now: number) {
  const date = new Date(reset * 1000)
  const sameDay = date.toDateString() === new Date(now).toDateString()
  return new Intl.DateTimeFormat(undefined, {
    ...(sameDay
      ? {}
      : {
        month: 'short',
        day: 'numeric',
        ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' })
      }),
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short'
  }).format(date)
}

interface RateLimitRowProps {
  title: string
  rate: RateLimits['rest'] | undefined
  now: number
  stale: boolean
}

function RateLimitRow({ title, rate, now, stale }: RateLimitRowProps) {
  const expired = rate && rate.reset * 1000 <= now
  return (
    <li className='grid gap-0.5 border-t border-border pt-2'>
      <div className='flex justify-between gap-3'>
        <span className='font-medium'>{title}</span>
        {rate && (
          <span className='tabular-nums'>
            {numberFormat.format(rate.remaining)} / {numberFormat.format(rate.limit)} remaining
          </span>
        )}
      </div>
      {rate && (
        <p className='text-muted-foreground'>
          {expired ? 'Previous reset' : 'Resets'} {formatRateLimitReset(rate.reset, now)}
          {(expired || stale) && ' · Last known'}
        </p>
      )}
    </li>
  )
}

export function RateLimitIndicator() {
  const { limits, loading, unavailable, online, now, refresh } = useRateLimits()
  const expired = limits && (limits.rest.reset * 1000 <= now || limits.graphql.reset * 1000 <= now)
  const stale = !online || unavailable
  const buckets = limits && [
    {
      title: 'REST',
      rate: limits.rest
    },
    {
      title: 'GraphQL',
      rate: limits.graphql
    }
  ]

  const limitingBucket = !stale && !expired && buckets
    ? buckets.filter(({ rate }) => rate.limit > 0)
      .map(({ title, rate }) => ({
        title,
        fraction: rate.remaining / rate.limit
      }))
      .sort((a, b) => a.fraction - b.fraction)[0]
    : undefined

  const remaining = limitingBucket ? Math.floor(100 * limitingBucket.fraction) : null
  let message: string | null = null
  if (!online) {
    message = 'Offline'
  } else if (unavailable) {
    message = 'Rate limits unavailable'
  } else if (!limits) {
    message = loading ? 'Checking rate limits…' : 'Rate limits unavailable'
  }

  return (
    <Tooltip onOpenChange={open => {
      if (open) {
        void refresh()
      }
    }}
    >
      <TooltipTrigger
        type='button'
        aria-label='GitHub API rate limits'
        data-slot='github-rate-limits'
        className='inline-flex h-5 shrink-0 items-center gap-1 rounded px-0.5 outline-offset-2 hover:bg-accent focus-visible:outline-ring'
      >
        <Gauge
          aria-hidden='true'
          className={cn('size-3.5', remaining !== null && remaining <= 10 && 'text-(--warning)')}
        />
        {remaining !== null && <span className='hidden text-[10px] tabular-nums min-[900px]:inline'>{remaining}%</span>}
      </TooltipTrigger>
      <TooltipContent
        side='top'
        align='start'
        sideOffset={7}
        className='grid w-64 gap-2 border border-border bg-(--popover) py-2.5 text-foreground opacity-100! shadow-lg motion-safe:transition-none [&>[data-side]]:bg-(--popover)'
      >
        <div>
          <p className='font-semibold'>GitHub API rate limits</p>
          {remaining !== null && limitingBucket && (
            <p className='mt-0.5 text-muted-foreground'>{remaining}% remaining in {limitingBucket.title}</p>
          )}
        </div>
        {message && <p className='text-muted-foreground'>{message}</p>}
        <ul className='grid gap-2'>
          <RateLimitRow
            title='REST'
            rate={limits?.rest}
            now={now}
            stale={stale}
          />
          <RateLimitRow
            title='GraphQL'
            rate={limits?.graphql}
            now={now}
            stale={stale}
          />
        </ul>
      </TooltipContent>
    </Tooltip>
  )
}
