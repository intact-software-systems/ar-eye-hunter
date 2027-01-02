import { describe, expect, it } from 'vitest';

import { createPostgresTestRequestIdFactory } from './test-support/create-postgres-test-request-id-factory.ts';
import {
    readAppInboxRowState,
    requireFormationValue,
    toConnectCommand,
    toJoinCommand,
    type GroupFormationCommand,
    type GroupFormationFixture
} from './test-support/postgres-group-formation-fixture.ts';
import {
    enqueueCommandsInOrder,
    readJoinEvents,
    readResults,
    readResultTransactionIds,
    requireJoinCode,
    toJoinAnswer,
    waitForClaimed,
    withJoinBatchCluster,
    type JoinAnswer,
    type JoinBatchServer
} from './test-support/postgres-group-join-batch-harness.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const requestIdFor = createPostgresTestRequestIdFactory();

/** Joiners in claim order with the code each sends, to a room in which bob is a member. */
const JOINERS = [
    { principalId: 'carol', joinCode: 'open-sesame' },
    { principalId: 'dave', joinCode: 'another-code' },
    { principalId: 'banned-erin', joinCode: 'open-sesame' },
    { principalId: 'frank', joinCode: 'open-sesame' },
    { principalId: 'bob', joinCode: 'open-sesame' },
    { principalId: 'grace', joinCode: 'another-code' },
    { principalId: 'heidi', joinCode: 'open-sesame' },
    { principalId: 'ivan', joinCode: 'open-sesame' },
    { principalId: 'judy', joinCode: 'open-sesame' }
] as const;

