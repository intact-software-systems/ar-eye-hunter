import type { RallarRoomMessageChannelDefinition } from '@shared-web/browser/rallar.ts';
import type { RallarRoomSession } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';

export const STAGE_SCOPE: GroupScope = { applicationId: 'rallar-stage', workspaceId: 'default' };

/** The start of the name makes it a topic with rights on every server (D1515). */
export const SHOW_TOPIC_ID = 'room.granted.stage.show';

export function toShowChannel(roomRef: GroupRef): RallarRoomMessageChannelDefinition {
    return { topicId: SHOW_TOPIC_ID, typeId: 'stage.show', purpose: 'notification', access: 'granted', roomRef };
}

/** What this page knows of its own rights on the show. */
export function resolveShowRights(session: Pick<RallarRoomSession, 'topicRole'>): GroupPublicationTopicPermissions {
    const role = session.topicRole(SHOW_TOPIC_ID);
    const hasBoth = role === 'publisher-subscriber';
    return { publish: hasBoth || role === 'publisher', subscribe: hasBoth || role === 'subscriber' };
}
