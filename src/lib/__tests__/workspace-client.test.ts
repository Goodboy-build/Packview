import { invoke } from '@tauri-apps/api/core'
import { describe, expect, it, vi } from 'vitest'

import { probeMissingCli, workspaceClient } from '../workspace-client'

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  isTauri: () => true
}))

describe('CLI startup probe', () => {
  it('only invokes check_cli when the cached version is missing', async () => {
    vi.mocked(invoke).mockResolvedValue('gh version 2.90.0')
    await expect(probeMissingCli('gh version 2.89.0')).resolves.toBe('gh version 2.89.0')
    expect(invoke).not.toHaveBeenCalled()
    await expect(probeMissingCli(null)).resolves.toBe('gh version 2.90.0')
    expect(invoke).toHaveBeenCalledExactlyOnceWith('check_cli')
  })
})

describe('workspace sync', () => {
  it('prepares repository metadata in a batch and requests the incremental delta by name', async () => {
    vi.mocked(invoke).mockClear()
    await workspaceClient.prepareSync(['pack/first', 'pack/second'])
    await workspaceClient.sync('pack/first')
    expect(invoke).toHaveBeenNthCalledWith(1, 'prepare_repository_sync', { fullNames: ['pack/first', 'pack/second'] })
    expect(invoke).toHaveBeenNthCalledWith(2, 'sync_repository', { fullName: 'pack/first' })
  })
})
