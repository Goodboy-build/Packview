import { RefreshCw } from 'lucide-react'

import './loading-icon.css'

import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

interface LoadingIconProps {
  loading?: boolean
  children: ReactNode
  className?: string
}

export function LoadingIcon({ loading = false, children, className }: LoadingIconProps) {
  return (
    <span
      className={cn('pack-loading-icon size-3.5 shrink-0', className)}
      data-loading={loading ? '' : undefined}
      aria-hidden='true'
    >
      <span className='pack-loading-icon-symbol flex size-full items-center justify-center'>{children}</span>
      <RefreshCw className={cn('pack-loading-icon-spinner size-full', loading && 'motion-safe:animate-spin')} />
    </span>
  )
}
