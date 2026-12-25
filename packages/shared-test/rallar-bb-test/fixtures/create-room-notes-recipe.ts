import type { RallarBlackBoxDistributedGroupRef } from '../distributed-run.ts';
import type { RallarBlackBoxTestRecipe } from '../rallar-black-box-test-contracts.ts';

export interface CreateRoomNotesRecipeInput {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly noteCount: number;
    readonly noteIntervalMs: number;
}

const CONNECTION = 'room-notes';
const TOPIC_ID = 'room.wire-note';
const TYPE_ID = 'wire-note';
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Connects one member to a room with no director and no game, so that all the room carries is the platform's traffic
 * (RW13). A run names a recipe once, so each member's entry carries its role.
 */
export function createRoomEntryRecipe(
    group: RallarBlackBoxDistributedGroupRef,
    role: string
): RallarBlackBoxTestRecipe {
    const groupsPath = `/api/state/apps/${group.applicationId}/workspaces/${group.workspaceId}/groups`;
    return {
        schemaVersion: 1,
        recipeId: `room-notes-entry-${role}`,
        name: 'Enter a room without a director',
        continueOnFailure: false,
        commands: [
            {
                kind: 'http.request',
                commandId: 'room-notes-ensure-group',
                timeoutMs: REQUEST_TIMEOUT_MS,
                request: {
                    method: 'POST',
                    path: `${groupsPath}/requests/room-notes-group-{runtimeIdentity}`,
                    body: { groupId: group.groupId, displayName: group.groupId, kind: 'room', joinMode: 'open' }
                },
                response: { body: 'json', acceptedStatusCodes: [200, 201, 409] }
            },
            {
                kind: 'http.request',
                commandId: 'room-notes-ensure-member',
                timeoutMs: REQUEST_TIMEOUT_MS,
                request: {
                    method: 'PUT',
                    path: `${groupsPath}/${group.groupId}/members/{auth.clientId}` +
                        `/requests/room-notes-member-{runtimeIdentity}`,
                    body: { status: 'active' }
                },
                response: { body: 'json', acceptedStatusCodes: [200, 201] }
            },
            {
                kind: 'rtc.connect',
                commandId: 'room-notes-connect',
                connection: CONNECTION,
                actor: '{auth.clientId}',
                roomId: group.groupId,
                applicationId: group.applicationId,
                workspaceId: group.workspaceId,
                roomRef: { ...group },
                transport: 'messages.ws',
                rallar: { topicId: TOPIC_ID, typeId: TYPE_ID },
                timeoutMs: REQUEST_TIMEOUT_MS
            }
        ]
    };
}

/** Sends small room messages at a steady pace, over the connection the member's entry opened. */
export function createRoomNotesRecipe(
    { group, noteCount, noteIntervalMs }: CreateRoomNotesRecipeInput
): RallarBlackBoxTestRecipe {
    return {
        schemaVersion: 1,
        recipeId: 'room-notes-send',
        name: 'Send small room messages',
        continueOnFailure: false,
        commands: [{
            kind: 'loop',
            commandId: 'room-notes-loop',
            count: noteCount,
            intervalMs: noteIntervalMs,
            commands: [{
                kind: 'messages.send',
                commandId: 'room-notes-note',
                connection: CONNECTION,
                carrier: 'ws',
                roomRef: { ...group },
                topicId: TOPIC_ID,
                typeId: TYPE_ID,
                handleId: 'room-note-{loop.iteration}',
                payload: { count: '{loop.iteration}', text: 'A small room message.' },
                timeoutMs: REQUEST_TIMEOUT_MS
            }]
        }]
    };
}
