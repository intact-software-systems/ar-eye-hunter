import type { GroupPresenceSession, GroupPresenceSummary, GroupRef } from '@shared/api/group-types.ts';

import type { RuntimeStateReadBatchSelector } from '../../../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntryValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import {
    DEFAULT_PRESENCE_EXPIRY_RECONCILIATION_INTERVAL_MSECS,
    toSessionPurgeAfterEpochMs
} from '../../../presence/session-expiry.ts';
import type { JsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { groupStateGroupStorageKey } from '../aggregate/group-aggregate-storage-keys.ts';
import { SESSIONS_NAMESPACE } from '../group-state-runtime-namespaces.ts';
import { decodeGroupStatePresenceSessionStorageKey } from './group-presence-storage-keys.ts';

/**
 * The group's presence sessions whose lease ended before the instant, by the same purge time, and no earlier than one
 * sweep: a row stays for a day after its lease ends, and what no renewal noticed by then is the sweep's.
 */
export function toEndedPresenceSessionsSelector(
    ref: GroupRef,
    observedAtEpochMs: number
): RuntimeStateReadBatchSelector {
    return {
        selectorId: 'ended-sessions',
        kind: 'prefix-expiring-within',
        namespace: SESSIONS_NAMESPACE,
        keyPrefix: `${groupStateGroupStorageKey(ref)}:`,
        expiringAfterTimestamp: toSessionPurgeAfterEpochMs(
            observedAtEpochMs - DEFAULT_PRESENCE_EXPIRY_RECONCILIATION_INTERVAL_MSECS
        ),
        expiringByTimestamp: toSessionPurgeAfterEpochMs(observedAtEpochMs)
    };
}

type DecodePresenceSession = (
    sessionId: string,
    entry: RuntimeStateEntryValue<JsonWireValue>
) => RuntimeStateEntryValue<GroupPresenceSession>;

/**
 * The ended sessions the summary still lists. One that disconnected is left out: its disconnect queued the summary
 * work itself. Rows the summary does not list are not decoded, so one that cannot be read fails no member's renewal.
 */
export function toLapsedPresenceSessionIds(
    ended: readonly RuntimeStateEntryValue<JsonWireValue>[],
    summary: GroupPresenceSummary | undefined,
    decode: DecodePresenceSession
): readonly string[] {
    const listed = summary?.activeSessionIds ?? [];
    return ended
        .map((entry) => ({ sessionId: decodeGroupStatePresenceSessionStorageKey(entry.entry.key).sessionId, entry }))
        .filter(({ sessionId }) => listed.includes(sessionId))
        .filter(({ sessionId, entry }) => decode(sessionId, entry).value.disconnectedAtEpochMs === null)
        .map(({ sessionId }) => sessionId);
}
