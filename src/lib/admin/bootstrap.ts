/**
 * Whether this verified user may claim the first admin role. Only the confirmed
 * owner of ADMIN_BOOTSTRAP_EMAIL may; when it is unset, nobody can.
 */
export function canBootstrapAdmin(user: { email?: string; email_confirmed_at?: string }): boolean {
  const allowed = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
  return Boolean(allowed && user.email_confirmed_at && user.email?.toLowerCase() === allowed);
}
