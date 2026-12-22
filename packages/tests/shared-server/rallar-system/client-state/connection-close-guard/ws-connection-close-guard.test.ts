import {
    computeWsConnectionGuardClosed,
    computeWsConnectionGuardOpened,
    decodeWsConnectionCloseGuardEntry,
    isWsConnectionClosed,
    type WsConnectionClosed,
    type WsConnectionCloseGuard,
    type WsConnectionCloseGuardEntry,
    type WsConnectionCloseGuardRow,
    type WsConnectionOpened
} from '@shared-server/rallar-system/client-state/connection-close-guard/ws-connection-close-guard.ts';
import { ClientStateRepositoryInvariantCorruptionError } from '@shared-server/rallar-system/client-state/persistence/client-state-persistence-contracts.ts';
import type { RuntimeStateEntry } from '@shared-server/runtime-state/runtime-state-repository.ts';
import { describe, expect, it } from 'vitest';

const SESSION = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    principalId: 'principal-1',
    clientInstanceId: 'instance-1',
    sessionId: 'session-1'
};
const NAMESPACE = 'client-state:ws-connection-close-guards';
const KEY = 'app=app-1:ws=workspace-1:principal=principal-1:instance=instance-1:session=session-1';

const OLDER_VERSION = 11;
const NEWER_VERSION = 12;

// The browser connects to process A, its socket ends, and it reconnects later to process B. Every instant comes from
// the clock of the process that saw it, so an instant or an id of B can sort before A's: only the numbers order them.
describe.each([
    {
        case: 'process B\'s clock behind A\'s',
        older: closed({ generationId: 'aaaa-on-a', generationVersion: OLDER_VERSION, disconnectedAtEpochMs: 10_400 }),
        newer: opened({ generationId: 'bbbb-on-b', generationVersion: NEWER_VERSION, expireAtEpochMs: 9_800 })
    },
    {
        case: 'equal instants, the newer id sorting first',
        older: closed({ generationId: 'f000-on-a', generationVersion: OLDER_VERSION, disconnectedAtEpochMs: 10_000 }),
        newer: opened({ generationId: '0000-on-b', generationVersion: NEWER_VERSION, expireAtEpochMs: 20_000 })
    }
])('the connections of one session across processes: $case', ({ older, newer }) => {
    it('admits the newer connection after the older one closed', () => {
        const stored = storedBy(computeWsConnectionGuardClosed(older, null));

        expect(isWsConnectionClosed(newer.generationVersion, stored)).toBe(false);
        expect(isWsConnectionClosed(older.generationVersion, stored)).toBe(true);
    });

    it('keeps the newer connection\'s open guard whichever of the two connects commits first', () => {
        const newerSecond = computeWsConnectionGuardOpened(newer, openEntry(older));
        const newerFirst = computeWsConnectionGuardOpened(older, openEntry(newer));

        expect(guardOf(newerSecond)).toMatchObject({ status: 'open', generationId: newer.generationId });
        expect(guardOf(newerFirst)).toMatchObject({ status: 'open', generationId: newer.generationId });
    });

    it('does not refuse the newer connection after the older one\'s late close', () => {
        const stored = storedBy(computeWsConnectionGuardClosed(older, openEntry(newer)));

        expect(stored.guard.status).toBe('closed');
        expect(isWsConnectionClosed(newer.generationVersion, stored)).toBe(false);
    });

    it('keeps the newer connection closed after the older one\'s late close', () => {
        const newerClose = { ...newer, disconnectedAtEpochMs: 9_900, reason: 'socket-closed' };
        const newerClosed = storedBy(computeWsConnectionGuardClosed(newerClose, null));

        const row = computeWsConnectionGuardClosed({ ...older, expireAtEpochMs: 30_000 }, newerClosed);

        expect(guardOf(row)).toEqual({ version: 1, status: 'closed', ...newerClose, expireAtEpochMs: 30_000 });
        expect(isWsConnectionClosed(newer.generationVersion, storedBy(row))).toBe(true);
    });
});

