import type { ReconnectProcessEvent } from './decode-reconnect-process-event.ts';

/** One read of the run's database: its own clock, the harness clock after the read, and what it found. */
export interface ReconnectDelayDatabaseSample {
    readonly databaseEpochMs: number;
    readonly harnessEpochMs: number;
    /** The generations of the measured session that have a holder record, with the holder each names. */
    readonly holderGenerations: readonly Readonly<{ holderId: string; generationId: string; }>[];
    /** The old holder's lease as the API's own holder-lease query judges it, lapse margin included. */
    readonly oldHolderLease: 'live' | 'lapsing' | 'lapsed' | 'absent';
    readonly oldHolderLeaseExpiresAtEpochMs: number | null;
}

/** What the harness itself did and saw, on its own clock. */
export interface ReconnectHarnessEvent {
    readonly kind:
        | 'fault-started'
        | 'old-socket-close-sent'
        | 'old-socket-closed'
        | 'new-socket-requested'
        | 'new-socket-open'
        | 'old-process-resumed';
    readonly atEpochMs: number;
    readonly closeCode: number | null;
}

export interface ReconnectDelayInstantsInput {
    readonly case: 'reachable' | 'paused' | 'gone' | 'frozen';
    readonly identities: Readonly<{
        sessionId: string;
        oldHolderId: string;
        newHolderId: string;
        oldGenerationId: string;
        newGenerationId: string;
    }>;
    readonly samples: readonly ReconnectDelayDatabaseSample[];
    readonly harnessEvents: readonly ReconnectHarnessEvent[];
    readonly oldProcessEvents: readonly ReconnectProcessEvent[];
}

export type ReconnectDelayInstantName =
    | 'fault-started'
    | 'old-last-renewal-answered'
    | 'old-process-resumed'
    | 'new-socket-requested'
    | 'new-socket-open'
    | 'new-connect-committed'
    | 'old-generation-released'
    | 'old-process-socket-ended'
    | 'old-client-socket-closed'
    | 'old-process-shutdown'
    | 'old-lease-expiry'
    | 'old-lease-lapse-confirmed';

/**
 * `atEpochMs` is on the harness clock: a database instant is shifted by the measured offset. The old process runs on
 * the harness's host, so its clock is the harness clock. `observedAtEpochMs` is the instant on its own clock.
 */
export interface ReconnectDelayInstant {
    readonly atEpochMs: number;
    readonly clock: 'harness' | 'database' | 'old-process';
    readonly observedAtEpochMs: number;
    readonly how: string;
}

type Instants = Readonly<Record<ReconnectDelayInstantName, ReconnectDelayInstant | null>>;

export interface ReconnectDelayInstants {
    /** Median of harness clock minus database clock over the samples. */
    readonly offsetMs: number;
    readonly instants: Instants;
}

interface ToInstantInput {
    readonly clock: ReconnectDelayInstant['clock'];
    readonly observedAtEpochMs: number;
    /** Added to a database instant to put it on the harness clock; zero for the harness's and the old process's. */
    readonly offsetMs: number;
    readonly how: string;
}

export function computeReconnectDelayInstants(input: ReconnectDelayInstantsInput): ReconnectDelayInstants {
    const offsetMs = computeMedian(input.samples.map((sample) => sample.harnessEpochMs - sample.databaseEpochMs));
    const harness = (kind: ReconnectHarnessEvent['kind'], how: string) => {
        const event = input.harnessEvents.find((candidate) => candidate.kind === kind);
        return event === undefined
            ? null
            : toInstant({ clock: 'harness', observedAtEpochMs: event.atEpochMs, offsetMs: 0, how });
    };
    const oldProcess = (kind: ReconnectProcessEvent['kind'], how: string) => {
        const event = input.oldProcessEvents.find((candidate) =>
            candidate.kind === kind &&
            (!('sessionId' in candidate) || candidate.sessionId === input.identities.sessionId)
        );
        return event === undefined
            ? null
            : toInstant({ clock: 'old-process', observedAtEpochMs: event.atEpochMs, offsetMs: 0, how });
    };
    const faultStarted = toFaultStarted(input.case, harness, oldProcess);
    return {
        offsetMs,
        instants: {
            'fault-started': faultStarted,
            'old-last-renewal-answered': toLastRenewalAnswered(input.oldProcessEvents, faultStarted),
            'old-process-resumed': harness('old-process-resumed', 'the harness sent SIGCONT to the old process'),
            'new-socket-requested': harness('new-socket-requested', 'the harness opened the new socket'),
            'new-socket-open': harness('new-socket-open', 'the new socket opened after the new process registered it'),
            'new-connect-committed': toNewConnectCommitted(input, offsetMs),
            'old-generation-released': toOldGenerationReleased(input, offsetMs),
            'old-process-socket-ended': input.case === 'gone'
                ? faultStarted
                : oldProcess('socket-close', 'the old process saw the old socket close'),
            'old-client-socket-closed': harness('old-socket-closed', 'the harness saw the old socket close'),
            'old-process-shutdown': oldProcess('health-shutdown', 'the old process logged its lease-loss shutdown'),
            'old-lease-expiry': toOldLeaseExpiry(input.samples, offsetMs),
            'old-lease-lapse-confirmed': toDatabaseInstant(
                input.samples.find((sample) => sample.oldHolderLease === 'lapsed'),
                offsetMs,
                'first holder-lease read, margin included, that answered lapsed'
            )
        }
    };
}