describe('the answer of each join that waits with others', () => {
    postgresIt('is the one it gets when the joins come one after another: let in, refused or already a member', async () => {
        await withJoinBatchCluster({
            serverCount: 1,
            roomCount: 2,
            maxMembers: null,
            requestIdFor,
            run: async ({ setupSql, rooms: [together, oneByOne], servers: [server] }) => {
                for (const room of [together, oneByOne]) {
                    await requireJoinCode(setupSql, room, { joinCode: 'open-sesame', bannedPrincipalId: 'banned-erin', requestIdFor });
                }
                const toJoins = (room: GroupFormationFixture) =>
                    JOINERS.map((joiner) =>
                        toJoinCommand({
                            ...joiner,
                            runtime: server.runtime,
                            fixture: room,
                            requestId: requestIdFor(`answers-${room.groupRef.groupId}-${joiner.principalId}`)
                        })
                    );

                const expected: (JoinAnswer | string)[] = [];
                for (const join of toJoins(oneByOne)) {
                    const [alone] = await enqueueCommandsInOrder(setupSql, [join]);
                    expected.push(toJoinAnswer(await server.runtime.dequeueUntilSettled(alone.result)));
                }
                const joins = toJoins(together);
                const queued = await enqueueCommandsInOrder(setupSql, joins);
                const answers = (await server.runtime.dequeueUntilSettled(readResults(queued))).map(toJoinAnswer);

                expect(answers.map(toAnswerKind)).toEqual(expected.map(toAnswerKind));
                expect(answers.map(toAnswerKind)).toEqual([
                    'carol',
                    '403 group-code-invalid: Join code is invalid.',
                    '403 member-banned: Group member has been banned.',
                    'frank',
                    'nobody',
                    '403 group-code-invalid: Join code is invalid.',
                    'heidi',
                    'ivan',
                    'judy'
                ]);
                const toLetIn = (given: readonly (JoinAnswer | string)[]) =>
                    given.filter((answer) => typeof answer !== 'string' && answer.eventOf !== 'nobody');
                expect(toLetIn(answers)).toEqual(toLetIn(expected));

                const letIn = joins.filter((_, index) => ['carol', 'frank', 'heidi', 'ivan', 'judy'].includes(JOINERS[index].principalId));
                const transactionIds = await readResultTransactionIds(setupSql, letIn.map((join) => join.queueKey));
                expect(new Set(transactionIds).size).toBeLessThan(letIn.length);
            }
        });
    }, 90_000);

    postgresIt('is the same one for a request sent again, before and after the first is answered, and adds no second membership', async () => {
        await withJoinBatchCluster({
            serverCount: 2,
            roomCount: 1,
            maxMembers: null,
            requestIdFor,
            run: async ({ setupSql, rooms: [room], servers: [server, peer] }) => {
                const before = requireFormationValue(await room.repository.readSnapshot(room.groupRef), 'room').group;
                const toJoins = (names: readonly string[], owner: JoinBatchServer): GroupFormationCommand[] =>
                    names.map((principalId) =>
                        toJoinCommand({ runtime: owner.runtime, fixture: room, principalId, requestId: requestIdFor(`repeat-${principalId}`) })
                    );
                const first = toJoins(['carol', 'dave', 'erin', 'frank'], server);
                const queued = await enqueueCommandsInOrder(setupSql, first);
                // The same four requests again, from the same batch's server and from another one.
                const repeated = [...first, ...toJoins(['carol', 'dave', 'erin', 'frank'], peer)].map((command) =>
                    command.input.runtime.group.writeAuthenticatedGroupEntryUntilCompletion(command.enqueue, command.input.authority)
                );
                const answers = await server.runtime.dequeueUntilSettled(
                    peer.runtime.dequeueUntilSettled(Promise.all([readResults(queued), Promise.all(repeated)]))
                );
                const [firstAnswers, repeatedAnswers] = answers.map((results) => results.map(toJoinAnswer));
                expect(repeatedAnswers).toEqual([...firstAnswers, ...firstAnswers]);

                // Their rows and results are gone, as after their retention, and the requests come again among new joins.
                await setupSql`delete from resource_inbox where ri_resource_id = any(${first.map((join) => join.queueKey.resourceId)}::varchar[])`;
                await setupSql`delete from resource_inbox_results where ris_resource_id = any(${first.map((join) => join.queueKey.resourceId)}::varchar[])`;
                const [grace, heidi] = toJoins(['grace', 'heidi'], server);
                const later = await enqueueCommandsInOrder(setupSql, [grace, ...first, heidi]);
                const laterAnswers = (await server.runtime.dequeueUntilSettled(readResults(later))).map(toJoinAnswer);
                expect(laterAnswers.map((answer) => typeof answer === 'string' ? answer : answer.eventOf))
                    .toEqual(['grace', 'carol', 'dave', 'erin', 'frank', 'heidi']);

                const events = await readJoinEvents(room, before.snapshotVersion);
                expect(events.map((event) => event.payload)).toEqual(
                    ['carol', 'dave', 'erin', 'frank', 'grace', 'heidi'].map((principalId) => ({ principalId }))
                );
                expect(requireFormationValue(await room.repository.readSnapshot(room.groupRef), 'room').group.activeMemberCount)
                    .toBe(before.activeMemberCount + 6);
            }
        });
    }, 90_000);

    postgresIt('keeps the room\'s size exact when two servers let in more joiners than it has places', async () => {
        await withJoinBatchCluster({
            serverCount: 2,
            roomCount: 1,
            maxMembers: 12,
            requestIdFor,
            run: async ({ setupSql, rooms: [room], servers }) => {
                const queued = await enqueueCommandsInOrder(
                    setupSql,
                    Array.from({ length: 30 }, (_, index) =>
                        toJoinCommand({
                            runtime: servers[index % 2].runtime,
                            fixture: room,
                            principalId: `player-${index}`,
                            requestId: requestIdFor(`size-${index}`)
                        }))
                );
                const results = readResults(queued);
                const answers = (await servers[0].runtime.dequeueUntilSettled(servers[1].runtime.dequeueUntilSettled(results))).map(toJoinAnswer);

                const letIn = answers.flatMap((answer) => typeof answer === 'string' ? [] : [answer]);
                expect(letIn.map((answer) => answer.activeMemberCount).sort((left, right) => left - right)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
                letIn.forEach((answer) => expect(toJoinAnswerOwner(answers, answer)).toBe(answer.eventOf));
                expect(new Set(answers.filter((answer) => typeof answer === 'string')).size).toBe(1);
                const after = requireFormationValue(await room.repository.readSnapshot(room.groupRef), 'room');
                expect(after.members.filter((member) => member.status === 'active')).toHaveLength(12);
            }
        });
    }, 90_000);
});

describe('the work beside the joins of one room', () => {
    postgresIt('is not held back: another room\'s joins and connects commit while this room\'s joins wait', async () => {
        await withJoinBatchCluster({
            serverCount: 1,
            roomCount: 2,
            maxMembers: null,
            requestIdFor,
            run: async ({ setupSql, rooms: [crowded, quiet], servers: [server] }) => {
                const joins = ['carol', 'dave', 'erin'].map((principalId) =>
                    toJoinCommand({ runtime: server.runtime, fixture: crowded, principalId, requestId: requestIdFor(`crowded-${principalId}`) })
                );
                const ownConnect = toConnectCommand({
                    runtime: server.runtime,
                    fixture: crowded,
                    principalId: 'bob',
                    requestId: requestIdFor('crowded-connect')
                });
                const queuedJoins = await enqueueCommandsInOrder(setupSql, joins);
                server.runtime.armBarrier();
                const served = server.runtime.dequeueUntilSettled(readResults(queuedJoins));
                await server.hold.arrived;
                await waitForClaimed(setupSql, joins.map((join) => join.queueKey), joins.length);

                const beside = await enqueueCommandsInOrder(setupSql, [
                    ownConnect,
                    toJoinCommand({ runtime: server.runtime, fixture: quiet, principalId: 'carol', requestId: requestIdFor('quiet-join') }),
                    toConnectCommand({ runtime: server.runtime, fixture: quiet, principalId: 'bob', requestId: requestIdFor('quiet-connect') })
                ]);
                const besideAnswers = await readResults(beside.slice(1));
                expect(besideAnswers.map((answer) => answer.fold(() => 'refused', () => 'done'))).toEqual(['done', 'done']);
                expect(await readAppInboxRowState(setupSql, ownConnect.queueKey)).toMatchObject({ status: 'NEW', attempts: 0 });

                // A connect that has waited its fifteen seconds is claimed, whatever still waits before it.
                await setupSql`
                    update resource_inbox set created_ts = created_ts - interval '16 seconds'
                    where ri_resource_id = ${ownConnect.queueKey.resourceId} and fk_ext_bank_id = ${ownConnect.queueKey.contextId}
                `;
                expect((await beside[0].result).fold(() => 'refused', () => 'done')).toBe('done');
                expect(await readAppInboxRowState(setupSql, joins[0].queueKey)).toMatchObject({ status: 'RESERVED' });

                server.hold.release();
                expect((await served).map(toJoinAnswer)).toMatchObject([{ eventOf: 'carol' }, { eventOf: 'dave' }, { eventOf: 'erin' }]);
            }
        });
    }, 90_000);
});

/** The refusal, or whose event the answer carries; a caller who is a member already gets none. */
function toAnswerKind(answer: JoinAnswer | string): string {
    return typeof answer === 'string' ? answer : answer.eventOf;
}

/** The caller who got this answer, by the position its command was queued at. */
function toJoinAnswerOwner(answers: readonly (JoinAnswer | string)[], answer: JoinAnswer): string {
    return `player-${answers.indexOf(answer)}`;
}
