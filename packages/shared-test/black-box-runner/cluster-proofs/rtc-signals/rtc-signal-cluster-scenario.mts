import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import postgres from 'postgres';

import type {
    AdminOperationsDirectMessageCounts,
    AdminOperationsRtcSignalCounts
} from '@shared/api/admin-operations-types.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import type { ManagedApiServerPlan } from '../../managed-api/with-managed-api-server-plans.mts';
import {
    ApiV1RtcTopologyProofApi,
    type ProofPrincipal,
    type ProofSession
} from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { waitForProofCondition, writeClusterProofSocketTarget } from '../cluster-proof-socket.mts';
import { countUpReplicaLinks, ManagedAdminRealtimeReader } from '../replica-link/managed-admin-realtime-reader.mts';
import type { ManagedClusterProof } from '../run-managed-cluster-proof.mts';
import type { ProofDirectMessageKind } from './create-proof-direct-message.mts';
import { DirectMessageProofSocket } from './direct-message-proof-socket.mts';
import { DirectMessageSenders, mapEachKind } from './direct-message-senders.mts';
import { openStalledProofSocket } from './open-stalled-proof-socket.mts';
import {
    computeDatabaseActivitySince,
    DATABASE_ACTIVITY_SETTLE_MS,
    readDatabaseActivity
} from './read-database-activity.mts';

const LINKED_WITHIN_MS = 5_000;
/** The largest description that, with its envelope, still fits a client's frame of 64 KiB. */
const LARGE_DESCRIPTION_CHARACTERS = 60_000;
/** What the two senders of the database's window send in it together, each at the 200 a second a connection may. */
const ACTIVITY_SIGNALS = 2_000;
const ACTIVITY_WINDOW_MS = 5_000;
/** Of the messages of a kind sent while their recipient moves, the part that at least arrives: 100 ms of the 2 s. */
const MOVE_ARRIVES_AT_LEAST = 0.95;
/** A message sent this long before its recipient's process is told to stop has arrived there. */
const ARRIVES_BEFORE_STOP_MS = 100;
const FLOOD = 1_000;
/** No message to a healthy process waits for one that is stopped; the rest is room for a loaded machine. */
const UNAFFECTED_WITHIN_MS = 500;
/** Every process sends what it has for another over each of its links, to the two other processes (D1258). */
const LINKS_OF_A_PROCESS = 2;
/** How long a room read answers for messages, and so how long who was removed may still be sent to and send (D1278). */
const ROOM_MEMORY_MS = 1_000;

type Deliveries = Readonly<Record<ProofDirectMessageKind, DirectMessageProofSocket.Delivery>>;

/** What a process says of its two deliveries; that of the fast messages has both kinds of them. */
interface CountsByDelivery {
    readonly signals: AdminOperationsRtcSignalCounts;
    readonly fast: AdminOperationsDirectMessageCounts;
}

/** How many messages were sent for each of the two deliveries. */
type SentByDelivery = Readonly<Record<keyof CountsByDelivery, number>>;

/** A socket of the session that receives, and what it is to have taken of a batch. */
interface Expected {
    readonly socket: DirectMessageProofSocket;
    readonly sent: readonly DirectMessageProofSocket.SentMessage[];
}

/**
 * RTC signals and fast messages, to one member and to the whole room, between API processes that share only PostgreSQL
 * and their replica links: from a sender on A to a recipient on A, B or C, then while a recipient moves, once a member
 * was removed, and while a process is frozen, killed and stopped. What the two share is put to the signals alone: what
 * they cost the database, and the limits of a sender and of a recipient that reads nothing.
 */
