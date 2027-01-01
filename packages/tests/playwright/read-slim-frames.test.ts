import { EventEmitter } from 'node:events';

import type { Page } from '@playwright/test';
import { expect, it } from 'vitest';

import { newALRoute, newALUntargetedMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { toALSlimWireText } from '@shared/al-contracts/wire-form/to-al-slim-wire-text.ts';
import { WORKSHOP_PROTOCOL } from '../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { startArenaPlayCapture } from '../../../tests/playwright/ar-eye-hunter/arena-play-capture.ts';
import { startPageFrameCapture } from '../../../tests/playwright/ar-eye-hunter/director-frame-capture.ts';
import { observeDirectorPoseFrames } from '../../../tests/playwright/ar-eye-hunter/director-pose-frames.ts';
import { decodeWorkshopFrame } from '../../../tests/playwright/dropworks/workshop-wire.ts';
import { decodeMatchEnvelope } from '../../../tests/playwright/grumpy-town/match-browser.ts';

const DIRECTOR_TOPIC = 'room.ar-eye-hunter.director';

function toMessage(topicId: string, typeId: string, resource: ApiJsonValue): ALMessage {
    return {
        ...newALUntargetedMessage({
            createdAtEpochMs: 1,
            senderId: 'a',
            route: newALRoute(topicId, 'room-1', 'resource-1'),
            typeId,
            resource
        }),
        constraints: { expiresAtMs: 30_001 },
        delivery: { ownership: 'shared', reliability: 'best-effort', ack: 'none' }
    };
}

/** A page as an observer from outside sees it: its scripts are not run, and its one socket is handed frames. */
function createObservedPage() {
    const socket = Object.assign(new EventEmitter(), { url: () => 'ws://localhost/api/ws/a' });
    const page = Object.assign(new EventEmitter(), {
        addInitScript: () => Promise.resolve(),
        exposeFunction: () => Promise.resolve(),
        evaluate: () => Promise.resolve({ frames: [], samples: [], lanes: [] })
    });
    return {
        page: page as object as Page,
        receive: (...payloads: readonly string[]) => {
            page.emit('websocket', socket);
            payloads.forEach((payload) => socket.emit('framereceived', { payload }));
        }
    };
}

it('decodes a match frame of the town', () => {
    const message = toMessage('grumpy-town.match.frame', 'grumpy-town.match.frame', { tick: 1 });

    expect(decodeMatchEnvelope(toALSlimWireText(message)!)).toEqual(decodeMatchEnvelope(JSON.stringify(message)));
    expect(decodeMatchEnvelope(toALSlimWireText(message)!)).toBeDefined();
});

it('decodes a workshop packet', () => {
    const message = toMessage('room.dropworks', 'room.dropworks', {
        protocol: WORKSHOP_PROTOCOL,
        type: 'incompatible',
        directorEpoch: 1,
        recipient: 'b'
    });

    expect(decodeWorkshopFrame(JSON.stringify(message))).toBeDefined();
    expect(decodeWorkshopFrame(toALSlimWireText(message)!)).toEqual(decodeWorkshopFrame(JSON.stringify(message)));
});

it('observes a director\'s pose frame and its delivery', () => {
    const { page, receive } = createObservedPage();
    const arrivals = observeDirectorPoseFrames(page);
    const pose = { username: 'alice', position: [1, 2, 3], vitals: { health: 100 } };

    receive(toALSlimWireText(toMessage(DIRECTOR_TOPIC, `${DIRECTOR_TOPIC}.live.v1`, { kind: 'director-pose-frame', poses: [pose] }))!);

    expect(arrivals).toEqual([
        expect.objectContaining({
            poses: [pose],
            delivery: expect.objectContaining({ topicId: DIRECTOR_TOPIC, reliability: 'best-effort', lifetimeMs: 30_000 })
        })
    ]);
});

it('captures a player\'s pose', async () => {
    const { page, receive } = createObservedPage();
    const observations = await startArenaPlayCapture(page);

    receive(toALSlimWireText(toMessage(DIRECTOR_TOPIC, `${DIRECTOR_TOPIC}.intent.v1`, { pose: { username: 'bob', sentAtEpochMs: 7 } }))!);

    expect(observations).toContainEqual(expect.objectContaining({ kind: 'pose', username: 'bob', sentAtEpochMs: 7 }));
});

it('captures a director message with the bytes its frame had, and an overloaded refusal', async () => {
    const { page, receive } = createObservedPage();
    const readCapture = await startPageFrameCapture(page, 0, DIRECTOR_TOPIC);
    const heartbeat = toMessage(DIRECTOR_TOPIC, `${DIRECTOR_TOPIC}.heartbeat.v1`, { text: 'å' });
    const refusal = toMessage('al-control', 'al.control.nack.v5', { msgId: 'refused', reason: 'overloaded' });
    const received = [toALSlimWireText(heartbeat)!, toALSlimWireText(refusal)!];

    receive(...received);

    const { frames, lanes, nacks } = await readCapture();
    const frameBytes = Buffer.byteLength(received[0]);
    expect(frames).toEqual([expect.objectContaining({ kind: 'heartbeat', msgId: heartbeat.id.msgId, frameBytes })]);
    expect(lanes.reduce((sum, { bytes }) => sum + bytes, 0)).toBe(Buffer.byteLength(received.join('')));
    expect(nacks).toEqual([expect.objectContaining({ refusedMsgId: 'refused' })]);
});
