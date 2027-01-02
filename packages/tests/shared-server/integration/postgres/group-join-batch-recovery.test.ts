import { describe, expect, it } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';

import { createPostgresTestRequestIdFactory } from './test-support/create-postgres-test-request-id-factory.ts';
import {
    readAppInboxRowState,
    requireFormationValue,
    toJoinCommand,
    type GroupFormationFixture
} from './test-support/postgres-group-formation-fixture.ts';
import {
    claimElsewhere,
    enqueueCommandsInOrder,
    joinElsewhere,
    lapseLeases,
    readJoinEvents,
    readResults,
    toJoinAnswer,
    waitForClaimed,
    withJoinBatchCluster,
    type JoinBatchCluster,
    type JoinBatchServer,
    type QueuedCommand
} from './test-support/postgres-group-join-batch-harness.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const requestIdFor = createPostgresTestRequestIdFactory();

const NAMES = ['carol', 'dave', 'erin', 'frank'] as const;

describe('joins that were written together and could not commit', () => {
    postgresIt('are all let in once by the next attempt after another server changed the room first', async () => {
        await withHeldBatch(async ({ setupSql, room, holder, queued, served }) => {
            await joinElsewhere(setupSql, room, 'grace', requestIdFor('recovery-grace'));

            holder.hold.release();
            expect((await served).map(toJoinAnswer)).toMatchObject(NAMES.map((eventOf) => ({ eventOf })));
            expect(await readJoinedNames(room)).toEqual(['grace', ...NAMES].sort());
            // Only the running join spent an attempt on the lost write.
            const attempts = await Promise.all(queued.map(({ command }) => readAppInboxRowState(setupSql, command.queueKey)));
            expect(attempts.map((row) => row?.attempts).sort()).toEqual([1, 1, 1, 2]);
        });
    }, 90_000);

    postgresIt('leave a join whose claim another server took over to that server, and let in the others', async () => {
        await withHeldBatch(async ({ setupSql, room, holder, peer, queued, served }) => {
            const taken = queued[2];
            // Long enough ago for the other servers to claim joins of this room beside it.
            await claimElsewhere(setupSql, taken.command.queueKey, 11);

            holder.hold.release();
            // The holder's own pass ends with the lost claim, as it does for any command; the peer serves what is left.
            await Promise.allSettled([served]);
            const others = queued.filter((join) => join !== taken);
            expect((await peer.runtime.dequeueUntilSettled(readResults(others))).map(toJoinAnswer)).toMatchObject(
                ['carol', 'dave', 'frank'].map((eventOf) => ({ eventOf }))
            );
            expect(await readJoinedNames(room)).toEqual(['carol', 'dave', 'frank']);
            expect(await readAppInboxRowState(setupSql, taken.command.queueKey)).toEqual({ status: 'RESERVED', attempts: 2, hasResult: false });

            await lapseLeases(setupSql, [taken.command.queueKey]);
            expect(toJoinAnswer(await peer.runtime.dequeueUntilSettled(taken.result))).toMatchObject({ eventOf: 'erin' });
            expect(await readJoinedNames(room)).toEqual([...NAMES].sort());
        });
    }, 90_000);

    postgresIt('are let in by another server after the one that held them stopped, which then writes nothing', async () => {
        await withHeldBatch(async ({ setupSql, room, holder, peer, queued, served }) => {
            await lapseLeases(setupSql, queued.map(({ command }) => command.queueKey));
            const answers = (await peer.runtime.dequeueUntilSettled(readResults(queued))).map(toJoinAnswer);
            expect(answers).toMatchObject(NAMES.map((eventOf) => ({ eventOf })));
            const after = requireFormationValue(await room.repository.readSnapshot(room.groupRef), 'room').group;

            holder.hold.release();
            await Promise.allSettled([served]);
            expect(await readJoinedNames(room)).toEqual([...NAMES].sort());
            expect(requireFormationValue(await room.repository.readSnapshot(room.groupRef), 'room').group).toEqual(after);
            for (const { command } of queued) {
                expect(await readAppInboxRowState(setupSql, command.queueKey)).toEqual({ status: 'COMPLETED', attempts: 2, hasResult: true });
            }
        });
    }, 90_000);

    postgresIt.each(['carol', 'dave'] as const)('are answered apart when %s\'s cannot be written: it alone fails and the others are let in', async (faulty) => {
        await withHeldBatch(async ({ setupSql, room, holder, queued, served }) => {
            await installFaultyResult(setupSql, queued[NAMES.indexOf(faulty)].command.queueKey.resourceId);
            try {
                holder.hold.release();
                const answers = (await served).map(toJoinAnswer);
                expect(answers.map((answer) => typeof answer === 'string' ? answer.slice(0, 3) : answer.eventOf))
                    .toEqual(NAMES.map((name) => name === faulty ? '400' : name));
                expect(await readJoinedNames(room)).toEqual(NAMES.filter((name) => name !== faulty).sort());
                // One failure is enough to part them: only the running join spent an attempt on it.
                const rows = await Promise.all(queued.map(({ command }) => readAppInboxRowState(setupSql, command.queueKey)));
                expect(rows.map((row) => row?.attempts)).toEqual([2, 1, 1, 1]);
            }
            finally {
                await setupSql`drop trigger refuse_faulty_join on resource_inbox_results`;
                await setupSql`drop function refuse_faulty_join()`;
                await setupSql`drop table faulty_join_result`;
            }
        });
    }, 90_000);
});