describe('the WebSocket connection close guard', () => {
    it('keeps a connection closed whose connect arrives after its own close', () => {
        const close = closed({ generationVersion: OLDER_VERSION });

        const stored = storedBy(computeWsConnectionGuardClosed(close, null));

        expect(stored.guard).toEqual({ version: 1, status: 'closed', ...close });
        expect(isWsConnectionClosed(OLDER_VERSION, stored)).toBe(true);
    });

    it('closes nothing for a session without a guard or with an open one', () => {
        expect(isWsConnectionClosed(OLDER_VERSION, null)).toBe(false);
        expect(isWsConnectionClosed(OLDER_VERSION, openEntry(opened({ generationVersion: NEWER_VERSION })))).toBe(false);
    });

    it('stays closed when a newer connection opens, for as long as either needs it', () => {
        const close = closed({ generationVersion: OLDER_VERSION });

        const row = computeWsConnectionGuardOpened(
            opened({ generationVersion: NEWER_VERSION, expireAtEpochMs: 40_000 }),
            storedBy(computeWsConnectionGuardClosed(close, null))
        );

        expect(row).toMatchObject({ operation: 'update', expectedRevision: 4, expireAtTimestamp: 40_000 });
        expect(guardOf(row)).toEqual({ version: 1, status: 'closed', ...close, expireAtEpochMs: 40_000 });
    });

    // The maintainer's ruling "Already closed = no-op": the first close's instant, reason and expiry stand.
    it.each([
        { second: 'later', disconnectedAtEpochMs: 11_000, expireAtEpochMs: 30_000 },
        { second: 'earlier', disconnectedAtEpochMs: 9_000, expireAtEpochMs: 15_000 }
    ])('writes nothing for a $second close of the connection it names', ({ disconnectedAtEpochMs, expireAtEpochMs }) => {
        const stored = storedBy(computeWsConnectionGuardClosed(closed({ generationVersion: OLDER_VERSION }), null));

        expect(computeWsConnectionGuardClosed(
            closed({ generationVersion: OLDER_VERSION, disconnectedAtEpochMs, expireAtEpochMs, reason: 'server-lost' }),
            stored
        )).toBeNull();
    });

    it('writes nothing for an older connection\'s close that would not lengthen a newer one\'s', () => {
        const stored = storedBy(computeWsConnectionGuardClosed(closed({ generationVersion: NEWER_VERSION }), null));

        expect(computeWsConnectionGuardClosed(closed({ generationVersion: OLDER_VERSION }), stored)).toBeNull();
    });
});

describe('a stored WebSocket connection close guard', () => {
    it.each([
        { status: 'open', row: computeWsConnectionGuardOpened(opened({}), null) },
        { status: 'closed', row: computeWsConnectionGuardClosed(closed({}), null) }
    ])('reads back as it was written $status', ({ row }) => {
        expect(row).toMatchObject({ operation: 'insert', namespace: NAMESPACE, key: KEY });
        expect(storedBy(row).guard).toEqual(guardOf(row));
    });

    it.each([
        { row: 'another version', change: { version: 3 } },
        { row: 'an unknown status', change: { status: 'closing' } },
        { row: 'no generation version', change: { generationVersion: undefined } },
        { row: 'a generation version that is no row number', change: { generationVersion: 0 } },
        { row: 'a field it does not know', change: { generationStartedAtEpochMs: 1_000 } },
        { row: 'another session', change: { session: { ...SESSION, sessionId: 'session-2' } } },
        { row: 'another expiry than its row\'s', change: { expireAtEpochMs: 20_001 } }
    ])('is corruption with $row', ({ change }) => {
        const row = computeWsConnectionGuardClosed(closed({}), null)!;
        const value = JSON.stringify({ ...JSON.parse(row.value), ...change });

        expect(() => decodeWsConnectionCloseGuardEntry(toEntry({ ...row, value })))
            .toThrow(ClientStateRepositoryInvariantCorruptionError);
    });
});

function opened(change: Partial<WsConnectionOpened>): WsConnectionOpened {
    return {
        session: SESSION,
        generationId: 'generation-1',
        generationVersion: OLDER_VERSION,
        expireAtEpochMs: 20_000,
        ...change
    };
}

function closed(change: Partial<WsConnectionClosed>): WsConnectionClosed {
    return { ...opened({}), disconnectedAtEpochMs: 10_000, reason: 'socket-closed', ...change };
}

function openEntry({ session, generationId, generationVersion, expireAtEpochMs }: WsConnectionOpened): WsConnectionCloseGuardEntry {
    return storedBy(computeWsConnectionGuardOpened({ session, generationId, generationVersion, expireAtEpochMs }, null));
}

function guardOf(row: WsConnectionCloseGuardRow | null): WsConnectionCloseGuard {
    return JSON.parse(row!.value);
}

/** The row as the next read finds it. */
function storedBy(row: WsConnectionCloseGuardRow | null): WsConnectionCloseGuardEntry {
    return decodeWsConnectionCloseGuardEntry(toEntry(row!));
}

function toEntry(row: WsConnectionCloseGuardRow): RuntimeStateEntry {
    return {
        key: row.key,
        value: row.value,
        expireAtTimestamp: row.expireAtTimestamp,
        updatedTimestamp: '2026-08-05T12:00:00.000Z',
        revision: 4
    };
}
