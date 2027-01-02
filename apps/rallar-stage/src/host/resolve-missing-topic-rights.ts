import type {
    GroupPublicationGrant,
    GroupPublicationTopicPermissions
} from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';

import { SHOW_TOPIC_ID } from '../show/show-topic.ts';

interface MissingTopicRights {
    readonly principalId: string;
    readonly rights: GroupPublicationTopicPermissions;
}

interface TopicRightsRoom {
    readonly group: Pick<GroupSnapshot['group'], 'ownerPrincipalId'>;
    readonly members: readonly Pick<GroupMember, 'principalId' | 'status'>[];
    readonly publicationGrants: readonly Pick<GroupPublicationGrant, 'principalId' | 'topics'>[];
}

/** The host publishes the show and everybody else follows it; nobody has both rights. */
export function resolveMissingTopicRights(room: TopicRightsRoom): readonly MissingTopicRights[] {
    return room.members
        .filter(({ status }) => status === 'active')
        .map(({ principalId }) => {
            const isHost = principalId === room.group.ownerPrincipalId;
            return { principalId, rights: { publish: isHost, subscribe: !isHost } };
        })
        .filter(({ principalId, rights }) => {
            const given = room.publicationGrants.find((grant) => grant.principalId === principalId)
                ?.topics[SHOW_TOPIC_ID];
            return rights.publish ? !given?.publish : !given?.subscribe;
        });
}
