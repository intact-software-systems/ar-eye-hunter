import {
    resolveGroupPublicationPermissions,
    type GroupPublicationTopicPermissions
} from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import type { Scene } from '../show/scene.ts';
import { SHOW_TOPIC_ID } from '../show/show-topic.ts';

interface TopicRightChange {
    readonly kind: 'grant' | 'revoke';
    readonly principalId: string;
    readonly rights: GroupPublicationTopicPermissions;
}

/**
 * What the room still has to change so that everybody follows the show, and only the host and the guest on stage send
 * on it. Nobody loses the right to follow.
 */
export function resolveTopicRightChanges(room: GroupSnapshot, scene: Scene): readonly TopicRightChange[] {
    const senders = [room.group.ownerPrincipalId, scene.kind === 'guest' && scene.principalId];
    return room.members
        .filter(({ status }) => status === 'active')
        .flatMap(({ principalId }) => {
            const given = resolveGroupPublicationPermissions(room, principalId, SHOW_TOPIC_ID);
            const maySend = senders.includes(principalId);
            const missing = { publish: maySend && !given.publish, subscribe: !given.subscribe };
            const isMissing = missing.publish || missing.subscribe;
            const isExcess = !maySend && given.publish;
            return [
                ...(isMissing ? [{ kind: 'grant', principalId, rights: missing } as const] : []),
                ...(isExcess
                    ? [{ kind: 'revoke', principalId, rights: { publish: true, subscribe: false } } as const]
                    : [])
            ];
        });
}