/** Makes the database refuse the completed result of one join, a failure no attempt of that join gets past. */
async function installFaultyResult(sql: PSqlSql, resourceId: string): Promise<void> {
    await sql`create table faulty_join_result (resource_id varchar primary key)`;
    await sql`insert into faulty_join_result values (${resourceId})`;
    await sql`
        create function refuse_faulty_join() returns trigger language plpgsql as $refuse$
        begin
            if new.ris_status = 'COMPLETED' and exists (select 1 from faulty_join_result where resource_id = new.ris_resource_id) then
                raise exception 'this join cannot be stored' using errcode = '22P05';
            end if;
            return new;
        end
        $refuse$
    `;
    await sql`
        create trigger refuse_faulty_join before insert on resource_inbox_results
        for each row execute function refuse_faulty_join()
    `;
}

interface HeldBatch {
    readonly setupSql: JoinBatchCluster['setupSql'];
    readonly room: GroupFormationFixture;
    readonly holder: JoinBatchServer;
    readonly peer: JoinBatchServer;
    readonly queued: readonly QueuedCommand[];
    readonly served: ReturnType<typeof readResults>;
}

/** Four joins of one room, all claimed by one server, whose first transaction is computed and waits to begin. */
async function withHeldBatch(run: (batch: HeldBatch) => Promise<void>): Promise<void> {
    await withJoinBatchCluster({
        serverCount: 2,
        roomCount: 1,
        maxMembers: null,
        requestIdFor,
        run: async ({ setupSql, rooms: [room], servers: [holder, peer] }) => {
            const queued = await enqueueCommandsInOrder(setupSql, NAMES.map((name) => toNamedJoin(room, holder, name)));
            holder.runtime.armBarrier();
            const served = holder.runtime.dequeueUntilSettled(readResults(queued));
            served.catch(() => undefined);
            await holder.hold.arrived;
            await waitForClaimed(setupSql, queued.map(({ command }) => command.queueKey), queued.length);
            await run({ setupSql, room, holder, peer, queued, served });
        }
    });
}

function toNamedJoin(room: GroupFormationFixture, server: JoinBatchServer, principalId: string): ReturnType<typeof toJoinCommand> {
    return toJoinCommand({ runtime: server.runtime, fixture: room, principalId, requestId: requestIdFor(`recovery-${principalId}`) });
}

async function readJoinedNames(room: GroupFormationFixture): Promise<readonly string[]> {
    const joined = await readJoinEvents(room, 0);
    const names = joined.map((event) => String(event.payload?.principalId)).filter((name) => name !== 'bob').sort();
    const { members } = requireFormationValue(await room.repository.readSnapshot(room.groupRef), 'room');
    expect(members.filter((member) => member.status === 'active' && !['alice', 'bob'].includes(member.principalId)).map((member) => member.principalId).sort())
        .toEqual(names);
    return names;
}
