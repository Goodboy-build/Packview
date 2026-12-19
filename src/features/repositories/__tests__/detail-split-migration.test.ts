import { describe, expect, it, vi } from 'vitest'

import { migrateLegacyDetailWidth } from '../detail-split-migration'

describe('migrateLegacyDetailWidth', () => {
  const key = 'packview.detail-width'

  it('saves the old width before removing its key', async () => {
    const storage = {
      getItem: vi.fn().mockReturnValue('455'),
      removeItem: vi.fn()
    }

    const writeWidth = vi.fn(async () => {
      expect(storage.removeItem).not.toHaveBeenCalled()
    })

    await migrateLegacyDetailWidth(() => storage, null, writeWidth)
    expect(writeWidth).toHaveBeenCalledExactlyOnceWith(455)
    expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(key)
  })

  it('preserves the native width and removes any older key', async () => {
    const storage = {
      getItem: vi.fn(),
      removeItem: vi.fn()
    }

    const writeWidth = vi.fn()
    await migrateLegacyDetailWidth(() => storage, 420, writeWidth)
    expect(writeWidth).not.toHaveBeenCalled()
    expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(key)
  })

  it('preserves a valid key when the write fails', async () => {
    const storage = {
      getItem: vi.fn().mockReturnValue('455'),
      removeItem: vi.fn()
    }

    await migrateLegacyDetailWidth(() => storage, null, vi.fn().mockRejectedValue(new Error('disk unavailable')))
    expect(storage.removeItem).not.toHaveBeenCalled()
  })

  it('ignores invalid and inaccessible values', async () => {
    const storage = {
      getItem: vi.fn()
        .mockReturnValueOnce('0')
        .mockImplementationOnce(() => {
          throw new Error('storage blocked')
        }),
      removeItem: vi.fn()
    }

    const writeWidth = vi.fn()
    await migrateLegacyDetailWidth(() => storage, null, writeWidth)
    await migrateLegacyDetailWidth(() => storage, null, writeWidth)
    expect(writeWidth).not.toHaveBeenCalled()
    expect(storage.removeItem).not.toHaveBeenCalled()
  })
})
