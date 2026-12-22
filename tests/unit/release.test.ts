import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { releaseLabel, shortCommit } from '../../src/lib/release'

it('shows the version with the commit it was built from', () => {
  expect(releaseLabel('1.2.3', 'abc1234')).toBe('v1.2.3 · abc1234')
})

it('shows only the version when the commit is unknown', () => {
  expect(releaseLabel('1.2.3', '')).toBe('v1.2.3')
  expect(releaseLabel('1.2.3', undefined)).toBe('v1.2.3')
})

it('makes a missing version visible', () => {
  expect(releaseLabel(undefined, undefined)).toBe('—')
})

it('reads the current commit and tolerates a directory without Git', () => {
  expect(shortCommit(process.cwd())).toMatch(/^[a-f0-9]{7,}$/)
  expect(shortCommit('/')).toBe('')
})

it('has a changelog entry for the current version', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  expect(version).toMatch(/^\d+\.\d+\.\d+$/)
  const [latest] = readFileSync('CHANGELOG.md', 'utf8').match(/^## .+$/m) ?? []
  expect(latest).toMatch(new RegExp(`^## ${version.replaceAll('.', '\\.')} - \\d{4}-\\d{2}-\\d{2}$`))
})
