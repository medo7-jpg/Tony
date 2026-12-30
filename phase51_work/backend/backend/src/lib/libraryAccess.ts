export type LibraryAccessInput = {
  role: string
  ownStage: string
  requestedStage?: string
  permissions?: string[]
}

export type LibraryAccessDecision = { allowed: boolean; stageFilter?: string }

/**
 * Decide which curriculum stages a caller may browse in the shared library.
 * Legacy admin accounts without an RBAC profile retain historical full access.
 * Once an RBAC profile exists, cross-stage access requires content.manage or *.
 */
export function decideLibraryAccess(input: LibraryAccessInput): LibraryAccessDecision {
  const { role, ownStage, requestedStage, permissions = [] } = input
  if (role === 'parent') return { allowed: false }

  if (role !== 'admin') {
    if (requestedStage && requestedStage !== ownStage) return { allowed: false }
    return { allowed: true, stageFilter: ownStage }
  }

  const hasProfile = permissions.includes('rbac.profile')
  const canBrowseAll = !hasProfile || permissions.includes('*') || permissions.includes('content.manage')
  if (requestedStage && requestedStage !== ownStage && !canBrowseAll) return { allowed: false }
  if (requestedStage) return { allowed: true, stageFilter: requestedStage }
  return { allowed: true, stageFilter: canBrowseAll ? undefined : ownStage }
}
