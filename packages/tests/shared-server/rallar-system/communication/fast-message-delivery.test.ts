import { describe, expect, it, onTestFinished, vi } from 'vitest';

import {
    DIRECT_MESSAGE_MAX_PENDING_BYTES,
    DIRECT_MESSAGE_PENDING_OVERHEAD_BYTES
} from '@shared-server/rallar-system/communication/direct-message-delivery.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { A, addressOf, advance, B, C, createCluster, startAll } from '../replica-link/replica-link-test-cluster.ts';
import {
    addFastMessageProcess,
    createFastMessage,
    FAST_ROOM,
    FAST_TOPIC,
    type FastMessageProcess
} from './fast-message-fixture.ts';
import { createRtcSignalingMessage, createRtcSignalingRoom, NO_DIRECT_MESSAGE_COUNTS } from './rtc-signaling-fixture.ts';

const textsOf = (messages: readonly ALMessage[]): string[] => messages.map((message) => toALWireText(message));

/** Lets every step that waits for nothing outside the process be taken. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function holdRead({ answers }: FastMessageProcess): PromiseWithResolvers<GroupSnapshot | undefined> {
    const held = Promise.withResolvers<GroupSnapshot | undefined>();
    answers.push(() => held.promise);
    return held;
}

const listing = (...recipientPeerIds: readonly string[]) => ({ mode: 'broadcast', scope: 'room', groupRef: FAST_ROOM, recipientPeerIds }) as const;
const freezing = (...recipientPeerIds: readonly string[]) => ({ mode: 'multicast', groupRef: FAST_ROOM, recipientPeerIds, snapshotVersion: 2 }) as const;
const toPrincipal = (principalId: string) =>
    ({
        mode: 'broadcast',
        scope: 'principal',
        groupRef: FAST_ROOM,
        principalRef: { applicationId: FAST_ROOM.applicationId, workspaceId: FAST_ROOM.workspaceId, principalId }
    }) as const;

function expectNothingStored({ ingress }: FastMessageProcess): void {
    expect(ingress.admission.data.size).toBe(0);
    expect(ingress.delivered).toEqual([]);
}

describe('a fast message', () => {
    it('goes to every other member of the room in the turn it arrived, from one room read, and is stored nowhere', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one', 'two']));
        const sender = process.ingress.socket;
        const [one, two, stranger] = [await process.connect('one'), await process.connect('two'), await process.connect('stranger')];
        const messages = ['jump', 'duck', 'jump again'].map((name) => createFastMessage(name));

        await process.hand(messages[0]);
        let hasTurnEnded = false;
        setImmediate(() => hasTurnEnded = true);
        for (const message of messages.slice(1)) {
            expect((await process.hand(message)).right).toEqual({ kind: 'admitted' });
        }
        // The room is remembered, so nothing is waited for: both were written before the process did anything else.
        expect(hasTurnEnded).toBe(false);

        expect([one.sent, two.sent]).toEqual([textsOf(messages), textsOf(messages)]);
        expect([sender.sent, stranger.sent]).toEqual([[], []]);
        expect(process.reads).toHaveLength(1);
        expect(process.fastMessages.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, accepted: 3, written: 6 });
        expect(process.signals.getCounts()).toEqual(NO_DIRECT_MESSAGE_COUNTS);
        expectNothingStored(process);
    });

    it('goes to the one member it names, and to no one when that is no member', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one', 'two']));
        const [one, two, stranger] = [await process.connect('one'), await process.connect('two'), await process.connect('stranger')];
        const toOne = createFastMessage('jump', { toPeerId: 'one' });

        await process.hand(toOne);
        await process.hand(createFastMessage('jump', { toPeerId: 'stranger' }));

        expect([one.sent, two.sent, stranger.sent]).toEqual([textsOf([toOne]), [], []]);
        expect(process.fastMessages.getCounts()).toMatchObject({ accepted: 2, written: 1, dropped: { 'not-members': 1 } });
        expectNothingStored(process);
    });

    it('goes to those of the room its broadcast lists and does not leave out, as a stored one does', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one', 'two', 'three']));
        const sockets = [await process.connect('one'), await process.connect('two'), await process.connect('three')];
        const message: ALMessage = {
            ...createFastMessage('jump'),
            targets: { mode: 'broadcast', scope: 'room', groupRef: FAST_ROOM, recipientPeerIds: ['one', 'two'], exceptPeerIds: ['two'] }
        };

        await process.hand(message);

        expect(sockets.map((socket) => socket.sent.length)).toEqual([1, 0, 0]);
    });

    it('goes to the members its multicast lists, and to no member it leaves out and no stranger it lists', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'listed', 'unlisted']));
        const [listed, unlisted, stranger] = [await process.connect('listed'), await process.connect('unlisted'), await process.connect('stranger')];
        const message = toALFrozenMulticastMessage(createFastMessage('jump'), {
            recipientPeerIds: ['listed', 'stranger'],
            snapshotVersion: 2
        });

        await process.hand(message);

        expect([listed.sent, unlisted.sent, stranger.sent]).toEqual([textsOf([message]), [], []]);
    });

    it('sent as a room broadcast does not come back to its sender, as a stored one does not', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const one = await process.connect('one');

        await process.hand({ ...createFastMessage('jump'), targets: { mode: 'broadcast', scope: 'room', groupRef: FAST_ROOM } });

        expect([process.ingress.socket.sent.length, one.sent.length]).toEqual([0, 1]);
        expect(process.fastMessages.getCounts()).toMatchObject({ accepted: 1, written: 1 });
    });

    it('goes to members on other processes in one frame a process, with no room read there', async () => {
        const cluster = createCluster();
        const room = createRtcSignalingRoom(['sender', 'here', 'on-b-1', 'on-b-2', 'on-c', 'away']);
        const process = await addFastMessageProcess(cluster, A, room);
        const onB = await addFastMessageProcess(cluster, B, room);
        const onC = await addFastMessageProcess(cluster, C, room);
        const sockets = [
            await process.connect('here'),
            await onB.connect('on-b-1'),
            await onB.connect('on-b-2'),
            await onC.connect('on-c')
        ];
        await startAll(cluster);
        const message = createFastMessage('jump');

        await process.hand(message);
        await cluster.sockets.settle();

        expect(sockets.map((socket) => socket.sent)).toEqual(sockets.map(() => textsOf([message])));
        expect(process.fastMessages.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, accepted: 1, written: 1, forwarded: 2 });
        // `notHere`: the other three of the four members a frame names that are not on that process.
        expect(onB.fastMessages.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, received: 1, written: 2, notHere: 2 });
        expect(onC.fastMessages.getCounts()).toEqual({ ...NO_DIRECT_MESSAGE_COUNTS, received: 1, written: 1, notHere: 3 });
        expect([onB.reads, onC.reads]).toEqual([[], []]);
        [process, onB, onC].forEach(expectNothingStored);
    });

    it('is dropped and counted for a link that is down, and goes to the members that can be reached', async () => {
        const cluster = createCluster();
        const room = createRtcSignalingRoom(['sender', 'on-b', 'on-c']);
        const process = await addFastMessageProcess(cluster, A, room);
        const onB = await addFastMessageProcess(cluster, B, room);
        await addFastMessageProcess(cluster, C, room);
        const receiver = await onB.connect('on-b');
        cluster.sockets.blackhole(addressOf(C));
        await cluster.processes[0]!.service.start();
        await cluster.processes[1]!.service.start();
        const peers = [{ streamId: B, address: addressOf(B) }, { streamId: C, address: addressOf(C) }];
        cluster.processes[0]!.service.setPeers(peers);
        cluster.processes[1]!.service.setPeers([{ streamId: A, address: addressOf(A) }]);
        await advance(cluster, 500);

        await process.hand(createFastMessage('jump'));
        await cluster.sockets.settle();

        expect(receiver.sent).toHaveLength(1);
        expect(process.fastMessages.getCounts()).toMatchObject({ forwarded: 1, dropped: { 'link-down': 1 } });
    });

    it('waits for no other, and those that wait for one room read leave in the order they arrived', async () => {
        const process = await addFastMessageProcess(createCluster(), A, undefined);
        const receiver = await process.connect('one');
        const read = holdRead(process);
        const messages = Array.from({ length: 35 }, (_, index) => createFastMessage(`move-${index}`, index % 3 === 0 ? { toPeerId: 'one' } : {}));

        const handed = Promise.all(messages.map((message) => process.hand(message)));
        await settle();
        expect([receiver.sent, process.reads.length]).toEqual([[], 1]);
        read.resolve(createRtcSignalingRoom(['sender', 'one']));
        await handed;

        expect(receiver.sent).toEqual(textsOf(messages));
        expect(process.reads).toHaveLength(1);
    });

    it('waits less than a second for the read of its room, whatever later deadline it carries', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const receiver = await process.connect('one');
        const read = holdRead(process);
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
        onTestFinished(() => clock.mockRestore());

        const early = process.hand(createFastMessage('waits a second'));
        await settle();
        process.timeOfDay.offsetMs = 1;
        await process.timers.advance(1);
        const late = process.hand(createFastMessage('waits a moment less', { ttlMs: 60_000 }));
        await settle();
        process.timeOfDay.offsetMs = 1_000;
        await process.timers.advance(999);
        read.resolve(createRtcSignalingRoom(['sender', 'one']));
        await Promise.all([early, late]);

        expect(receiver.sent).toHaveLength(1);
        expect(process.fastMessages.getCounts()).toMatchObject({ written: 1, dropped: { expired: 1 } });
    });

    it('leaves at its own deadline and gives its memory back then, though the read of its room never ends', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        holdRead(process);
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
        onTestFinished(() => clock.mockRestore());
        const ended: string[] = [];
        const hand = (name: string, ttlMs: number): void => void process.hand(createFastMessage(name, { ttlMs })).then(() => ended.push(name));

        hand('a second', 60_000);
        hand('half a second', 500);
        await settle();
        await process.timers.advance(499);
        await settle();
        expect(ended).toEqual([]);
        await process.timers.advance(1);
        await settle();
        expect(ended).toEqual(['half a second']);
        hand('a second from here', 60_000);
        await settle();
        await process.timers.advance(500);
        await settle();
        expect(ended).toEqual(['half a second', 'a second']);
        expect(process.fastMessages.getCounts()).toMatchObject({ dropped: { expired: 2 }, waiting: { messages: 1 } });
        await process.timers.advance(500);
        await settle();

        expect(process.fastMessages.getCounts()).toMatchObject({ dropped: { expired: 3 }, waiting: { messages: 0, bytes: 0 } });
        expect([process.reads.length, process.timers.pendingCount()]).toEqual([1, 0]);
    });

    it('waits a second at most while the reads of its room fail, also when the time of day is set back meanwhile', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        process.answers.push(...Array.from({ length: 5 }, () => () => Promise.reject(new Error('the room store is not reachable'))));
        const now = Date.now();
        const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
        onTestFinished(() => clock.mockRestore());

        void process.hand(createFastMessage('jump', { ttlMs: 60_000 }));
        await settle();
        process.timeOfDay.offsetMs = -600_000;
        for (let passedMs = 0; passedMs < 1_000; passedMs += 250) {
            expect(process.fastMessages.getCounts().waiting.messages).toBe(1);
            await process.timers.advance(250);
            await settle();
        }

        expect(process.fastMessages.getCounts()).toMatchObject({ dropped: { expired: 1 }, waiting: { messages: 0, bytes: 0 } });
    });

    it('counts with its whole envelope while it waits, however little of that is its payload', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const read = holdRead(process);
        const recipientPeerIds = Array.from({ length: 256 }, (_, index) => String(index).padEnd(200, 'x'));
        const message = toALFrozenMulticastMessage(createFastMessage('jump'), { recipientPeerIds, snapshotVersion: 2 });

        const handed = process.hand(message);
        await settle();
        const { waiting } = process.fastMessages.getCounts();
        read.resolve(undefined);
        await handed;

        expect(waiting).toEqual({ messages: 1, bytes: JSON.stringify(message).length + DIRECT_MESSAGE_PENDING_OVERHEAD_BYTES });
    });

    it('shares its room read with the RTC signals of the room', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const receiver = await process.connect('one');

        await process.hand(createRtcSignalingMessage('offer-1', { toId: 'one' }));
        await process.hand(createFastMessage('jump'));

        expect(receiver.sent).toHaveLength(2);
        expect(process.reads).toHaveLength(1);
    });

    it('may still be sent for one second by who was removed from the room, and no longer', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const receiver = await process.connect('one');
        await process.hand(createFastMessage('before'));
        process.store.room = createRtcSignalingRoom(['one']);

        await process.timers.advance(999);
        await process.hand(createFastMessage('within the second'));
        expect(receiver.sent).toHaveLength(2);
        await process.timers.advance(1);
        await process.hand(createFastMessage('after it'));

        expect(receiver.sent).toHaveLength(2);
        expect(process.fastMessages.getCounts().dropped['not-members']).toBe(1);
    });

    it('waits for a new read when it names a member the remembered room does not show', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const joiner = await process.connect('joiner');
        await process.hand(createFastMessage('before'));
        process.store.room = createRtcSignalingRoom(['sender', 'one', 'joiner']);

        await process.hand(createFastMessage('jump', { toPeerId: 'joiner' }));

        expect(joiner.sent).toHaveLength(1);
        expect(process.reads).toHaveLength(2);
    });

    it.each<[string, readonly [string, ...string[]], ALMessage['targets'], Readonly<{ reached: readonly string[]; reads: number; }>]>([
        ['lists only a member who just joined', ['sender', 'one'], listing('joiner'), { reached: ['joiner'], reads: 2 }],
        ['freezes its audience to a member who just joined', ['sender', 'one'], freezing('joiner'), { reached: ['joiner'], reads: 2 }],
        ['is for a principal whose session just joined', ['sender', 'one'], toPrincipal('joiner'), { reached: ['joiner'], reads: 2 }],
        ['lists a member who is there beside one who just joined', ['sender', 'one'], listing('one', 'joiner'), { reached: ['one'], reads: 1 }],
        ['lists nobody', ['sender', 'one'], listing(), { reached: [], reads: 1 }],
        ['lists only its sender', ['sender', 'one'], listing('sender'), { reached: [], reads: 1 }],
        ['is for the other sessions of its sender', ['sender', 'one'], toPrincipal('sender'), { reached: [], reads: 1 }],
        ['leaves out whom it lists', ['sender', 'one'], { ...listing('joiner'), exceptPeerIds: ['joiner'] }, { reached: [], reads: 1 }],
        ['is for the whole room of a sender who is alone', ['sender'], { mode: 'broadcast', scope: 'room', groupRef: FAST_ROOM }, { reached: [], reads: 1 }]
    ])('whose send %s asks the remembered room first', async (_name, remembered, targets, { reached, reads }) => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(remembered));
        const sockets = { one: await process.connect('one'), joiner: await process.connect('joiner') };
        await process.hand(createFastMessage('before', { toPeerId: 'sender' }));
        const readsBefore = process.reads.length;
        process.store.room = createRtcSignalingRoom(['sender', 'one', 'joiner']);

        await process.hand({ ...createFastMessage('jump'), targets });

        expect(Object.entries(sockets).filter(([, { sent }]) => sent.length > 0).map(([name]) => name)).toEqual(reached);
        expect(process.reads.length - readsBefore).toBe(reads - 1);
    });

    it('that lists only a member who is gone is refused by a read that started after it came, which those that wait share', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const toGone = (name: string): ALMessage => ({ ...createFastMessage(name), targets: listing('gone') });
        await process.hand(createFastMessage('before'));

        await Promise.all(Array.from({ length: 10 }, (_, index) => process.hand(toGone(`together ${index}`))));
        expect(process.reads).toHaveLength(2);
        await process.hand(toGone('alone'));

        expect(process.reads).toHaveLength(3);
        expect(process.fastMessages.getCounts().dropped['not-members']).toBe(11);
    });

    it.each<[string, (room: GroupSnapshot) => GroupSnapshot]>([
        ['shows the sender as a spectator', (room) => ({
            ...room,
            members: room.members.map((member) => member.principalId === 'sender' && member.status === 'active' ? { ...member, role: 'spectator' } : member)
        })],
        ['is halted', (room) => ({ ...room, group: { ...room.group, transportState: 'halted' } })],
        ['is still forming', (room) => ({ ...room, group: { ...room.group, lifecycleState: 'forming' } })]
    ])('reaches no one when the room %s', async (_name, change) => {
        const process = await addFastMessageProcess(createCluster(), A, change(createRtcSignalingRoom(['one', 'sender'])));
        const receiver = await process.connect('one');

        await process.hand(createFastMessage('jump'));

        expect(receiver.sent).toEqual([]);
        expect(process.fastMessages.getCounts()).toMatchObject({ written: 0, dropped: { 'not-members': 1 } });
    });

    it('is dropped while the lease of its process is not valid', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']), {
            decideDelivery: () => 'refuse'
        });
        const receiver = await process.connect('one');

        await process.hand(createFastMessage('jump'));

        expect(receiver.sent).toEqual([]);
        expect(process.fastMessages.getCounts()).toMatchObject({ written: 0, forwarded: 0, dropped: { 'lease-not-valid': 1 } });
    });

    it('has its own memory bound: those that wait leave the RTC signals theirs', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const receiver = await process.connect('one');
        const read = holdRead(process);
        const message = createFastMessage('large');
        const large = { ...message, payload: { ...message.payload, resource: JSON.stringify('x'.repeat(60_000)) } };
        const roomFor = Math.floor(
            DIRECT_MESSAGE_MAX_PENDING_BYTES / (JSON.stringify(large).length + DIRECT_MESSAGE_PENDING_OVERHEAD_BYTES)
        );

        // Straight to the delivery: the sender's own message rate would hold them back before it.
        const scope = { applicationId: 'app', workspaceId: 'workspace' };
        const waiting = Array.from({ length: roomFor + 1 }, () => process.fastMessages.accept(large, scope));
        const signal = process.hand(createRtcSignalingMessage('offer-1', { toId: 'one' }));
        await settle();
        expect(process.fastMessages.getCounts().dropped['process-full']).toBe(1);
        read.resolve(createRtcSignalingRoom(['sender', 'one']));
        await Promise.all([...waiting, signal]);

        expect(process.signals.getCounts()).toMatchObject({ written: 1, dropped: { 'process-full': 0 } });
        expect(receiver.sent).toHaveLength(roomFor + 1);
    });
});

describe('the room reads of fast messages and RTC signals, one at a time', () => {
    const roomOf = (groupId: string): GroupRef => ({ ...FAST_ROOM, groupId });

    /** A process whose one read at a time is that of the room `reading`, until the test ends it. */
    async function addReadingProcess(): Promise<Readonly<{ process: FastMessageProcess; endRead(): Promise<void>; }>> {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']), {
            databaseConnections: 2
        });
        const read = holdRead(process);
        void process.hand(createFastMessage('jump', { room: roomOf('reading') }));
        await settle();
        return {
            process,
            endRead: async () => {
                read.resolve(undefined);
                await settle();
            }
        };
    }

    it('are made for a signal before those only fast messages wait for', async () => {
        const { process, endRead } = await addReadingProcess();
        const receiver = await process.connect('one');

        void process.hand(createFastMessage('jump', { room: roomOf('fast-1') }));
        void process.hand(createFastMessage('jump', { room: roomOf('fast-2') }));
        const signal = createRtcSignalingMessage('offer-1', { toId: 'one' });
        void process.hand(signal);
        await settle();
        await endRead();

        expect(receiver.sent).toEqual(textsOf([signal]));
        expect(process.reads).toEqual(['reading', FAST_ROOM.groupId, 'fast-1', 'fast-2']);
    });

    it('count as the signal\'s once one waits in the room, though a fast message asked for the read', async () => {
        const { process, endRead } = await addReadingProcess();

        for (const room of [roomOf('fast-1'), FAST_ROOM]) {
            void process.hand(createFastMessage('jump', { room }));
        }
        void process.hand(createRtcSignalingMessage('offer-1', { toId: 'one' }));
        await settle();
        await endRead();

        expect(process.reads).toEqual(['reading', FAST_ROOM.groupId, 'fast-1']);
    });

    it('are left out once nobody waits for them any more', async () => {
        const { process, endRead } = await addReadingProcess();

        void process.hand(createFastMessage('jump', { room: roomOf('given-up'), ttlMs: 500 }));
        void process.hand(createFastMessage('jump', { room: roomOf('waited-for') }));
        await settle();
        await process.timers.advance(500);
        await endRead();

        expect(process.reads).toEqual(['reading', 'waited-for']);
    });
});

