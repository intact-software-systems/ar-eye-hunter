import type { GroupRef } from '@shared/api/group-types.ts';
import {
    canonicalStoredGroupSessionIntent,
    GROUP_SESSION_INTENTS_NAMESPACE
} from '../schedule/group-session-intent-storage.ts';
import { groupStateScopeStorageKey } from './aggregate/group-aggregate-storage-keys.ts';

import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import { decodeJsonWireValue, type JsonWireValue } from '../../protocol/json-wire-identity.ts';
import {
    canonicalStoredRoomMove,
    canonicalStoredRoomMoveList,
    canonicalStoredRoomShares,
    ROOM_MOVE_LISTS_NAMESPACE,
    ROOM_MOVES_NAMESPACE,
    ROOM_SHARES_NAMESPACE
} from '../../room-move-lists/room-move-list-storage.ts';
import {
    canonicalStoredRoomViewing,
    ROOM_VIEWINGS_NAMESPACE,
    toViewedRoomStorageKey,
    VIEWED_ROOMS_NAMESPACE
} from '../../room-viewing/room-viewing-storage.ts';
import {
    RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE,
    RTC_TOPOLOGY_SNAPSHOTS_NAMESPACE
} from '../../topology/persistence/rtc-topology-snapshot-repository.ts';
import { RTC_TOPOLOGY_RESHAPE_GATES_NAMESPACE } from '../../topology/persistence/stored-topology-reshape-gate.ts';
import { RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE } from '../../topology/replay/work/rtc-topology-input-fingerprint.ts';
import {
    canonicalStoredGroupSessionReservations,
    GROUP_SESSION_RESERVATIONS_NAMESPACE
} from '../schedule/reservations/group-session-reservation-storage.ts';
import { groupStateGroupStorageKey } from './aggregate/group-aggregate-storage-keys.ts';
import { decodeStoredGroupLifecyclePolicy } from './decode-stored-group-lifecycle-policy.ts';
import { canonicalStoredGroupCheckpoint, GROUP_CHECKPOINTS_NAMESPACE } from './group-checkpoint-storage.ts';
import {
    decodeGroupConnectTriggerLatchRow,
    GROUP_CONNECT_TRIGGER_LATCHES_NAMESPACE
} from './group-connect-trigger-latch-repository.ts';
import { GROUP_LIFECYCLE_POLICIES_NAMESPACE } from './group-lifecycle-policy-repository.ts';
import { GroupStateRepositoryInvariantCorruptionError } from './group-state-persistence-contracts.ts';
import {
    MEMBERS_NAMESPACE,
    PRESENCE_ADMISSIONS_NAMESPACE,
    PRESENCE_SUMMARIES_NAMESPACE,
    PUBLICATION_GRANTS_NAMESPACE,
    SESSIONS_NAMESPACE,
    SUBSCRIPTIONS_NAMESPACE
} from './group-state-runtime-namespaces.ts';
import { canonicalStoredMember } from './membership/group-membership-repository.ts';
import {
    canonicalStoredAdmission,
    canonicalStoredSession,
    canonicalStoredSummary
} from './presence/group-presence-repository.ts';
import { canonicalStoredPublicationGrant } from './publication/group-publication-grant-codec.ts';
import { canonicalStoredTopicSubscription } from './subscription/group-topic-subscription-codec.ts';

/** The last connection layout of a room and what the planner remembers about it, under the room's own key. */
const LAYOUT_NAMESPACES: readonly string[] = [
    RTC_TOPOLOGY_SNAPSHOTS_NAMESPACE,
    RTC_TOPOLOGY_ACCEPTED_SNAPSHOTS_NAMESPACE,
    RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE,
    RTC_TOPOLOGY_RESHAPE_GATES_NAMESPACE
];

export interface GroupRetirementEntry {
    readonly namespace: string;
    readonly entry: RuntimeStateEntry;
}

/** Raw rows include physically expired children: retirement removes every owned row, not just live projections. */
export async function readGroupRetirementEntries(
    repository: RuntimeStateRepositoryLike,
    ref: GroupRef
): Promise<readonly GroupRetirementEntry[]> {
    const key = groupStateGroupStorageKey(ref);
    const selections = await repository.readRuntimeStateBatch([
        {
            selectorId: GROUP_SESSION_INTENTS_NAMESPACE,
            kind: 'prefix-suffix',
            namespace: GROUP_SESSION_INTENTS_NAMESPACE,
            keyPrefix: groupStateScopeStorageKey(ref) + ':principal=',
            keySuffix: ':group=' + encodeURIComponent(ref.groupId)
        },
        ...[
            MEMBERS_NAMESPACE,
            PRESENCE_ADMISSIONS_NAMESPACE,
            SESSIONS_NAMESPACE,
            PUBLICATION_GRANTS_NAMESPACE,
            SUBSCRIPTIONS_NAMESPACE,
            GROUP_CONNECT_TRIGGER_LATCHES_NAMESPACE,
            ROOM_MOVES_NAMESPACE,
            ROOM_SHARES_NAMESPACE
        ].map((namespace) => ({
            selectorId: namespace,
            kind: 'prefix' as const,
            namespace,
            keyPrefix: `${key}:`
        })),
        ...[
            PRESENCE_SUMMARIES_NAMESPACE,
            GROUP_LIFECYCLE_POLICIES_NAMESPACE,
            GROUP_SESSION_RESERVATIONS_NAMESPACE,
            GROUP_CHECKPOINTS_NAMESPACE,
            ROOM_MOVE_LISTS_NAMESPACE,
            ROOM_VIEWINGS_NAMESPACE,
            ...LAYOUT_NAMESPACES
        ].map(
            (namespace) => ({
                selectorId: namespace,
                kind: 'key' as const,
                namespace,
                key
            })
        )
    ]);
    const owned = selections.flatMap((selection) =>
        selection.entries.map((entry) => {
            // A layout is derived and nothing reads it after its room, so one that no longer decodes goes as well.
            if (!LAYOUT_NAMESPACES.includes(selection.selectorId)) {
                validateRetirementEntry(selection.selectorId, entry, ref);
            }
            return { namespace: selection.selectorId, entry };
        })
    );
    return [...owned, ...await readViewingIdEntries(repository, ref, owned)];
}

/** The viewing id is not the room's key, so only the room's own record names that row. */
async function readViewingIdEntries(
    repository: RuntimeStateRepositoryLike,
    ref: GroupRef,
    owned: readonly GroupRetirementEntry[]
): Promise<readonly GroupRetirementEntry[]> {
    const keys = owned.filter(({ namespace }) => namespace === ROOM_VIEWINGS_NAMESPACE).flatMap(({ entry }) => {
        const value = decodeJsonWireValue(JSON.parse(entry.value), 'Retirement child');
        const { viewing } = canonicalStoredRoomViewing({ entry, value }, ref).value;
        return viewing === null ? [] : [toViewedRoomStorageKey(viewing.viewingId)];
    });
    if (keys.length === 0) {
        return [];
    }
    const selections = await repository.readRuntimeStateBatch(keys.map((key) => ({
        selectorId: key,
        kind: 'key' as const,
        namespace: VIEWED_ROOMS_NAMESPACE,
        key
    })));
    return selections.flatMap(({ entries }) => entries.map((entry) => ({ namespace: VIEWED_ROOMS_NAMESPACE, entry })));
}

function validateRetirementEntry(namespace: string, entry: RuntimeStateEntry, ref: GroupRef): void {
    try {
        const stored = { entry, value: decodeJsonWireValue(JSON.parse(entry.value), 'Retirement child') };
        switch (namespace) {
            case MEMBERS_NAMESPACE:
                canonicalStoredMember(stored, ref);
                return;
            case PRESENCE_ADMISSIONS_NAMESPACE:
                canonicalStoredAdmission(stored, ref);
                return;
            case SESSIONS_NAMESPACE:
                canonicalStoredSession(stored, ref);
                return;
            case PRESENCE_SUMMARIES_NAMESPACE:
                canonicalStoredSummary(stored, ref);
                return;
            case PUBLICATION_GRANTS_NAMESPACE:
                canonicalStoredPublicationGrant(stored, ref);
                return;
            case GROUP_SESSION_INTENTS_NAMESPACE:
                canonicalStoredGroupSessionIntent(stored, ref);
                return;
            case GROUP_SESSION_RESERVATIONS_NAMESPACE:
                canonicalStoredGroupSessionReservations(stored, ref);
                return;
            case GROUP_CHECKPOINTS_NAMESPACE:
                canonicalStoredGroupCheckpoint(stored, ref);
                return;
            case ROOM_MOVE_LISTS_NAMESPACE:
                canonicalStoredRoomMoveList(stored, ref);
                return;
            case ROOM_MOVES_NAMESPACE:
                canonicalStoredRoomMove(stored, ref);
                return;
            case ROOM_SHARES_NAMESPACE:
                canonicalStoredRoomShares(stored, ref);
                return;
            case ROOM_VIEWINGS_NAMESPACE:
                canonicalStoredRoomViewing(stored, ref);
                return;
            case SUBSCRIPTIONS_NAMESPACE:
                canonicalStoredTopicSubscription(stored, ref);
                return;
            case GROUP_LIFECYCLE_POLICIES_NAMESPACE:
                validateLifecyclePolicy(stored, ref);
                return;
            case GROUP_CONNECT_TRIGGER_LATCHES_NAMESPACE:
                validateConnectTriggerLatch(entry, ref);
                return;
            default:
                throw new TypeError('Unknown room-owned namespace');
        }
    }
    catch (error) {
        throw new GroupStateRepositoryInvariantCorruptionError(
            entry.key,
            error instanceof Error ? error.message : 'Invalid retirement child'
        );
    }
}

function validateLifecyclePolicy({ entry, value }: RuntimeStateEntryValue<JsonWireValue>, ref: GroupRef): void {
    if (entry.key !== groupStateGroupStorageKey(ref)) {
        throw new TypeError('Lifecycle policy key differs from room');
    }
    decodeStoredGroupLifecyclePolicy(value, ref);
}

function validateConnectTriggerLatch(entry: RuntimeStateEntry, ref: GroupRef): void {
    const prefix = `${groupStateGroupStorageKey(ref)}:epoch=`;
    if (!entry.key.startsWith(prefix)) {
        throw new TypeError('Latch key differs from room');
    }
    const [epoch, generation] = entry.key.slice(prefix.length).split(':generation=');
    decodeGroupConnectTriggerLatchRow(entry, {
        groupRef: ref,
        formationEpoch: Number(epoch),
        triggerGeneration: decodeURIComponent(generation)
    });
}
