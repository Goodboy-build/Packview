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

describe('GitHub account refresh IPC', () => {
  it('asks the desktop backend to verify the active account without client-supplied identity', async () => {
    vi.mocked(invoke).mockClear().mockResolvedValueOnce('pack-user')
    await expect(workspaceClient.refreshGithubLogin()).resolves.toBe('pack-user')
    expect(invoke).toHaveBeenCalledExactlyOnceWith('refresh_github_login')
  })
})

describe('participant metadata IPC', () => {
  it('requests a bounded native batch for one repository without sending item rows', async () => {
    const delta = {
      patches: [],
      pending: true
    }

    vi.mocked(invoke).mockClear().mockResolvedValueOnce(delta)
    await expect(workspaceClient.refreshParticipants('pack/first')).resolves.toEqual(delta)
    expect(invoke).toHaveBeenCalledExactlyOnceWith('refresh_repository_participants', { fullName: 'pack/first' })
  })
})


describe('pull request discussion IPC', () => {
  it('loads cached review entries and refreshes one pull request', async () => {
    const discussion = {
      comments: [],
      removedCommentIds: [17],
      reviews: [],
      errors: []
    }

    vi.mocked(invoke).mockClear().mockResolvedValueOnce([]).mockResolvedValueOnce(discussion)
    await expect(workspaceClient.loadPullReviews('pack/repo', 42)).resolves.toEqual([])
    await expect(workspaceClient.refreshPullDiscussion('pack/repo', 42, [17])).resolves.toEqual(discussion)
    const target = {
      fullName: 'pack/repo',
      number: 42
    }

    expect(invoke).toHaveBeenNthCalledWith(1, 'load_pull_request_reviews', target)
    expect(invoke).toHaveBeenNthCalledWith(2, 'refresh_pull_request_comments', {
      ...target,
      knownCommentIds: [17]
    })
  })
})

describe('pull request development IPC', () => {
  it('loads cached details and refreshes the branches and links for the same PR', async () => {
    const development = {
      branches: {
        head: 'fix/notes',
        base: 'main'
      },
      issues: [],
      linksStale: false
    }

    vi.mocked(invoke).mockClear().mockResolvedValueOnce(null).mockResolvedValueOnce(development)

    await expect(workspaceClient.loadPullDevelopment('pack/repo', 42)).resolves.toBeNull()
    await expect(workspaceClient.refreshPullDevelopment('pack/repo', 42)).resolves.toEqual(development)
    const target = {
      fullName: 'pack/repo',
      number: 42
    }

    expect(invoke).toHaveBeenNthCalledWith(1, 'load_pull_development', target)
    expect(invoke).toHaveBeenNthCalledWith(2, 'refresh_pull_development', target)
  })
})

describe('discussion marker IPC', () => {
  it('distinguishes an uncached issue from a refreshed discussion with no markers', async () => {
    vi.mocked(invoke).mockClear().mockResolvedValueOnce(null).mockResolvedValueOnce([])

    await expect(workspaceClient.loadDiscussionMarkers('pack/repo', 42, false)).resolves.toBeNull()
    await expect(workspaceClient.refreshDiscussionMarkers('pack/repo', 42, false)).resolves.toEqual([])
    const target = {
      fullName: 'pack/repo',
      number: 42,
      pull: false
    }

    expect(invoke).toHaveBeenNthCalledWith(1, 'load_discussion_markers', target)
    expect(invoke).toHaveBeenNthCalledWith(2, 'refresh_discussion_markers', target)
  })
})
