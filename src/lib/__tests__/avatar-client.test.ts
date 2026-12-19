import { expect, it, vi } from 'vitest'

import { avatarBlob, requestAvatar } from '../avatar-client'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('@tauri-apps/api/core', () => ({
  invoke,
  isTauri: () => true
}))

it('deduplicates in-flight requests and drops queued requests without subscribers', async () => {
  const finishes: Array<(value: ArrayBuffer) => void> = []
  invoke.mockImplementation(() => new Promise(resolve => finishes.push(resolve)))

  const first = requestAvatar('Cat', null)
  const duplicate = requestAvatar('cat', null)
  const second = requestAvatar('second', null)
  const third = requestAvatar('third', null)
  const discarded = requestAvatar('discarded', null)
  const fourth = requestAvatar('fourth', null)

  expect(first.promise).toBe(duplicate.promise)
  expect(invoke).toHaveBeenCalledTimes(3)
  discarded.release()
  finishes[0](new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer)
  await expect(first.promise).resolves.toMatchObject({
    type: 'image/png',
    size: 8
  })

  await expect(discarded.promise).resolves.toBeNull()
  expect(invoke).toHaveBeenLastCalledWith('load_avatar', {
    login: 'fourth',
    avatarUrl: null
  })

  for (const finish of finishes.slice(1)) {
    finish(new ArrayBuffer(0))
  }

  await Promise.all([second.promise, third.promise, fourth.promise])
})

it('rejects SVG and arbitrary data types', () => {
  expect(avatarBlob(new TextEncoder().encode('<svg />').buffer)).toBeNull()
  expect(avatarBlob(new TextEncoder().encode('https://example.test/image.png').buffer)).toBeNull()
})
