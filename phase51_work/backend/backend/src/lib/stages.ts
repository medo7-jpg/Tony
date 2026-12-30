/** Canonical stage identifiers shared by API validation and database-facing code. */
export const STAGES = [
  'prep_1',
  'prep_2',
  'prep_3',
  'sec_1',
  'sec_2',
  'sec_3',
] as const

export type Stage = (typeof STAGES)[number]

const stageSet: ReadonlySet<string> = new Set(STAGES)

export function isStage(value: string): value is Stage {
  return stageSet.has(value)
}
