import { useEffect, useRef, useState } from 'react'
import { Button } from '@base-ui/react/button'
import { isTauri } from '@tauri-apps/api/core'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { Check, CircleAlert, Copy } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface CopyItemNumberProps {
  number: number
  label: string
}

export function CopyItemNumber({ number, label }: CopyItemNumberProps) {
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null)
  const inProgress = useRef(false)
  const feedbackDetails = feedback === 'copied'
    ? {
      icon: Check,
      message: 'Copied'
    }
    : {
      icon: CircleAlert,
      message: 'Copy failed'
    }

  const Icon = feedback ? feedbackDetails.icon : Copy

  useEffect(() => {
    if (!feedback) {
      return
    }

    const timer = window.setTimeout(() => setFeedback(null), 1800)
    return () => window.clearTimeout(timer)
  }, [feedback])

  async function copyNumber() {
    if (inProgress.current) {
      return
    }

    inProgress.current = true
    setFeedback(null)
    try {
      const reference = `#${number}`
      if (isTauri()) {
        await writeText(reference)
      } else {
        await navigator.clipboard.writeText(reference)
      }

      setFeedback('copied')
    } catch {
      setFeedback('failed')
    } finally {
      inProgress.current = false
    }
  }

  return (
    <span className='inline-flex shrink-0 items-center gap-1'>
      <span className='font-mono'>#{number}</span>
      <Tooltip>
        <TooltipTrigger
          render={<Button />}
          className={cn(
            'pack-feed-control grid size-6 place-items-center rounded opacity-0 group-hover/copy:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100',
            feedback && 'opacity-100',
            feedback === 'copied' && '[&>svg]:text-(--live)',
            feedback === 'failed' && '[&>svg]:text-destructive'
          )}
          type='button'
          aria-label={label}
          onClick={() => void copyNumber()}
        >
          <Icon
            className='size-3.5'
            aria-hidden='true'
          />
        </TooltipTrigger>
        <TooltipContent side='bottom'>{label}</TooltipContent>
      </Tooltip>
      <span
        role='status'
        className='text-[10px] font-medium normal-case'
      >{feedback && feedbackDetails.message}</span>
    </span>
  )
}
