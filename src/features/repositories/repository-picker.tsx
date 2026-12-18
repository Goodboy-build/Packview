import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Check, Plus, RefreshCw, Search, TerminalSquare, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

import { repositoryAddress } from './repository-address'
import { repositoryCatalog } from './repository-catalog'
import { groupRepositories } from './repository-groups'
import { RepositoryPickerGroup } from './repository-picker-group'

interface RepositoryPickerProps {
  open: boolean
  busy: boolean
  tracked: string[]
  onOpenChange: (open: boolean) => void
  onRefresh: () => void
  onAdd: (name: string) => Promise<{ fullName?: string, error?: string }>
  onAdded: (name: string) => void
  onBackgroundFailure: (message: string) => void
}

interface AddRequest {
  name: string
  query?: string
  session: number
}

const noSubscription = () => () => {}

function parseAddress(address: string): string | null {
  try {
    return repositoryAddress(address)
  } catch {
    return null
  }
}

export function RepositoryPicker({ open, busy, tracked, onOpenChange, onRefresh, onAdd, onAdded, onBackgroundFailure }: RepositoryPickerProps) {
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [ownerLimit, setOwnerLimit] = useState(20)
  const session = useRef(0)
  const requests = useRef(new Map<string, AddRequest>())
  const processing = useRef(false)
  const completed = useRef(new Set<string>())
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set())
  const [adding, setAdding] = useState<string | null>(null)
  const [failures, setFailures] = useState<ReadonlyMap<string, string>>(() => new Map())
  const [lastAdded, setLastAdded] = useState<string | null>(null)
  const catalog = useSyncExternalStore(open ? repositoryCatalog.subscribe : noSubscription, repositoryCatalog.getSnapshot)
  const term = open ? query.trim() : ''
  const address = term ? parseAddress(term) : null
  const addressKey = address?.toLowerCase() ?? ''
  const searchTerm = useDeferredValue(term.toLowerCase())
  const groups = useMemo(() => open
    ? groupRepositories(catalog.repositories.filter(repository => repository.fullName.toLowerCase().includes(searchTerm)))
    : [], [catalog.repositories, open, searchTerm])

  const trackedNames = useMemo(() => new Set(tracked.map(name => name.toLowerCase())), [tracked])

  const otherActionBusy = busy && pending.size === 0
  const addressAlreadyAdded = trackedNames.has(addressKey)

  useEffect(() => {
    if (open) {
      void repositoryCatalog.load()
    }
  }, [open])

  async function drain() {
    if (processing.current) {
      return
    }

    processing.current = true
    for (const [key, request] of requests.current) {
      if (!completed.current.has(key)) {
        setAdding(key)
        try {
          const result = await onAdd(request.name)
          if (result.fullName) {
            completed.current.add(result.fullName.toLowerCase())
            setLastAdded(result.fullName)
            if (request.session === session.current) {
              onAdded(result.fullName)
              if (request.query !== undefined) {
                setQuery(current => current.trim() === request.query ? '' : current)
              }
            }
          } else {
            recordFailure(request, result.error ?? 'Could not add repository.')
          }
        } catch (error) {
          recordFailure(request, error instanceof Error ? error.message : String(error))
        }
      }

      requests.current.delete(key)
      setPending(new Set(requests.current.keys()))
    }

    completed.current.clear()
    processing.current = false
    setAdding(null)
  }

  function recordFailure(request: AddRequest, message: string) {
    const failure = `${request.name} · ${message}`
    setFailures(current => new Map(current).set(request.name.toLowerCase(), failure))
    if (request.session !== session.current) {
      onBackgroundFailure(failure)
    }
  }

  function submit(name: string, directQuery?: string) {
    const key = name.toLowerCase()
    if (otherActionBusy || trackedNames.has(key) || requests.current.has(key) || completed.current.has(key)) {
      return
    }

    requests.current.set(key, {
      name,
      query: directQuery,
      session: session.current
    })

    setFailures(current => {
      if (!current.has(key)) {
        return current
      }

      const next = new Map(current)
      next.delete(key)
      return next
    })

    setPending(new Set(requests.current.keys()))
    if (directQuery !== undefined) {
      search.current?.focus({ preventScroll: true })
    }

    void drain()
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={next => {
        if (!next) {
          session.current += 1
          setQuery('')
          setOwnerLimit(20)
          setLastAdded(null)
          setFailures(new Map())
        }

        onOpenChange(next)
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className='fixed inset-0 z-30 bg-black/60' />
        <Dialog.Popup
          className='fixed top-1/2 left-1/2 z-40 flex max-h-[85vh] w-[min(31rem,calc(100%-2rem))] -translate-1/2 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl shadow-black/60'
          initialFocus={search}
        >
          <div className='flex items-start gap-3 border-b border-border p-4'>
            <TerminalSquare className='mt-0.5 size-5 shrink-0 text-muted-foreground' />
            <div className='min-w-0 flex-1'>
              <Dialog.Title className='text-base font-semibold'>Add repository</Dialog.Title>
              <Dialog.Description className='mt-1 text-sm text-muted-foreground'>
                Pick a repository from your GitHub account or enter its address.
              </Dialog.Description>
            </div>
            <Dialog.Close
              render={(
                <Button
                  variant='ghost'
                  size='icon'
                  aria-label='Close repository picker'
                />
              )}
            >
              <X />
            </Dialog.Close>
          </div>
          <form
            className='flex items-center gap-2 p-4'
            onSubmit={event => {
              event.preventDefault()
              if (address) {
                submit(address, term)
              }
            }}
          >
            <div className='relative min-w-0 flex-1'>
              <Search className='pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground' />
              <Input
                ref={search}
                aria-label='Search or enter a repository'
                value={query}
                onChange={event => {
                  setQuery(event.target.value)
                  setOwnerLimit(20)
                }}
                className='pl-8'
                placeholder='Search, paste a URL, or enter owner/repo'
              />
            </div>
            <Button
              type='submit'
              variant='gold'
              disabled={otherActionBusy || !address || addressAlreadyAdded || pending.has(addressKey)}
              className='h-8'
            >
              <Plus />
              {addressAlreadyAdded ? 'Added' : 'Add'}
            </Button>
          </form>
          <div className='flex shrink-0 items-center justify-between gap-2 border-y border-border px-4 py-1 text-xs text-muted-foreground'>
            <p role='status'>
              {catalog.repositories.length.toLocaleString()} {catalog.repositories.length === 1 ? 'repository' : 'repositories'}
              {catalog.loading && (catalog.repositories.length > 0 ? ' · Loading more…' : ' · Loading…')}
            </p>
            <Button
              variant='ghost'
              size='icon'
              title='Refresh available repositories'
              aria-label='Refresh available repositories'
              disabled={catalog.loading}
              className='size-6'
              onClick={() => {
                onRefresh()
                void repositoryCatalog.load(true)
              }}
            >
              <RefreshCw className={cn(catalog.loading && 'motion-safe:animate-spin')} />
            </Button>
          </div>
          {failures.size > 0 && (
            <ul
              role='alert'
              className='max-h-24 shrink-0 overflow-y-auto border-b border-border px-4 py-2 text-xs text-destructive'
            >
              {[...failures].map(([key, failure]) => (
                <li
                  key={key}
                  className='wrap-anywhere'
                >{failure}</li>
              ))}
            </ul>
          )}
          <div className='min-h-28 overflow-y-auto px-3 py-2'>
            {catalog.error && (
              <div className='mb-2 rounded-md border border-border px-2 py-2 text-xs text-muted-foreground'>
                <p className='wrap-anywhere'>
                  {catalog.repositories.length > 0 ? 'Showing available results. ' : ''}
                  {catalog.error}
                </p>
                <button
                  type='button'
                  className='mt-1 rounded font-medium text-gold focus-visible:outline-ring'
                  onClick={() => void repositoryCatalog.retry()}
                >
                  Retry loading repositories
                </button>
              </div>
            )}
            {groups.length === 0 && !catalog.error && (
              <p className='px-2 py-3 text-sm text-muted-foreground'>
                {catalog.complete ? 'No matching repositories.' : 'Loading repositories…'}
              </p>
            )}
            <ul aria-label='Repositories grouped by owner'>
              {groups.slice(0, ownerLimit).map(({ owner, repositories }, index) => (
                <RepositoryPickerGroup
                  key={`${searchTerm}/${owner}`}
                  owner={owner}
                  repositories={repositories}
                  initiallyOpen={Boolean(searchTerm) || index === 0}
                  busy={otherActionBusy}
                  pending={pending}
                  adding={adding}
                  tracked={trackedNames}
                  onAdd={submit}
                />
              ))}
            </ul>
            {groups.length > ownerLimit && (
              <button
                type='button'
                className='mt-2 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent focus-visible:outline-ring'
                onClick={() => setOwnerLimit(ownerLimit + 20)}
              >
                Show more owners
              </button>
            )}
          </div>
          <div className='flex shrink-0 items-center justify-between gap-3 border-t border-border px-4 py-2'>
            <p
              role='status'
              className='min-w-0 flex-1 truncate text-xs text-muted-foreground'
            >
              {pending.size > 0
                ? `Adding ${pending.size} ${pending.size === 1 ? 'repository' : 'repositories'}…`
                : lastAdded && (
                  <span className='inline-flex max-w-full items-center gap-1.5'>
                    <Check className='size-3.5 shrink-0 text-(--live)' />
                    <span className='truncate'>Added {lastAdded}</span>
                  </span>
                )}
            </p>
            <Dialog.Close render={<Button variant='ghost' />}>Done</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
