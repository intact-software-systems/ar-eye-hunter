import type { RallarBlackBoxDistributedGroupRef } from '../distributed-run.ts';
import type { RallarBlackBoxTestRecipe } from '../rallar-black-box-test-contracts.ts';
import { createRallarBlackBoxEnsureGroupCommands, RALLAR_BLACK_BOX_ENSURE_GROUP_TIMEOUT_MS } from './live-rtc-setup.ts';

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
    return {
        schemaVersion: 1,
        recipeId: `room-notes-entry-${role}`,
        name: 'Enter a room without a director',
        continueOnFailure: false,
        commands: [
            ...createRallarBlackBoxEnsureGroupCommands({
                commandPrefix: 'room-notes',
                requestPrefix: 'room-notes',
                group,
                timeoutMs: RALLAR_BLACK_BOX_ENSURE_GROUP_TIMEOUT_MS
            }),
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
