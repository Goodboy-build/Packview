import { useState } from 'react'
import { BookMarked, Check, ChevronRight, LoaderCircle, Lock, Plus } from 'lucide-react'

import type { Repository } from '@/lib/bindings'

import { cn } from '@/lib/utils'

interface RepositoryPickerGroupProps {
  owner: string
  repositories: Repository[]
  initiallyOpen: boolean
  busy: boolean
  tracked: ReadonlySet<string>
  pending?: ReadonlySet<string>
  adding?: string | null
  onAdd: (name: string) => void
}

const repositoryPageSize = 30

export function RepositoryPickerGroup({
  owner, repositories, initiallyOpen, busy, tracked, pending, adding, onAdd
}: RepositoryPickerGroupProps) {
  const [expanded, setExpanded] = useState(initiallyOpen)
  const [limit, setLimit] = useState(repositoryPageSize)
  return (
    <li className='border-b border-border/70 last:border-0'>
      <button
        type='button'
        aria-expanded={expanded}
        className='flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-semibold hover:bg-accent focus-visible:outline-ring'
        onClick={() => setExpanded(!expanded)}
      >
        <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground', expanded && 'rotate-90')} />
        <span className='min-w-0 flex-1 truncate'>{owner}</span>
        <span className='text-[11px] font-normal text-muted-foreground tabular-nums'>{repositories.length}</span>
      </button>
      {expanded && (
        <ul className='ml-3 border-l border-border pb-1 pl-1'>
          {repositories.slice(0, limit).map(repository => {
            const name = repository.fullName.toLowerCase()
            const alreadyTracked = tracked.has(name)
            const isPending = pending?.has(name) ?? false
            const isAdding = adding === name
            const disabled = alreadyTracked || busy || isPending
            let actionLabel = `Add ${repository.fullName}`
            if (alreadyTracked) {
              actionLabel = `${repository.fullName} (added)`
            } else if (isAdding) {
              actionLabel = `Adding ${repository.fullName}`
            } else if (isPending) {
              actionLabel = `${repository.fullName} (queued)`
            }

            return (
              <li key={repository.id}>
                <button
                  type='button'
                  aria-disabled={disabled}
                  onClick={() => {
                    if (!disabled) {
                      onAdd(repository.fullName)
                    }
                  }}
                  aria-label={actionLabel}
                  className='flex w-full min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent focus-visible:outline-ring aria-disabled:cursor-default'
                >
                  {repository.private
                    ? <Lock className='size-3.5 shrink-0 text-muted-foreground' />
                    : <BookMarked className='size-3.5 shrink-0 text-muted-foreground' />}
                  <span className='min-w-0 flex-1 truncate font-medium'>{repository.fullName.slice(owner.length + 1)}</span>
                  <span className='flex shrink-0 items-center gap-1 text-xs text-muted-foreground'>
                    {alreadyTracked && (
                      <>
                        <Check className='size-3.5 text-(--live)' />
                        Added
                      </>
                    )}
                    {isPending && !alreadyTracked && (
                      <>
                        {isAdding && <LoaderCircle className='size-3.5 motion-safe:animate-spin' />}
                        {isAdding ? 'Adding…' : 'Queued'}
                      </>
                    )}
                    {!alreadyTracked && !isPending && <Plus className='size-3.5' />}
                  </span>
                </button>
              </li>
            )
          })}
          {repositories.length > limit && (
            <li>
              <button
                type='button'
                className='rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent focus-visible:outline-ring'
                onClick={() => setLimit(limit + repositoryPageSize)}
              >
                Show more from {owner}
              </button>
            </li>
          )}
        </ul>
      )}
    </li>
  )
}
