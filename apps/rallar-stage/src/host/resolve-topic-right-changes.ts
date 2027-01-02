import type {
    GroupPublicationGrant,
    GroupPublicationTopicPermissions
} from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';

import type { Scene } from '../show/scene.ts';
import { SHOW_TOPIC_ID } from '../show/show-topic.ts';

interface TopicRightChange {
    readonly kind: 'grant' | 'revoke';
    readonly principalId: string;
    readonly rights: GroupPublicationTopicPermissions;
}

interface TopicRightsRoom {
    readonly group: Pick<GroupSnapshot['group'], 'ownerPrincipalId'>;
    readonly members: readonly Pick<GroupMember, 'principalId' | 'status'>[];
    readonly publicationGrants: readonly Pick<GroupPublicationGrant, 'principalId' | 'topics'>[];
}

/**
 * What the room still has to change so that everybody follows the show, and only the host and the guest on stage send
 * on it. Nobody loses the right to follow.
 */
export function resolveTopicRightChanges(room: TopicRightsRoom, scene: Scene): readonly TopicRightChange[] {
    const senders = [room.group.ownerPrincipalId, scene.kind === 'guest' && scene.principalId];
    return room.members
        .filter(({ status }) => status === 'active')
        .flatMap(({ principalId }) => {
            const given = room.publicationGrants.find((grant) => grant.principalId === principalId)
                ?.topics[SHOW_TOPIC_ID];
            const maySend = senders.includes(principalId);
            const missing = { publish: maySend && !given?.publish, subscribe: !given?.subscribe };
            const isMissing = missing.publish || missing.subscribe;
            const isExcess = !maySend && given?.publish === true;
            return [
                ...(isMissing ? [{ kind: 'grant', principalId, rights: missing } as const] : []),
                ...(isExcess
                    ? [{ kind: 'revoke', principalId, rights: { publish: true, subscribe: false } } as const]
                    : [])
            ];
        });
}
