import { Either } from '@shared/resilience/Either.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startDrainableRepeating } from '@shared/resilience/timing/start-drainable-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { GroupStateInboxService } from '../../group-state/inbox/group-state-inbox-service.ts';
import type { ClientAuthorisedWsSessionDisconnectAppInboxPayload } from '../inbox/app-client-inbox-contracts.ts';
import type { AppClientInboxService } from '../inbox/app-client-inbox-service.ts';
import { computeLostWsConnectionHolderCloses } from './lost-ws-connection-holder-closes.ts';
import type { WsConnectionHolderLease, WsConnectionHolderLeaseReader } from './ws-connection-holder-lease.ts';
import type { WsConnectionHolderPage, WsConnectionHolderRecordReader } from './ws-connection-holder-record-reader.ts';

export const DEFAULT_LOST_WS_CONNECTION_HOLDER_POLL_INTERVAL_MSECS = 5_000;

/**
 * The enqueue entry points a clean close calls for its two AppInbox commands. The poll stores the cleanup before it
 * enqueues the disconnect: the disconnect deletes the holder record, the only durable trigger of both, so a failed
 * cleanup enqueue leaves the record for the next pass.
 */
export interface LostWsConnectionHolderCloseServices {
    readonly groupStateInboxService: Pick<GroupStateInboxService, 'enqueueGroupSessionCleanup'>;
    readonly appClientInboxService: Pick<AppClientInboxService, 'enqueueAuthorisedWsClientDisconnect'>;
}

export interface LostWsConnectionHolderReconciliationInput {
    readonly records: Pick<WsConnectionHolderRecordReader, 'readNextHolderId' | 'readHolderPage'>;
    readonly leases: WsConnectionHolderLeaseReader;
    /** This process: while its own lease is not live it may be the lost holder itself, so it closes nothing. */
    readonly ownHolderId: string;
    readonly closes: LostWsConnectionHolderCloseServices;
    readonly timers: Timers;
    /** Between passes, and after a failed one: a failure does not lengthen the wait a lost holder's closes have. */
    readonly intervalMs: number;
    /**
     * A holder that has records but no lease row, its id one no lease can have included; reported once while its
     * records remain, and closed by none.
     */
    readonly onAbsentHolder: (holderId: string) => void;
    readonly onFailure: (error: Error) => void;
}

type LapsedWsConnectionHolderLease = Extract<WsConnectionHolderLease, { state: 'lapsed'; }>;

/** What a pass leaves the next one: the poll's only state, kept in memory and never written. */
interface LostWsConnectionHolderPassMemory {
    /** Closes whose two commands are stored, by holder, lapse, session and generation: skipped while records remain. */
    readonly storedCloseIds: ReadonlySet<string>;
    readonly reportedAbsentHolderIds: ReadonlySet<string>;
}

interface LostWsConnectionHolderPass {
    readonly memory: LostWsConnectionHolderPassMemory;
    readonly failures: readonly Error[];
}

interface LapsedWsConnectionHolderClosesInput {
    readonly records: LostWsConnectionHolderReconciliationInput['records'];
    readonly closes: LostWsConnectionHolderCloseServices;
    readonly lease: LapsedWsConnectionHolderLease;
    readonly storedCloseIds: ReadonlySet<string>;
    readonly stopping: AbortSignal;
}

interface LostWsConnectionHolderClose {
    readonly closeId: string;
    readonly close: ClientAuthorisedWsSessionDisconnectAppInboxPayload;
}

/** Each close of one pass: its id once both commands are stored, or its enqueue's failure. */
type LostWsConnectionHolderCloseOutcome = Either<Error, string>;

const LOST_WS_CONNECTION_HOLDER_PAGE_LIMIT = 50;

const EMPTY_PASS_MEMORY: LostWsConnectionHolderPassMemory = {
    storedCloseIds: new Set(),
    reportedAbsentHolderIds: new Set()
};

/**
 * Each interval, one pass at a time, enqueues through AppInbox the closes of the socket generations whose holder's
 * lease has lapsed, as the holder's own clean close would have. A pass reads and enqueues and writes no row itself.
 * Stop resolves once the pass in flight settles.
 */
export function startLostWsConnectionHolderReconciliation(
    input: LostWsConnectionHolderReconciliationInput
): () => Promise<void> {
    let memory = EMPTY_PASS_MEMORY;
    return startDrainableRepeating({
        timers: input.timers,
        intervalMs: input.intervalMs,
        firstRun: 'now',
        retryBackoff: { baseMs: input.intervalMs, maxMs: input.intervalMs },
        onFailure: input.onFailure,
        run: async (stopping) => {
            const pass = await enqueueLostWsConnectionHolderCloses(input, memory, stopping);
            memory = pass.memory;
            const failure = toLostWsConnectionHolderPassFailure(pass.failures);
            if (failure !== undefined) {
                throw failure;
            }
        }
    });
}

