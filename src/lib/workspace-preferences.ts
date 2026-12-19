import type { PreferenceChange, WorkspacePreferences } from './bindings'

export const defaultWorkspacePreferences: WorkspacePreferences = {
  detailWidth: null,
  excludedRepositories: []
}

function setMembership(values: string[], name: string, included: boolean): string[] {
  const match = values.some(value => value.toLowerCase() === name.toLowerCase())
  if (match === included) {
    return values
  }

  return included ? [...values, name] : values.filter(value => value.toLowerCase() !== name.toLowerCase())
}

export function changePreference(preferences: WorkspacePreferences, change: PreferenceChange): WorkspacePreferences {
  switch (change.kind) {
    case 'detailWidth':
      return {
        ...preferences,
        detailWidth: change.width
      }
    case 'excludedRepository':
      return {
        ...preferences,
        excludedRepositories: setMembership(preferences.excludedRepositories, change.fullName, change.excluded)
      }
  }
}
