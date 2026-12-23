import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import {
    createRelicGame,
    isRelicSnapshot,
    RELIC_PROTOCOL_VERSION,
    toRelicPlannedRound,
    toRelicRoundTrackKey,
    type RelicCommand,
    type RelicGameState
} from '@relic-hunters/mod.ts';
import { isRelicGameMoveInput } from '@relic-hunters/server/relic-game-move.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createAppInboxTestResilience } from '../shared-server/rallar-system/app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createTestAuthSession } from '../shared-server/rallar-system/group-state/group-state-test-runtime.ts';
import { connectGameSession } from './relic-game-database-fixture.ts';
import { createInboxFixture, toRelicInboxTestKey } from './relic-game-inbox-fixture.ts';

type RelicPlayerMove = RelicCommand extends infer Move ? Move extends RelicCommand ? Omit<Move, 'protocolVersion' | 'gameId' | 'username'> : never :
    never;

describe('A Relic plan through AppInbox as its round ends', () => {
    it('refuses a plan of the first round that arrives in the second, and keeps the game', async () => {
        const game = await openSecondRound();
        const before = await game.readSnapshot();
        expect(before).toMatchObject({ phase: 'planning', round: 2, submittedPlayerIds: [] });

        const late = { kind: 'submit-action', ...toRelicPlannedRound(before), round: 1, action: { kind: 'search' } } as const;
        expect(await game.send(game.owner, 'late-plan', late)).toMatchObject({
            status: 'refused',
            code: 'rule-refused',
            message: 'That plan was for round 1. The expedition is in round 2 now.',
            httpStatus: 409
        });
        expect(await game.readSnapshot()).toEqual(before);
        expect(await game.send(game.owner, 'late-plan', late)).toMatchObject({ status: 'refused' });

        expect(await game.send(game.owner, 'current-plan', { ...late, round: 2 })).toMatchObject({ status: 'applied' });
        expect((await game.readSnapshot()).submittedPlayerIds).toEqual([game.owner.sessionId]);
    });

    it.each([
        ['neither its round nor its game', ['round', 'plannedGameId']],
        ['its round but not its game', ['plannedGameId']]
    ])('ends a plan that waits from when plans named %s, without a retry or a change to the game', async (_case, missing) => {
        const game = await openSecondRound();
        const before = await game.readSnapshot();
        const plan = await game.enqueue(game.owner, 'waiting-plan', {
            kind: 'submit-action',
            ...toRelicPlannedRound(before),
            action: { kind: 'search' }
        });
        await game.removeFromWaitingPlan('waiting-plan', missing);

        await game.dequeue();
        await expect(plan.wait()).resolves.toMatchObject({
            left: { code: 'app-inbox-malformed-command', status: 400 }
        });
        await game.dequeue();
        expect(await game.readDeliveryAttempts('waiting-plan')).toBe(1);
        expect(await game.readSnapshot()).toEqual(before);
    });
});

describe('A Relic plan through AppInbox as its room gets a new game', () => {
    it.each([
        ['a Reset', openGameAfterReset],
        ['a rematch', openGameAfterRematch]
    ])('refuses a plan of the first round that arrives in the first round after %s, and keeps the game', async (_case, open) => {
        const { game, earlier } = await open();
        const before = await game.readSnapshot();
        expect(before).toMatchObject({ phase: 'planning', round: 1, submittedPlayerIds: [] });
        expect(earlier.round).toBe(1);

        const late = { kind: 'submit-action', ...earlier, action: { kind: 'search' } } as const;
        expect(await game.send(game.owner, 'late-plan', late)).toMatchObject({
            status: 'refused',
            code: 'rule-refused',
            message: 'That plan was for an earlier expedition.',
            httpStatus: 409
        });
        expect(await game.readSnapshot()).toEqual(before);

        const current = { ...late, ...toRelicPlannedRound(before) };
        expect(await game.send(game.owner, 'current-plan', current)).toMatchObject({ status: 'applied' });
        expect((await game.readSnapshot()).submittedPlayerIds).toEqual([game.owner.sessionId]);
    });
});

describe('The commands a Relic server admits', () => {
    const plan = {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        gameId: 'expedition-1',
        username: 'alice',
        kind: 'submit-action',
        plannedGameId: 'expedition-1:1',
        round: 1,
        action: { kind: 'search' }
    } as const;

    it.each([
        ['no round', { ...plan, round: undefined }],
        ['a round that is no number', { ...plan, round: '1' }],
        ['a part of a round', { ...plan, round: 1.5 }],
        ['no game', { ...plan, plannedGameId: undefined }],
        ['a game that is no text', { ...plan, plannedGameId: 1 }],
        ['an empty game', { ...plan, plannedGameId: '' }]
    ])('refuses a plan with %s', (_case, input) => {
        expect(isRelicGameMoveInput(input)).toBe(false);
        expect(isRelicGameMoveInput(plan)).toBe(true);
    });
});

async function openSecondRound() {
    const game = await openGame();
    await game.startExpedition('first');
    const search = {
        kind: 'submit-action',
        ...toRelicPlannedRound(await game.readSnapshot()),
        action: { kind: 'search' }
    } as const;
    await game.apply(game.owner, 'plan-owner', search);
    await game.apply(game.guest, 'plan-guest', search);
    await game.apply(game.owner, 'continue', { kind: 'continue-review' });
    return game;
}

