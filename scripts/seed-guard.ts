export const DEMO_EMAILS = [
  'demo-single@solidground.ai',
  'demo-james@solidground.ai',
  'demo-emma@solidground.ai',
  'demo-premium@solidground.ai',
  'demo-admin@solidground.ai',
]

/**
 * Throws unless it is safe to seed demo accounts. One of them is an admin, so
 * the password must be private and the database must hold no real accounts.
 */
export function assertSafeToSeed(password: string | undefined, existingEmails: (string | undefined)[]): asserts password is string {
  if (!password || password.length < 16) {
    throw new Error('Set SEED_DEMO_PASSWORD to a private password of at least 16 characters')
  }
  const others = existingEmails.filter((email) => !email || !DEMO_EMAILS.includes(email.toLowerCase()))
  if (others.length > 0) {
    throw new Error(`Refusing to seed: this database has ${others.length} non-demo account(s). Use an empty development project.`)
  }
}
