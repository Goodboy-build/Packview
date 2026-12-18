import { describe, expect, it } from 'vitest'

import { repositoryAddress } from '../repository-address'

describe('repositoryAddress', () => {
  it.each([
    [' owner/repo ', 'owner/repo'],
    ['https://github.com/Owner/repo.git', 'Owner/repo'],
    ['https://github.com/Owner/repo/?tab=readme#section', 'Owner/repo'],
    ['Owner/.github', 'Owner/.github']
  ])('accepts %s', (input, expected) => {
    expect(repositoryAddress(input)).toBe(expected)
  })

  it.each([
    'https://other.example/owner/repo',
    'https://github.com.other.example/owner/repo',
    'https://github.com/owner/repo/issues/1',
    'owner/..'
  ])('rejects %s', input => {
    expect(() => repositoryAddress(input)).toThrow('Enter owner/repo')
  })
})
