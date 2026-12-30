import type { Context } from 'hono'

// Extend Hono's context variables type
export type AppVariables = {
  userId:   string
  userRole: string
}

export type AppContext = Context<{ Variables: AppVariables }>
