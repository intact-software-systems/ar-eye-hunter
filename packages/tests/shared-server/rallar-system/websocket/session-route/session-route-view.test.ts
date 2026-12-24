import { describe, expect, it } from 'vitest';

import type { WsSessionHolderRecord } from '@shared-server/rallar-system/client-state/connection-holder/ws-session-holder-reader.ts';
import {
    SESSION_ROUTE_RETENTION_MS,
    SessionRouteView
} from '@shared-server/rallar-system/websocket/session-route/session-route-view.ts';

const SESSION = 'session-1';

interface TestClock {
    nowMs: number;
    isLeaseValid?: boolean;
}

function createView(holderId: string, clock: TestClock = { nowMs: 1_000 }): SessionRouteView {
    return new SessionRouteView({ holderId, nowMs: () => clock.nowMs, isOwnLeaseValid: () => clock.isLeaseValid ?? true });
}

/** The record of one older connection each holder has, under a key named after the holder. */
function toRecord(holderId: string, recordKey = `${holderId}-record`): WsSessionHolderRecord {
    return { holderId, recordKey };
}

/** Connects generation `g<version>`, begun at the clock's first instant. */
function connect(
    view: SessionRouteView,
    generationVersion: number,
    holderIds: readonly string[] = []
): SessionRouteView.ConnectResult {
    return view.registerConnect({
        sessionId: SESSION,
        generationId: `g${generationVersion}`,
        generationVersion,
        predecessors: holderIds.map((holderId) => toRecord(holderId)),
        startedAtMs: 1_000
    });
}

function toClaim(generationVersion: number, awaitedHolderIds: readonly string[], isOpen = true) {
    return { kind: 'session-route-claim', sessionId: SESSION, generationVersion, isOpen, awaitedHolderIds } as const;
}

function toRelease(holderId: string, belowGenerationVersion: number) {
    return { kind: 'session-route-release', sessionId: SESSION, holderId, belowGenerationVersion } as const;
}

describe('SessionRouteView connect', () => {
    it('answers here for the connected generation alone', () => {
        const view = createView('p1');

        expect(view.resolveRoute(SESSION, 'g5')).toBe('elsewhere');
        expect(connect(view, 5)).toEqual({ status: 'registered', claim: undefined });
        expect(view.resolveRoute(SESSION, 'g5')).toBe('here');
        expect(view.resolveRoute(SESSION, 'g4')).toBe('elsewhere');
        expect(view.resolveRoute('session-2', 'g5')).toBe('elsewhere');
    });

    it('awaits the other processes that may hold an older socket, and never itself', () => {
        const view = createView('p2');

        expect(connect(view, 5, ['p1', 'p2', 'p1'])).toEqual({ status: 'registered', claim: toClaim(5, ['p1']) });
        expect(view.resolveRoute(SESSION, 'g5')).toBe('awaiting-holders');
        expect(connect(createView('p2'), 5, ['p2'])).toEqual({ status: 'registered', claim: undefined });
    });

    it('refuses a connect that is not newer than the one held', () => {
        const view = createView('p1');
        connect(view, 5);

        expect(connect(view, 4)).toEqual({ status: 'superseded' });
        expect(view.resolveRoute(SESSION, 'g5')).toBe('here');
    });

    it('takes the version it remembered as committed for its own, and refuses an older one from then on', () => {
        const view = createView('p1');
        connect(view, 3);
        view.rememberCommitted(SESSION, 5);

        expect(view.resolveRoute(SESSION, 'g3')).toBe('here');
        expect(connect(view, 4)).toEqual({ status: 'superseded' });
        expect(connect(view, 5).status).toBe('registered');
        expect(view.resolveRoute(SESSION, 'g5')).toBe('here');
    });
});

