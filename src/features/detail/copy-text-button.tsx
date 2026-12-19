import { useEffect, useRef, useState } from 'react'
import { Button } from '@base-ui/react/button'
import { isTauri } from '@tauri-apps/api/core'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { Check, CircleAlert, Copy } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

interface CopyTextButtonProps {
  label: string
  getText: () => string | undefined
  className?: string
  statusFirst?: boolean
}

const copyFeedback = {
  copied: {
    icon: Check,
    message: 'Copied'
  },
  failed: {
    icon: CircleAlert,
    message: 'Copy failed'
  }
}

export function CopyTextButton({ label, getText, className, statusFirst }: CopyTextButtonProps) {
  const inProgress = useRef(false)
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null)
  const result = feedback ? copyFeedback[feedback] : undefined
  const Icon = result?.icon ?? Copy

  useEffect(() => {
    if (!feedback) {
      return
    }

    const timer = window.setTimeout(() => setFeedback(null), 1800)
    return () => window.clearTimeout(timer)
  }, [feedback])

  async function copyText() {
    if (inProgress.current) {
      return
    }

    const text = getText()
    if (text === undefined) {
      return
    }

    inProgress.current = true
    setFeedback(null)
    try {
      if (isTauri()) {
        await writeText(text)
      } else {
        await navigator.clipboard.writeText(text)
      }

      setFeedback('copied')
    } catch {
      setFeedback('failed')
    } finally {
      inProgress.current = false
    }
  }

  const status = (
    <span
      role='status'
      className='text-[10px] font-medium normal-case'
    >{result?.message}</span>
  )

  return (
    <>
      {statusFirst && status}
      <Tooltip>
        <TooltipTrigger
          render={<Button />}
          className={cn(
            'pack-feed-control grid size-6 place-items-center rounded',
            className,
            feedback && 'opacity-100',
            feedback === 'copied' && '[&>svg]:text-(--live)',
            feedback === 'failed' && '[&>svg]:text-destructive'
          )}
          type='button'
          aria-label={label}
          onClick={() => void copyText()}
        >
          <Icon
            className='size-3.5'
            aria-hidden='true'
          />
        </TooltipTrigger>
        <TooltipContent side='bottom'>{label}</TooltipContent>
      </Tooltip>
      {!statusFirst && status}
    </>
  )
}
