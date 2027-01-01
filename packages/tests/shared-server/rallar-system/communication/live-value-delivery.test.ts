import { describe, expect, it, onTestFinished } from 'vitest';

import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import type { RallarServerWsTopicDefinition } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { A, B, createCluster, startAll } from '../replica-link/replica-link-test-cluster.ts';
import {
    addFastMessageProcess,
    createLiveValue,
    FAST_ROOM,
    FAST_TOPIC,
    LIVE_TOPIC,
    type FastMessageProcess
} from './fast-message-fixture.ts';
import { createRtcSignalingRoom, NO_DIRECT_MESSAGE_COUNTS } from './rtc-signaling-fixture.ts';

const textsOf = (messages: readonly ALMessage[]): string[] => messages.map((message) => toALWireText(message));

function expectNothingStored({ ingress }: FastMessageProcess): void {
    expect(ingress.admission.data.size).toBe(0);
    expect(ingress.delivered).toEqual([]);
}

const inStage = (lifecycleState: GroupSnapshot['group']['lifecycleState']): GroupSnapshot => {
    const room = createRtcSignalingRoom(['sender', 'one']);
    return { ...room, group: { ...room.group, lifecycleState } };
};

describe('a live value', () => {
    it('goes on a topic nobody declared to every other member of the room, from one room read, and is stored nowhere', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one', 'two']));
        const [one, two, stranger] = [await process.connect('one'), await process.connect('two'), await process.connect('stranger')];
        const values = ['1', '2', '3'].map((name) => createLiveValue(name));

        for (const value of values) {
            expect((await process.hand(value)).right).toEqual({ kind: 'admitted' });
        }

        expect([one.sent, two.sent]).toEqual([textsOf(values), textsOf(values)]);
        expect([process.ingress.socket.sent, stranger.sent]).toEqual([[], []]);
        expect(process.reads).toHaveLength(1);
        expect(process.fastMessages.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, accepted: 3, written: 6 });
        expectNothingStored(process);
    });

    it('goes unchanged over a link to a member on another process, which reads no room', async () => {
        const cluster = createCluster();
        const room = createRtcSignalingRoom(['sender', 'on-b']);
        const process = await addFastMessageProcess(cluster, A, room);
        const onB = await addFastMessageProcess(cluster, B, room);
        const receiver = await onB.connect('on-b');
        await startAll(cluster);
        const value = createLiveValue('1');

        await process.hand(value);
        await cluster.sockets.settle();

        expect(receiver.sent).toEqual(textsOf([value]));
        expect(onB.fastMessages.getCounts()).toMatchObject({ received: 1, written: 1 });
        expect(onB.reads).toEqual([]);
        [process, onB].forEach(expectNothingStored);
    });

    it('goes only to the members its send lists', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one', 'two']));
        const [one, two] = [await process.connect('one'), await process.connect('two')];

        await process.hand({
            ...createLiveValue('1'),
            targets: { mode: 'broadcast', scope: 'room', groupRef: FAST_ROOM, recipientPeerIds: ['one', 'stranger'] }
        });

        expect([one.sent.length, two.sent.length]).toEqual([1, 0]);
    });

    it('reaches the one member its send lists who came back after the room was read', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const director = await process.connect('director');
        await process.hand(createLiveValue('before'));
        process.store.room = createRtcSignalingRoom(['sender', 'one', 'director']);
        const value: ALMessage = {
            ...createLiveValue('input'),
            targets: { mode: 'broadcast', scope: 'room', groupRef: FAST_ROOM, recipientPeerIds: ['director'] }
        };

        await process.hand(value);

        expect(director.sent).toEqual(textsOf([value]));
        expectNothingStored(process);
    });

    it('does not pass when its sender is no member of the room, and nobody is told', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['one']));
        const one = await process.connect('one');

        await process.hand(createLiveValue('1'));

        expect([one.sent, process.ingress.socket.sent]).toEqual([[], []]);
        expect(process.fastMessages.getCounts()).toMatchObject({ dropped: { 'not-members': 1 } });
        expectNothingStored(process);
    });

    it.each(
        [
            ['forming', 'allowed', 1],
            ['forming', 'blocked-until-active', 0],
            ['forming', undefined, 0],
            ['active', undefined, 1]
        ] as const
    )('in a room that is %s and whose policy says %s is written %i times', async (stage, preActivationAppData, count) => {
        const process = await addFastMessageProcess(createCluster(), A, inStage(stage));
        process.store.preActivationAppData = preActivationAppData;
        const one = await process.connect('one');

        await process.hand(createLiveValue('1'));

        expect(one.sent).toHaveLength(count);
        expectNothingStored(process);
    });

    it('is handed to the server\'s own listeners after its recipients, also a repeated copy, and waits for none of them', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const one = await process.connect('one');
        const heard: (readonly [JsonWireValue, number])[] = [];
        const held = Promise.withResolvers<void>();
        onTestFinished(() => held.resolve());
        process.router.on<JsonWireValue>({ topicId: LIVE_TOPIC }, async (message) => {
            heard.push([message.payload, one.sent.length]);
            await held.promise;
        });

        const second = createLiveValue('2');
        for (const value of [createLiveValue('1'), second, second]) {
            await process.hand(value);
        }

        expect(heard).toEqual([[{ name: '1' }, 1], [{ name: '2' }, 2], [{ name: '2' }, 3]]);
    });

    it('is refused before the room is read on a topic that stores its messages (D482)', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        process.router.defineTopic({ topicId: LIVE_TOPIC, participation: 'members', scope: 'room', fanout: 'outbox' });

        expect((await process.hand(createLiveValue('1'))).left).toMatchObject({ code: 'unsupported' });
        expect(process.reads).toEqual([]);
        expectNothingStored(process);
    });
});