async function enqueueLostWsConnectionHolderCloses(
    input: LostWsConnectionHolderReconciliationInput,
    memory: LostWsConnectionHolderPassMemory,
    stopping: AbortSignal
): Promise<LostWsConnectionHolderPass> {
    const holderIds = await readWsConnectionHolderIdsWithRecords(input.records, stopping);
    if (holderIds.length === 0) {
        return { memory: EMPTY_PASS_MEMORY, failures: [] };
    }
    const [ownLease, ...holderLeases] = await input.leases.readHolderLeases([
        input.ownHolderId,
        ...holderIds.filter((holderId) => holderId !== input.ownHolderId)
    ]);
    if (ownLease?.state !== 'live') {
        return { memory, failures: [] };
    }

    const absentHolderIds = holderLeases.filter((lease) => lease.state === 'absent').map((lease) => lease.holderId);
    for (const holderId of absentHolderIds.filter((absent) => !memory.reportedAbsentHolderIds.has(absent))) {
        input.onAbsentHolder(holderId);
    }
    const outcomes: LostWsConnectionHolderCloseOutcome[] = [];
    for (const lease of holderLeases) {
        if (lease.state === 'lapsed' && !stopping.aborted) {
            outcomes.push(
                ...await enqueueLapsedWsConnectionHolderCloses({
                    records: input.records,
                    closes: input.closes,
                    lease,
                    storedCloseIds: memory.storedCloseIds,
                    stopping
                })
            );
        }
    }
    return toLostWsConnectionHolderPass(outcomes, absentHolderIds);
}

/** One lapsed holder's closes, a page of its records at a time; a close stored by an earlier pass is not enqueued. */
async function enqueueLapsedWsConnectionHolderCloses(
    holder: LapsedWsConnectionHolderClosesInput
): Promise<readonly LostWsConnectionHolderCloseOutcome[]> {
    const outcomes: LostWsConnectionHolderCloseOutcome[] = [];
    let afterKey: string | null = null;
    do {
        const page: WsConnectionHolderPage = await holder.records.readHolderPage({
            holderId: holder.lease.holderId,
            afterKey,
            limit: LOST_WS_CONNECTION_HOLDER_PAGE_LIMIT
        });
        const closes = computeLostWsConnectionHolderCloses({ lease: holder.lease, records: page.records })
            .map((close) => ({ closeId: toLostWsConnectionHolderCloseId(holder.lease, close), close }));
        outcomes.push(
            ...await Promise.all(closes.map(async (close) =>
                holder.storedCloseIds.has(close.closeId)
                    ? Either.ofRight<Error, string>(close.closeId)
                    : await enqueueLostWsConnectionHolderClose(holder.closes, close)
            ))
        );
        afterKey = page.nextAfterKey;
    }
    while (afterKey !== null && !holder.stopping.aborted);
    return outcomes;
}

/** The next pass's memory holds only what this pass saw: a released record's close, or a gone holder, drops out. */
function toLostWsConnectionHolderPass(
    outcomes: readonly LostWsConnectionHolderCloseOutcome[],
    absentHolderIds: readonly string[]
): LostWsConnectionHolderPass {
    return {
        memory: {
            storedCloseIds: new Set(outcomes.flatMap((outcome) => outcome.fold(() => [], (closeId) => [closeId]))),
            reportedAbsentHolderIds: new Set(absentHolderIds)
        },
        failures: outcomes.flatMap((outcome) => outcome.fold((failure) => [failure], () => []))
    };
}

function toLostWsConnectionHolderCloseId(
    lease: LapsedWsConnectionHolderLease,
    close: ClientAuthorisedWsSessionDisconnectAppInboxPayload
): string {
    return JSON.stringify([
        lease.holderId,
        lease.lapsedAtEpochMs,
        close.connection.authSession.sessionId,
        close.connection.generationId
    ]);
}

function toLostWsConnectionHolderPassFailure(failures: readonly Error[]): Error | undefined {
    if (failures.length <= 1) {
        return failures[0];
    }
    return new AggregateError(failures, 'Lost WebSocket connection holder close enqueues failed', {
        cause: failures[0]
    });
}

/** Every holder that has a stored record, expired or not, one one-row read per holder. */
async function readWsConnectionHolderIdsWithRecords(
    records: LostWsConnectionHolderReconciliationInput['records'],
    stopping: AbortSignal
): Promise<readonly string[]> {
    const holderIds: string[] = [];
    let holderId = await records.readNextHolderId(null);
    while (holderId !== null && !stopping.aborted) {
        holderIds.push(holderId);
        holderId = await records.readNextHolderId(holderId);
    }
    return holderIds;
}

/** Stores the cleanup, then enqueues the disconnect; either failure is the close's, and the record stays for it. */
async function enqueueLostWsConnectionHolderClose(
    closes: LostWsConnectionHolderCloseServices,
    { closeId, close }: LostWsConnectionHolderClose
): Promise<LostWsConnectionHolderCloseOutcome> {
    try {
        await closes.groupStateInboxService.enqueueGroupSessionCleanup(close);
        await closes.appClientInboxService.enqueueAuthorisedWsClientDisconnect(close);
        return Either.ofRight(closeId);
    }
    catch (error) {
        return Either.ofLeft(toError(error));
    }
}
