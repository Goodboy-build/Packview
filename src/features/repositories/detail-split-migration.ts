import { maxDetailWidth, minDetailWidth } from './detail-split-sizing'

const legacyWidthKey = 'packview.detail-width'

export async function migrateLegacyDetailWidth(
  getStorage: () => Pick<Storage, 'getItem' | 'removeItem'>,
  nativeWidth: number | null,
  writeWidth: (width: number) => Promise<void>
) {
  try {
    const storage = getStorage()
    if (nativeWidth === null) {
      const legacy = storage.getItem(legacyWidthKey)
      if (!legacy || !/^\d+$/.test(legacy)) {
        return
      }

      const width = Number(legacy)
      if (width < minDetailWidth || width > maxDetailWidth(Infinity)) {
        return
      }

      await writeWidth(width)
    }

    storage.removeItem(legacyWidthKey)
  } catch {
    // Keep the legacy key if storage is blocked or the native write fails.
  }
}
