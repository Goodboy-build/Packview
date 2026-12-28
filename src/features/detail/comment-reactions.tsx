import type { CommentReaction, CommentReactionKind } from '@/lib/bindings'

import { cn } from '@/lib/utils'

const reactionLabels: Record<CommentReactionKind, [emoji: string, label: string]> = {
  thumbsUp: ['👍', 'Thumbs up'],
  thumbsDown: ['👎', 'Thumbs down'],
  laugh: ['😄', 'Laugh'],
  hooray: ['🎉', 'Hooray'],
  confused: ['😕', 'Confused'],
  heart: ['❤️', 'Heart'],
  rocket: ['🚀', 'Rocket'],
  eyes: ['👀', 'Eyes']
}

interface CommentReactionsProps {
  reactions?: readonly CommentReaction[]
  className?: string
}

export function CommentReactions({ reactions, className }: CommentReactionsProps) {
  const positiveReactions = reactions?.filter(({ count }) => count > 0)
  if (!positiveReactions?.length) {
    return null
  }

  return (
    <ul
      role='list'
      aria-label='Reactions'
      className={cn('flex flex-wrap gap-1.5', className)}
    >
      {positiveReactions.map(({ kind, count }) => {
        const [emoji, label] = reactionLabels[kind]
        return (
          <li
            key={kind}
            className='inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-xs text-muted-foreground tabular-nums'
          >
            <span aria-hidden='true'>{emoji}</span>
            <span className='sr-only'>{label} </span>
            {count.toLocaleString()}
          </li>
        )
      })}
    </ul>
  )
}
