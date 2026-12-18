import { Menu } from '@base-ui/react/menu'
import { Ellipsis } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface RepositoryActionsProps {
  name: string
  excluded: boolean
  alertCount: number
  canSync: boolean
  onSetExcluded: (excluded: boolean) => void
  onSync: () => void
  onOpen: () => void
  onRemove: () => void
}

const actionVisible = 'group-hover:visible group-has-[:focus-visible]:visible group-data-popup-open/action:visible'
const itemStyle = 'cursor-default rounded-md px-2 py-1.5 text-xs outline-none data-highlighted:bg-accent data-disabled:opacity-50'

export function RepositoryActions({
  name, excluded, alertCount, canSync, onSetExcluded, onSync, onOpen, onRemove
}: RepositoryActionsProps) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        render={(
          <Button
            variant='ghost'
            size='icon'
            className='group/action mr-0.5 grid h-6 w-auto min-w-5 place-items-center text-foreground min-[640px]:min-w-6 [&_svg]:size-3.5'
          />
        )}
        aria-label={`Actions for ${name}`}
        title='Repository actions'
      >
        {alertCount > 0 && (
          <span
            aria-hidden='true'
            className='col-start-1 row-start-1 rounded bg-gold/10 px-1 text-[10px] font-semibold tabular-nums text-gold group-hover:invisible group-has-[:focus-visible]:invisible group-data-popup-open/action:invisible'
          >{alertCount}</span>
        )}
        <Ellipsis
          aria-hidden='true'
          className={cn('invisible col-start-1 row-start-1', actionVisible, alertCount === 0 && 'pointer-coarse:visible')}
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          align='end'
          sideOffset={4}
          className='z-30'
        >
          <Menu.Popup className='min-w-40 rounded-lg border border-border bg-card p-1 shadow-xl shadow-black/60'>
            <Menu.Item
              className={itemStyle}
              onClick={() => onSetExcluded(!excluded)}
            >{excluded ? 'Include in All repositories' : 'Exclude from All repositories'}</Menu.Item>
            <Menu.Item
              className={itemStyle}
              onClick={onSync}
              disabled={!canSync}
            >Sync now</Menu.Item>
            <Menu.Item
              className={itemStyle}
              onClick={onOpen}
            >Open in GitHub</Menu.Item>
            <Menu.Separator className='my-1 border-t border-border' />
            <Menu.Item
              className={itemStyle}
              onClick={onRemove}
            >Remove…</Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
