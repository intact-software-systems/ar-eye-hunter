import { afterEach, describe, expect, it } from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { AL_RECEIPT_DEADLINE_GRACE_MS } from '@shared/al-contracts/al-control.ts';
import { toALReceiptRecordConfirmationPrefix } from '@shared/alm/receipt-record/al-receipt-record-keys.ts';
import {
    decodeALReceiptRecordConfirmation,
    type ALReceiptRecordOpening
} from '@shared/alm/receipt-record/al-receipt-record-rows.ts';
import { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { AL_RECEIPT_RECORD_WINDOW_MS } from '@shared/alm/receipt-record/validate-al-receipt-record-opening.ts';

import { createWorkerHold, type WorkerHold } from '../../../shared/alm/create-worker-hold.ts';
import {
    describeALReceiptRecordContract,
    type ALReceiptRecordContractInstance,
    type ALReceiptRecordContractScope
} from '../../../shared/alm/receipt-record/al-receipt-record-contract.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './test-support/delete-postgres-run-rows.ts';
import { holdPostgresCommit } from './test-support/hold-postgres-commit.ts';
import { racePastHeldCommit } from './test-support/race-past-held-commit.ts';
import {
    recordPostgresStatements,
    toRecordedPostgresStatementShape,
    type PostgresStatementLog
} from './test-support/record-postgres-statements.ts';

/** Far longer than one uncontended count; a count still running after it is waiting on another's uncommitted row. */
const BLOCKED_AFTER_MS = 5_000;

interface PostgresReceiptRecordScope extends ALReceiptRecordContractScope {
    /** A fourth instance whose every commit waits for `hold` to be released. */
    readonly held: Readonly<{ record: ALReceiptRecord; hold: WorkerHold; }>;
    /** A fifth instance whose statements `log` records. */
    readonly recorded: Readonly<{ record: ALReceiptRecord; log: PostgresStatementLog; }>;
}

/** The run id every row of one scope carries and the clients that wrote them, closed after each test. */
interface OpenedPostgresScope {
    readonly runId: string;
    readonly clients: readonly PostgresSql[];
}

describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('PostgreSQL receipt record', () => {
    const opened: OpenedPostgresScope[] = [];
    afterEach(async () => {
        await closePostgresScopes(opened.splice(0));
    });
    const createScope = () => createPostgresScope(opened);

    describeALReceiptRecordContract('PostgreSQL', createScope);

    // Each recipient owns its row, so ACKs counted on three servers at once must neither conflict nor lose one
    // another; fifty at once with pools of ten makes them truly overlap. The end that follows is the one fenced write.
    it('counts fifty confirmations of one message from three backends without one conflict', async () => {
        const scope = await createScope();
        const recipients = Array.from({ length: 50 }, (_, index) => `r${String(index + 1).padStart(2, '0')}`);
        const opening = toOpening(scope, recipients);
        expect((await scope.instances[0].record.open(opening)).right).toBeDefined();

        const results = await Promise.all(
            recipients.map((recipientPeerId, index) => scope.instances[index % 3]!.record.count({ ...opening, recipientPeerId, kind: 'confirmed' }))
        );

        expect(results.filter((result) => result.left !== undefined)).toEqual([]);
        expect(results.map((result) => result.right?.disposition)).toEqual(recipients.map(() => 'counted'));
        expect(await readStoredRecipients(scope, opening)).toEqual(recipients);
        const ended = await Promise.all(scope.instances.map((instance) => instance.record.end(opening)));
        const committed = ended.flatMap((result) => result.right === undefined ? [] : [result.right]);
        expect(committed).toHaveLength(1);
        expect(ended.filter((result) => result.left !== undefined).map((result) => result.left))
            .toEqual([{ kind: 'conflict' }, { kind: 'conflict' }]);
        expect(committed[0]?.phase).toBe('complete');
        expect(committed[0]?.confirmedRecipientPeerIds).toEqual(recipients);
    }, 60_000);

    // A count that touched a shared row (the head, a namespace lock) would wait here until the held count commits,
    // which it never does first: the second count must commit while the first is written but uncommitted.
    it('counts a second recipient while another instance\'s count is still uncommitted', async () => {
        const scope = await createScope();
        const opening = toOpening(scope, ['r1', 'r2']);
        expect((await scope.instances[0].record.open(opening)).right).toBeDefined();

        const race = await racePastHeldCommit({
            hold: scope.held.hold,
            startHeld: () => scope.held.record.count({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' }),
            startRaced: () => scope.instances[1].record.count({ ...opening, recipientPeerId: 'r2', kind: 'confirmed' }),
            blockedAfterMs: BLOCKED_AFTER_MS
        });

        expect(race.raced).toBe('finished');
        expect([race.heldResult.right?.disposition, race.racedResult.right?.disposition]).toEqual(['counted', 'counted']);
        expect(await readStoredRecipients(scope, opening)).toEqual(['r1', 'r2']);
    }, 60_000);

    // A resent ACK counted on two servers at once: the second write meets the first's uncommitted row. It must be
    // answered as a repeat, never as a conflict the sender retries or a second count, and one row must be stored.
    it('answers a same-recipient race as a repeat', async () => {
        const scope = await createScope();
        const opening = toOpening(scope, ['r1', 'r2']);
        expect((await scope.instances[0].record.open(opening)).right).toBeDefined();

        const race = await racePastHeldCommit({
            hold: scope.held.hold,
            startHeld: () => scope.held.record.count({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' }),
            startRaced: () => scope.instances[1].record.count({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' }),
            blockedAfterMs: BLOCKED_AFTER_MS
        });

        // The second insert of one key waits on the first's uncommitted row, so it can finish only after the release.
        expect(race.raced).toBe('blocked');
        expect([race.heldResult.right?.disposition, race.racedResult.right?.disposition])
            .toEqual(['counted', 'repeated']);
        expect(await readStoredRecipients(scope, opening)).toEqual(['r1']);
    }, 60_000);

    // PostgreSQL keeps an expired row until a sweep deletes it. The record must read such rows as absent: an end
    // finds no head, and a fresh early confirmation replaces the dead row instead of colliding with it.
    it('ends and counts ahead over rows that expired and were not swept', async () => {
        const scope = await createScope();
        const opening = toOpening(scope, ['r1', 'r2']);
        const [a, b] = scope.instances;
        expect((await a.record.open(opening)).right).toBeDefined();
        expect((await a.record.count({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' })).right).toBeDefined();
        // The confirmation expires two graces past the 30 s deadline, the last of the rows to die.
        const pastExpiryMs = opening.deadlineAtMs + 2 * AL_RECEIPT_DEADLINE_GRACE_MS;
        setClocks(scope, pastExpiryMs);

        expect((await b.record.end(opening)).left).toEqual({ kind: 'head-absent' });
        const ahead = await b.record.countAhead({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' });
        expect(ahead.right).toEqual({ disposition: 'ahead' });
        expect(await readStoredRecipients(scope, opening)).toEqual(['r1']);
        const noHeadExpiryMs = pastExpiryMs + AL_RECEIPT_RECORD_WINDOW_MS + AL_RECEIPT_DEADLINE_GRACE_MS;
        setClocks(scope, noHeadExpiryMs - 1);
        expect(await readStoredRecipients(scope, opening)).toEqual(['r1']);
        setClocks(scope, noHeadExpiryMs);
        expect(await readStoredRecipients(scope, opening)).toEqual([]);
    }, 60_000);

    // Pins what one `open` costs and that it is one transaction: the head and the work slot in two autocommit reads,
    // the head's insert and the `AL_RECEIPT_DEADLINE` work row's insert in one transaction, then the prefix read of the
    // confirmations; seven round trips with BEGIN and COMMIT, whatever the number of recipients. A change that adds a
    // statement or a transaction to every `open`, or moves a write out of the transaction, shows here.
    it('opens a head in one transaction and a pinned number of round trips', async () => {
        const scope = await createScope();
        const { record, log } = scope.recorded;

        const opened = await record.open(toOpening(scope, ['r1', 'r2', 'r3']));

        expect(opened.right?.head.phase).toBe('open');
        expect(log.transactions).toBe(1);
        expect(log.statements.map(toRecordedPostgresStatementShape)).toEqual([
            { verb: 'select', transaction: null },
            { verb: 'select', transaction: null },
            { verb: 'insert', transaction: 1 },
            { verb: 'insert', transaction: 1 },
            { verb: 'select', transaction: null }
        ]);
        expect(log.statements.filter(({ transaction }) => transaction !== null).map(({ rowCount }) => rowCount))
            .toEqual([1, 1]);
    }, 60_000);

    // The first guard: an `open` that found no head while another's was written but uncommitted waits on the head's row
    // and inserts nothing, so it adds no second deadline row; an `open` after that reads the head and opens no
    // transaction that writes.
    it('writes nothing for an open that loses to another open, or that finds a head', async () => {
        const scope = await createScope();
        const opening = toOpening(scope, ['r1']);
        const { record, log } = scope.recorded;

        const race = await racePastHeldCommit({
            hold: scope.held.hold,
            startHeld: () => scope.held.record.open(opening),
            startRaced: () => record.open(opening),
            blockedAfterMs: BLOCKED_AFTER_MS
        });

        expect(race.raced).toBe('blocked');
        expect(race.heldResult.right?.head.phase).toBe('open');
        expect(race.racedResult.left).toEqual({ kind: 'conflict' });
        const written = log.statements.filter(({ transaction }) => transaction !== null);
        expect(written.map(toRecordedPostgresStatementShape)).toEqual([{ verb: 'insert', transaction: 1 }]);
        expect(written.map(({ rowCount }) => rowCount)).toEqual([0]);
        log.statements.splice(0);

        expect((await record.open(opening)).left).toEqual({ kind: 'conflict' });

        expect(log.statements.map(toRecordedPostgresStatementShape)).toEqual([{ verb: 'select', transaction: null }]);
    }, 60_000);

    // The server's own record of a recipient it did not send to is the same write as an ACK's, at the same cost.
    it('counts the server\'s not-sent record that finds its head in a pinned number of round trips', async () => {
        const scope = await createScope();
        const opening = toOpening(scope, ['r1', 'r2', 'r3']);
        expect((await scope.instances[0].record.open(opening)).right).toBeDefined();
        const { record, log } = scope.recorded;
        log.statements.splice(0);
        log.transactions = 0;

        const counted = await record.count({ ...opening, recipientPeerId: 'r1', kind: 'not-sent' });

        expect(counted.right?.view.tally.outsideAudienceRecipientPeerIds).toEqual(['r1']);
        expect(log.transactions).toBe(1);
        expect(log.statements.map(toRecordedPostgresStatementShape)).toEqual([
            { verb: 'select', transaction: null },
            { verb: 'insert', transaction: 1 },
            { verb: 'select', transaction: null }
        ]);
    }, 60_000);

    // Neither write waits for the other, so the head can open and read its confirmations while a count written ahead of
    // it is uncommitted: the open cannot see that count, and the count must then find the head and read itself in it.
    it('counts a not-sent record that is written ahead and commits after the head opens', async () => {
        const scope = await createScope();
        const opening = toOpening(scope, ['r1', 'r2']);
        const [a, b] = scope.instances;
        expect((await a.record.countAhead({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' })).right).toEqual({ disposition: 'ahead' });

        const race = await racePastHeldCommit({
            hold: scope.held.hold,
            startHeld: () => scope.held.record.countAhead({ ...opening, recipientPeerId: 'r2', kind: 'not-sent' }),
            startRaced: () => b.record.open(opening),
            blockedAfterMs: BLOCKED_AFTER_MS
        });

        expect(race.raced).toBe('finished');
        expect(race.racedResult.right?.tally).toEqual({ confirmedRecipientPeerIds: ['r1'], outsideAudienceRecipientPeerIds: [], complete: false });
        expect(race.heldResult.right).toMatchObject({
            disposition: 'counted',
            view: { head: { phase: 'open' }, tally: { confirmedRecipientPeerIds: ['r1'], outsideAudienceRecipientPeerIds: ['r2'], complete: true } }
        });
    }, 60_000);

    // Pins what one ACK costs when its head is open and it does not complete the set, the common case: the head and
    // the confirmation key in one autocommit read, the insert in one transaction, the prefix read for the tally; five
    // round trips with BEGIN and COMMIT. A change that adds a statement or a transaction to every ACK shows here.
    it('counts an ACK that finds its head and does not complete the set in a pinned number of round trips', async () => {
        const scope = await createScope();
        const opening = toOpening(scope, ['r1', 'r2', 'r3']);
        expect((await scope.instances[0].record.open(opening)).right).toBeDefined();
        const { log } = scope.recorded;
        log.statements.splice(0);
        log.transactions = 0;

        const counted = await scope.recorded.record.count({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' });

        expect(counted.right?.disposition).toBe('counted');
        expect(log.transactions).toBe(1);
        expect(log.statements.map(toRecordedPostgresStatementShape)).toEqual([
            { verb: 'select', transaction: null },
            { verb: 'insert', transaction: 1 },
            { verb: 'select', transaction: null }
        ]);
    }, 60_000);

    // Pins what one `end` costs and that it is one fenced transaction: the head, the confirmations by prefix and the
    // work slot in three autocommit reads, then the head's conditional update and the `AL_RECEIPT_ENDED` work row's
    // insert in one transaction; seven round trips with BEGIN and COMMIT, whatever the number of recipients. A change
    // that adds a statement or a transaction to every `end`, or moves a write out of the transaction, shows here.
    it('ends a complete head in one transaction and a pinned number of round trips', async () => {
        const scope = await createScope();
        const recipients = ['r1', 'r2', 'r3'];
        const opening = toOpening(scope, recipients);
        const [a] = scope.instances;
        expect((await a.record.open(opening)).right).toBeDefined();
        for (const recipientPeerId of recipients) {
            expect((await a.record.count({ ...opening, recipientPeerId, kind: 'confirmed' })).right).toBeDefined();
        }
        const { log } = scope.recorded;
        log.statements.splice(0);
        log.transactions = 0;

        const ended = await scope.recorded.record.end(opening);

        expect(ended.right?.phase).toBe('complete');
        expect(log.transactions).toBe(1);
        expect(log.statements.map(toRecordedPostgresStatementShape)).toEqual([
            { verb: 'select', transaction: null },
            { verb: 'select', transaction: null },
            { verb: 'select', transaction: null },
            { verb: 'update', transaction: 1 },
            { verb: 'insert', transaction: 1 }
        ]);
        expect(log.statements.filter(({ transaction }) => transaction !== null).map(({ rowCount }) => rowCount))
            .toEqual([1, 1]);
    }, 60_000);

    // The fence: an `end` that read the head open while another's `end` was written but uncommitted waits on the
    // head's row, finds its revision moved and rolls back as a conflict. Its transaction holds the conditional update
    // that matched no row and nothing else, so no second work row; an `end` after that reads the ended head and opens
    // no transaction at all.
    it('writes nothing for an end that loses the head\'s fence, or that finds the head ended', async () => {
        const scope = await createScope();
        const opening = toOpening(scope, ['r1']);
        const [a] = scope.instances;
        expect((await a.record.open(opening)).right).toBeDefined();
        expect((await a.record.count({ ...opening, recipientPeerId: 'r1', kind: 'confirmed' })).right).toBeDefined();
        const { log } = scope.recorded;
        log.statements.splice(0);
        log.transactions = 0;

        const race = await racePastHeldCommit({
            hold: scope.held.hold,
            startHeld: () => scope.held.record.end(opening),
            startRaced: () => scope.recorded.record.end(opening),
            blockedAfterMs: BLOCKED_AFTER_MS
        });

        expect(race.raced).toBe('blocked');
        expect(race.heldResult.right?.phase).toBe('complete');
        expect(race.racedResult.left).toEqual({ kind: 'conflict' });
        const written = log.statements.filter(({ transaction }) => transaction !== null);
        expect(written.map(toRecordedPostgresStatementShape)).toEqual([{ verb: 'update', transaction: 1 }]);
        expect(written.map(({ rowCount }) => rowCount)).toEqual([0]);
        log.statements.splice(0);

        expect((await scope.recorded.record.end(opening)).left).toEqual({ kind: 'conflict' });

        expect(log.transactions).toBe(1);
        expect(log.statements.map(toRecordedPostgresStatementShape)).toEqual([
            { verb: 'select', transaction: null },
            { verb: 'select', transaction: null }
        ]);
    }, 60_000);
});

/**
 * Three instances over three clients of one store, each on its own clock, under a namespace of its own run id; the
 * held and recorded instances wrap the first and third clients.
 */
async function createPostgresScope(opened: OpenedPostgresScope[]): Promise<PostgresReceiptRecordScope> {
    const runId = crypto.randomUUID();
    const namespace = `receipt-record:${runId}`;
    const clients: PostgresSql[] = [];
    opened.push({ runId, clients });
    for (let index = 0; index < 3; index += 1) {
        clients.push(await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 10));
    }
    const toInstance = (sql: PSqlSql): ALReceiptRecordContractInstance => {
        const clock = { nowMs: Date.now() };
        const backend = new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: () => clock.nowMs });
        return { record: new ALReceiptRecord({ backend, namespace, nowMs: () => clock.nowMs }), backend, clock };
    };
    const hold = createWorkerHold();
    const log: PostgresStatementLog = { statements: [], transactions: 0 };
    return {
        namespace,
        instances: [toInstance(clients[0]!), toInstance(clients[1]!), toInstance(clients[2]!)],
        held: { record: toInstance(holdPostgresCommit(clients[0]!, hold)).record, hold },
        recorded: { record: toInstance(recordPostgresStatements(clients[2]!, log, null)).record, log },
        fencedWriteClock: 'database'
    };
}

/**
 * Deletes every run's rows before asserting any, so one run's leftover rows cannot keep a later run's rows, and one
 * run's failed delete cannot skip a later run's delete; the clients are ended whatever happened.
 */
async function closePostgresScopes(scopes: readonly OpenedPostgresScope[]): Promise<void> {
    try {
        const written = scopes.flatMap(({ runId, clients }) => clients[0] === undefined ? [] : [{ runId, client: clients[0] }]);
        const deletes = await Promise.allSettled(
            written.map(async ({ runId, client }) => await deletePostgresRunRows(client, runId))
        );
        expect(deletes.filter(({ status }) => status === 'rejected')).toEqual([]);
        const counts = await Promise.all(
            written.map(async ({ runId, client }) => await readPostgresRunRowCounts(client, runId))
        );
        expect(counts).toEqual(written.map(() => NO_POSTGRES_RUN_ROWS));
    }
    finally {
        await Promise.all(scopes.flatMap(({ clients }) => clients).map(async (client) => await client.end()));
    }
}

/** A deadline 30 s out: far inside the record window, and longer than any case here runs. */
function toOpening(scope: PostgresReceiptRecordScope, expectedRecipientPeerIds: readonly string[]): ALReceiptRecordOpening {
    return {
        originPeerId: 'origin',
        msgId: `msg-${crypto.randomUUID()}`,
        traceId: 'trace',
        expectedRecipientPeerIds,
        neverSentRecipientPeerIds: [],
        snapshotVersion: 1,
        deadlineAtMs: scope.instances[0].clock.nowMs + 30_000
    };
}

function setClocks(scope: PostgresReceiptRecordScope, nowMs: number): void {
    for (const instance of scope.instances) {
        instance.clock.nowMs = nowMs;
    }
}

async function readStoredRecipients(
    scope: PostgresReceiptRecordScope,
    opening: ALReceiptRecordOpening
): Promise<readonly string[]> {
    const stored = await scope.instances[2].backend.list(
        toALReceiptRecordConfirmationPrefix(scope.namespace, opening),
        decodeALReceiptRecordConfirmation
    );
    return stored.map(({ value }) => value.recipientPeerId).sort();
}