type ReadInstant<Kind> = (kind: Kind, how: string) => ReconnectDelayInstant | null;

function toFaultStarted(
    reconnectCase: ReconnectDelayInstantsInput['case'],
    harness: ReadInstant<ReconnectHarnessEvent['kind']>,
    oldProcess: ReadInstant<ReconnectProcessEvent['kind']>
): ReconnectDelayInstant | null {
    switch (reconnectCase) {
        case 'gone':
            return harness('fault-started', 'the harness sent SIGKILL to the old process');
        case 'frozen':
            return harness('fault-started', 'the harness sent SIGSTOP to the old process');
        case 'paused':
            return oldProcess('renewal-held', 'the old process withheld its first lease renewal');
        case 'reachable':
            return null;
    }
}

/** The renewal whose lease the fault leaves to run out: the last one answered at or before the fault. */
function toLastRenewalAnswered(
    events: readonly ReconnectProcessEvent[],
    faultStarted: ReconnectDelayInstant | null
): ReconnectDelayInstant | null {
    const renewal = faultStarted === null
        ? undefined
        : events.findLast((event) => event.kind === 'renewal-answered' && event.atEpochMs <= faultStarted.atEpochMs);
    return renewal === undefined
        ? null
        : toInstant({
            clock: 'old-process',
            observedAtEpochMs: renewal.atEpochMs,
            offsetMs: 0,
            how: 'the last lease renewal the old process saw answered before the fault'
        });
}

function toNewConnectCommitted(input: ReconnectDelayInstantsInput, offsetMs: number): ReconnectDelayInstant | null {
    const { newHolderId, newGenerationId } = input.identities;
    const sample = input.samples.find((candidate) => hasGeneration(candidate, newHolderId, newGenerationId));
    return toDatabaseInstant(sample, offsetMs, 'first read that found the new generation\'s holder record');
}

function toOldGenerationReleased(input: ReconnectDelayInstantsInput, offsetMs: number): ReconnectDelayInstant | null {
    const { oldHolderId, oldGenerationId } = input.identities;
    const firstHeld = input.samples.findIndex((sample) => hasGeneration(sample, oldHolderId, oldGenerationId));
    const released = firstHeld === -1
        ? undefined
        : input.samples.slice(firstHeld).find((sample) => !hasGeneration(sample, oldHolderId, oldGenerationId));
    return toDatabaseInstant(released, offsetMs, 'first read after the old generation\'s holder record that lacked it');
}

function toOldLeaseExpiry(
    samples: readonly ReconnectDelayDatabaseSample[],
    offsetMs: number
): ReconnectDelayInstant | null {
    const expiry = samples.findLast((sample) => sample.oldHolderLeaseExpiresAtEpochMs !== null)
        ?.oldHolderLeaseExpiresAtEpochMs;
    return expiry === undefined || expiry === null
        ? null
        : toInstant({
            clock: 'database',
            observedAtEpochMs: expiry,
            offsetMs,
            how: 'the old holder\'s last lease expiry the database held'
        });
}

function toDatabaseInstant(
    sample: ReconnectDelayDatabaseSample | undefined,
    offsetMs: number,
    how: string
): ReconnectDelayInstant | null {
    return sample === undefined
        ? null
        : toInstant({ clock: 'database', observedAtEpochMs: sample.databaseEpochMs, offsetMs, how });
}

function toInstant({ clock, observedAtEpochMs, offsetMs, how }: ToInstantInput): ReconnectDelayInstant {
    return { atEpochMs: observedAtEpochMs + offsetMs, clock, observedAtEpochMs, how };
}

function hasGeneration(sample: ReconnectDelayDatabaseSample, holderId: string, generationId: string): boolean {
    return sample.holderGenerations.some((held) => held.holderId === holderId && held.generationId === generationId);
}

function computeMedian(values: readonly number[]): number {
    const sorted = [...values].sort((left, right) => left - right);
    return sorted[Math.floor(sorted.length / 2)] ?? 0;
}
