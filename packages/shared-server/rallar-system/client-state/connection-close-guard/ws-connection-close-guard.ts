import type { ClientSessionRef } from '@shared/api/client-types.ts';
import {
    requireEpoch,
    requireExactKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type {
    RuntimeStateGuardedBatchInsert,
    RuntimeStateGuardedBatchUpdate
} from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import { decodeJsonWireValue, type JsonWireValue } from '../../protocol/json-wire-identity.ts';
import { withClientStateRepositoryInvariantError } from '../persistence/client-state-persistence-contracts.ts';
import { CLIENT_STATE_WS_CONNECTION_CLOSE_GUARDS_NAMESPACE } from '../persistence/client-state-runtime-namespaces.ts';
import { clientStateSessionStorageKey } from '../persistence/client-state-session-storage-key.ts';

/** One WebSocket connection of a client session, with the expiry its guard row takes. */
export interface WsConnectionOpened {
    readonly session: ClientSessionRef;
    readonly generationId: string;
    /** The inbox row number of the ticket the connection was opened with: greater is newer on every API process. */
    readonly generationVersion: number;
    readonly expireAtEpochMs: number;
}

export interface WsConnectionClosed extends WsConnectionOpened {
    readonly disconnectedAtEpochMs: number;
    readonly reason: string;
}

/**
 * The one row a client session's WebSocket connects and closes all write, so that two of them never commit past each
 * other. Once a close is recorded, every connection numbered at or below it is closed: one whose connect commits after
 * its own close included.
 */
export type WsConnectionCloseGuard =
    | Readonly<WsConnectionOpened & { version: 1; status: 'open'; }>
    | Readonly<WsConnectionClosed & { version: 1; status: 'closed'; }>;

/** The stored guard with the key and revision a conditional update of it names. */
export interface WsConnectionCloseGuardEntry {
    readonly key: string;
    readonly revision: number;
    readonly guard: WsConnectionCloseGuard;
}

export type WsConnectionCloseGuardRow = RuntimeStateGuardedBatchInsert | RuntimeStateGuardedBatchUpdate;

const OPEN_GUARD_FIELDS = [
    'version',
    'status',
    'session',
    'generationId',
    'generationVersion',
    'expireAtEpochMs'
];
const CLOSED_GUARD_FIELDS = [...OPEN_GUARD_FIELDS, 'disconnectedAtEpochMs', 'reason'];
const SESSION_FIELDS = ['applicationId', 'workspaceId', 'principalId', 'clientInstanceId', 'sessionId'];

/** Numbers alone decide: no clock and no id, which two API processes do not share. */
export function isWsConnectionClosed(
    generationVersion: number,
    current: WsConnectionCloseGuardEntry | null
): boolean {
    return current?.guard.status === 'closed' && generationVersion <= current.guard.generationVersion;
}

/** A connect always writes the row, so a close that commits between its read and its write makes it conflict. */
export function computeWsConnectionGuardOpened(
    opened: WsConnectionOpened,
    current: WsConnectionCloseGuardEntry | null
): WsConnectionCloseGuardRow {
    const incoming: WsConnectionCloseGuard = { version: 1, status: 'open', ...opened };
    if (current === null) {
        return toGuardInsert(incoming);
    }
    const kept = current.guard.status === 'closed' || current.guard.generationVersion > opened.generationVersion
        ? current.guard
        : incoming;
    return toGuardUpdate(current, withLaterExpiry(kept, current.guard, incoming));
}

/**
 * A close always records over an open guard. Over a closed one the greater number is kept, with the later expiry; a
 * second close of the connection it already names writes nothing, so the first close's instant and reason stand.
 */
export function computeWsConnectionGuardClosed(
    closed: WsConnectionClosed,
    current: WsConnectionCloseGuardEntry | null
): WsConnectionCloseGuardRow | null {
    const incoming: WsConnectionCloseGuard = { version: 1, status: 'closed', ...closed };
    if (current === null) {
        return toGuardInsert(incoming);
    }
    if (current.guard.status === 'open') {
        return toGuardUpdate(current, incoming);
    }
    if (closed.generationVersion > current.guard.generationVersion) {
        return toGuardUpdate(current, withLaterExpiry(incoming, current.guard, incoming));
    }
    const isAlreadyRecorded = closed.generationVersion === current.guard.generationVersion ||
        closed.expireAtEpochMs <= current.guard.expireAtEpochMs;
    return isAlreadyRecorded ? null : toGuardUpdate(current, withLaterExpiry(current.guard, current.guard, incoming));
}

/** A stored row whose key, value and expiry do not name one guard is corruption, never a miss. */
export function decodeWsConnectionCloseGuardEntry(entry: RuntimeStateEntry): WsConnectionCloseGuardEntry {
    return withClientStateRepositoryInvariantError(entry.key, () => {
        const guard = decodeWsConnectionCloseGuard(
            decodeJsonWireValue(JSON.parse(entry.value), 'WebSocket connection close guard')
        );
        if (
            clientStateSessionStorageKey(guard.session) !== entry.key ||
            guard.expireAtEpochMs !== entry.expireAtTimestamp
        ) {
            throw new TypeError('Stored WebSocket connection close guard differs from its canonical slot');
        }
        return { key: entry.key, revision: entry.revision, guard };
    });
}

function withLaterExpiry(
    kept: WsConnectionCloseGuard,
    stored: WsConnectionCloseGuard,
    incoming: WsConnectionCloseGuard
): WsConnectionCloseGuard {
    return { ...kept, expireAtEpochMs: Math.max(stored.expireAtEpochMs, incoming.expireAtEpochMs) };
}

function toGuardInsert(guard: WsConnectionCloseGuard): RuntimeStateGuardedBatchInsert {
    return { operation: 'insert', ...toGuardRow(guard) };
}

function toGuardUpdate(
    current: WsConnectionCloseGuardEntry,
    guard: WsConnectionCloseGuard
): RuntimeStateGuardedBatchUpdate {
    const row = toGuardRow(guard);
    if (row.key !== current.key) {
        throw new TypeError(`WebSocket connection close guard ${current.key} is another session's`);
    }
    return { operation: 'update', expectedRevision: current.revision, ...row };
}

function toGuardRow(guard: WsConnectionCloseGuard): Omit<RuntimeStateGuardedBatchInsert, 'operation'> {
    return {
        namespace: CLIENT_STATE_WS_CONNECTION_CLOSE_GUARDS_NAMESPACE,
        key: clientStateSessionStorageKey(guard.session),
        value: JSON.stringify(guard),
        expireAtTimestamp: guard.expireAtEpochMs
    };
}

function decodeWsConnectionCloseGuard(value: JsonWireValue): WsConnectionCloseGuard {
    const stored = requireRecord(value, 'WebSocket connection close guard');
    if (stored.version !== 1 || (stored.status !== 'open' && stored.status !== 'closed')) {
        throw new TypeError('WebSocket connection close guard version or status is unknown');
    }
    requireExactKeys(
        stored,
        stored.status === 'closed' ? CLOSED_GUARD_FIELDS : OPEN_GUARD_FIELDS,
        'WebSocket connection close guard'
    );
    requireString(stored.generationId, 'WebSocket connection close guard generation id');
    requirePositiveInteger(stored.generationVersion, 'WebSocket connection close guard generation version');
    requireEpoch(stored.expireAtEpochMs, 'WebSocket connection close guard expiry');
    const opened: WsConnectionOpened = {
        session: decodeSessionRef(stored.session),
        generationId: stored.generationId,
        generationVersion: stored.generationVersion,
        expireAtEpochMs: stored.expireAtEpochMs
    };
    if (stored.status === 'open') {
        return { version: 1, status: 'open', ...opened };
    }
    requireEpoch(stored.disconnectedAtEpochMs, 'WebSocket connection close guard disconnect');
    requireString(stored.reason, 'WebSocket connection close guard reason');
    return {
        version: 1,
        status: 'closed',
        ...opened,
        disconnectedAtEpochMs: stored.disconnectedAtEpochMs,
        reason: stored.reason
    };
}

function decodeSessionRef(value: unknown): ClientSessionRef {
    const session = requireRecord(value, 'WebSocket connection close guard session');
    requireExactKeys(session, SESSION_FIELDS, 'WebSocket connection close guard session');
    requireString(session.applicationId, 'WebSocket connection close guard application id');
    requireString(session.workspaceId, 'WebSocket connection close guard workspace id');
    requireString(session.principalId, 'WebSocket connection close guard principal id');
    requireString(session.clientInstanceId, 'WebSocket connection close guard client instance id');
    requireString(session.sessionId, 'WebSocket connection close guard session id');
    return {
        applicationId: session.applicationId,
        workspaceId: session.workspaceId,
        principalId: session.principalId,
        clientInstanceId: session.clientInstanceId,
        sessionId: session.sessionId
    };
}
