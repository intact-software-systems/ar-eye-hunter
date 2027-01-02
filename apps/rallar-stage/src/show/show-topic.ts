import type { RallarRoomMessageChannelDefinition } from '@shared-web/browser/rallar.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';

export const STAGE_SCOPE: GroupScope = { applicationId: 'rallar-stage', workspaceId: 'default' };

/** Also read by `scripts/start-rallar.ts`, which declares this one topic to the local server. */
export const SHOW_TOPIC_ID = 'room.granted.stage.show';

export function toShowChannel(roomRef: GroupRef): RallarRoomMessageChannelDefinition {
    return { topicId: SHOW_TOPIC_ID, typeId: 'stage.show', purpose: 'notification', access: 'granted', roomRef };
}