describe('SessionRouteView own lease', () => {
    it('drops, and does not redirect, what is for a connection it holds once its lease ran out', () => {
        const clock: TestClock = { nowMs: 1_000 };
        const view = createView('p1', clock);
        connect(view, 5);

        clock.isLeaseValid = false;

        expect(view.resolveRoute(SESSION, 'g5')).toBe('lease-lapsed');
        expect(view.resolveRoute(SESSION, 'g4')).toBe('elsewhere');
    });

    it('names its own lapsed lease, not the holders it still awaits, while both keep it from answering here', () => {
        const clock: TestClock = { nowMs: 1_000 };
        const view = createView('p2', clock);
        connect(view, 5, ['p1']);
        expect(view.resolveRoute(SESSION, 'g5')).toBe('awaiting-holders');

        clock.isLeaseValid = false;
        expect(view.resolveRoute(SESSION, 'g5')).toBe('lease-lapsed');

        clock.isLeaseValid = true;
        view.applyRelease(toRelease('p1', 5));
        expect(view.resolveRoute(SESSION, 'g5')).toBe('here');
    });

    it('refuses a connect that committed before its lease ran out', () => {
        const view = createView('p1', { nowMs: 1_000, isLeaseValid: false });

        expect(connect(view, 5)).toEqual({ status: 'lease-lapsed' });
        expect(view.resolveRoute(SESSION, 'g5')).toBe('elsewhere');
    });

    it('stops serving at a claim and releases nothing once its lease ran out', () => {
        const clock: TestClock = { nowMs: 1_000 };
        const view = createView('p1', clock);
        connect(view, 5);
        clock.isLeaseValid = false;

        expect(view.applyClaim(toClaim(8, ['p1']))).toBeUndefined();
        expect(view.resolveRoute(SESSION, 'g5')).toBe('elsewhere');
    });
});

describe('SessionRouteView claim', () => {
    it('stops the local generation and releases when named, at every repeat of the claim', () => {
        const view = createView('p1');
        connect(view, 5, ['p2']);

        expect(view.applyClaim(toClaim(8, ['p1']))).toEqual(toRelease('p1', 8));
        expect(view.resolveRoute(SESSION, 'g5')).toBe('elsewhere');
        expect(view.getUnansweredClaims()).toEqual([]);
        expect(view.applyClaim(toClaim(8, ['p1']))).toEqual(toRelease('p1', 8));
    });

    it('stops a generation the claim supersedes even where it does not name this process', () => {
        const view = createView('p1');
        connect(view, 5);

        expect(view.applyClaim(toClaim(8, ['p3']))).toBeUndefined();
        expect(view.resolveRoute(SESSION, 'g5')).toBe('elsewhere');
    });

    it('releases at once without a socket, then refuses the older connect that registers late', () => {
        const view = createView('p1');

        expect(view.applyClaim(toClaim(8, ['p1']))).toEqual(toRelease('p1', 8));
        expect(connect(view, 5)).toEqual({ status: 'superseded' });
        expect(view.resolveRoute(SESSION, 'g5')).toBe('elsewhere');
        expect(connect(view, 9).status).toBe('registered');
    });

    it('gives no answer to a claim older than what it holds, committed or was told of', () => {
        const holding = createView('p1');
        connect(holding, 9);
        const committed = createView('p1');
        committed.rememberCommitted(SESSION, 9);
        const told = createView('p1');
        told.applyClaim(toClaim(9, ['p1']));

        expect([holding, committed, told].map((view) => view.applyClaim(toClaim(8, ['p1'])))).toEqual([undefined, undefined, undefined]);
        expect(holding.resolveRoute(SESSION, 'g9')).toBe('here');
    });

    it('ignores its own claim echoed back', () => {
        const view = createView('p2');
        connect(view, 5, ['p1']);

        expect(view.applyClaim(toClaim(5, ['p1']))).toBeUndefined();
        expect(view.resolveRoute(SESSION, 'g5')).toBe('awaiting-holders');
    });
});

