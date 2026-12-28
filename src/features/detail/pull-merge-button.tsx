import { useId, useRef, useState } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { GitMerge } from 'lucide-react'

import type { PullMergeMethod, PullMergeOptions, PullMergeRequest, PullRequestCheckState } from '@/lib/bindings'

import { Button } from '@/components/ui/button'
import { errorMessage, workspaceClient } from '@/lib/workspace-client'

const mergeMethodLabels: Record<PullMergeMethod, string> = {
  merge: 'Merge commit',
  squash: 'Squash and merge',
  rebase: 'Rebase and merge'
}

type MergeReview = { status: 'loading' }
  | { status: 'ready', options: PullMergeOptions, method: PullMergeMethod | null }
  | { status: 'error', message: string }

interface PullMergeButtonProps {
  fullName: string
  repositoryId: number
  number: number
  checks?: PullRequestCheckState
  onMerge: (fullName: string, number: number, request: PullMergeRequest) => Promise<void>
}

export function mergeBlockedReason(options: PullMergeOptions, checks?: PullRequestCheckState) {
  if (checks?.jobs.length && checks.headSha !== options.headSha) {
    return 'The displayed CI checks do not match the latest commit. Cancel, sync the repository, and review the updated checks before merging.'
  }

  return options.blockedReason
}

export function PullMergeButton({ fullName, repositoryId, number, checks, onMerge }: PullMergeButtonProps) {
  const [open, setOpen] = useState(false)
  const [review, setReview] = useState<MergeReview>({ status: 'loading' })
  const [merging, setMerging] = useState(false)
  const sending = useRef(false)
  const requestId = useRef(0)
  const cancel = useRef<HTMLButtonElement>(null)
  const methodId = useId()
  const blocked = review.status === 'ready' ? mergeBlockedReason(review.options, checks) : null

  async function checkMergeStatus() {
    const id = ++requestId.current
    setReview({ status: 'loading' })
    try {
      if (!navigator.onLine) {
        throw new Error('Connect to GitHub to merge a pull request.')
      }

      const options = await workspaceClient.loadPullMergeOptions(fullName, repositoryId, number)
      if (requestId.current === id) {
        setReview({
          status: 'ready',
          options,
          method: options.defaultMethod
        })
      }
    } catch (error) {
      if (requestId.current === id) {
        setReview({
          status: 'error',
          message: errorMessage(error)
        })
      }
    }
  }

  function changeOpen(next: boolean) {
    if (sending.current) {
      return
    }

    setOpen(next)
    if (next) {
      void checkMergeStatus()
    } else {
      requestId.current += 1
    }
  }

  async function confirm() {
    if (sending.current || blocked || review.status !== 'ready' || review.method === null) {
      return
    }

    sending.current = true
    setMerging(true)
    try {
      await onMerge(fullName, number, {
        repositoryId,
        baseBranch: review.options.baseBranch,
        headSha: review.options.headSha,
        login: review.options.login,
        method: review.method
      })

      setOpen(false)
    } catch (error) {
      setReview({
        status: 'error',
        message: errorMessage(error)
      })
    } finally {
      sending.current = false
      setMerging(false)
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={changeOpen}
      disablePointerDismissal={merging}
    >
      <Dialog.Trigger
        render={<Button variant='ghost' />}
        className='pack-feed-control h-7 gap-1 rounded px-2 text-xs text-(--live) [&>svg]:size-3.5'
      >
        <GitMerge aria-hidden='true' />
        Merge…
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className='fixed inset-0 z-50 bg-black/60' />
        <Dialog.Popup
          initialFocus={cancel}
          className='fixed top-1/2 left-1/2 z-60 w-[min(28rem,calc(100%-2rem))] -translate-1/2 rounded-xl border border-border bg-card p-4 shadow-2xl shadow-black/60'
        >
          <Dialog.Title className='text-base font-semibold'>Merge pull request #{number}?</Dialog.Title>
          <Dialog.Description className='mt-1 text-sm leading-5 wrap-anywhere text-muted-foreground'>{fullName}</Dialog.Description>
          {review.status === 'loading' && <p
            className='mt-3 text-sm text-muted-foreground'
            role='status'
          >Checking merge status…</p>}
          {review.status === 'error' && <p
            className='mt-3 text-sm wrap-anywhere text-destructive'
            role='alert'
          >{review.message}</p>}
          {review.status === 'ready' && <>
            <p className='mt-3 text-sm font-medium wrap-anywhere'>{review.options.title}</p>
            <p className='mt-1 text-sm wrap-anywhere text-muted-foreground'>Merge into <code>{review.options.baseBranch}</code> as @{review.options.login}.</p>
            {blocked
              ? <p
                className='mt-3 text-sm text-muted-foreground'
                role='status'
              >{blocked}</p>
              : <div className='mt-3 grid gap-1'>
                <label
                  htmlFor={methodId}
                  className='text-xs font-medium'
                >Merge method</label>
                <select
                  id={methodId}
                  className='h-9 w-full rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring'
                  value={review.method ?? ''}
                  disabled={merging}
                  onChange={event => setReview({
                    ...review,
                    method: event.target.value as PullMergeMethod
                  })}
                >
                  {review.options.methods.map(method => <option
                    key={method}
                    value={method}
                  >{mergeMethodLabels[method]}</option>)}
                </select>
              </div>}
          </>}
          <div className='mt-4 flex flex-wrap justify-end gap-2'>
            <Dialog.Close render={(
              <Button
                ref={cancel}
                variant='ghost'
                disabled={merging}
              />
            )}
            >Cancel</Dialog.Close>
            {(blocked || review.status === 'error') && <Button
              variant='ghost'
              onClick={() => void checkMergeStatus()}
            >Check again</Button>}
            {review.status === 'ready' && !blocked && (
              <Button
                variant='gold'
                disabled={review.method === null || merging}
                onClick={() => void confirm()}
              >
                {merging ? 'Merging…' : 'Confirm merge'}
              </Button>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