export class RtcSignalClusterScenario {
    readonly #input: ManagedClusterProof.ScenarioInput;
    readonly #api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });
    /** The room every message names; each session of the proof is live in it. */
    readonly #room: GroupRef = {
        applicationId: 'rtc-signal-proof',
        workspaceId: crypto.randomUUID(),
        groupId: 'proof-room'
    };
    readonly #proofRoom = { ...this.#room, proofId: 'proof-room' };
    readonly #realtime = new ManagedAdminRealtimeReader();
    readonly #sql: ReturnType<typeof postgres>;
    readonly #result: Record<string, object> = {};

    constructor(input: ManagedClusterProof.ScenarioInput) {
        this.#input = input;
        this.#sql = postgres(input.databaseUrl, { max: 1 });
    }

    async run(): Promise<void> {
        const { plans, artifactDir } = this.#input;
        const [onA, onB, onC] = plans as [ManagedApiServerPlan, ManagedApiServerPlan, ManagedApiServerPlan];
        try {
            await this.#waitUntilLinked(plans);
            await this.#createRoom(onA);
            const sender = await this.#connect('bob', 'sender', onA);
            const senders = new DirectMessageSenders({
                signal: sender,
                'fast-to-member': await this.#connect('bob', 'fast-to-member', onA),
                'fast-to-room': await this.#connect('bob', 'fast-to-room', onA)
            });
            const recipients = await Promise.all([
                this.#connect('alice', 'on-a', onA),
                this.#connect('alice', 'on-b', onB),
                this.#connect('alice', 'on-c', onC)
            ]);
            await this.#proveEachProcess(senders, recipients);
            await this.#proveNoDatabaseActivity(onA, sender, recipients[1]!);
            await this.#proveSenderLimits(onA, recipients[1]!);
            await this.#proveMove(senders, onB, onC);
            await this.#proveRemovedMember(senders, recipients[1]!);
            await this.#proveStalledRecipient(onB, recipients[1]!);
            await this.#proveFrozenProcess(senders, recipients);
            await this.#proveKilledProcess(senders, recipients);
            await this.#proveStoppedProcess(senders, recipients);
        }
        catch (error) {
            this.#result['countsAtFailure'] = await Promise.allSettled(plans.map((plan) => this.#readCounts(plan)));
            throw error;
        }
        finally {
            await this.#sql.end();
            await writeFile(join(artifactDir, 'rtc-signal-cluster-result.json'), JSON.stringify(this.#result, null, 2));
            console.log(JSON.stringify(this.#result));
        }
    }

    /**
     * A burst of signals to three processes at once, then one of fast messages: together they keep a loaded machine so
     * busy that a link misses its heartbeat. Then one signal as large as a client may send.
     */
    async #proveEachProcess(
        senders: DirectMessageSenders,
        recipients: readonly DirectMessageProofSocket[]
    ): Promise<void> {
        const signals = await Promise.all(
            recipients.map((socket) => senders.sendSignals({ recipientSessionId: socket.sessionId, count: 100 }))
        );
        const signal = await Promise.all(
            recipients.map((socket, index) => this.#expectWhole({ socket, sent: signals[index]! }))
        );
        const fast = await Promise.all(
            recipients.map((socket) => senders.sendFast({ recipientSessionId: socket.sessionId, count: 100 }))
        );
        const toRoom = fast.flatMap((sent) => sent['fast-to-room']);
        this.#result['burst'] = await Promise.all(
            recipients.map(async (socket, index) => ({
                signal: signal[index]!,
                'fast-to-member': await this.#expectWhole({ socket, sent: fast[index]!['fast-to-member'] }),
                'fast-to-room': await this.#expectWhole({ socket, sent: toRoom })
            }))
        );
        const large = await Promise.all(
            recipients.map(async (socket) => ({
                socket,
                sent: await senders.sockets.signal.sendMessages({
                    kind: 'signal',
                    recipientSessionId: socket.sessionId,
                    count: 5,
                    descriptionCharacters: LARGE_DESCRIPTION_CHARACTERS
                })
            }))
        );
        this.#result['large'] = await Promise.all(large.map((one) => this.#expectWhole(one)));
    }

    /**
     * Signals to another process cost the database next to no transactions, the reads of their room (one a second), and
     * are written to no table: every way of storing one writes at least a row of some table for it.
     */
    async #proveNoDatabaseActivity(
        plan: ManagedApiServerPlan,
        sender: DirectMessageProofSocket,
        recipient: DirectMessageProofSocket
    ): Promise<void> {
        const senders = [sender, await this.#connect('bob', 'second-sender', plan)];
        await Bun.sleep(DATABASE_ACTIVITY_SETTLE_MS);
        const atStart = await readDatabaseActivity(this.#sql);
        await Bun.sleep(ACTIVITY_WINDOW_MS + DATABASE_ACTIVITY_SETTLE_MS);
        const beforeSignals = await readDatabaseActivity(this.#sql);
        const windowEnd = Bun.sleep(ACTIVITY_WINDOW_MS + DATABASE_ACTIVITY_SETTLE_MS);
        await Promise.all(senders.map(async (each) => {
            const sent = await each.sendMessages({
                kind: 'signal',
                recipientSessionId: recipient.sessionId,
                count: ACTIVITY_SIGNALS / senders.length,
                perSecond: 200
            });
            await this.#expectWhole({ socket: recipient, sent });
        }));
        await windowEnd;
        const idle = computeDatabaseActivitySince(beforeSignals, atStart);
        const busy = computeDatabaseActivitySince(await readDatabaseActivity(this.#sql), beforeSignals);
        this.#result['database'] = { signals: ACTIVITY_SIGNALS, idle, busy };
        assert.ok(
            busy.transactions - idle.transactions < ACTIVITY_SIGNALS / 20,
            `${ACTIVITY_SIGNALS} signals: ${busy.transactions} transactions against ${idle.transactions} without them`
        );
        for (const [table, rows] of Object.entries(busy.rowsWritten)) {
            assert.ok(rows < ACTIVITY_SIGNALS / 20, `${ACTIVITY_SIGNALS} signals: ${rows} rows written to ${table}`);
        }
        senders[1]!.close();
    }

    /**
     * A connection that sends too much is held to its frame rate, stays open and is served again. Each signal past it is
     * refused under the first limit it meets: the frame rate, or the frames in flight while the signals before it wait
     * for the read of their room.
     */
    async #proveSenderLimits(plan: ManagedApiServerPlan, recipient: DirectMessageProofSocket): Promise<void> {
        const flooding = await this.#connect('bob', 'flooding', plan);
        const before = await this.#realtime.read(plan);
        const startedAtMs = performance.now();
        const sent = await flooding.sendMessages({
            kind: 'signal',
            recipientSessionId: recipient.sessionId,
            count: FLOOD
        });
        await Bun.sleep(2_000);
        const elapsedMs = performance.now() - startedAtMs;
        const after = await this.#realtime.read(plan);
        const { frameRate } = after.almCapacity.counts.limits.connection;
        const [refusedBefore, refusedAfter] = [before.almCapacity.counts.refused, after.almCapacity.counts.refused];
        const refused = {
            frameRate: refusedAfter.frameRate - refusedBefore.frameRate,
            framesInFlight: refusedAfter.framesInFlight - refusedBefore.framesInFlight
        };
        const accepted = after.rtcSignals.counts.accepted - before.rtcSignals.counts.accepted;
        this.#result['senderLimits'] = { sent: FLOOD, accepted, refused, delivery: recipient.readDelivery(sent) };
        assert.equal(
            accepted + refused.frameRate + refused.framesInFlight,
            FLOOD,
            `accepted ${accepted} of ${FLOOD}; refused before ${JSON.stringify(refusedBefore)}, after ${
                JSON.stringify(refusedAfter)
            }`
        );
        assert.ok(accepted >= frameRate.burst);
        assert.ok(accepted <= frameRate.burst + frameRate.perSecond * elapsedMs / 1_000);
        flooding.assertOpen();
        await this.#expectWhole({
            socket: recipient,
            sent: await flooding.sendMessages({
                kind: 'signal',
                recipientSessionId: recipient.sessionId,
                count: 20,
                perSecond: 50
            })
        });
        flooding.close();
    }

    /**
     * A recipient connects on another process under traffic: nothing twice on a socket, nearly all of it on one of the
     * two, and all of it once settled.
     */
    async #proveMove(
        senders: DirectMessageSenders,
        from: ManagedApiServerPlan,
        to: ManagedApiServerPlan
    ): Promise<void> {
        const session = await this.#login('alice', 'moving', from);
        const older = await this.#openOn(session, from);
        const underWay = this.#sendToJustJoined(senders, older, { count: 200, perSecond: 100 });
        await Bun.sleep(1_000);
        const newer = await this.#openOn(session, to);
        await older.waitForClose();
        const sent = await underWay;
        await Bun.sleep(1_000);
        const deliveries = [readEachKind(older, sent), readEachKind(newer, sent)];
        const settled = await this.#expectEachKindWhole(
            newer,
            await senders.sendEachKind({ recipientSessionId: session.sessionId, count: 100 })
        );
        this.#result['move'] = { deliveries, settled };
        for (const delivery of deliveries.flatMap(Object.values<DirectMessageProofSocket.Delivery>)) {
            assert.deepEqual([delivery.repeated, delivery.outOfOrder], [0, 0]);
        }
        for (const [kind, ofKind] of Object.entries(sent)) {
            const arrived = ofKind.filter((message) => older.hasTaken(message) || newer.hasTaken(message)).length;
            assert.ok(
                arrived >= ofKind.length * MOVE_ARRIVES_AT_LEAST,
                `${kind}: ${arrived} of ${ofKind.length} arrived over the move`
            );
        }
        newer.close();
    }

    /**
     * A member on B is removed through C while it is sent to from A and sends itself: a second after the removal was
     * answered nothing reaches it any more, nothing it sends reaches anyone, and the others are served as before.
     */
    async #proveRemovedMember(senders: DirectMessageSenders, onB: DirectMessageProofSocket): Promise<void> {
        const [a, b, c] = this.#input.plans as [ManagedApiServerPlan, ManagedApiServerPlan, ManagedApiServerPlan];
        const atStart = await Promise.all([this.#readCounts(a), this.#readCounts(b)]);
        const session = await this.#login('admin', 'removed', b);
        const removed = await this.#openOn(session, b);
        const itself = new DirectMessageSenders(mapEachKind(() => removed));
        const [firstToIt, firstByIt] = await Promise.all([
            this.#sendToJustJoined(senders, removed, { count: 100 }),
            itself.sendEachKind({ recipientSessionId: onB.sessionId, count: 100 })
        ]);
        await this.#expectEachKindWhole(removed, firstToIt);
        await this.#expectEachKindWhole(onB, firstByIt);
        const sentToIt = [firstToIt];
        const sentByIt = [firstByIt];
        const sendBothWays = async (batch: DirectMessageSenders.Pace) => {
            const [toIt, byIt] = await Promise.all([
                senders.sendEachKind({ ...batch, recipientSessionId: removed.sessionId }),
                itself.sendEachKind({ ...batch, recipientSessionId: onB.sessionId })
            ]);
            sentToIt.push(toIt);
            sentByIt.push(byIt);
            return { toIt, byIt };
        };

        const owner = await this.#api.login({ principal: 'bob', label: 'removes', ...toBaseUrls(c) });
        await this.#api.removeMember({ ...this.#proofRoom, actor: owner, memberClientId: session.clientId });
        const removedAtMs = performance.now();
        // Without a pause, so that the room is remembered from each read to the next.
        while (performance.now() < removedAtMs + ROOM_MEMORY_MS) {
            await sendBothWays({ count: 10, perSecond: 100 });
        }
        const after = await sendBothWays({ count: 100 });
        const [toItCounts, byItCounts] = await Promise.all([
            this.#waitUntilSettled(a, atStart[0], countSent(sentToIt)),
            this.#waitUntilSettled(b, atStart[1], countSent(sentByIt))
        ]);
        const others = await this.#expectWhole({ socket: onB, sent: after.toIt['fast-to-room'] });
        const deliveries = { toIt: readEachKind(removed, after.toIt), byIt: readEachKind(onB, after.byIt) };
        this.#result['removedMember'] = { ...deliveries, others, toItCounts, byItCounts };
        assertNoneArrived(deliveries.toIt, 'reached the removed member');
        assertNoneArrived(deliveries.byIt, 'of the removed member reached another');
        for (const { dropped } of [toItCounts.signals, toItCounts.fast, byItCounts.signals, byItCounts.fast]) {
            assert.ok(dropped['not-members'] > 0, 'messages past the removal were not counted');
        }
        removed.close();
    }

    /** A recipient that reads nothing is closed at the server's back-pressure bound, and delays no other. */
    async #proveStalledRecipient(plan: ManagedApiServerPlan, healthy: DirectMessageProofSocket): Promise<void> {
        const stalled = await this.#login('alice', 'stalled', plan);
        const socket = await openStalledProofSocket(
            await writeClusterProofSocketTarget({ api: this.#api, session: stalled, scope: this.#room })
        );
        const senders: DirectMessageProofSocket[] = [];
        for (let index = 0; index < 8; index += 1) {
            senders.push(await this.#connect('bob', `filling-${index}`, plan));
        }
        const { signals: before } = await this.#readCounts(plan);
        const filling = Promise.all(
            senders.map((sender) =>
                sender.sendMessages({
                    kind: 'signal',
                    recipientSessionId: stalled.sessionId,
                    count: 120,
                    perSecond: 15,
                    descriptionCharacters: LARGE_DESCRIPTION_CHARACTERS
                })
            )
        );
        const alongside = await senders[0]!.sendMessages({
            kind: 'signal',
            recipientSessionId: healthy.sessionId,
            count: 400,
            perSecond: 50
        });
        await filling;
        const delivery = await this.#expectWhole({ socket: healthy, sent: alongside });
        const counts = computeCountsSince((await this.#readCounts(plan)).signals, before);
        this.#result['stalledRecipient'] = { counts, healthy: delivery };
        assert.ok(
            counts.dropped['not-written'] + counts.dropped['recipient-not-here'] + counts.forwarded > 0,
            'the stalled socket took everything'
        );
        assert.ok(delivery.longestMs < UNAFFECTED_WITHIN_MS, `a healthy recipient waited ${delivery.longestMs} ms`);
        socket.destroy();
        senders.forEach((sender) => sender.close());
    }

    /**
     * B is stopped by the system for four seconds: A drops and counts what B does not take, and C notices nothing. Once
     * B runs again, nothing that was sent since it was stopped arrives, whether the link took it in the first second or
     * was down by then (D1488). Only what B had read before it was stopped may arrive; here nothing was sent so early.
     */
    async #proveFrozenProcess(
        senders: DirectMessageSenders,
        [, onB, onC]: readonly DirectMessageProofSocket[]
    ): Promise<void> {
        const { plans, controls } = this.#input;
        const [a, b] = plans as [ManagedApiServerPlan, ManagedApiServerPlan];
        const filling = await this.#connect('bob', 'to-frozen', a);
        const before = await this.#readCounts(a);
        await controls.suspend(b.port);
        const large = {
            recipientSessionId: onB!.sessionId,
            descriptionCharacters: LARGE_DESCRIPTION_CHARACTERS
        };
        const filled = Promise.all([
            filling.sendMessages({ ...large, kind: 'signal', count: 60, perSecond: 15 }),
            // As many as a sender may send of this size.
            filling.sendMessages({ ...large, kind: 'fast-to-member', count: 16, perSecond: 4 })
        ]);
        const healthy = await senders.sendEachKind({ recipientSessionId: onC!.sessionId, count: 800, perSecond: 200 });
        const delivery = await this.#expectEachKindWhole(onC!, healthy);
        const [signals, toMember] = await filled;
        const sent = countSent([healthy, { signal: signals, 'fast-to-member': toMember }]);
        const counts = await this.#waitUntilSettled(a, before, sent);
        await controls.resume(b.port);
        await this.#waitUntilLinked(plans);
        const recovered = await this.#expectEachKindWhole(
            onB!,
            await senders.sendEachKind({ recipientSessionId: onB!.sessionId, count: 100 })
        );
        const toFrozen = readEachKind(onB!, {
            signal: signals,
            'fast-to-member': toMember,
            'fast-to-room': healthy['fast-to-room']
        });
        this.#result['frozenProcess'] = { counts, healthy: delivery, toFrozen, recovered };
        for (const { dropped } of [counts.signals, counts.fast]) {
            assert.ok(dropped['link-full'] + dropped['link-down'] > 0, 'the frozen process took everything');
        }
        assertUnaffected(delivery);
        assertCountedOnEachLink(counts, sent);
        assertNoneArrived(toFrozen, 'arrived, though they were sent while the process stood still');
        filling.close();
    }

    /** B is killed: its recipient's messages are dropped and counted, and reach the recipient again from C. */
    async #proveKilledProcess(
        senders: DirectMessageSenders,
        [, onB, onC]: readonly DirectMessageProofSocket[]
    ): Promise<void> {
        const { plans, controls } = this.#input;
        const [a, b, c] = plans as [ManagedApiServerPlan, ManagedApiServerPlan, ManagedApiServerPlan];
        const before = await this.#readCounts(a);
        const underWay = senders.sendEachKind({ recipientSessionId: onC!.sessionId, count: 400, perSecond: 100 });
        await Bun.sleep(1_000);
        await controls.stop(b.port, 'crash');
        const other = await this.#connect('bob', 'to-killed', a);
        const toKilled = { recipientSessionId: onB!.sessionId };
        const lost = {
            signal: await other.sendMessages({ ...toKilled, kind: 'signal', count: 50 }),
            'fast-to-member': await other.sendMessages({ ...toKilled, kind: 'fast-to-member', count: 30 })
        };
        const healthy = await underWay;
        const delivery = await this.#expectEachKindWhole(onC!, healthy);
        const sent = countSent([healthy, lost]);
        const counts = await this.#waitUntilSettled(a, before, sent);
        const returned = await this.#connect('alice', 'returned', c);
        const afterReturn = await this.#expectEachKindWhole(
            returned,
            await this.#sendToJustJoined(senders, returned, { count: 100 })
        );
        this.#result['killedProcess'] = { counts, healthy: delivery, afterReturn };
        const { signals, fast } = countSent([lost]);
        assert.ok(counts.signals.dropped['link-down'] >= signals, 'signals to the killed process were not counted');
        assert.ok(counts.fast.dropped['link-down'] >= fast, 'fast messages to the killed process were not counted');
        assertUnaffected(delivery);
        assertCountedOnEachLink(counts, sent);
        returned.close();
        other.close();
    }

    /**
     * C stops in order with messages under way to it and to A, while the link to B, which was killed, is down: what no
     * link takes is counted, and the recipient on A does not wait. The stop fails unless C exits 0 in time. A then
     * serves alone.
     */
    async #proveStoppedProcess(
        senders: DirectMessageSenders,
        [onA, , onC]: readonly DirectMessageProofSocket[]
    ): Promise<void> {
        const { plans, controls } = this.#input;
        const [a, , stopping] = plans as [ManagedApiServerPlan, ManagedApiServerPlan, ManagedApiServerPlan];
        const before = await this.#readCounts(a);
        // Together as much as each sender may send.
        const underWay = Promise.all(
            [onC!, onA!].map(({ sessionId }) =>
                senders.sendEachKind({ recipientSessionId: sessionId, count: 200, perSecond: 100 })
            )
        );
        await Bun.sleep(500);
        const stopStartedAtMs = performance.now();
        await controls.stop(stopping.port, 'graceful');
        const stopMs = Math.round(performance.now() - stopStartedAtMs);
        const [sent, sentOnA] = await underWay as [DirectMessageSenders.Sent, DirectMessageSenders.Sent];
        const healthy = await this.#expectEachKindWhole(onA!, sentOnA);
        const counts = await this.#waitUntilSettled(a, before, countSent([sent, sentOnA]));
        const duringStop = readEachKind(onC!, sent);
        const beforeStop = mapEachKind((kind) =>
            onC!.readDelivery(sent[kind].filter(({ sentAtMs }) => sentAtMs < stopStartedAtMs - ARRIVES_BEFORE_STOP_MS))
        );
        const alone = await this.#expectEachKindWhole(
            onA!,
            await senders.sendEachKind({ recipientSessionId: onA!.sessionId, count: 100 })
        );
        this.#result['stoppedProcess'] = { stopMs, counts, healthy, beforeStop, duringStop, alone };
        assertUnaffected(healthy);
        // Of what is for A, only a message to the whole room has a recipient elsewhere too.
        assertCountedOnEachLink(counts, countSent([sent, { 'fast-to-room': sentOnA['fast-to-room'] }]));
        for (const [kind, delivery] of Object.entries(beforeStop)) {
            assert.ok(delivery.sent > 0, `${kind}: no message was sent before the stop`);
            assert.equal(delivery.arrived, delivery.sent, `${kind}: messages sent before the stop were lost`);
        }
        for (const delivery of Object.values(duringStop)) {
            assert.deepEqual([delivery.repeated, delivery.outOfOrder], [0, 0]);
        }
        Object.values(senders.sockets).forEach((socket) => socket.assertOpen());
    }

    async #expectEachKindWhole(
        socket: DirectMessageProofSocket,
        sent: DirectMessageSenders.Sent
    ): Promise<Deliveries> {
        await Promise.all(Object.values(sent).map((ofKind) => this.#expectWhole({ socket, sent: ofKind })));
        return readEachKind(socket, sent);
    }

    async #expectWhole({ socket, sent }: Expected): Promise<DirectMessageProofSocket.Delivery> {
        await waitForProofCondition(
            () => socket.readDelivery(sent).arrived === sent.length,
            `${sent.length} messages to arrive`
        ).catch((cause) => {
            throw new Error(`Arrived: ${JSON.stringify(socket.readDelivery(sent))}`, { cause });
        });
        const delivery = socket.readDelivery(sent);
        assert.deepEqual([delivery.repeated, delivery.outOfOrder], [0, 0], JSON.stringify(delivery));
        return delivery;
    }

    /**
     * A message to the whole room goes to the members of the room as it is remembered, up to a second old (D1426). One to
     * a member who just joined waits for a new read, so once it arrived the room of either is one with that member. The
     * signals wait for nothing: one to a member the remembered room does not show has the room read again.
     */
    async #sendToJustJoined(
        senders: DirectMessageSenders,
        socket: DirectMessageProofSocket,
        pace: DirectMessageSenders.Pace
    ): Promise<DirectMessageSenders.Sent> {
        const batch = { ...pace, recipientSessionId: socket.sessionId };
        const sendFast = async (): Promise<Omit<DirectMessageSenders.Sent, 'signal'>> => {
            const first = await senders.sockets['fast-to-member'].sendMessages({
                kind: 'fast-to-member',
                recipientSessionId: socket.sessionId,
                count: 1
            });
            await this.#expectWhole({ socket, sent: first });
            const sent = await senders.sendFast(batch);
            return { ...sent, 'fast-to-member': [...first, ...sent['fast-to-member']] };
        };
        const [signal, fast] = await Promise.all([senders.sendSignals(batch), sendFast()]);
        return { signal, ...fast };
    }

    /** Waits until so many messages reached the process since, and none of them waits any more; answers what became of them. */
    async #waitUntilSettled(
        plan: ManagedApiServerPlan,
        before: CountsByDelivery,
        sent: SentByDelivery
    ): Promise<CountsByDelivery> {
        const isSettled = ({ accepted, waiting }: AdminOperationsDirectMessageCounts, count: number): boolean =>
            accepted === count && waiting.messages === 0;
        const readSince = async (): Promise<CountsByDelivery> => {
            const { signals, fast } = await this.#readCounts(plan);
            return {
                signals: {
                    ...computeCountsSince(signals, before.signals),
                    lateRoomReads: signals.lateRoomReads - before.signals.lateRoomReads
                },
                fast: computeCountsSince(fast, before.fast)
            };
        };
        let counts = await readSince();
        await waitForProofCondition(async () => {
            counts = await readSince();
            return isSettled(counts.signals, sent.signals) && isSettled(counts.fast, sent.fast);
        }, `${JSON.stringify(sent)} messages to settle on ${plan.port}`);
        return counts;
    }

    async #readCounts(plan: ManagedApiServerPlan): Promise<CountsByDelivery> {
        const { rtcSignals, fastMessages } = await this.#realtime.read(plan);
        return { signals: rtcSignals.counts, fast: fastMessages.counts };
    }

    async #waitUntilLinked(plans: readonly ManagedApiServerPlan[]): Promise<void> {
        await this.#realtime.waitUntil(
            plans,
            ({ replicaLinks }) => countUpReplicaLinks(replicaLinks) === plans.length - 1,
            LINKED_WITHIN_MS
        );
    }

    async #connect(
        principal: ProofPrincipal,
        label: string,
        plan: ManagedApiServerPlan
    ): Promise<DirectMessageProofSocket> {
        return await this.#openOn(await this.#login(principal, label, plan), plan);
    }

    async #login(principal: ProofPrincipal, label: string, plan: ManagedApiServerPlan): Promise<ProofSession> {
        const session = await this.#api.login({ principal, label, ...toBaseUrls(plan) });
        await this.#api.connectPresence({ ...this.#proofRoom, actor: session });
        return session;
    }

    /** The senders' principal owns the room; the recipients' and that of the member who is removed are members of it. */
    async #createRoom(plan: ManagedApiServerPlan): Promise<void> {
        const owner = await this.#api.login({ principal: 'bob', label: 'owner', ...toBaseUrls(plan) });
        await this.#api.createGroup({ ...this.#proofRoom, owner });
        for (const principal of ['alice', 'admin'] as const) {
            const member = await this.#api.login({ principal, label: 'member', ...toBaseUrls(plan) });
            await this.#api.activateMember({ ...this.#proofRoom, actor: member, memberClientId: member.clientId });
        }
    }

    async #openOn(session: ProofSession, plan: ManagedApiServerPlan): Promise<DirectMessageProofSocket> {
        return await DirectMessageProofSocket.open({
            api: this.#api,
            session: { ...session, ...toBaseUrls(plan) },
            room: this.#room
        });
    }
}

