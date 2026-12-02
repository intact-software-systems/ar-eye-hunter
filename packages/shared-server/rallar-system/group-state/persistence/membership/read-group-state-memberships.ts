import type { GroupRef } from '@shared/api/group-types.ts';

import type {
    RuntimeStateReadBatchSelection,
    RuntimeStateReadBatchSelector,
    RuntimeStateReadBatchVersion,
    RuntimeStateReadBatchVersionReader
} from '../../../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateRepositoryLike } from '../../../../runtime-state/runtime-state-repository.ts';
import { canonicalStoredGroup } from '../aggregate/group-aggregate-repository.ts';
import { toGroupStateReadBatchLiveSelections } from '../group-state-persistence-contracts.ts';
import { GROUPS_NAMESPACE, MEMBERS_NAMESPACE } from '../group-state-runtime-namespaces.ts';
import { toGroupStateAuthoritySelectors } from '../read-group-state-authority.ts';
import { canonicalStoredMember } from './group-membership-repository.ts';
import type { GroupStateMembership } from './group-state-membership.ts';

/** A membership, or undefined for a group without a live row, and the version of exactly the rows the read selected. */
export interface VersionedGroupStateMembership {
    readonly membership: GroupStateMembership | undefined;
    /** Null when the read selected no row. */
    readonly version: RuntimeStateReadBatchVersion | null;
}

/**
 * The group row and its member rows: the authority selectors a membership needs. Presence sessions, the presence
 * summary and publication grants are left out, so a presence write that leaves the group row moves no membership.
 */
export function toGroupStateMembershipSelectors(ref: GroupRef): readonly RuntimeStateReadBatchSelector[] {
    return toGroupStateAuthoritySelectors(ref).filter((selector) =>
        selector.namespace === GROUPS_NAMESPACE || selector.namespace === MEMBERS_NAMESPACE
    );
}

/** The memberships in ref order, live at the instant, from one statement for all the groups. */
export async function readGroupStateMemberships(
    repository: Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>,
    refs: readonly GroupRef[],
    observedAtEpochMs: number
): Promise<readonly (GroupStateMembership | undefined)[]> {
    if (refs.length === 0) {
        return [];
    }
    const selectorGroups = refs.map((ref, index) =>
        toGroupStateMembershipSelectors(ref).map((selector) => ({
            ...selector,
            selectorId: `${index}:${selector.selectorId}`
        }))
    );
    const selections = await repository.readRuntimeStateBatch(selectorGroups.flat());
    return refs.map((ref, index) => {
        const selectorCount = selectorGroups[index]!.length;
        return toGroupStateMembership({
            ref,
            selectors: selectorGroups[index]!,
            selections: selections.slice(index * selectorCount, (index + 1) * selectorCount),
            observedAtEpochMs
        });
    });
}

/** The membership as of the instant with the version of exactly the rows it was read from, in one statement. */
export async function readVersionedGroupStateMembership(
    reader: Pick<RuntimeStateReadBatchVersionReader, 'readRuntimeStateBatchWithVersion'>,
    ref: GroupRef,
    observedAtEpochMs: number
): Promise<VersionedGroupStateMembership> {
    const selectors = toGroupStateMembershipSelectors(ref);
    const batch = await reader.readRuntimeStateBatchWithVersion(selectors);
    return {
        membership: toGroupStateMembership({ ref, selectors, selections: batch.selections, observedAtEpochMs }),
        version: batch.version ?? null
    };
}

/** The version of exactly the rows each membership read selects, without their values and in one read. */
export async function readGroupStateMembershipVersions(
    reader: Pick<RuntimeStateReadBatchVersionReader, 'readRuntimeStateBatchVersions'>,
    refs: readonly GroupRef[]
): Promise<readonly (RuntimeStateReadBatchVersion['version'] | undefined)[]> {
    return await reader.readRuntimeStateBatchVersions(refs.map(toGroupStateMembershipSelectors));
}

interface GroupStateMembershipSelections {
    readonly ref: GroupRef;
    readonly selectors: readonly RuntimeStateReadBatchSelector[];
    readonly selections: readonly RuntimeStateReadBatchSelection[];
    readonly observedAtEpochMs: number;
}

function toGroupStateMembership(input: GroupStateMembershipSelections): GroupStateMembership | undefined {
    const [group, members] = toGroupStateReadBatchLiveSelections(
        input.selectors,
        input.selections,
        input.observedAtEpochMs
    );
    const storedGroup = group!.entries[0];
    const stored = storedGroup === undefined ? undefined : canonicalStoredGroup(storedGroup, input.ref);
    return stored === undefined
        ? undefined
        : {
            group: stored.value,
            members: members!.entries.map((entry) => canonicalStoredMember(entry, input.ref).value)
        };
}
