// The name of the English copy of a field. Shared by the form and the server.
export const pairPrefix = '_other_'
export const pairName = (name: string): string => `${pairPrefix}${name}`

// A hidden copy of the English text as the page found it, sent back so a save can tell what the editor changed.
export const baselinePrefix = '_base_'
export const baselineName = (name: string): string => `${baselinePrefix}${name}`

// A hidden copy of the Chinese text as the page found it, for the same reason: to tell what the editor changed.
export const originalPrefix = '_orig_'
export const originalName = (name: string): string => `${originalPrefix}${name}`

// A hidden copy of a shared (non-localized) field as the page found it, so stale pages cannot overwrite
// or publish unseen changes to shared fields made by someone else.
export const sharedBaselinePrefix = '_sbase_'
export const sharedBaselineName = (name: string): string => `${sharedBaselinePrefix}${name}`
