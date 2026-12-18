import { useEffect, useRef, useState } from 'react'

import { requestAvatar } from '@/lib/avatar-client'
import { cn } from '@/lib/utils'

interface AuthorAvatarProps {
  login: string | null
  avatarUrl?: string | null
  className?: string
}

export function avatarInitials(login: string | null): string {
  const segments = login?.trim().split(/[-_\s]+/).filter(Boolean) ?? []
  const first = Array.from(segments[0] ?? '')
  return (segments.length > 1 ? first[0] + Array.from(segments[1])[0] : first.slice(0, 2).join('')).toUpperCase() || '?'
}

export function AuthorAvatar(props: AuthorAvatarProps) {
  return (
    <AvatarImage
      {...props}
      key={JSON.stringify([props.login, props.avatarUrl ?? null])}
    />
  )
}

function AvatarImage({ login, avatarUrl = null, className }: AuthorAvatarProps) {
  const element = useRef<HTMLSpanElement>(null)
  const [src, setSrc] = useState<string | null>(null)

  useEffect(() => {
    if (!login || !element.current) {
      return
    }

    let mounted = true
    let createdUrl: string | undefined
    let release: (() => void) | undefined
    const observer = new IntersectionObserver(([entry]) => {
      if (!mounted || !entry?.isIntersecting || release) {
        return
      }

      observer.disconnect()
      const request = requestAvatar(login, avatarUrl)
      release = request.release
      void request.promise.then((blob) => {
        if (mounted && blob) {
          createdUrl = URL.createObjectURL(blob)
          setSrc(createdUrl)
        }
      })
    })

    observer.observe(element.current)

    return () => {
      mounted = false
      observer.disconnect()
      release?.()
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl)
      }
    }
  }, [login, avatarUrl])

  return (
    <span
      ref={element}
      className={cn('inline-grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-accent text-[10px] font-semibold text-muted-foreground select-none', className)}
      aria-hidden='true'
    >
      {src
        ? (
          <img
            src={src}
            alt=''
            className='size-full object-cover'
            onError={() => {
              URL.revokeObjectURL(src)
              setSrc(null)
            }}
          />
        )
        : avatarInitials(login)}
    </span>
  )
}
