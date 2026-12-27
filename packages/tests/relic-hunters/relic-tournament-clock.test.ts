import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import {
    createRelicGame,
    RELIC_PROTOCOL_VERSION,
    toRelicPlannedRound,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';
import { decodeRelicGameCommand } from '@relic-hunters/server/relic-game-mutation-service.ts';
import type { RelicGameMutationService } from '@relic-hunters/server/relic-game-mutation-service.ts';
import { installRelicTournamentClock } from '@relic-hunters/server/relic-tournament-deadline.ts';
import { advanceRelicTournamentClock, startRelicTournament } from '@relic-hunters/src/tournament-expedition.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { createAppInboxTestResilience } from '../shared-server/rallar-system/app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { prepareGameWrite } from './relic-game-database-fixture.ts';
import { createRelicGameInboxFixture } from './relic-game-inbox-fixture.ts';
import { createTournamentGameFixture, readTournamentGameSnapshots, type TournamentGameFixture } from './relic-tournament-database-fixture.ts';

const start = 1700000000000;
const players = ['alice', 'bob'] as const;

describe('Native Relic tournament clock', () => {
    it('starts the two checked-in accounts using native admission and frozen rules', () => {
        const state = startRelicTournament('match-room', players, start);
        expect(state.phase).toBe('planning');
        expect(state.players.map((player) => player.playerId)).toEqual(players);
        expect(state.roundTimeLimitMs).toBe(60000);
        expect(state.maxRounds).toBe(10);
    });
    it('resolves the round at the shown end for a delivery saved before rounds waited, and leaves stale ones harmless', () => {
        const state = startRelicTournament('match-room', players, start);
        const clock = { phase: 'planning' as const, round: 1, dueAtEpochMs: start + 60000 };
        expect(advanceRelicTournamentClock(state, clock, start + 59999)).toBe(state);
        const review = advanceRelicTournamentClock(state, clock, clock.dueAtEpochMs);
        expect(review.phase).toBe('review');
        expect(review.pendingActions).toEqual([]);
        expect(advanceRelicTournamentClock(review, clock, start + 70000)).toBe(review);
    });
    it('finishes a finite native expedition without either browser remaining connected', () => {
        let state = startRelicTournament('match-room', players, start);
        for (let round = 1; round <= 10; round++) {
            const planning = { phase: 'planning' as const, round, dueAtEpochMs: state.updatedAtEpochMs + 60000 };
            state = advanceRelicTournamentClock(state, planning, planning.dueAtEpochMs);
            const review = { phase: 'review' as const, round, dueAtEpochMs: state.updatedAtEpochMs + 10000 };
            expect(advanceRelicTournamentClock(state, review, review.dueAtEpochMs - 1)).toBe(state);
            state = advanceRelicTournamentClock(state, review, review.dueAtEpochMs);
            if (state.phase === 'finished') {
                break;
            }
        }
        expect(state.phase).toBe('finished');
        expect(state.players).toHaveLength(2);
        expect(state.players.every((player) => Number.isFinite(player.score))).toBe(true);
    });
    it('does not turn an ordinary lobby into a tournament through a round delivery', () => {
        const lobby = createRelicGame('room', 'room', start);
        expect(advanceRelicTournamentClock(lobby, { phase: 'planning', round: 1, dueAtEpochMs: start }, start)).toBe(lobby);
    });
});

describe('Relic durable tournament transitions', () => {
    it('starts and completes through the same guarded mutation service with no authenticated clock actor', async () => {
        const game = await createTournamentGameFixture();
        try {
            let clock: RelicGameMutationService.ClockCommand['clock'] = { phase: 'start', round: 1, dueAtEpochMs: game.nowEpochMs };
            for (let step = 0; step < 21; step++) {
                game.nowEpochMs = clock.dueAtEpochMs;
                const command = toClockCommand(game, crypto.randomUUID(), clock);
                const read = await game.service.read(game.service.capture(command, null, 'relic-clock'));
                const attempt = { ...read, attemptCount: 1, traceId: 'relic-clock-test' };
                const computed = game.service.compute(attempt);
                expect(computed.result.status).toBe('applied');
                expect(game.service.validate(attempt, computed)).toEqual([]);
                await game.storage.sql.begin((transaction) => game.service.write(transaction, computed));
                const snapshot = await game.service.readCurrentSnapshot(game.command, 'relic-clock');
                expect(snapshot?.players.map((player) => player.playerId)).toEqual(game.binding.principalIds);
                if (snapshot!.phase === 'finished') {
                    break;
                }
                clock = readScheduledClock(computed);
                expect(clock).toEqual({
                    phase: snapshot!.phase,
                    round: snapshot!.round,
                    dueAtEpochMs: snapshot!.updatedAtEpochMs + (snapshot!.phase === 'planning' ? 65_000 : 10_000)
                });
            }
            const stored = await game.tournaments.read(game.binding);
            expect(stored.attempt?.status).toBe('finished');
            expect(stored.attempt?.binding).toEqual(game.binding);
            const pushed = (await readTournamentGameSnapshots(game)).filter((snapshot) => snapshot.phase === 'finished');
            expect(pushed.length).toBeGreaterThan(0);
            for (const snapshot of pushed) {
                expect(snapshot.tournament, 'committed native clock completion must push finished participation')
                    .toEqual({ binding: game.binding, status: 'finished' });
            }
            expect(stored.result?.standings).toHaveLength(2);
        }
        finally {
            await game.storage.close();
        }
    }, 20000);
});

it('recovers a persisted round deadline on a cold worker and replays it without another native transition', async () => {
    const game = await createTournamentGameFixture();
    try {
        const producer = createRelicGameInboxFixture(game, {});
        const start = toClockCommand(game, 'start-after-bracket-commit', { phase: 'start', round: 1, dueAtEpochMs: game.nowEpochMs });
        await producer.inbox.enqueueTournamentClock(start, 'clock-start-test');
        await drainInbox(producer.reader);
        const before = (await game.data.read(game.ref))[0].entry!;
        const clocks = await readRoundClocks(game);
        expect(clocks).toHaveLength(1);
        const [deadline] = clocks;
        game.nowEpochMs = deadline.clock.dueAtEpochMs;
        const cold = startRelicClockWorker(game);
        await deliverRoundClock(game, cold.outbox);
        await drainInbox(cold.reader);
        expect((await game.service.readCurrentSnapshot(game.command, 'relic-clock'))?.phase).toBe('review');
        const after = (await game.data.read(game.ref))[0].entry!;
        expect(after.revision).toBe(before.revision + 1);
        game.nowEpochMs += 1;
        await cold.inbox.enqueueTournamentClock(deadline, 'clock-redelivery-test');
        await drainInbox(cold.reader);
        expect((await game.data.read(game.ref))[0].entry!.revision).toBe(after.revision);
    }
    finally {
        await game.storage.close();
    }
}, 20000);

it.each(['applied', 'refused'] as const)('closes the round at its deadline beside a request of the same id that was %s', async (status) => {
    const game = await createTournamentGameFixture();
    try {
        const { inbox, reader, outbox } = startRelicClockWorker(game);
        const startClock = toClockCommand(game, 'start-after-bracket-commit', { phase: 'start', round: 1, dueAtEpochMs: game.nowEpochMs });
        await inbox.enqueueTournamentClock(startClock, 'clock-start-test');
        await drainInbox(reader);
        const [roundClock] = await readRoundClocks(game);
        const round = (await game.service.readCurrentSnapshot(game.command, 'relic-clock'))!;
        const request: RelicGameMutationService.CommandInput = status === 'applied'
            ? toOwnerPlan(game, round, roundClock.requestId)
            : { ...game.command, operation: 'reset', requestId: roundClock.requestId };
        expect((await submitRelicRequest(game, { inbox, reader }, request)).status).toBe(status);

        game.nowEpochMs = roundClock.clock.dueAtEpochMs;
        await deliverRoundClock(game, outbox);
        await drainInbox(reader);

        expect((await game.service.readCurrentSnapshot(game.command, 'relic-clock'))?.phase).toBe('review');
        expect((await submitRelicRequest(game, { inbox, reader }, request)).status).toBe(status);
    }
    finally {
        await game.storage.close();
    }
}, 20_000);

it('answers each hunter\'s request and its repeats by that hunter\'s own first result', async () => {
    const game = await createTournamentGameFixture();
    try {
        const worker = startRelicClockWorker(game);
        await worker.inbox.enqueueTournamentClock(
            toClockCommand(game, 'start-after-bracket-commit', { phase: 'start', round: 1, dueAtEpochMs: game.nowEpochMs }),
            'clock-start-test'
        );
        await drainInbox(worker.reader);
        const round = (await game.service.readCurrentSnapshot(game.command, 'relic-clock'))!;
        const byOwner = toOwnerPlan(game, round, 'shared-request');
        const byGuest: RelicGameMutationService.CommandInput = {
            ...game.command,
            operation: 'reset',
            requestId: 'shared-request',
            actor: { clientId: game.guest.clientId, sessionId: game.guest.sessionId, issuedAtEpochMs: game.guest.issuedAtEpochMs }
        };

        expect((await submitRelicRequest(game, worker, byGuest)).status).toBe('refused');
        expect((await submitRelicRequest(game, worker, byOwner)).status).toBe('applied');

        const saved = await game.data.read(game.ref);
        expect((await submitRelicRequest(game, worker, byGuest)).status).toBe('refused');
        expect((await submitRelicRequest(game, worker, byOwner)).status).toBe('applied');
        expect(await game.data.read(game.ref)).toEqual(saved);
    }
    finally {
        await game.storage.close();
    }
}, 20_000);

it('counts a plan that arrives 4.9 s after the round\'s time, and skips the hunter who sends none', async () => {
    const game = await createTournamentGameFixture();
    try {
        const started = await runTournamentClock(game, { phase: 'start', round: 1, dueAtEpochMs: game.nowEpochMs });
        const round = (await game.service.readCurrentSnapshot(game.command, 'relic-clock'))!;
        const roundClock = readScheduledClock(started);
        const lastPlanAtEpochMs = round.roundStartedAtEpochMs! + 64_900;
        await holdPresence(game, lastPlanAtEpochMs + 60_000);
        const events = [
            { atEpochMs: roundClock.dueAtEpochMs, run: async () => (await runTournamentClock(game, roundClock)).result.status },
            { atEpochMs: lastPlanAtEpochMs, run: () => submitOwnerPlan(game, round) }
        ].toSorted((left, right) => left.atEpochMs - right.atEpochMs);

        const statuses: string[] = [];
        for (const event of events) {
            game.nowEpochMs = event.atEpochMs;
            statuses.push(await event.run());
        }

        expect(statuses).toEqual(['applied', 'applied']);
        const review = await game.service.readCurrentSnapshot(game.command, 'relic-clock');
        expect(review?.phase).toBe('review');
        expect(review?.players.map((player) => player.roomId)).toEqual(['hallway', 'entrance']);
        expect(review?.events.map((event) => event.message)).toContain('The round timer expired. Missing plans skipped: guest.');
    }
    finally {
        await game.storage.close();
    }
}, 20_000);

type RelicClockWorker = ReturnType<typeof startRelicClockWorker>;

function startRelicClockWorker(game: TournamentGameFixture) {
    const { inbox, reader, resources } = createRelicGameInboxFixture(game, {});
    const outbox = new OutboxQueueReader(new PSqlQueueBox(resources, () => Temporal.Instant.fromEpochMilliseconds(game.nowEpochMs)));
    installRelicTournamentClock({ outbox, inbox, nowEpochMs: () => game.nowEpochMs });
    return { inbox, reader, outbox };
}

function toClockCommand(
    game: TournamentGameFixture,
    requestId: string,
    clock: RelicGameMutationService.ClockCommand['clock']
): RelicGameMutationService.ClockCommand {
    return { operation: 'tournament-clock', gameId: game.ref.groupId, requestId, actor: null, authorization: 'tournament', move: null, clock };
}

async function drainInbox(reader: InboxQueueReader): Promise<void> {
    await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
}

async function submitRelicRequest(
    game: TournamentGameFixture,
    { inbox, reader }: Pick<RelicClockWorker, 'inbox' | 'reader'>,
    request: RelicGameMutationService.CommandInput
): Promise<RelicGameMutationService.Result> {
    const admission = await inbox.enqueue(request, () => Promise.reject(new Error(`${game.ref.groupId} already has its state`)));
    await drainInbox(reader);
    return await inbox.wait(admission);
}

async function readRoundClocks(game: TournamentGameFixture): Promise<readonly RelicGameMutationService.ClockCommand[]> {
    const rows = await game.storage.sql<{ resource: string; }[]>`
        select ri_resource as resource from resource_inbox where ri_topic_id = 'app:relic:tournament-clock' order by ri_row_id
    `;
    return rows.map((row) => decodeRoundClock(row.resource));
}

/** Queue claims use PostgreSQL time; only the logically due row is made claimable in these accelerated clock tests. */
async function deliverRoundClock(game: TournamentGameFixture, outbox: OutboxQueueReader): Promise<void> {
    await game.storage.sql`update resource_inbox set next_ts = now() at time zone 'UTC'
        where ri_topic_id = 'app:relic:tournament-clock' and next_ts <= ${new Date(game.nowEpochMs).toISOString()}::timestamp`;
    await outbox.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
}

async function runTournamentClock(
    game: TournamentGameFixture,
    clock: RelicGameMutationService.ClockCommand['clock']
): Promise<RelicGameMutationService.Computed> {
    const command = toClockCommand(game, crypto.randomUUID(), clock);
    const read = await game.service.read(game.service.capture(command, null, 'relic-clock'));
    const computed = game.service.compute({ ...read, attemptCount: 1, traceId: 'relic-clock-test' });
    await game.storage.sql.begin((transaction) => game.service.write(transaction, computed));
    return computed;
}

function readScheduledClock(computed: RelicGameMutationService.Computed): RelicGameMutationService.ClockCommand['clock'] {
    const scheduled = computed.outboxWrites.find((write) => write.entry.key.topicId === 'app:relic:tournament-clock');
    return decodeRoundClock(scheduled!.entry.resource).clock;
}

function decodeRoundClock(resource: string): RelicGameMutationService.ClockCommand {
    const command = decodeRelicGameCommand(JSON.parse(JSON.parse(resource).payload.resource));
    if (command.operation !== 'tournament-clock') {
        throw new Error('Expected the durable round clock');
    }
    return command;
}

async function submitOwnerPlan(game: TournamentGameFixture, round: RelicPublicSnapshot): Promise<string> {
    const { computed } = await prepareGameWrite(game, toOwnerPlan(game, round, 'plan-sent-at-round-end'), null);
    await game.storage.sql.begin((transaction) => game.service.write(transaction, computed));
    return computed.result.status;
}

function toOwnerPlan(
    game: TournamentGameFixture,
    round: RelicPublicSnapshot,
    requestId: string
): RelicGameMutationService.CommandInput {
    return {
        ...game.command,
        operation: 'command',
        requestId,
        move: {
            protocolVersion: RELIC_PROTOCOL_VERSION,
            gameId: game.ref.groupId,
            kind: 'submit-action',
            ...toRelicPlannedRound(round),
            username: game.owner.username,
            action: { kind: 'move', targetRoomId: 'hallway' }
        }
    };
}

async function holdPresence(game: TournamentGameFixture, expiresAtEpochMs: number): Promise<void> {
    for (const { sessionId } of [game.owner, game.guest]) {
        const presence = await game.repository.findPresenceEntry({ ...game.ref, sessionId });
        if (!presence) {
            throw new Error('Expected a connected hunter');
        }
        await game.repository.updatePresence({ ...presence.value, expiresAtEpochMs }, presence.entry.revision);
    }
}
