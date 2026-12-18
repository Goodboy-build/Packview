export function repositoryAddress(input: string): string {
  const value = input.trim()
  const githubUrl = /^https?:\/\/github\.com\/([^?#]+?)(?:\/)?(?:[?#].*)?$/i.exec(value)
  const name = githubUrl ? githubUrl[1].replace(/\.git$/i, '') : value
  if (!/^[a-z0-9-]+\/(?!\.{1,2}$)[a-z0-9._-]+$/i.test(name)) {
    throw new Error('Enter owner/repo or a GitHub.com repository URL.')
  }

  return name
}