describe('a live value the direct way cannot serve', () => {
    const define = (definition: Partial<RallarServerWsTopicDefinition<JsonWireValue>>) => ({ router }: FastMessageProcess): void => {
        router.defineTopic({ topicId: LIVE_TOPIC, scope: 'room', participation: 'members', ...definition } as RallarServerWsTopicDefinition<JsonWireValue>);
    };
    const nothing = (): void => {};

    it.each<[string, (process: FastMessageProcess) => void, ALMessage]>([
        ['its topic checks the payload', define({ validate: () => true }), createLiveValue('1')],
        ['its topic authorizes the message', define({ authorize: () => true }), createLiveValue('1')],
        ['its topic has publication grants', define({ participation: 'granted', serverProducerIds: [] }), createLiveValue('1')],
        ['its topic has grants by its name (D1515)', nothing, createLiveValue('1', { topicId: 'room.granted.live' })],
        ['its topic passes nothing on', define({ fanout: 'none' }), createLiveValue('1')],
        ['a proxy rule meets it', ({ router }) => void router.proxy({ from: { topicId: LIVE_TOPIC } }), createLiveValue('1')],
        ['it is for the server', nothing, createLiveValue('1', { toPeerId: 'server' })],
        ['it asks for a receipt', nothing, { ...createLiveValue('1'), delivery: { reliability: 'best-effort', ack: 'receiver' } }],
        ['it goes to some of its recipients only', nothing, { ...createLiveValue('1'), qos: { ...createLiveValue('1').qos, fanout: { algo: 'limit' } } }],
        ['it names no room', nothing, { ...createLiveValue('1', { topicId: 'app.live' }), targets: { mode: 'unicast', toPeerId: 'one' } }]
    ])('is stored as before when %s', async (_name, prepare, value) => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']), {
            authorizeRoomMessage: () => true
        });
        prepare(process);

        expect((await process.hand(value)).right).toBeDefined();

        expect(process.ingress.admission.data.size).toBeGreaterThan(0);
        expect(process.fastMessages.getCounts()).toEqual(NO_DIRECT_MESSAGE_COUNTS);
    });

    it('is refused as before when it asks to be fast too, as a live value replaces others', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));

        const { left } = await process.hand(createLiveValue('1', { topicId: FAST_TOPIC, reliability: 'fast' }));

        expect(left).toMatchObject({ code: 'unsupported', message: expect.stringMatching(/supersedence/) });
    });
});