describe('SessionRouteView release', () => {
    it('answers here once every awaited holder has released', () => {
        const view = createView('p3');
        connect(view, 8, ['p1', 'p2']);

        view.applyRelease(toRelease('p1', 8));
        expect(view.resolveRoute(SESSION, 'g8')).toBe('awaiting-holders');
        expect(view.getUnansweredClaims()).toEqual([toClaim(8, ['p2'])]);
        view.applyRelease(toRelease('p2', 8));
        expect(view.resolveRoute(SESSION, 'g8')).toBe('here');
        expect(view.getUnansweredClaims()).toEqual([]);
    });

    it('ignores a release meant for an earlier successor, an unawaited holder or an unknown session', () => {
        const view = createView('p3');
        connect(view, 8, ['p2']);

        view.applyRelease(toRelease('p2', 6));
        view.applyRelease(toRelease('p1', 8));
        view.applyRelease({ ...toRelease('p2', 8), sessionId: 'session-2' });
        expect(view.resolveRoute(SESSION, 'g8')).toBe('awaiting-holders');
    });

    it('takes a release given to a later successor, which covers every older generation too', () => {
        const view = createView('p3');
        connect(view, 8, ['p2']);

        view.applyRelease(toRelease('p2', 9));
        expect(view.resolveRoute(SESSION, 'g8')).toBe('here');
    });

    it('stops awaiting a holder whose lease lapsed, in every session', () => {
        const view = createView('p3');
        connect(view, 8, ['p1', 'p2']);
        view.registerConnect({
            sessionId: 'session-2',
            generationId: 'other',
            generationVersion: 3,
            predecessors: [toRecord('p1')],
            startedAtMs: 1_000
        });

        view.removeLapsedHolder('p1');
        expect(view.resolveRoute('session-2', 'other')).toBe('here');
        expect(view.getUnansweredClaims()).toEqual([toClaim(8, ['p2'])]);
    });
});

describe('SessionRouteView deleted records', () => {
    it('stops awaiting a holder once every record read of it is deleted, and only then', () => {
        const view = createView('p3');
        view.registerConnect({
            sessionId: SESSION,
            generationId: 'g8',
            generationVersion: 8,
            predecessors: [toRecord('p1', 'r1'), toRecord('p1', 'r2'), toRecord('p2', 'r3'), toRecord('p3', 'r4')],
            startedAtMs: 1_000
        });
        expect(view.getAwaitedRecordKeys()).toEqual(['r1', 'r2', 'r3']);

        view.removeDeletedRecords(['r1', 'r3', 'unknown']);
        expect(view.getUnansweredClaims()).toEqual([toClaim(8, ['p1'])]);
        expect(view.resolveRoute(SESSION, 'g8')).toBe('awaiting-holders');
        view.removeDeletedRecords(['r2']);
        expect(view.resolveRoute(SESSION, 'g8')).toBe('here');
        expect(view.getUnansweredClaim(SESSION)).toBeUndefined();
    });

    it('applies a read begun for an earlier connection to the records it named alone', () => {
        const view = createView('p3');
        connect(view, 8, ['p1']);
        const askedFor = view.getAwaitedRecordKeys();
        view.registerConnect({
            sessionId: SESSION,
            generationId: 'g9',
            generationVersion: 9,
            predecessors: [toRecord('p1', 'newer-record')],
            startedAtMs: 1_000
        });

        view.removeDeletedRecords(askedFor);
        expect(view.resolveRoute(SESSION, 'g9')).toBe('awaiting-holders');
    });
});

describe('SessionRouteView newer connection without a claim', () => {
    it('neither serves nor claims for the older one any more, and refuses it from then on', () => {
        const view = createView('p1');
        connect(view, 5, ['p2']);

        expect(view.replaceOlder(SESSION, 8)).toBe(true);
        expect(view.resolveRoute(SESSION, 'g5')).toBe('elsewhere');
        expect(view.getUnansweredClaims()).toEqual([]);
        expect(connect(view, 7)).toEqual({ status: 'superseded' });
    });

    it.each([5, 4])('changes nothing at version %s for a connection of version 5', (generationVersion) => {
        const view = createView('p1');
        connect(view, 5, ['p2']);

        expect(view.replaceOlder(SESSION, generationVersion)).toBe(false);
        expect(view.getUnansweredClaims()).toEqual([toClaim(5, ['p2'])]);
    });
});

