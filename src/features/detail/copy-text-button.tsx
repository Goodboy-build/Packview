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
}

const copyIcons = {
  idle: {
    icon: Copy,
    message: '',
    color: ''
  },
  copied: {
    icon: Check,
    message: 'Copied',
    color: 'text-(--live)'
  },
  failed: {
    icon: CircleAlert,
    message: 'Copy failed',
    color: 'text-destructive'
  }
}

export function CopyTextButton({ label, getText, className }: CopyTextButtonProps) {
  const inProgress = useRef(false)
  const [feedback, setFeedback] = useState<{ result: keyof typeof copyIcons, region: 0 | 1 }>({
    result: 'idle',
    region: 0
  })

  const activeIcon = feedback.result

  useEffect(() => {
    if (feedback.result === 'idle') {
      return
    }

    const timer = window.setTimeout(() => {
      setFeedback(current => current === feedback
        ? {
          ...current,
          result: 'idle'
        }
        : current)
    }, 1800)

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
    let result: 'copied' | 'failed' = 'copied'
    try {
      if (isTauri()) {
        await writeText(text)
      } else {
        await navigator.clipboard.writeText(text)
      }
    } catch {
      result = 'failed'
    } finally {
      inProgress.current = false
    }

    // Alternate live regions so each result updates an empty region.
    setFeedback(previous => ({
      result,
      region: previous.region === 0 ? 1 : 0
    }))
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={<Button />}
          className={cn(
            'pack-feed-control grid size-6 place-items-center rounded',
            className,
            activeIcon !== 'idle' && 'opacity-100'
          )}
          type='button'
          aria-label={label}
          onClick={() => void copyText()}
        >
          {Object.entries(copyIcons).map(([state, { icon: Icon, color }]) => (
            <Icon
              key={state}
              className={cn(
                'col-start-1 row-start-1 size-3.5 motion-safe:transition-[opacity,filter] motion-safe:duration-180',
                color,
                activeIcon === state ? 'opacity-100' : 'opacity-0 motion-safe:blur-[2px]'
              )}
              aria-hidden='true'
            />
          ))}
        </TooltipTrigger>
        <TooltipContent side='bottom'>{label}</TooltipContent>
      </Tooltip>
      {[0, 1].map(region => (
        <span
          key={region}
          role='status'
          className='sr-only'
        >{feedback.region === region ? copyIcons[activeIcon].message : ''}</span>
      ))}
    </>
  )
}