function toBaseUrls({ baseUrl }: ManagedApiServerPlan): Pick<ProofSession, 'apiBaseUrl' | 'wsBaseUrl'> {
    return { apiBaseUrl: baseUrl, wsBaseUrl: baseUrl.replace(/^http/u, 'ws') };
}

function computeCountsSince(
    after: AdminOperationsDirectMessageCounts,
    before: AdminOperationsDirectMessageCounts
): AdminOperationsDirectMessageCounts {
    const dropped = Object.fromEntries(
        Object.entries(after.dropped).map(([reason, count]) => [
            reason,
            count - before.dropped[reason as keyof AdminOperationsDirectMessageCounts['dropped']]
        ])
    ) as AdminOperationsDirectMessageCounts['dropped'];
    return {
        accepted: after.accepted - before.accepted,
        received: after.received - before.received,
        written: after.written - before.written,
        forwarded: after.forwarded - before.forwarded,
        notHere: after.notHere - before.notHere,
        dropped,
        // What waits is of the moment it was read at.
        waiting: after.waiting
    };
}

function readEachKind(socket: DirectMessageProofSocket, sent: DirectMessageSenders.Sent): Deliveries {
    return mapEachKind((kind) => socket.readDelivery(sent[kind]));
}

function countSent(batches: readonly Partial<DirectMessageSenders.Sent>[]): SentByDelivery {
    const count = (kind: ProofDirectMessageKind): number =>
        batches.reduce((total, batch) => total + (batch[kind]?.length ?? 0), 0);
    return { signals: count('signal'), fast: count('fast-to-member') + count('fast-to-room') };
}

/** Every link of the process took each message that has a recipient elsewhere, or it was counted why not. */
function assertCountedOnEachLink(counts: CountsByDelivery, sentElsewhere: SentByDelivery): void {
    for (const delivery of ['signals', 'fast'] as const) {
        const { forwarded, dropped } = counts[delivery];
        const sent = sentElsewhere[delivery];
        assert.equal(
            forwarded + dropped['link-down'] + dropped['link-full'],
            sent * LINKS_OF_A_PROCESS,
            `${delivery}: ${sent} messages, each to ${LINKS_OF_A_PROCESS} links: ${forwarded} sent, ${
                JSON.stringify(dropped)
            }`
        );
    }
}

function assertUnaffected(deliveries: Deliveries): void {
    for (const [kind, { longestMs }] of Object.entries(deliveries)) {
        assert.ok(longestMs < UNAFFECTED_WITHIN_MS, `${kind}: the healthy process waited ${longestMs} ms`);
    }
}

function assertNoneArrived(deliveries: Deliveries, how: string): void {
    for (const [kind, { sent, arrived }] of Object.entries(deliveries)) {
        assert.ok(sent > 0, `${kind}: no message was sent that could have arrived`);
        assert.equal(arrived, 0, `${kind}: ${arrived} of ${sent} messages ${how}`);
    }
}
