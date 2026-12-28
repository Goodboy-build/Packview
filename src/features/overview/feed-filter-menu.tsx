import { ChevronDown } from 'lucide-react'

import type { RefObject } from 'react'

import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

interface FeedFilterOptionsProps {
  filter: 'Author' | 'Label'
  options: readonly string[]
  value: string | null
  onChange: (value: string | null) => void
}

interface FeedFilterMenuProps extends FeedFilterOptionsProps {
  controlRef?: RefObject<HTMLButtonElement | null>
}

function FeedFilterOptions({ filter, options, value, onChange }: FeedFilterOptionsProps) {
  const prefix = filter === 'Author' ? '@' : ''
  const normalized = value?.toLowerCase()
  const matchingOption = value === null ? undefined : options.find(option => option.toLowerCase() === normalized)
  const selected = matchingOption ?? value
  const menuOptions = value !== null && matchingOption === undefined ? [value, ...options] : options

  return (
    <DropdownMenuRadioGroup
      aria-label={filter}
      value={selected}
      onValueChange={onChange}
    >
      <DropdownMenuRadioItem value={null}>All {filter.toLowerCase()}s</DropdownMenuRadioItem>
      {menuOptions.map(option => (
        <DropdownMenuRadioItem
          key={option}
          value={option}
          label={option}
          className='wrap-anywhere'
        >
          {prefix}{option}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}

export function FeedFilterMenu({ filter, options, value, controlRef, onChange }: FeedFilterMenuProps) {
  const prefix = filter === 'Author' ? '@' : ''
  const triggerText = value === null ? filter : `${prefix}${value}`
  const triggerLabel = value === null ? filter : `${filter}: ${triggerText}`

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        ref={controlRef}
        className='pack-feed-control inline-flex h-7 max-w-36 items-center justify-between gap-1 rounded px-1.5 text-xs data-[filtered=false]:shrink-0 data-[filtered=true]:min-w-18'
        data-filtered={value !== null}
        aria-label={triggerLabel}
        title={triggerLabel}
      >
        <span className='truncate'>{triggerText}</span>
        <ChevronDown
          className='size-3 shrink-0'
          aria-hidden='true'
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align='end'
        className='max-h-[min(18rem,var(--available-height))] max-w-[min(18rem,var(--available-width))]'
      >
        <FeedFilterOptions
          filter={filter}
          options={options}
          value={value}
          onChange={onChange}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
