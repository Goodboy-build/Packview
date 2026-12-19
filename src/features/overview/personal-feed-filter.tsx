import { Menu } from '@base-ui/react/menu'
import { Check, ChevronDown, Info, UserRound } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

import { type FeedItem, type FeedKind, type FeedState, type PersonalFeedMode, searchFeed } from './feed-items'

const personalFilters = [
  {
    id: 'all',
    label: 'Everyone'
  },
  {
    id: 'my-work',
    label: 'My work'
  }
] as const

export function supportsPersonalFilter(kind: FeedKind | 'all', mode: PersonalFeedMode) {
  return mode === 'all' || kind === 'all' || kind === 'issue' || kind === 'pull'
}

export function hasIncompletePersonalActivity(items: readonly FeedItem[], query: string, kind: FeedKind | 'all', state: FeedState) {
  return (kind === 'all' || kind === 'issue') && searchFeed(items, query, kind, state)
    .some(item => item.kind === 'issue' && item.assignees === undefined)
}

interface PersonalFeedFilterProps {
  value: PersonalFeedMode
  currentLogin: string | null
  currentLoginStatus?: 'checking' | 'available' | 'unavailable' | 'stale'
  onChange: (mode: PersonalFeedMode) => void
}

export function PersonalFeedFilter({ value, currentLogin, currentLoginStatus, onChange }: PersonalFeedFilterProps) {
  const label = value === 'my-work' ? 'My work' : 'Everyone'

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        render={(
          <Button
            variant='ghost'
            className='pack-feed-control pack-feed-personal-filter h-8 gap-1 border border-border px-2 text-xs'
          />
        )}
        aria-label={`Personal activity: ${label}`}
        title={`Personal activity: ${label}`}
        data-filtered={value === 'my-work'}
      >
        <UserRound
          className='pack-feed-personal-filter-icon size-3.5'
          aria-hidden='true'
        />
        <span className='truncate'>{label}</span>
        <ChevronDown
          className='size-3'
          aria-hidden='true'
        />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          align='end'
          sideOffset={4}
          className='z-30'
        >
          <Menu.Popup className='w-48 rounded-lg border border-border bg-card p-1 shadow-xl shadow-black/60'>
            {currentLogin
              ? (
                <Tooltip>
                  <TooltipTrigger
                    render={<Menu.Item closeOnClick={false} />}
                    closeOnClick={false}
                    aria-label={`About personal filters for @${currentLogin}${currentLoginStatus === 'stale' ? ' (last known)' : ''}`}
                    className='flex min-h-7 w-full min-w-0 items-center gap-2 rounded px-2 py-1.5 text-xs text-muted-foreground outline-none data-highlighted:bg-accent data-highlighted:text-foreground'
                  >
                    <span className='min-w-0 flex-1 wrap-anywhere'>
                      @{currentLogin}{currentLoginStatus === 'stale' && ' (last known)'}
                    </span>
                    <Info
                      className='size-3.5 shrink-0'
                      aria-hidden='true'
                    />
                  </TooltipTrigger>
                  <TooltipContent
                    side='left'
                    align='start'
                    sideOffset={10}
                    className='grid max-w-56 gap-1.5'
                  >
                    <p><strong>Everyone</strong> shows all activity that matches your other filters.</p>
                    <p><strong>My work</strong> shows issues assigned to you and pull requests you opened.</p>
                    <p>Dashboard totals stay the same.</p>
                  </TooltipContent>
                </Tooltip>
              )
              : (
                <p className='px-2 py-1.5 text-xs text-muted-foreground'>
                  {currentLoginStatus === 'checking' ? 'Checking GitHub sign-in…' : 'Sign in with GitHub CLI to use personal filters.'}
                </p>
              )}
            <Menu.RadioGroup
              value={value}
              onValueChange={onChange}
              aria-label='Personal activity'
            >
              {personalFilters.map(option => (
                <Menu.RadioItem
                  key={option.id}
                  value={option.id}
                  disabled={option.id !== 'all' && !currentLogin}
                  closeOnClick
                  className='flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 text-xs outline-none data-highlighted:bg-accent data-disabled:opacity-50'
                >
                  <span className='size-3.5'>
                    <Menu.RadioItemIndicator>
                      <Check
                        className='size-3.5 text-(--live)'
                        aria-hidden='true'
                      />
                    </Menu.RadioItemIndicator>
                  </span>
                  {option.label}
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