async function openGameAfterReset() {
    const game = await openGame();
    await game.startExpedition('first');
    const earlier = toRelicPlannedRound(await game.readSnapshot());
    await game.reset();
    await game.startExpedition('second');
    return { game, earlier };
}

async function openGameAfterRematch() {
    const game = await openGame();
    const completed = await game.finishExpedition();
    const intent = { completedGameId: toRelicRoundTrackKey(completed), settingsKey: 'round-limit:60000:0' };
    for (const session of [game.owner, game.guest]) {
        await game.apply(session, `ready-${session.username}`, {
            ...intent,
            kind: 'set-rematch-ready',
            ready: true,
            characterId: 'kael-ironstride',
            participationKey: await game.readParticipationKey(session)
        });
    }
    await game.apply(game.owner, 'start-rematch', { ...intent, kind: 'start-rematch' });
    return { game, earlier: { ...toRelicPlannedRound(completed), round: 1 } };
}

async function openGame() {
    const fixture = await createInboxFixture();
    onTestFinished(() => fixture.storage.close());
    const guest = createTestAuthSession('guest');
    const { owner } = fixture;
    await connectGameSession(fixture, owner);
    await connectGameSession(fixture, guest);
    const createProposal = async () => createRelicGame(fixture.ref.groupId, fixture.ref.groupId, fixture.nowEpochMs);
    const dequeue = () => fixture.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
    const enqueue = (session: typeof guest, requestId: string, move: RelicPlayerMove) =>
        fixture.inbox.enqueue({
            ...fixture.command,
            operation: 'command',
            requestId,
            actor: { clientId: session.clientId, sessionId: session.sessionId, issuedAtEpochMs: session.issuedAtEpochMs },
            move: {
                protocolVersion: RELIC_PROTOCOL_VERSION,
                gameId: fixture.ref.groupId,
                username: session.username,
                ...move
            }
        }, createProposal);
    const send = async (session: typeof guest, requestId: string, move: RelicPlayerMove) => {
        const queued = await enqueue(session, requestId, move);
        await dequeue();
        return await fixture.inbox.wait(queued);
    };
    const apply = async (session: typeof guest, requestId: string, move: RelicPlayerMove) => {
        expect(await send(session, requestId, move)).toMatchObject({ status: 'applied' });
    };
    const readSnapshot = async () => {
        const snapshot = await fixture.service.readCurrentSnapshot(fixture.command, 'default-qbox-server');
        if (!isRelicSnapshot(snapshot)) {
            throw new Error('Expected a stored game');
        }
        return snapshot;
    };
    const findEntry = async (requestId: string) => {
        const entry = await fixture.resources.entries.findByKey(toRelicInboxTestKey(fixture, requestId));
        if (entry === null) {
            throw new Error(`Expected the queued request ${requestId}`);
        }
        return entry;
    };
    return {
        owner,
        guest,
        send,
        apply,
        enqueue,
        dequeue,
        readSnapshot,
        startExpedition: async (name: string) => {
            await apply(owner, `${name}-join-owner`, { kind: 'join-expedition' });
            await apply(guest, `${name}-join-guest`, { kind: 'join-expedition' });
            await apply(owner, `${name}-start`, { kind: 'start-expedition' });
        },
        reset: async () => {
            const queued = await fixture.inbox.enqueue({ ...fixture.command, operation: 'reset', requestId: 'reset' }, createProposal);
            await dequeue();
            expect(await fixture.inbox.wait(queued)).toMatchObject({ status: 'applied' });
        },
        /** Stores an expedition that both hunters have finished. */
        finishExpedition: async () => {
            const proposal = await createProposal();
            const completed: RelicGameState = {
                ...proposal,
                phase: 'finished',
                adminPlayerId: owner.sessionId,
                winnerIds: [owner.sessionId],
                players: [owner, guest].map(({ sessionId, username }) => ({
                    playerId: sessionId,
                    username,
                    characterId: 'kael-ironstride',
                    roomId: 'exit',
                    health: 3,
                    escaped: true,
                    defeated: false,
                    score: 5,
                    relicIds: []
                }))
            };
            const queued = await fixture.inbox.enqueue(fixture.command, async () => completed);
            await dequeue();
            await fixture.inbox.wait(queued);
            return completed;
        },
        readParticipationKey: async (session: typeof guest) => {
            const group = await fixture.repository.readSnapshotWithAuthorityGuard(fixture.ref);
            const participant = readRallarGameParticipants(group?.snapshot, fixture.nowEpochMs)
                .find(({ sessionId }) => sessionId === session.sessionId);
            if (!participant) {
                throw new Error(`Expected ${session.username} in the room`);
            }
            return participant.participationKey;
        },
        readDeliveryAttempts: async (requestId: string) => (await findEntry(requestId)).dequeueAudit.attempts,
        /** Leaves the stored plan as a server from before these fields were required wrote it. */
        removeFromWaitingPlan: async (requestId: string, fields: readonly string[]) => {
            const message = JSON.parse((await findEntry(requestId)).resource);
            const envelope = JSON.parse(message.payload.resource);
            for (const field of fields) {
                delete envelope.data.move[field];
                delete envelope.authority.command.move[field];
            }
            message.payload.resource = JSON.stringify(envelope);
            const key = toRelicInboxTestKey(fixture, requestId);
            await fixture.storage.sql`update resource_inbox set ri_resource = ${JSON.stringify(message)}
                where ri_topic_id = ${key.topicId} and fk_ext_bank_id = ${key.contextId}
                and ri_resource_id = ${key.resourceId}`;
        }
    };
}
