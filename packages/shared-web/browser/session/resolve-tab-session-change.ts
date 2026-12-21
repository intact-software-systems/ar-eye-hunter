import { toAuthSessionKey } from '@shared-web/browser/auth/to-auth-session-key.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

/** `keep`: the stored session is the tab's own, perhaps renewed. `stop`: it is not, and the tab stops as its own (D1135). */
export type TabSessionChange = 'keep' | 'stop';

/**
 * The one decision of what a tab does when the stored session is read against the session it runs as. A login always
 * makes a new session, so the same user logging in again in another tab stops this tab too.
 */
export function resolveTabSessionChange(pinned: AuthSession, stored: AuthSession | undefined): TabSessionChange {
    return stored !== undefined && toAuthSessionKey(stored) === toAuthSessionKey(pinned) ? 'keep' : 'stop';
}
