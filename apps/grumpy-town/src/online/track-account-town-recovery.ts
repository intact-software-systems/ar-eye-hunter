import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { toRequestFailureMessage } from '@shared-web/browser/session/to-session-end-message.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { watchTownClockLoss } from './watch-town-clock-loss.ts';

/** Keep the account’s explicit room choice across SDK retirement; presence-only reentry still requires its server seat. */
export function trackAccountTownRecovery(
    browser: RallarFacade,
    lifetime: AbortSignal,
    settled: (failure: string) => void
): () => void {
    let visit: { readonly room: GroupRef; readonly session: AuthSession; } | undefined;
    const stop = browser.rooms.onChange(() => {
        const room = browser.rooms.selected();
        const session = browser.session();
        if (room && session && (visit?.session.sessionId !== session.sessionId || !isSameGroupRef(room, visit.room))) {
            visit = { room, session };
        }
    }, { emitCurrent: false });
    lifetime.addEventListener('abort', stop, { once: true });
    const cancel = watchTownClockLoss(browser, lifetime, async (signal) => {
        const selected = visit;
        if (!selected || browser.session()?.sessionId !== selected.session.sessionId) {
            return;
        }
        await browser.start({ connect: true, refreshRooms: false, refreshPeople: false, signal });
        if (signal.aborted || visit !== selected || browser.session()?.sessionId !== selected.session.sessionId) {
            return;
        }
        await browser.rooms.join(selected.room, { presenceOnly: true, signal });
        settled('');
    }, (error) => settled(toRequestFailureMessage(error, visit?.session)));
    return () => {
        cancel();
        visit = undefined;
    };
}
