import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { TownConnection } from './town-connection.ts';

export interface AccountTownRecovery {
    readonly connection: TownConnection;
    /** Without a session there is no town to return to; the page then says why the session ended. */
    getState(): TownConnection.State;
    /** The account leaves its town, so a way back must not enter it again. */
    forgetTown(): void;
}

interface AccountTownVisit {
    readonly room: GroupRef;
    readonly session: AuthSession;
    readonly left: AbortController;
}

/** Keep the account’s explicit room choice across SDK retirement; presence-only reentry still requires its server seat. */
export function trackAccountTownRecovery(
    browser: RallarFacade,
    lifetime: AbortSignal,
    changed: () => void
): AccountTownRecovery {
    let visit: AccountTownVisit | undefined;
    const settleIfConnected = (): void => {
        if (browser.ws.status().isOpen) {
            connection.settle();
        }
    };
    const forgetTown = (): void => {
        visit?.left.abort();
        visit = undefined;
        settleIfConnected();
    };
    const stop = browser.rooms.onChange(() => {
        const room = browser.rooms.selected();
        const session = browser.session();
        if (room && session && (visit?.session.sessionId !== session.sessionId || !isSameGroupRef(room, visit.room))) {
            visit?.left.abort();
            visit = { room, session, left: new AbortController() };
            settleIfConnected();
        }
    }, { emitCurrent: false });
    lifetime.addEventListener('abort', stop, { once: true });
    const connection = new TownConnection({
        ws: browser.ws,
        signal: lifetime,
        enterTown: async (signal) => {
            const session = browser.session();
            if (!session) {
                return;
            }
            await browser.start({ connect: true, refreshRooms: false, refreshPeople: false, signal });
            signal.throwIfAborted();
            const town = visit;
            if (town && town.session.sessionId === browser.session()?.sessionId) {
                const entry = AbortSignal.any([signal, town.left.signal]);
                await browser.rooms.join(town.room, { presenceOnly: true, signal: entry });
            }
        },
        changed
    });
    return {
        connection,
        getState: () => browser.session() ? connection.getState() : { kind: 'steady' },
        forgetTown
    };
}
