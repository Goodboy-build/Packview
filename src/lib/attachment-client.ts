import { invoke, isTauri } from '@tauri-apps/api/core'

import { avatarBlob } from './avatar-client'

const maxBytes = 32 * 1024 * 1024
interface AttachmentRequest {
  promise: Promise<Blob | null>
  viewers: Set<() => boolean>
}

const pending = new Map<string, AttachmentRequest>()
const queue: Array<() => void> = []
let active = 0

export function attachmentId(url: string | undefined) {
  return /^https:\/\/github\.com\/user-attachments\/assets\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/.exec(url ?? '')?.[1]
}

export function attachmentBlob(bytes: ArrayBuffer) {
  if (!bytes.byteLength || bytes.byteLength > maxBytes) {
    return null
  }

  const image = avatarBlob(bytes)
  if (image) {
    return image
  }

  const head = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength))
  const brand = String.fromCharCode(...head.slice(4))
  if (brand.startsWith('ftyp')) {
    return new Blob([bytes], { type: brand.slice(4) === 'qt  ' ? 'video/quicktime' : 'video/mp4' })
  }

  if ([0x1a, 0x45, 0xdf, 0xa3].every((byte, index) => head[index] === byte)) {
    return new Blob([bytes], { type: 'video/webm' })
  }

  return null
}

function drain() {
  while (active < 2 && queue.length > 0) {
    queue.shift()?.()
  }
}

export function canLoadAttachment() {
  return isTauri()
}

export function loadAttachment(id: string, fullName: string, visible: () => boolean) {
  const key = JSON.stringify([fullName, id])
  let request = pending.get(key)
  if (!request) {
    const viewers = new Set([visible])
    const promise = new Promise<Blob | null>((resolve) => {
      queue.push(() => {
        if (![...viewers].some(isVisible => isVisible())) {
          pending.delete(key)
          resolve(null)
          return
        }

        active++
        void invoke<ArrayBuffer>('load_attachment', {
          id,
          fullName
        })
          .then(attachmentBlob)
          .catch(() => null)
          .then((blob) => {
            pending.delete(key)
            active--
            resolve(blob)
            drain()
          })
      })
    })

    request = {
      promise,
      viewers
    }

    pending.set(key, request)
  }

  const { promise, viewers } = request
  viewers.add(visible)
  drain()
  return {
    promise,
    release: () => {
      viewers.delete(visible)
    }
  }
}
