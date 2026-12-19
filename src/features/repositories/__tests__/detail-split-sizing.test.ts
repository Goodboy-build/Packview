import { describe, expect, it } from 'vitest'

import { clampDetailWidth, defaultDetailWidth, maxDetailWidth, minDetailWidth, resizeWithKey } from '../detail-split-sizing'

describe('detail pane sizing', () => {
  it('reserves space for the overview and caps the detail pane on wide windows', () => {
    expect(maxDetailWidth(800)).toBe(441)
    expect(maxDetailWidth(2000)).toBe(720)
    expect(maxDetailWidth(520)).toBe(minDetailWidth)
  })

  it('clamps a resize and falls back on invalid stored values', () => {
    expect(clampDetailWidth(280, 441)).toBe(minDetailWidth)
    expect(clampDetailWidth(500, 441)).toBe(441)
    expect(clampDetailWidth(410.6, 441)).toBe(411)
    expect(clampDetailWidth(NaN, 441)).toBe(defaultDetailWidth)
  })

  it('moves the divider with arrow keys and jumps to either bound', () => {
    expect(resizeWithKey('ArrowLeft', 384, 441)).toBe(408)
    expect(resizeWithKey('ArrowRight', 384, 441)).toBe(360)
    expect(resizeWithKey('Home', 384, 441)).toBe(minDetailWidth)
    expect(resizeWithKey('End', 384, 441)).toBe(441)
    expect(resizeWithKey('Tab', 384, 441)).toBeUndefined()
  })
})
