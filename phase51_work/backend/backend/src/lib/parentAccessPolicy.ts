/** Pure authorization rules shared by parent endpoints and unit tests. */
export function canParentAccessStudent(input: {
  parentRole: string | null | undefined
  studentRole: string | null | undefined
  hasActiveLink: boolean
}): boolean {
  return input.parentRole === 'parent'
    && input.studentRole === 'student'
    && input.hasActiveLink
}

/** MySQL duplicate-key errors can occur when two link requests race. */
export function isDuplicateLinkError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: unknown; errno?: unknown }
  return candidate.code === 'ER_DUP_ENTRY' || candidate.errno === 1062
}
