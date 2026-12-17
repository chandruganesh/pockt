// Remembers, on this device, who last used Pockt here, for the "Continue as" sign-in card.
// Only names are stored, never a password.
const KEY = "pockt:account";

export type RememberedAccount = { email?: string; instagram?: string; pic?: string | null };

export function rememberedAccount(): RememberedAccount | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; }
}
function update(patch: RememberedAccount) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...(rememberedAccount() ?? {}), ...patch })); } catch { /* storage off */ }
}
export function rememberEmail(email: string) { update({ email }); }
export function rememberInstagram(user: { username: string; pic: string | null } | null | undefined) {
  if (user?.username) update({ instagram: user.username, pic: user.pic });
}
export function forgetAccount() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } }
