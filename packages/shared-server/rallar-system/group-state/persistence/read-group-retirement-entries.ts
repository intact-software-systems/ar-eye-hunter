import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import {
    canonicalStoredGroupSessionIntent,
    GROUP_SESSION_INTENTS_NAMESPACE
} from '../schedule/group-session-intent-storage.ts';
import { groupStateScopeStorageKey } from './aggregate/group-aggregate-storage-keys.ts';

import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import { decodeJsonWireValue, type JsonWireValue } from '../../protocol/json-wire-identity.ts';
import {
    canonicalStoredRoomMoveList,
    ROOM_MOVE_LISTS_NAMESPACE,
    ROOM_MOVES_NAMESPACE,
    ROOM_SHARES_NAMESPACE
} from '../../room-move-lists/room-move-list-storage.ts';
import {
    canonicalStoredRoomTurnAlerts,
    ROOM_TURN_ALERTS_NAMESPACE
} from '../../room-move-lists/turn-alerts/room-turn-alert-storage.ts';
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

/** Throws when the stored row is not one of the room. */
type RetirementRowCheck = (stored: RuntimeStateEntryValue<JsonWireValue>, ref: GroupRef) => void;

const RETIREMENT_ROW_CHECKS = new Map<string, RetirementRowCheck>([
    [MEMBERS_NAMESPACE, canonicalStoredMember],
    [PRESENCE_ADMISSIONS_NAMESPACE, canonicalStoredAdmission],
    [SESSIONS_NAMESPACE, canonicalStoredSession],
    [PRESENCE_SUMMARIES_NAMESPACE, canonicalStoredSummary],
    [PUBLICATION_GRANTS_NAMESPACE, canonicalStoredPublicationGrant],
    [GROUP_SESSION_INTENTS_NAMESPACE, canonicalStoredGroupSessionIntent],
    [GROUP_SESSION_RESERVATIONS_NAMESPACE, canonicalStoredGroupSessionReservations],
    [GROUP_CHECKPOINTS_NAMESPACE, canonicalStoredGroupCheckpoint],
    [ROOM_MOVE_LISTS_NAMESPACE, canonicalStoredRoomMoveList],
    [ROOM_MOVES_NAMESPACE, validateOwnGroupRow],
    [ROOM_SHARES_NAMESPACE, validateOwnGroupRow],
    [ROOM_TURN_ALERTS_NAMESPACE, canonicalStoredRoomTurnAlerts],
    [SUBSCRIPTIONS_NAMESPACE, canonicalStoredTopicSubscription],
    [GROUP_LIFECYCLE_POLICIES_NAMESPACE, validateLifecyclePolicy],
    [GROUP_CONNECT_TRIGGER_LATCHES_NAMESPACE, validateConnectTriggerLatch]
]);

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
            ROOM_SHARES_NAMESPACE,
            ROOM_TURN_ALERTS_NAMESPACE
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
    return selections.flatMap((selection) =>
        selection.entries.map((entry) => {
            // A layout is derived and nothing reads it after its room, so one that no longer decodes goes as well.
            if (!LAYOUT_NAMESPACES.includes(selection.selectorId)) {
                validateRetirementEntry(selection.selectorId, entry, ref);
            }
            return { namespace: selection.selectorId, entry };
        })
    );
}

function validateRetirementEntry(namespace: string, entry: RuntimeStateEntry, ref: GroupRef): void {
    try {
        const validate = RETIREMENT_ROW_CHECKS.get(namespace);
        if (validate === undefined) {
            throw new TypeError('Unknown room-owned namespace');
        }
        validate({ entry, value: decodeJsonWireValue(JSON.parse(entry.value), 'Retirement child') }, ref);
    }
    catch (error) {
        throw new GroupStateRepositoryInvariantCorruptionError(
            entry.key,
            error instanceof Error ? error.message : 'Invalid retirement child'
        );
    }
}

/** Nothing reads a move or a share after its room, so one of an earlier version goes as well. It must name this room. */
function validateOwnGroupRow({ value }: RuntimeStateEntryValue<JsonWireValue>, ref: GroupRef): void {
    const { roomRef } = requireRecord(value, 'Row of a room');
    if (!isSameGroupRef(decodeExactGroupRef(roomRef, 'Row of a room'), ref)) {
        throw new TypeError('Row belongs to another room');
    }
}

function validateLifecyclePolicy({ entry, value }: RuntimeStateEntryValue<JsonWireValue>, ref: GroupRef): void {
    if (entry.key !== groupStateGroupStorageKey(ref)) {
        throw new TypeError('Lifecycle policy key differs from room');
    }
    decodeStoredGroupLifecyclePolicy(value, ref);
}

function validateConnectTriggerLatch({ entry }: RuntimeStateEntryValue<JsonWireValue>, ref: GroupRef): void {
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
