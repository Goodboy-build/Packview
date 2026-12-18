import { type ReactNode, useEffect, useRef, useState } from 'react'

import { canLoadAttachment, loadAttachment } from '@/lib/attachment-client'

interface AttachmentPreviewProps {
  id: string
  fullName?: string
  alt?: string
  original: ReactNode
}

export function AttachmentPreview({ id, fullName, alt = 'GitHub attachment', original }: AttachmentPreviewProps) {
  const element = useRef<HTMLSpanElement>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [media, setMedia] = useState<{ url: string, type: string } | null>(null)

  useEffect(() => {
    const target = element.current
    if (!fullName || !target || !canLoadAttachment() || typeof IntersectionObserver === 'undefined') {
      return
    }

    let url: string | undefined
    let visible = false
    let release: (() => void) | undefined
    let completed = false
    const scrollPane = target.closest('.overflow-y-auto')
    const eligible = () => {
      if (!visible || !target.isConnected || document.visibilityState !== 'visible') {
        return false
      }

      const bounds = target.getBoundingClientRect()
      const pane = scrollPane?.getBoundingClientRect()
      return bounds.bottom > Math.max(0, pane?.top ?? 0)
        && bounds.top < Math.min(window.innerHeight, pane?.bottom ?? window.innerHeight)
        && bounds.right > Math.max(0, pane?.left ?? 0)
        && bounds.left < Math.min(window.innerWidth, pane?.right ?? window.innerWidth)
    }

    function leave() {
      visible = false
      release?.()
      release = undefined
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || !entry.intersectionRatio) {
        leave()
        setLoading(false)
        return
      }

      visible = true
      if (completed || release || !eligible()) {
        return
      }

      setLoading(true)
      const request = loadAttachment(id, fullName, () => eligible())
      release = request.release
      void request.promise.then((blob) => {
        if (release !== request.release || !eligible()) {
          return
        }

        completed = true
        leave()
        observer.disconnect()
        setLoading(false)
        if (blob) {
          url = URL.createObjectURL(blob)
          setMedia({
            url,
            type: blob.type
          })
        } else {
          setFailed(true)
        }
      })
    })

    const visibilityChanged = () => {
      if (document.visibilityState === 'hidden') {
        leave()
        setLoading(false)
      } else if (!completed) {
        observer.unobserve(target)
        observer.observe(target)
      }
    }

    observer.observe(target)
    document.addEventListener('visibilitychange', visibilityChanged)
    return () => {
      leave()
      observer.disconnect()
      document.removeEventListener('visibilitychange', visibilityChanged)
      if (url) {
        URL.revokeObjectURL(url)
      }
    }
  }, [fullName, id])

  return (
    <span
      className='pack-attachment'
      ref={element}
    >
      {media && !failed && (media.type.startsWith('video/')
        ? <video
          aria-label={alt}
          controls
          playsInline
          preload='metadata'
          src={media.url}
          onError={() => setFailed(true)}
        />
        : <img
          alt={alt}
          src={media.url}
          onError={() => setFailed(true)}
        />)}
      {loading && <span role='status'>Loading attachment…</span>}
      {failed && <span role='status'>Preview unavailable</span>}
      {original}
    </span>
  )
}
