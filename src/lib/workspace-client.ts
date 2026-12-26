import { invoke, isTauri } from '@tauri-apps/api/core'

import type { DiscussionMarker, IssueComment, IssueLinkPatch, IssueRelationships, ParticipantDelta, PreferenceChange, PullDiscussion, PullMergeOptions, PullMergeRequest, PullMergeResult, PullRequestCheckUpdate, PullRequestDevelopment, PullReviewEntry, RepositoryDelta, RepositoryPage, RepositorySnapshot, Workspace, WorkspacePreferences } from './bindings'

import { defaultWorkspacePreferences } from './workspace-preferences'

export const workspaceClient = {
  load: () => isTauri()
    ? invoke<Workspace>('load_workspace')
    : Promise.resolve({
      repositories: [],
      cliVersion: null,
      githubLogin: null,
      preferences: defaultWorkspacePreferences
    }),
  updatePreferences: (change: PreferenceChange) => invoke<WorkspacePreferences>('update_preferences', { change }),
  checkCli: () => invoke<string>('check_cli'),
  refreshGithubLogin: () => invoke<string>('refresh_github_login'),
  list: (cursor: string | null) => invoke<RepositoryPage>('list_repositories', { cursor }),
  add: (fullName: string) => invoke<RepositorySnapshot>('add_repository', { fullName }),
  prepareSync: (fullNames: string[]) => invoke<void>('prepare_repository_sync', { fullNames }),
  sync: (fullName: string) => invoke<RepositoryDelta>('sync_repository', { fullName }),
  refreshParticipants: (fullName: string) => invoke<ParticipantDelta>('refresh_repository_participants', { fullName }),
  refreshPullChecks: (fullName: string, numbers: number[]) =>
    invoke<PullRequestCheckUpdate[]>('refresh_pull_request_checks', {
      fullName,
      numbers
    }),
  loadPullReviews: (fullName: string, number: number) =>
    invoke<PullReviewEntry[]>('load_pull_request_reviews', {
      fullName,
      number
    }),
  refreshPullDiscussion: (fullName: string, number: number, knownCommentIds: number[]) =>
    invoke<PullDiscussion>('refresh_pull_request_comments', {
      fullName,
      number,
      knownCommentIds
    }),
  loadDiscussionMarkers: (fullName: string, number: number, pull: boolean) =>
    invoke<DiscussionMarker[] | null>('load_discussion_markers', {
      fullName,
      number,
      pull
    }),
  refreshDiscussionMarkers: (fullName: string, number: number, pull: boolean) =>
    invoke<DiscussionMarker[]>('refresh_discussion_markers', {
      fullName,
      number,
      pull
    }),
  loadPullDevelopment: (fullName: string, number: number) =>
    invoke<PullRequestDevelopment | null>('load_pull_development', {
      fullName,
      number
    }),
  refreshPullDevelopment: (fullName: string, number: number) =>
    invoke<PullRequestDevelopment>('refresh_pull_development', {
      fullName,
      number
    }),
  loadPullMergeOptions: (fullName: string, repositoryId: number, number: number) =>
    invoke<PullMergeOptions>('load_pull_merge_options', {
      fullName,
      repositoryId,
      number
    }),
  mergePullRequest: (fullName: string, number: number, request: PullMergeRequest) =>
    invoke<PullMergeResult>('merge_pull_request', {
      fullName,
      number,
      request
    }),
  loadIssueLinks: (fullName: string, numbers: number[]) =>
    invoke<IssueLinkPatch[]>('load_issue_relationships_batch', {
      fullName,
      numbers
    }),
  refreshIssueLinks: (fullName: string, numbers: number[]) =>
    invoke<IssueLinkPatch[]>('refresh_issue_relationships_batch', {
      fullName,
      numbers
    }),
  loadIssueDetails: (fullName: string, number: number) =>
    invoke<IssueRelationships>('load_issue_details', {
      fullName,
      number
    }),
  refreshIssueDetails: (fullName: string, number: number) =>
    invoke<IssueRelationships>('refresh_issue_details', {
      fullName,
      number
    }),
  remove: (fullName: string) => invoke<string | null>('remove_repository', { fullName }),
  comment: (fullName: string, number: number, body: string) =>
    invoke<IssueComment>('comment_issue', {
      fullName,
      number,
      body
    }),
  open: (url: string) => invoke<void>('open_web_url', { url }),
  openMarkdownUrl: (url: string) => invoke<void>('open_markdown_url', { url })
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function probeMissingCli(cliVersion: string | null): Promise<string | null> {
  if (cliVersion !== null || !isTauri()) {
    return Promise.resolve(cliVersion)
  }

  return workspaceClient.checkCli()
}
