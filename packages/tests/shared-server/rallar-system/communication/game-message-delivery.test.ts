import { expect, it, vi } from 'vitest';

import { TOWN_MATCH_TOPIC_ID } from '@shared-test/wire-meter/wire-budgets.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';

import { WORKSHOP_CHANNEL, type WorkshopPacket } from '../../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { WorkshopTransport } from '../../../../../apps/dropworks/src/multiplayer/workshop-transport.ts';
import {
    TOWN_MATCH_BUILD,
    TOWN_MATCH_CHANNEL,
    TOWN_MATCH_PROTOCOL,
    type TownMatchAction
} from '../../../../../apps/grumpy-town/src/match/match-protocol.ts';
import { TownMatchTransport } from '../../../../../apps/grumpy-town/src/match/realtime/town-match-transport.ts';
import { createEdgeOrderPage, type EdgeOrderPage } from '../../../shared-web/messages/edge-order/edge-order-page-fixture.ts';
import { A, createCluster } from '../replica-link/replica-link-test-cluster.ts';
import { addFastMessageProcess, FAST_ROOM } from './fast-message-fixture.ts';
import { createRtcSignalingRoom } from './rtc-signaling-fixture.ts';

/** No direct link, so that everything needs the server. */
const noLink = {
    on: () => () => {},
    send: () => Promise.reject(new Error('No direct link is open.'))
};

const ACKNOWLEDGEMENT: TownMatchAction = { kind: 'ack', digest: 'a'.repeat(64), proposalSequence: 4 };
const CONTROLS: TownMatchAction = { kind: 'controls', x: 1, z: 0, dash: 1 };
const PULSE: WorkshopPacket.Control = { type: 'pulse', directorEpoch: 1, epoch: 1, revision: 1, sequence: 1 };
const PREVIEW: WorkshopPacket.Live = { type: 'preview', directorEpoch: 1, epoch: 1, number: 1, stroke: null };

async function writeTownFrame({ messages }: EdgeOrderPage, action: TownMatchAction): Promise<void> {
    const transport = new TownMatchTransport({
        timers: { nowMs: () => 0 },
        messages: messages.room<string>({ ...TOWN_MATCH_CHANNEL, roomRef: FAST_ROOM }),
        realtime: noLink
    });
    await transport.write({
        protocol: TOWN_MATCH_PROTOCOL,
        build: TOWN_MATCH_BUILD,
        roomRef: FAST_ROOM,
        epoch: 1,
        matchId: 'round',
        sequence: 5,
        action
    }, ['one', 'two']);
}

function openWorkshopTransport({ messages }: EdgeOrderPage): WorkshopTransport {
    return new WorkshopTransport({
        roomRef: FAST_ROOM,
        own: 'sender',
        messages: messages.room<WorkshopTransport.Payload>({ ...WORKSHOP_CHANNEL, roomRef: FAST_ROOM }),
        realtime: noLink
    });
}

const { signal } = new AbortController();

it.each<[string, (page: EdgeOrderPage) => void | Promise<void>]>([
    ['Grumpy Town agreement', (page) => writeTownFrame(page, ACKNOWLEDGEMENT)],
    ['Grumpy Town live frame', (page) => writeTownFrame(page, CONTROLS)],
    ['Dropworks control packet', (page) => openWorkshopTransport(page).sendControl(PULSE, ['one', 'two'], signal)],
    ['Dropworks live packet', (page) => openWorkshopTransport(page).sendLive(PREVIEW, ['one', 'two'], signal)]
])('passes a %s on to the other players at once and stores it nowhere', async (_name, send) => {
    const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one', 'two']));
    const [one, two] = [await process.connect('one'), await process.connect('two')];
    const page = createEdgeOrderPage({ sessionId: 'sender' });

    await send(page);
    const message: ALMessage = await vi.waitFor(() => {
        expect(page.sent.ws).toHaveLength(1);
        return page.sent.ws[0];
    });
    expect((await process.hand(message)).right).toEqual({ kind: 'admitted' });

    expect([one.sent, two.sent]).toEqual([[toALWireText(message)], [toALWireText(message)]]);
    expect(process.ingress.admission.data.size).toBe(0);
    expect(process.ingress.delivered).toEqual([]);
});

it('measures the wire budget of Grumpy Town on the topic its match uses', () => {
    expect(TOWN_MATCH_TOPIC_ID).toBe(TOWN_MATCH_CHANNEL.topicId);
});
