import { Terminal, TerminalSquare } from 'lucide-react'

import { Button } from '@/components/ui/button'

import { GitIcon } from './git-icon'
import { RepositoryMark } from './repository-mark'

interface WorkspaceEmptyProps {
  busy: boolean
  cliVersion: string | null
  onAdd: () => void
  onCheckCli: () => void
}

export function WorkspaceEmpty({ busy, cliVersion, onAdd, onCheckCli }: WorkspaceEmptyProps) {
  return (
    <div className='grid min-h-0 flex-1 place-items-center overflow-y-auto p-5'>
      <div className='w-full max-w-[25.5rem] py-6'>
        <div className='mb-5 grid size-14 place-items-center rounded-xl border border-border bg-accent/65 shadow-md shadow-black/25'>
          <RepositoryMark className='size-7' />
        </div>
        <h2 className='text-2xl font-semibold tracking-tight'>Add your first repository</h2>
        <p className='mt-2 text-sm leading-6 text-muted-foreground'>
          Browse your GitHub issues, pull requests, releases and Dependabot alerts from one desktop workspace.
        </p>
        <div className='mt-5 grid gap-3 rounded-lg border border-border bg-card p-3.5 text-sm'>
          <div className='flex items-center gap-2 font-medium'>
            <TerminalSquare className='size-4 text-muted-foreground' />
            {cliVersion ? 'GitHub CLI detected' : 'Connect through GitHub CLI'}
          </div>
          {cliVersion
            ? (
              <p className='text-xs leading-5 text-muted-foreground'>Packview uses your active GitHub.com account. Tracked repositories are cached for offline browsing.</p>
            )
            : (
              <>
                <p className='text-xs leading-5 text-muted-foreground'>Install GitHub CLI, then sign in to GitHub.com from your terminal.</p>
                <div className='flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-2'>
                  <Terminal className='size-3.5 shrink-0 text-muted-foreground' />
                  <code className='text-xs'>gh auth login --hostname github.com</code>
                </div>
              </>
            )}
        </div>
        <div className='mt-4 flex flex-wrap items-center gap-2'>
          <Button
            variant='gold'
            onClick={onAdd}
          >
            <GitIcon />
            Add repository
          </Button>
          {!cliVersion && (
            <Button
              variant='ghost'
              disabled={busy}
              onClick={onCheckCli}
            >
              Check GitHub CLI
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
