import { Menu } from '@base-ui/react/menu'
import { Ellipsis } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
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
const itemStyle = 'flex min-h-7 cursor-default items-center rounded-md px-2 text-xs outline-none select-none data-highlighted:bg-accent data-disabled:opacity-50'

export function RepositoryActions({
  name, excluded, alertCount, canSync, onSetExcluded, onSync, onOpen, onRemove
}: RepositoryActionsProps) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={(
          <Button
            variant='ghost'
            size='icon'
            className='group/action grid w-auto min-w-8 place-items-center px-1 text-muted-foreground [&_svg]:size-3.5'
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
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align='end'
        className='w-max max-w-(--available-width) min-w-40'
      >
        <Menu.Item
          className={itemStyle}
          onClick={() => onSetExcluded(!excluded)}
        >{excluded ? 'Include in Dashboard' : 'Exclude from Dashboard'}</Menu.Item>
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
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
