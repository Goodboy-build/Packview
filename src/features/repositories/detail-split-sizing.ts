export const minDetailWidth = 300
export const defaultDetailWidth = 384
export const dividerWidth = 9
const minOverviewWidth = 350
const preferredMaxWidth = 720

export function maxDetailWidth(workspaceWidth: number): number {
  return Math.max(minDetailWidth, Math.min(preferredMaxWidth, Math.floor(workspaceWidth) - minOverviewWidth - dividerWidth))
}

export function clampDetailWidth(width: number, maximum: number): number {
  if (!Number.isFinite(width)) {
    return Math.min(defaultDetailWidth, maximum)
  }

  return Math.max(minDetailWidth, Math.min(maximum, Math.round(width)))
}

export function resizeWithKey(key: string, width: number, maximum: number): number | undefined {
  switch (key) {
    case 'ArrowLeft':
      return clampDetailWidth(width + 24, maximum)
    case 'ArrowRight':
      return clampDetailWidth(width - 24, maximum)
    case 'Home':
      return minDetailWidth
    case 'End':
      return maximum
  }
}
