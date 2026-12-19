import { invoke, isTauri } from '@tauri-apps/api/core'

const MAX_CONCURRENT = 3

interface AvatarRequest {
  login: string
  avatarUrl: string | null
  users: number
  promise: Promise<Blob | null>
  resolve: (value: Blob | null) => void
}

const requests = new Map<string, AvatarRequest>()
const pending: string[] = []
let active = 0

export function avatarBlob(data: ArrayBuffer): Blob | null {
  const bytes = new Uint8Array(data, 0, Math.min(12, data.byteLength))
  const startsWith = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte)
  const header = String.fromCharCode(...bytes)
  let type: string
  if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) {
    type = 'image/png'
  } else if (startsWith([255, 216, 255])) {
    type = 'image/jpeg'
  } else if (header.startsWith('GIF87a') || header.startsWith('GIF89a')) {
    type = 'image/gif'
  } else if (header.startsWith('RIFF') && header.slice(8) === 'WEBP') {
    type = 'image/webp'
  } else {
    return null
  }

  return new Blob([data], { type })
}

function drainQueue() {
  while (active < MAX_CONCURRENT && pending.length) {
    const key = pending.shift()!
    const request = requests.get(key)!
    if (!request.users) {
      requests.delete(key)
      request.resolve(null)
      continue
    }

    active++
    void invoke<ArrayBuffer>('load_avatar', {
      login: request.login,
      avatarUrl: request.avatarUrl
    })
      .then(avatarBlob)
      .catch(() => null)
      .then((blob) => {
        requests.delete(key)
        request.resolve(blob)
        active--
        drainQueue()
      })
  }
}

export function requestAvatar(login: string, avatarUrl: string | null) {
  if (!isTauri()) {
    return {
      promise: Promise.resolve(null),
      release: () => {}
    }
  }

  const key = JSON.stringify([login.toLowerCase(), avatarUrl])
  let request = requests.get(key)
  if (!request) {
    let complete!: AvatarRequest['resolve']
    const promise = new Promise<Blob | null>((resolve) => {
      complete = resolve
    })

    request = {
      login,
      avatarUrl,
      users: 0,
      promise,
      resolve: complete
    }

    requests.set(key, request)
    pending.push(key)
  }

  const subscribed = request
  subscribed.users++
  drainQueue()
  return {
    promise: subscribed.promise,
    release: () => {
      subscribed.users--
    }
  }
}
