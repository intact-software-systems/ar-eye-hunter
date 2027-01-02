import type { Request } from '@playwright/test';

import { decodeDrawingCheckpoint } from '../../../apps/dropworks/src/drawing/drawing-checkpoint.ts';
import type { DrawingState } from '../../../apps/dropworks/src/drawing/drawing-model.ts';
import {
    decodeWorkshopPacket,
    WORKSHOP_CHANNEL,
    type WorkshopPacket
} from '../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { toALJsonText } from '../../../packages/shared-test/shared/to-al-json-text.ts';
import { decodeALMessage } from '../../../packages/shared/al-contracts/al-message-persistence-validation.ts';
import { isApiJsonObject } from '../../../packages/shared/api/api-json-value.ts';
import type { ApiJsonObject } from '../../../packages/shared/api/api-json-value.ts';
import {
    assertOptionalRoomCheckpointSave,
    type RoomCheckpoint
} from '../../../packages/shared/api/room-directors/room-checkpoint.ts';

/** A room update request that saves a checkpoint: the request body and the save it carries. */
export interface CheckpointUpdate {
    readonly body: ApiJsonObject;
    readonly save: RoomCheckpoint.Save;
}

/** A workshop packet carried by one room WebSocket frame; other frames read as undefined. */
export function decodeWorkshopFrame(frame: string | Buffer): WorkshopPacket | undefined {
    const envelope = decodeALMessage(toALJsonText(String(frame))).right;
    if (envelope === undefined || envelope.route.topicId !== WORKSHOP_CHANNEL.topicId) {
        return undefined;
    }
    return decodeWorkshopPacket(JSON.parse(envelope.payload.resource)).right;
}

/** The checkpoint save a room update request carries, held to the server's save contract; undefined for every other request. */
export function readCheckpointUpdate(request: Request): CheckpointUpdate | undefined {
    const body = request.postDataJSON();
    if (!isApiJsonObject(body) || body.roomCheckpoint === undefined) {
        return undefined;
    }
    const save = body.roomCheckpoint;
    assertOptionalRoomCheckpointSave(save);
    return { body, save };
}

/** The drawing a room update request saves, decoded by the workshop's own checkpoint decoder. */
export function readSavedDrawing(request: Request): DrawingState | undefined {
    const update = readCheckpointUpdate(request);
    return update === undefined ? undefined : decodeDrawingCheckpoint(update.save.value).right;
}
