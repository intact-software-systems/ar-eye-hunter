import { expect, type Page } from '@playwright/test';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodeALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { RELIC_TYPES, toRelicRoomGroupRef } from '../../../packages/relic-hunters/mod.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { toGroupId } from '../room-player-journey.ts';
import { registerRelicHunter, waitForExpeditionScene } from './relic-browser-room-workflow.ts';

/** The ALM messages the page's WebSockets carried, in order. */
interface WsMessages {
    readonly sent: readonly ALMessage[];
    readonly received: readonly ALMessage[];
}

roomBrowserTest(
    'commands the Relic server alone for planning advice and shows the hunter its reply',
    async ({ page: hunter }) => {
        roomBrowserTest.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the paired Relic server.');
        const messages = observeWsMessages(hunter);
        await registerRelicHunter(hunter, 'planner');
        await hunter.getByRole('button', { name: 'New unlisted room', exact: true }).click();
        await waitForExpeditionScene(hunter);
        const roomId = toGroupId(await hunter.getByLabel('Room link', { exact: true }).inputValue());
        await hunter.getByRole('button', { name: /Join as/ }).click();
        await hunter.locator('.lobby-begin-btn').click();
        const { serverPeerId } = await (await hunter.request.get('/api/config')).json();

        await hunter.locator('#hud-ai').getByRole('button', { name: 'Ask', exact: true }).click();

        // The built game has no companion of its own, so a card shows that the server's reply reached the hunter.
        const card = hunter.locator('#hud-ai .relic-ai-card');
        await expect(card).toBeVisible();
        const request = findMessage(messages.sent, RELIC_TYPES.aiPlanningRequest);
        expect({
            targets: request.targets,
            delivery: request.delivery,
            durability: request.qos?.durability
        }).toEqual({
            targets: { mode: 'unicast', toPeerId: serverPeerId, groupRef: toRelicRoomGroupRef(roomId) },
            delivery: { ownership: 'shared', reliability: 'at-least-once', ack: 'receiver' },
            durability: { algo: 'volatile' }
        });
        await expect.poll(() => findConfirmingPeers(messages.received, request.id.msgId)).toEqual([serverPeerId]);

        const reply = findMessage(messages.received, RELIC_TYPES.aiPlanningReply);
        expect({ senderId: reply.id.senderId, replyToMsgId: reply.actions?.replyToMsgId })
            .toEqual({ senderId: serverPeerId, replyToMsgId: request.id.msgId });
        await expect(card.locator('strong')).toHaveText(JSON.parse(reply.payload.resource).value.headline);
    }
);

/** Must run before the page opens its WebSocket. */
function observeWsMessages(page: Page): WsMessages {
    const sent: ALMessage[] = [];
    const received: ALMessage[] = [];
    const record = (messages: ALMessage[], payload: string | Buffer): void => {
        const message = decodeALMessage(String(payload)).right;
        if (message !== undefined) {
            messages.push(message);
        }
    };
    page.on('websocket', (socket) => {
        socket.on('framesent', ({ payload }) => record(sent, payload));
        socket.on('framereceived', ({ payload }) => record(received, payload));
    });
    return { sent, received };
}

function findMessage(messages: readonly ALMessage[], typeId: string): ALMessage {
    const message = messages.find((candidate) => candidate.payload.typeId === typeId);
    if (message === undefined) {
        throw new Error(`The hunter's WebSocket carried no ${typeId}.`);
    }
    return message;
}

/** The peers whose ACK told the page they were handed the message, each once. */
function findConfirmingPeers(received: readonly ALMessage[], msgId: string): readonly string[] {
    const confirming = received.flatMap((message) => {
        const control = decodeALControlMessage(message).right;
        return control?.type === 'ack' && control.payload.ackedMsgId === msgId && control.payload.status === 'delivered'
            ? [control.payload.fromPeerId]
            : [];
    });
    return [...new Set(confirming)];
}