describe('a fast message at the router', () => {
    it.each<[string, ALMessage, RegExp]>([
        ['its topic does not allow it', createFastMessage('jump', { topicId: 'app.chat' }), /does not allow/],
        ['it asks for a receipt', { ...createFastMessage('jump'), delivery: { reliability: 'fast', ack: 'receiver' } }, /ack/],
        ['it is on a topic of the platform', createFastMessage('jump', { topicId: AppTopics.rtcSignaling }), /platform/]
    ])('is refused before the room is read when %s', async (_name, message, reason) => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const receiver = await process.connect('one');

        const { left } = await process.hand(message);

        expect(left).toMatchObject({ code: 'unsupported', message: expect.stringMatching(reason) });
        expect([receiver.sent, process.reads]).toEqual([[], []]);
        expect(process.fastMessages.getCounts()).toEqual(NO_DIRECT_MESSAGE_COUNTS);
        expectNothingStored(process);
    });

    it('goes out on a topic named for it, and is refused while a proxy rule meets it or once a declaration decides', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const receiver = await process.connect('one');
        const named = (name: string) => createFastMessage(name, { topicId: 'room.fast.jump' });
        const [first, second] = [named('by name'), named('without a proxy rule')];
        const hand = async (message: ALMessage) => (await process.hand(message)).left?.code;

        const byName = await hand(first);
        const removeProxy = process.router.proxy({ from: { topicId: 'room.fast.jump' } });
        const besideProxy = await hand(named('beside a proxy rule'));
        removeProxy();
        const withoutProxy = await hand(second);
        process.router.defineTopic({ topicId: 'room.fast.jump', participation: 'members', scope: 'room' });
        const declared = await hand(named('declared'));

        expect([byName, besideProxy, withoutProxy, declared]).toEqual([undefined, 'unsupported', undefined, 'unsupported']);
        expect(receiver.sent).toEqual(textsOf([first, second]));
        expectNothingStored(process);
    });

    it('is handed to the server\'s own listeners after its recipients, and waits for none of them', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const receiver = await process.connect('one');
        const heard: (readonly [JsonWireValue, number])[] = [];
        process.router.on<JsonWireValue>({ topicId: FAST_TOPIC }, async (message) => {
            heard.push([message.payload, receiver.sent.length]);
            await new Promise(() => {});
        });

        expect((await process.hand(createFastMessage('jump'))).right).toBeDefined();
        expect((await process.hand(createFastMessage('duck'))).right).toBeDefined();
        await settle();

        expect(receiver.sent).toHaveLength(2);
        expect(heard).toEqual([[{ name: 'jump' }, 1], [{ name: 'duck' }, 2]]);
    });

    it('reports a listener that throws, and delivers the next message', async () => {
        const failures: string[] = [];
        const log = vi.spyOn(console, 'error').mockImplementation((_text, error: Error) => void failures.push(error.message));
        onTestFinished(() => log.mockRestore());
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));
        const receiver = await process.connect('one');
        process.router.on({ topicId: FAST_TOPIC }, () => {
            throw new Error('listener failed');
        });

        await process.hand(createFastMessage('jump'));
        await process.hand(createFastMessage('duck'));
        await settle();

        expect(receiver.sent).toHaveLength(2);
        expect(failures).toEqual(['listener failed', 'listener failed']);
    });

    it('is not handed to a listener when the room refused it', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['one']));
        const heard: JsonWireValue[] = [];
        process.router.on<JsonWireValue>({ topicId: FAST_TOPIC }, (message) => void heard.push(message.payload));

        await process.hand(createFastMessage('jump'));
        await settle();

        expect(heard).toEqual([]);
    });

    it('is not published by the server itself', async () => {
        const process = await addFastMessageProcess(createCluster(), A, createRtcSignalingRoom(['sender', 'one']));

        const result = await process.router.publish({ message: createFastMessage('jump', { senderId: 'server' }) });

        expect(result).toMatchObject({ status: 'failed' });
    });
});
