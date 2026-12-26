import type { PartyRef } from '@shared/api/parties/party.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { fenceRuntimeStateEntry } from '../../../runtime-state/guarded-batch/fence-runtime-state-entry.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { areMutualFriends, FRIENDS_PROFILE_NAMESPACE } from '../../friends/friends-profile.ts';
import type { FriendsRepository } from '../../friends/friends-repository.ts';
import { PARTY_RECORDS_NAMESPACE } from '../../parties/persistence/party-account.ts';
import type { PartyRepository } from '../../parties/persistence/party-repository.ts';

export interface AccountParty {
    readonly leader: string;
    readonly revision: string;
    readonly members: readonly string[];
    readonly fences: readonly RuntimeStateGuardedBatchEffect[];
}

export namespace AccountParty {
    export interface Dependencies {
        readonly parties: Pick<PartyRepository, 'read' | 'readCurrent'>;
        readonly profiles: Pick<FriendsRepository, 'readProfiles'>;
    }
}

export async function readAccountParty(
    { parties }: AccountParty.Dependencies,
    ref: PartyRef
): Promise<AccountParty | null> {
    const { record, entry } = await parties.read(ref);
    if (!entry || record?.status !== 'active' || !record.leaderPrincipalId) {
        return null;
    }
    return {
        leader: record.leaderPrincipalId,
        revision: String(record.rosterRevision),
        members: record.members.map((member) => member.principalId),
        fences: [fenceRuntimeStateEntry(PARTY_RECORDS_NAMESPACE, entry)]
    };
}

export async function readFriendParty(
    { parties }: AccountParty.Dependencies,
    scope: StateScope,
    principalId: string
): Promise<PartyRef | null> {
    const { party } = await parties.readCurrent(scope, principalId);
    return party?.leaderPrincipalId === principalId ? party.ref : null;
}

export async function readFriendConsent(
    { profiles }: AccountParty.Dependencies,
    senderId: string,
    recipientId: string
): Promise<readonly RuntimeStateGuardedBatchEffect[] | null> {
    const [sender, recipient] = await profiles.readProfiles([senderId, recipientId]);
    if (!sender?.entry || !recipient?.entry || !areMutualFriends(sender.profile, recipient.profile)) {
        return null;
    }
    return [
        fenceRuntimeStateEntry(FRIENDS_PROFILE_NAMESPACE, sender.entry),
        fenceRuntimeStateEntry(FRIENDS_PROFILE_NAMESPACE, recipient.entry)
    ];
}