describe('SessionRouteView close', () => {
    it('forgets only the generation that closed, never a newer one', () => {
        const view = createView('p1');
        connect(view, 5);
        connect(view, 7);

        view.closeGeneration(SESSION, 'g5');
        expect(view.resolveRoute(SESSION, 'g7')).toBe('here');
        view.closeGeneration(SESSION, 'g7');
        expect(view.resolveRoute(SESSION, 'g7')).toBe('elsewhere');
    });

    it('still refuses an older connect after the newer generation closed', () => {
        const view = createView('p1');
        connect(view, 7);
        view.closeGeneration(SESSION, 'g7');

        expect(connect(view, 5)).toEqual({ status: 'superseded' });
    });

    it('keeps what it was told of a newer generation when the superseded one closes', () => {
        const view = createView('p1');
        connect(view, 5);
        view.applyClaim(toClaim(8, ['p1']));
        view.closeGeneration(SESSION, 'g5');

        expect(connect(view, 7)).toEqual({ status: 'superseded' });
    });

    it('goes on claiming for a closed generation until every awaited holder answered or lapsed', () => {
        const view = createView('p3');
        connect(view, 8, ['p1', 'p2']);
        view.closeGeneration(SESSION, 'g8');

        expect(view.resolveRoute(SESSION, 'g8')).toBe('elsewhere');
        expect(view.getUnansweredClaims()).toEqual([toClaim(8, ['p1', 'p2'], false)]);
        view.applyRelease(toRelease('p1', 8));
        expect(view.getUnansweredClaims()).toEqual([toClaim(8, ['p2'], false)]);
        expect(view.getUnansweredClaim(SESSION)).toEqual(toClaim(8, ['p2'], false));
        view.removeLapsedHolder('p2');
        expect(view.getUnansweredClaims()).toEqual([]);
        expect(connect(view, 7)).toEqual({ status: 'superseded' });
    });
});

describe('SessionRouteView retention', () => {
    it('remembers a claimed version for the retention, then refuses the connect by its age', () => {
        const clock = { nowMs: 1_000 };
        const view = createView('p1', clock);
        view.applyClaim(toClaim(8, ['p1']));

        clock.nowMs = 1_000 + SESSION_ROUTE_RETENTION_MS - 1;
        expect(connect(view, 5)).toEqual({ status: 'superseded' });
        clock.nowMs = 1_000 + SESSION_ROUTE_RETENTION_MS;
        expect(connect(view, 5)).toEqual({ status: 'too-late' });
    });

    it('answers an older claim again once the version is forgotten, which a repeated claim puts off', () => {
        const clock = { nowMs: 1_000 };
        const view = createView('p2', clock);
        view.applyClaim(toClaim(8, []));

        clock.nowMs += SESSION_ROUTE_RETENTION_MS - 1;
        view.applyClaim(toClaim(8, []));
        clock.nowMs += SESSION_ROUTE_RETENTION_MS - 1;
        expect(view.applyClaim(toClaim(7, ['p2']))).toBeUndefined();
        clock.nowMs += 1;
        expect(view.applyClaim(toClaim(7, ['p2']))).toEqual(toRelease('p2', 7));
    });

    it('remembers a closed generation while its claim is unanswered, and for the retention from its answer', () => {
        const clock = { nowMs: 1_000 };
        const view = createView('p2', clock);
        connect(view, 9, ['p3']);
        view.closeGeneration(SESSION, 'g9');

        clock.nowMs += 10 * SESSION_ROUTE_RETENTION_MS;
        expect(view.applyClaim(toClaim(8, ['p2']))).toBeUndefined();
        view.applyRelease(toRelease('p3', 9));
        clock.nowMs += SESSION_ROUTE_RETENTION_MS - 1;
        expect(view.applyClaim(toClaim(8, ['p2']))).toBeUndefined();
        clock.nowMs += 1;
        expect(view.applyClaim(toClaim(8, ['p2']))).toEqual(toRelease('p2', 8));
    });

    it('never forgets a held generation', () => {
        const clock = { nowMs: 1_000 };
        const view = createView('p1', clock);
        connect(view, 5);
        clock.nowMs += 10 * SESSION_ROUTE_RETENTION_MS;

        view.applyClaim({ ...toClaim(8, []), sessionId: 'session-2' });
        expect(view.resolveRoute(SESSION, 'g5')).toBe('here');
    });
});
