import { expect, it, vi } from 'vitest'

import { attachmentBlob, loadAttachment } from '../attachment-client'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('@tauri-apps/api/core', () => ({
  invoke,
  isTauri: () => true
}))

it('recognizes image and video bytes without accepting arbitrary documents', () => {
  expect(attachmentBlob(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer)?.type).toBe('image/png')
  expect(attachmentBlob(new TextEncoder().encode('0000ftypisom').buffer)?.type).toBe('video/mp4')
  expect(attachmentBlob(new TextEncoder().encode('0000ftypqt  ').buffer)?.type).toBe('video/quicktime')
  expect(attachmentBlob(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]).buffer)?.type).toBe('video/webm')
  expect(attachmentBlob(new TextEncoder().encode('<svg />').buffer)).toBeNull()
})

it('limits requests, shares duplicates within a repository, and drops offscreen queued work', async () => {
  const finishes: Array<(bytes: ArrayBuffer) => void> = []
  invoke.mockImplementation(() => new Promise(resolve => finishes.push(resolve)))
  const visible = () => true
  const first = loadAttachment('first', 'test/app', visible)
  const duplicate = loadAttachment('first', 'test/app', () => true)
  const otherRepository = loadAttachment('first', 'test/docs', visible)
  const discarded = loadAttachment('second', 'test/app', visible)
  const next = loadAttachment('third', 'test/app', visible)

  expect(first.promise).toBe(duplicate.promise)
  expect(first.promise).not.toBe(otherRepository.promise)
  expect(invoke.mock.calls).toEqual([
    ['load_attachment', {
      id: 'first',
      fullName: 'test/app'
    }],
    ['load_attachment', {
      id: 'first',
      fullName: 'test/docs'
    }]
  ])

  discarded.release()
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer
  finishes[0](png)
  await expect(first.promise).resolves.toMatchObject({ type: 'image/png' })
  await expect(discarded.promise).resolves.toBeNull()
  expect(invoke).toHaveBeenLastCalledWith('load_attachment', {
    id: 'third',
    fullName: 'test/app'
  })

  for (const finish of finishes.slice(1)) {
    finish(png)
  }

  await Promise.all([otherRepository.promise, next.promise])
})
