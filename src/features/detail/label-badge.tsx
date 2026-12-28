import { Button } from '@base-ui/react/button'

import type { Label } from '@/lib/bindings'

import { cn } from '@/lib/utils'

interface LabelBadgeProps {
  label: Label
  truncate?: boolean
  onFilter?: (name: string) => void
}

function channelLuminance(value: number) {
  const channel = value / 255
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

function luminance([red, green, blue]: number[]) {
  return 0.2126 * channelLuminance(red) + 0.7152 * channelLuminance(green) + 0.0722 * channelLuminance(blue)
}

function labelColors(color: Label['color']) {
  if (color?.length !== 6 || !/^[a-f0-9]+$/i.test(color)) {
    return undefined
  }

  const channels = [0, 2, 4].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16))
  const peak = Math.max(...channels)
  // Lift dark chromatic colors together so mixing with white doesn't wash out their hue.
  const scale = peak - Math.min(...channels) >= 16
    ? 1 + Math.min(2, Math.max(0, 112 - peak) / 30)
    : 1

  const lifted = channels.map(channel => channel * scale)
  let foreground = lifted

  // A 12% tint over the selected row can reach 0.057 luminance, so 0.433 clears 4.5:1.
  for (let step = 1; luminance(foreground) < 0.433; step += 1) {
    foreground = lifted.map(channel => Math.round(channel + (255 - channel) * step / 20))
  }

  return {
    color: `rgb(${foreground.join(' ')})`,
    borderColor: `rgb(${foreground.join(' ')} / 0.26)`,
    backgroundColor: `#${color}1f`
  }
}

export function LabelBadge({ label, truncate = false, onFilter }: LabelBadgeProps) {
  const Badge = onFilter ? Button : 'span'
  return (
    <Badge
      className={cn(
        'inline-block min-w-0 max-w-full rounded-full border border-muted-foreground/20 bg-muted-foreground/5 px-2 py-0.5 text-[11px] leading-[14px] font-medium text-muted-foreground',
        truncate ? 'truncate' : 'wrap-anywhere',
        onFilter && 'pointer-events-auto hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
      )}
      style={labelColors(label.color)}
      title={truncate ? label.name : undefined}
      aria-label={onFilter ? `Filter activity by label ${label.name}` : undefined}
      onClick={onFilter ? () => onFilter(label.name) : undefined}
    >{label.name}</Badge>
  )
}
