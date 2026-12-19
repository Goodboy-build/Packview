import { CopyTextButton } from './copy-text-button'

interface CopyItemNumberProps {
  number: number
  label: string
}

export function CopyItemNumber({ number, label }: CopyItemNumberProps) {
  const reference = `#${number}`

  return (
    <span className='inline-flex shrink-0 items-center gap-1'>
      <span className='font-mono'>{reference}</span>
      <CopyTextButton
        label={label}
        getText={() => reference}
        className='opacity-0 group-hover/copy:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100'
      />
    </span>
  )
}
