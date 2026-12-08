import type { Request } from '@playwright/test';

import { decodeDrawingCheckpoint } from '../../../apps/dropworks/src/drawing/drawing-checkpoint.ts';
import type { DrawingState } from '../../../apps/dropworks/src/drawing/drawing-model.ts';
import {
    decodeWorkshopPacket,
    type WorkshopPacket
} from '../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { decodeALMessage } from '../../../packages/shared/al-contracts/al-message-persistence-validation.ts';
import type { RoomCheckpoint } from '../../../packages/shared/api/room-directors/room-checkpoint.ts';
import type { UpdateGroupRequest } from '../../../packages/shared/api/state-types.ts';

/** A workshop packet carried by one room WebSocket frame; other frames read as undefined. */
export function decodeWorkshopFrame(frame: string | Buffer): WorkshopPacket | undefined {
    const envelope = decodeALMessage(String(frame)).right;
    if (envelope === undefined || envelope.route.topicId !== 'room.dropworks') {
        return undefined;
    }
    return decodeWorkshopPacket(JSON.parse(envelope.payload.resource)).right;
}

/** The room checkpoint a room update request saves; undefined for every other request. */
export function readCheckpointSave(request: Request): RoomCheckpoint.Save | undefined {
    const update: UpdateGroupRequest | null = request.postDataJSON();
    return update?.roomCheckpoint;
}

/** The drawing a room update request saves, decoded by the workshop's own checkpoint decoder. */
export function readSavedDrawing(request: Request): DrawingState | undefined {
    const save = readCheckpointSave(request);
    return save === undefined ? undefined : decodeDrawingCheckpoint(save.value).right;
}
