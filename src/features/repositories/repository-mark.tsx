import paw from '@/assets/paw-on-dark.svg?url&no-inline'

interface RepositoryMarkProps {
  className?: string
}

export function RepositoryMark({ className }: RepositoryMarkProps) {
  return (
    <img
      src={paw}
      alt=''
      draggable={false}
      className={className}
    />
  )
}
