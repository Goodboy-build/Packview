import { Menu } from '@base-ui/react/menu'
import { Check } from 'lucide-react'

import { cn } from '@/lib/utils'

const DropdownMenu = Menu.Root
const DropdownMenuTrigger = Menu.Trigger
const DropdownMenuRadioGroup = Menu.RadioGroup

interface DropdownMenuContentProps extends Omit<Menu.Popup.Props, 'className'>, Pick<Menu.Positioner.Props, 'align' | 'positionMethod' | 'sideOffset'> {
  className?: string
}

function DropdownMenuContent({ align = 'start', positionMethod, sideOffset = 4, className, ...props }: DropdownMenuContentProps) {
  return (
    <Menu.Portal>
      <Menu.Positioner
        align={align}
        positionMethod={positionMethod}
        sideOffset={sideOffset}
        className='z-50 outline-none data-anchor-hidden:invisible'
      >
        <Menu.Popup
          data-slot='dropdown-menu-content'
          className={cn(
            'max-h-(--available-height) min-w-36 overflow-auto rounded-lg border border-border bg-card p-1 text-foreground shadow-xl shadow-black/60 outline-none',
            className
          )}
          {...props}
        />
      </Menu.Positioner>
    </Menu.Portal>
  )
}

interface DropdownMenuRadioItemProps extends Omit<Menu.RadioItem.Props, 'className'> {
  className?: string
}

function DropdownMenuRadioItem({ children, className, ...props }: DropdownMenuRadioItemProps) {
  return (
    <Menu.RadioItem
      data-slot='dropdown-menu-radio-item'
      closeOnClick
      className={cn(
        'flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 text-xs outline-none select-none data-highlighted:bg-accent data-disabled:opacity-50',
        className
      )}
      {...props}
    >
      <span className='pointer-events-none size-3.5 shrink-0'>
        <Menu.RadioItemIndicator>
          <Check
            aria-hidden='true'
            className='size-3.5 text-(--live)'
          />
        </Menu.RadioItemIndicator>
      </span>
      {children}
    </Menu.RadioItem>
  )
}

export { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger }
