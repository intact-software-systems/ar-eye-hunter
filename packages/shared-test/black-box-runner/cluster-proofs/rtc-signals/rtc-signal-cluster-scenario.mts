import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import postgres from 'postgres';

import type { AdminOperationsRealtimeResponse } from '@shared/api/admin-operations-types.ts';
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
import { openStalledProofSocket } from './open-stalled-proof-socket.mts';
import {
    computeDatabaseActivitySince,
    DATABASE_ACTIVITY_SETTLE_MS,
    readDatabaseActivity
} from './read-database-activity.mts';
import { RtcSignalProofSocket } from './rtc-signal-proof-socket.mts';

const LINKED_WITHIN_MS = 5_000;
/** The largest description that, with its envelope, still fits a client's frame of 64 KiB. */
const LARGE_DESCRIPTION_CHARACTERS = 60_000;
/** What the two senders of the database's window send in it together, each at the 200 a second a connection may. */
const ACTIVITY_SIGNALS = 2_000;
const ACTIVITY_WINDOW_MS = 5_000;
/** Of the signals sent while their recipient moves, the part that at least arrives: at 100 a second, 100 ms of them. */
const MOVE_ARRIVES_AT_LEAST = 0.95;
/** A signal sent this long before its recipient's process is told to stop has arrived there. */
const ARRIVES_BEFORE_STOP_MS = 100;
const FLOOD = 1_000;
/** No signal to a healthy process waits for one that is stopped; the rest is room for a loaded machine. */
const UNAFFECTED_WITHIN_MS = 500;

type Counts = AdminOperationsRealtimeResponse['rtcSignals']['counts'];

/** A socket of the session that receives, and what it is to have taken of a batch. */
interface Expected {
    readonly socket: RtcSignalProofSocket;
    readonly sent: readonly RtcSignalProofSocket.SentSignal[];
}

/**
 * RTC signals between API processes that share only PostgreSQL and their replica links: from a sender on A to a
 * recipient on A, B or C, then while a recipient moves, while a process is frozen, killed and stopped, and past the
 * limits of a sender and of a recipient that reads nothing.
 */
export class RtcSignalClusterScenario {
    readonly #input: ManagedClusterProof.ScenarioInput;
    readonly #api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });
    /** The room every signal names; each session of the proof is live in it. */
    readonly #room: GroupRef = {
        applicationId: 'rtc-signal-proof',
        workspaceId: crypto.randomUUID(),
        groupId: 'proof-room'
    };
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
            const recipients = await Promise.all([
                this.#connect('alice', 'on-a', onA),
                this.#connect('alice', 'on-b', onB),
                this.#connect('alice', 'on-c', onC)
            ]);
            await this.#proveEachProcess(sender, recipients);
            await this.#proveNoDatabaseActivity(onA, sender, recipients[1]!);
            await this.#proveSenderLimits(onA, recipients[1]!);
            await this.#proveMove(sender, onB, onC);
            await this.#proveStalledRecipient(onB, recipients[1]!);
            await this.#proveFrozenProcess(sender, recipients);
            await this.#proveKilledProcess(sender, recipients);
            await this.#proveStoppedProcess(sender, recipients);
        }
        finally {
            await this.#sql.end();
            await writeFile(join(artifactDir, 'rtc-signal-cluster-result.json'), JSON.stringify(this.#result, null, 2));
            console.log(JSON.stringify(this.#result));
        }
    }

    /** A burst to three processes at once, and one signal as large as a client may send. */
    async #proveEachProcess(
        sender: RtcSignalProofSocket,
        recipients: readonly RtcSignalProofSocket[]
    ): Promise<void> {
        const bursts = await Promise.all(
            recipients.map(async (socket) => ({
                socket,
                sent: await sender.sendSignals({ recipientSessionId: socket.sessionId, count: 100 })
            }))
        );
        this.#result['burst'] = await Promise.all(bursts.map((burst) => this.#expectWhole(burst)));
        const large = await Promise.all(
            recipients.map(async (socket) => ({
                socket,
                sent: await sender.sendSignals({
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
        sender: RtcSignalProofSocket,
        recipient: RtcSignalProofSocket
    ): Promise<void> {
        const senders = [sender, await this.#connect('bob', 'second-sender', plan)];
        await Bun.sleep(DATABASE_ACTIVITY_SETTLE_MS);
        const atStart = await readDatabaseActivity(this.#sql);
        await Bun.sleep(ACTIVITY_WINDOW_MS + DATABASE_ACTIVITY_SETTLE_MS);
        const beforeSignals = await readDatabaseActivity(this.#sql);
        const windowEnd = Bun.sleep(ACTIVITY_WINDOW_MS + DATABASE_ACTIVITY_SETTLE_MS);
        await Promise.all(senders.map(async (each) => {
            const sent = await each.sendSignals({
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
    async #proveSenderLimits(plan: ManagedApiServerPlan, recipient: RtcSignalProofSocket): Promise<void> {
        const flooding = await this.#connect('bob', 'flooding', plan);
        const before = await this.#realtime.read(plan);
        const startedAtMs = performance.now();
        const sent = await flooding.sendSignals({ recipientSessionId: recipient.sessionId, count: FLOOD });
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
            sent: await flooding.sendSignals({ recipientSessionId: recipient.sessionId, count: 20, perSecond: 50 })
        });
        flooding.close();
    }

    /**
     * A recipient connects on another process under traffic: nothing twice on a socket, nearly all of it on one of the
     * two, and all of it once settled.
     */
    async #proveMove(
        sender: RtcSignalProofSocket,
        from: ManagedApiServerPlan,
        to: ManagedApiServerPlan
    ): Promise<void> {
        const session = await this.#login('alice', 'moving', from);
        const older = await this.#openOn(session, from);
        const underWay = sender.sendSignals({ recipientSessionId: session.sessionId, count: 200, perSecond: 100 });
        await Bun.sleep(1_000);
        const newer = await this.#openOn(session, to);
        await older.waitForClose();
        const sent = await underWay;
        await Bun.sleep(1_000);
        const deliveries = [older.readDelivery(sent), newer.readDelivery(sent)];
        const settled = await this.#expectWhole({
            socket: newer,
            sent: await sender.sendSignals({ recipientSessionId: session.sessionId, count: 100 })
        });
        this.#result['move'] = { deliveries, settled };
        for (const delivery of deliveries) {
            assert.deepEqual([delivery.repeated, delivery.outOfOrder], [0, 0]);
        }
        const arrived = sent.filter((signal) => older.hasTaken(signal) || newer.hasTaken(signal)).length;
        assert.ok(arrived >= sent.length * MOVE_ARRIVES_AT_LEAST, `${arrived} of ${sent.length} arrived over the move`);
        newer.close();
    }

    /** A recipient that reads nothing is closed at the server's back-pressure bound, and delays no other. */
    async #proveStalledRecipient(plan: ManagedApiServerPlan, healthy: RtcSignalProofSocket): Promise<void> {
        const stalled = await this.#login('alice', 'stalled', plan);
        const socket = await openStalledProofSocket(
            await writeClusterProofSocketTarget({ api: this.#api, session: stalled, scope: this.#room })
        );
        const senders: RtcSignalProofSocket[] = [];
        for (let index = 0; index < 8; index += 1) {
            senders.push(await this.#connect('bob', `filling-${index}`, plan));
        }
        const before = (await this.#realtime.read(plan)).rtcSignals.counts;
        const filling = Promise.all(
            senders.map((sender) =>
                sender.sendSignals({
                    recipientSessionId: stalled.sessionId,
                    count: 120,
                    perSecond: 15,
                    descriptionCharacters: LARGE_DESCRIPTION_CHARACTERS
                })
            )
        );
        const alongside = await senders[0]!.sendSignals({
            recipientSessionId: healthy.sessionId,
            count: 400,
            perSecond: 50
        });
        await filling;
        const delivery = await this.#expectWhole({ socket: healthy, sent: alongside });
        const counts = computeCountsSince((await this.#realtime.read(plan)).rtcSignals.counts, before);
        this.#result['stalledRecipient'] = { counts, healthy: delivery };
        assert.ok(
            counts.dropped['not-written'] + counts.dropped['recipient-not-here'] + counts.forwarded > 0,
            'the stalled socket took everything'
        );
        assert.ok(delivery.longestMs < UNAFFECTED_WITHIN_MS, `a healthy recipient waited ${delivery.longestMs} ms`);
        socket.destroy();
        senders.forEach((sender) => sender.close());
    }

    /** B is stopped by the system for four seconds: A drops what B does not take, and C notices nothing. */
    async #proveFrozenProcess(
        sender: RtcSignalProofSocket,
        [, onB, onC]: readonly RtcSignalProofSocket[]
    ): Promise<void> {
        const { plans, controls } = this.#input;
        const [a, b] = plans as [ManagedApiServerPlan, ManagedApiServerPlan];
        const filling = await this.#connect('bob', 'to-frozen', a);
        const before = (await this.#realtime.read(a)).rtcSignals.counts;
        await controls.suspend(b.port);
        const lost = filling.sendSignals({
            recipientSessionId: onB!.sessionId,
            count: 60,
            perSecond: 15,
            descriptionCharacters: LARGE_DESCRIPTION_CHARACTERS
        });
        const healthy = await sender.sendSignals({ recipientSessionId: onC!.sessionId, count: 800, perSecond: 200 });
        const delivery = await this.#expectWhole({ socket: onC!, sent: healthy });
        const sentToFrozen = await lost;
        const counts = computeCountsSince((await this.#realtime.read(a)).rtcSignals.counts, before);
        await controls.resume(b.port);
        await this.#waitUntilLinked(plans);
        const recovered = await this.#expectWhole({
            socket: onB!,
            sent: await sender.sendSignals({ recipientSessionId: onB!.sessionId, count: 100 })
        });
        this.#result['frozenProcess'] = {
            counts,
            healthy: delivery,
            toFrozen: onB!.readDelivery(sentToFrozen),
            recovered
        };
        assert.ok(counts.dropped['link-full'] + counts.dropped['link-down'] > 0, 'the frozen process took everything');
        assert.ok(delivery.longestMs < UNAFFECTED_WITHIN_MS, `the healthy process waited ${delivery.longestMs} ms`);
        filling.close();
    }

    /** B is killed: its recipient's signals are dropped and counted, and reach the recipient again from C. */
    async #proveKilledProcess(
        sender: RtcSignalProofSocket,
        [, onB, onC]: readonly RtcSignalProofSocket[]
    ): Promise<void> {
        const { plans, controls } = this.#input;
        const [a, b, c] = plans as [ManagedApiServerPlan, ManagedApiServerPlan, ManagedApiServerPlan];
        const before = (await this.#realtime.read(a)).rtcSignals.counts;
        const healthy = sender.sendSignals({ recipientSessionId: onC!.sessionId, count: 400, perSecond: 100 });
        await Bun.sleep(1_000);
        await controls.stop(b.port, 'crash');
        const other = await this.#connect('bob', 'to-killed', a);
        await other.sendSignals({ recipientSessionId: onB!.sessionId, count: 50 });
        const delivery = await this.#expectWhole({ socket: onC!, sent: await healthy });
        const counts = computeCountsSince((await this.#realtime.read(a)).rtcSignals.counts, before);
        const returned = await this.#connect('alice', 'returned', c);
        const afterReturn = await this.#expectWhole({
            socket: returned,
            sent: await other.sendSignals({ recipientSessionId: returned.sessionId, count: 100 })
        });
        this.#result['killedProcess'] = { counts, healthy: delivery, afterReturn };
        assert.ok(counts.dropped['link-down'] >= 50, 'signals to the killed process were not counted');
        assert.ok(delivery.longestMs < UNAFFECTED_WITHIN_MS, `the healthy process waited ${delivery.longestMs} ms`);
        returned.close();
        other.close();
    }

    /** C stops in order with signals under way; its stop fails unless it exits 0 in time. A then serves alone. */
    async #proveStoppedProcess(
        sender: RtcSignalProofSocket,
        [onA, , onC]: readonly RtcSignalProofSocket[]
    ): Promise<void> {
        const { plans, controls } = this.#input;
        const stopping = plans[2]!;
        const underWay = sender.sendSignals({ recipientSessionId: onC!.sessionId, count: 400, perSecond: 200 });
        await Bun.sleep(500);
        const stopStartedAtMs = performance.now();
        await controls.stop(stopping.port, 'graceful');
        const stopMs = Math.round(performance.now() - stopStartedAtMs);
        const sent = await underWay;
        const duringStop = onC!.readDelivery(sent);
        const beforeStop = onC!.readDelivery(
            sent.filter(({ sentAtMs }) => sentAtMs < stopStartedAtMs - ARRIVES_BEFORE_STOP_MS)
        );
        const alone = await this.#expectWhole({
            socket: onA!,
            sent: await sender.sendSignals({ recipientSessionId: onA!.sessionId, count: 100 })
        });
        this.#result['stoppedProcess'] = { stopMs, beforeStop, duringStop, alone };
        assert.ok(beforeStop.sent > 0);
        assert.equal(beforeStop.arrived, beforeStop.sent, 'signals sent before the stop were lost');
        assert.deepEqual([duringStop.repeated, duringStop.outOfOrder], [0, 0]);
        sender.assertOpen();
    }

    async #expectWhole({ socket, sent }: Expected): Promise<RtcSignalProofSocket.Delivery> {
        await waitForProofCondition(
            () => socket.readDelivery(sent).arrived === sent.length,
            `${sent.length} signals to arrive`
        );
        const delivery = socket.readDelivery(sent);
        assert.deepEqual([delivery.repeated, delivery.outOfOrder], [0, 0], JSON.stringify(delivery));
        return delivery;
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
    ): Promise<RtcSignalProofSocket> {
        return await this.#openOn(await this.#login(principal, label, plan), plan);
    }

    async #login(principal: ProofPrincipal, label: string, plan: ManagedApiServerPlan): Promise<ProofSession> {
        const session = await this.#api.login({ principal, label, ...toBaseUrls(plan) });
        await this.#api.connectPresence({ ...this.#room, proofId: 'proof-room', actor: session });
        return session;
    }

    /** The senders' principal owns the room, and the recipients' is a member of it. */
    async #createRoom(plan: ManagedApiServerPlan): Promise<void> {
        const room = { ...this.#room, proofId: 'proof-room' };
        const owner = await this.#api.login({ principal: 'bob', label: 'owner', ...toBaseUrls(plan) });
        const member = await this.#api.login({ principal: 'alice', label: 'member', ...toBaseUrls(plan) });
        await this.#api.createGroup({ ...room, owner });
        await this.#api.activateMember({ ...room, actor: member, memberClientId: member.clientId });
    }

    async #openOn(session: ProofSession, plan: ManagedApiServerPlan): Promise<RtcSignalProofSocket> {
        return await RtcSignalProofSocket.open({
            api: this.#api,
            session: { ...session, ...toBaseUrls(plan) },
            room: this.#room
        });
    }
}

function toBaseUrls({ baseUrl }: ManagedApiServerPlan): Pick<ProofSession, 'apiBaseUrl' | 'wsBaseUrl'> {
    return { apiBaseUrl: baseUrl, wsBaseUrl: baseUrl.replace(/^http/u, 'ws') };
}

function computeCountsSince(after: Counts, before: Counts): Counts {
    const dropped = Object.fromEntries(
        Object.entries(after.dropped).map(([reason, count]) => [
            reason,
            count - before.dropped[reason as keyof Counts['dropped']]
        ])
    ) as Counts['dropped'];
    return {
        accepted: after.accepted - before.accepted,
        received: after.received - before.received,
        written: after.written - before.written,
        forwarded: after.forwarded - before.forwarded,
        notHere: after.notHere - before.notHere,
        dropped,
        // What waits is of the moment it was read at.
        waiting: after.waiting,
        lateRoomReads: after.lateRoomReads - before.lateRoomReads
    };
}
