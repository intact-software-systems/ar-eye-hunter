import type { Group, GroupMember } from '@shared/api/group-types.ts';
import type { RuntimeStateReadBatchSelector } from '../../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import { clientStatePrincipalStorageKey } from '../../client-state/persistence/client-state-principal-storage-key.ts';
import {
    CLIENT_STATE_INSTANCES_NAMESPACE,
    CLIENT_STATE_PRINCIPALS_NAMESPACE
} from '../../client-state/persistence/client-state-runtime-namespaces.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey } from '../../friends/friends-profile.ts';
import type { GroupRetirementEntry } from '../persistence/read-group-retirement-entries.ts';

/** The player, the devices and the friends profile of each guest who can play in this room only. */
export async function readGroupGuestEntries(
    runtime: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>,
    group: Group,
    members: readonly GroupMember[]
): Promise<readonly GroupRetirementEntry[]> {
    const selectors = members
        .filter((member) => isGuestOfThisGroupOnly(group, member))
        .flatMap((member) => toGuestSelectors(member));
    if (selectors.length === 0) {
        return [];
    }
    const namespaces = new Map(selectors.map(({ selectorId, namespace }) => [selectorId, namespace]));
    const selections = await runtime.readRuntimeStateBatch(selectors);
    return selections.flatMap(({ selectorId, entries }) => {
        const namespace = namespaces.get(selectorId);
        if (namespace === undefined) {
            throw new TypeError('Guest rows differ from their requested selectors');
        }
        return entries.map((entry) => ({ namespace, entry }));
    });
}

/** A guest's id is derived from the room that admitted it. An event or a booking takes a guest to other rooms too. */
function isGuestOfThisGroupOnly(group: Group, { guestLease }: GroupMember): boolean {
    return guestLease !== undefined && group.eventRoom === undefined &&
        guestLease.courtSessionId === undefined && guestLease.bookingSessionId === undefined;
}

function toGuestSelectors(member: GroupMember): readonly RuntimeStateReadBatchSelector[] {
    const { applicationId, workspaceId, principalId } = member;
    const principalKey = clientStatePrincipalStorageKey({ applicationId, workspaceId, principalId });
    return [
        {
            selectorId: `player:${principalId}`,
            kind: 'key',
            namespace: CLIENT_STATE_PRINCIPALS_NAMESPACE,
            key: principalKey
        },
        {
            selectorId: `devices:${principalId}`,
            kind: 'prefix',
            namespace: CLIENT_STATE_INSTANCES_NAMESPACE,
            keyPrefix: `${principalKey}:`
        },
        {
            selectorId: `friends:${principalId}`,
            kind: 'key',
            namespace: FRIENDS_PROFILE_NAMESPACE,
            key: friendsProfileKey(principalId)
        }
    ];
}
