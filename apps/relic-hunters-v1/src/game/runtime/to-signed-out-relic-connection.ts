import type { RallarAuthState } from '@shared-web/browser/rallar.ts';
import { isGuestSeatEnd } from '@shared-web/browser/session/is-guest-seat-end.ts';
import { toSessionEndNotice } from '@shared-web/browser/session/to-session-end-message.ts';

import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import { createInitialRelicRuntimeDiagnostics } from '../relic-runtime-diagnostics.ts';

export const NO_EXPEDITION = {
    roomId: undefined,
    rooms: [],
    participation: undefined,
    onlinePlayerCount: 0,
    directory: { status: 'idle', entries: [], error: undefined },
    snapshot: undefined,
    roundTransition: undefined,
    lastHunterEvent: undefined
} as const satisfies Partial<RelicHuntersRuntime.Connection>;

/**
 * What the page shows once its session is over. A guest whose seat has ended still reads the results of a finished
 * expedition, until the guest closes them or a player signs in. A registered player reads why beside the sign-in form;
 * the page has a dialog of its own for a guest.
 */
export function toSignedOutRelicConnection(
    { session, snapshot }: RelicHuntersRuntime.Connection,
    ended: RallarAuthState | undefined
): Partial<RelicHuntersRuntime.Connection> {
    const keepsResults = snapshot?.phase === 'finished' && ended !== undefined && isGuestSeatEnd(session, ended);
    return {
        ...NO_EXPEDITION,
        session: undefined,
        connectionState: 'signed-out',
        diagnostics: createInitialRelicRuntimeDiagnostics(undefined),
        snapshot: keepsResults ? snapshot : undefined,
        error: session !== undefined && session.guestRoom === undefined && ended !== undefined
            ? toSessionEndNotice(session, ended) ?? undefined
            : undefined
    };
}
