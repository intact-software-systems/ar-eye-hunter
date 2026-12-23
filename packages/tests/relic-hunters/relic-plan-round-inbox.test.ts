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
    type RelicCommand
} from '@relic-hunters/mod.ts';
import { isRelicGameMoveInput } from '@relic-hunters/server/relic-game-move.ts';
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

        const late = { kind: 'submit-action', round: 1, action: { kind: 'search' } } as const;
        expect(await game.send(game.owner, 'late-plan', late)).toMatchObject({
            status: 'refused',
            code: 'rule-refused',
            message: 'That plan was for round 1. The expedition is in round 2 now.',
            httpStatus: 409
        });
        expect(await game.readSnapshot()).toEqual(before);
        expect(await game.send(game.owner, 'late-plan', late)).toMatchObject({ status: 'refused' });

        expect(await game.send(game.owner, 'current-plan', { ...late, round: 2 })).toMatchObject({ status: 'applied' });
        expect((await game.readSnapshot())?.submittedPlayerIds).toEqual([game.owner.sessionId]);
    });

    it('ends a plan that waits from before plans named their round, without a retry or a change to the game', async () => {
        const game = await openSecondRound();
        const before = await game.readSnapshot();
        const plan = await game.enqueue(game.owner, 'waiting-plan', {
            kind: 'submit-action',
            round: 2,
            action: { kind: 'search' }
        });
        await game.removeRoundFromWaitingPlan('waiting-plan');

        await game.dequeue();
        await expect(plan.wait()).resolves.toMatchObject({
            left: { code: 'app-inbox-malformed-command', status: 400 }
        });
        await game.dequeue();
        expect(await game.readDeliveryAttempts('waiting-plan')).toBe(1);
        expect(await game.readSnapshot()).toEqual(before);
    });
});

describe('The commands a Relic server admits', () => {
    const plan = {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        gameId: 'expedition-1',
        username: 'alice',
        kind: 'submit-action',
        action: { kind: 'search' }
    } as const;

    it.each([
        ['no round', plan],
        ['a round that is no number', { ...plan, round: '1' }],
        ['a part of a round', { ...plan, round: 1.5 }]
    ])('refuses a plan with %s', (_case, input) => {
        expect(isRelicGameMoveInput(input)).toBe(false);
        expect(isRelicGameMoveInput({ ...plan, round: 1 })).toBe(true);
    });
});

async function openSecondRound() {
    const fixture = await createInboxFixture();
    onTestFinished(() => fixture.storage.close());
    const guest = createTestAuthSession('guest');
    const { owner } = fixture;
    await connectGameSession(fixture, owner);
    await connectGameSession(fixture, guest);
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
        }, async () => createRelicGame(fixture.ref.groupId, fixture.ref.groupId, fixture.nowEpochMs));
    const dequeue = () => fixture.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
    const send = async (session: typeof guest, requestId: string, move: RelicPlayerMove) => {
        const queued = await enqueue(session, requestId, move);
        await dequeue();
        return await fixture.inbox.wait(queued);
    };
    const search = { kind: 'submit-action', round: 1, action: { kind: 'search' } } as const;
    const moves = [
        [owner, 'join-owner', { kind: 'join-expedition' }],
        [guest, 'join-guest', { kind: 'join-expedition' }],
        [owner, 'start', { kind: 'start-expedition' }],
        [owner, 'plan-owner', search],
        [guest, 'plan-guest', search],
        [owner, 'continue', { kind: 'continue-review' }]
    ] as const;
    for (const [session, requestId, move] of moves) {
        expect(await send(session, requestId, move)).toMatchObject({ status: 'applied' });
    }
    const readSnapshot = async () => {
        const snapshot = await fixture.service.readCurrentSnapshot(fixture.command, 'default-qbox-server');
        expect(isRelicSnapshot(snapshot)).toBe(true);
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
        send,
        enqueue,
        dequeue,
        readSnapshot,
        readDeliveryAttempts: async (requestId: string) => (await findEntry(requestId)).dequeueAudit.attempts,
        /** Leaves the stored plan as a server from before the round was required wrote it. */
        removeRoundFromWaitingPlan: async (requestId: string) => {
            const message = JSON.parse((await findEntry(requestId)).resource);
            const envelope = JSON.parse(message.payload.resource);
            delete envelope.data.move.round;
            delete envelope.authority.command.move.round;
            message.payload.resource = JSON.stringify(envelope);
            const key = toRelicInboxTestKey(fixture, requestId);
            await fixture.storage.sql`update resource_inbox set ri_resource = ${JSON.stringify(message)}
                where ri_topic_id = ${key.topicId} and fk_ext_bank_id = ${key.contextId}
                and ri_resource_id = ${key.resourceId}`;
        }
    };
}
