import { useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'

import type { IssueRelationships } from '@/lib/bindings'

import { workspaceClient } from '@/lib/workspace-client'

interface IssueDetailsState {
  key: string
  details: IssueRelationships | null
  loading: boolean
}

function unavailable(details: IssueRelationships | null): IssueRelationships {
  return {
    milestone: details?.milestone ?? null,
    projects: details?.projects ?? null,
    linkedPullRequests: details?.linkedPullRequests ?? null,
    relatedIssues: details?.relatedIssues ?? null,
    mentionedIn: details?.mentionedIn,
    reactions: details?.reactions,
    checkedAt: details?.checkedAt ?? null,
    unavailable: ['milestone', 'projects', 'linkedPullRequests', 'relatedIssues', 'mentionedIn']
  }
}

export function useIssueDetails(fullName: string | null, repositoryId: number | null, number: number | null) {
  const [state, setState] = useState<IssueDetailsState>()
  const key = fullName !== null && repositoryId !== null && number !== null
    ? `${repositoryId}:${fullName}:${number}`
    : null

  useEffect(() => {
    if (!isTauri() || key === null || fullName === null || number === null) {
      return
    }

    let current = true
    let details: IssueRelationships | null = null
    void workspaceClient.loadIssueDetails(fullName, number).then(cached => {
      details = cached
      if (current) {
        setState({
          key,
          details,
          loading: true
        })
      }
    }).catch(() => undefined).then(async () => {
      if (!current) {
        return
      }

      try {
        if (navigator.onLine) {
          details = await workspaceClient.refreshIssueDetails(fullName, number)
        } else {
          details = unavailable(details)
        }
      } catch {
        details = unavailable(details)
      }

      if (current) {
        setState({
          key,
          details,
          loading: false
        })
      }
    })

    return () => {
      current = false
    }
  }, [fullName, key, number])

  if (state?.key === key) {
    return state
  }

  return {
    details: null,
    loading: key !== null && isTauri()
  }
}
