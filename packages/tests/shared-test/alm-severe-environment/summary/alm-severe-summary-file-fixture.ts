import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';

const NONE_MISSING = { count: 0, neverAdmitted: { count: 0 }, refused: [], keptBack: { count: 0 }, noTrace: { count: 0 } };

interface PairInput {
    readonly phase?: string;
    readonly kind?: string;
    readonly sender?: string;
    readonly receiver?: string;
    readonly counts?: readonly [scheduled: number, offered: number, arrived: number, inTime: number];
    readonly missing?: ApiJsonObject;
    readonly twice?: number;
    readonly age?: Readonly<{ median: number; p95: number; max: number; tooFewSamples?: boolean; }> | 'none';
}

/** One sender's messages for one receiver in one phase. */
export function toPair(input: PairInput = {}): ApiJsonObject {
    const { phase = 'bad', kind = 'command', sender = 'a', receiver = 'b', twice = 0 } = input;
    const [scheduled, offered, arrived, arrivedInTime] = input.counts ?? [60, 60, 60, 60];
    const age = input.age ?? { median: 20, p95: 40, max: 50 };
    return {
        phase,
        kind,
        sender,
        receiver,
        scheduled,
        offered,
        arrived,
        arrivedInTime,
        canStillArrive: 0,
        missing: input.missing ?? NONE_MISSING,
        copiesReceivedTwice: twice,
        ageMs: age === 'none' ? { kind: 'no-samples' } : {
            kind: 'recorded',
            median: age.median,
            p95: { value: age.p95, tooFewSamples: age.tooFewSamples ?? false },
            max: age.max
        }
    };
}

export interface RunFileInput {
    readonly runId?: string;
    readonly seed?: number;
    readonly measures?: ApiJsonObject;
    /** Whole members of the file, in place of its own. */
    readonly change?: Readonly<Record<string, ApiJsonValue>>;
}

/** A file of a run as the profile writes it, less what no summary reads. */
export function toRunFile({ runId = 'run-1', seed = 1, measures = {}, change = {} }: RunFileInput = {}): ApiJsonObject {
    return {
        kind: 'run',
        schemaVersion: 1,
        runId,
        build: { commit: 'commit-a', mainCommit: 'main-a', hasUncommittedChanges: false },
        entryLimit: { maxRoundTripMs: 868 },
        condition: { name: 'poor', badPhaseMs: { value: 60_000 } },
        carrier: 'ws',
        seed,
        phaseLengths: { settledMs: 30_000, badMs: 60_000, recoveryMs: 60_000 },
        apiMode: 'postgres',
        serverSettings: { SETTING: '1' },
        stream: { payloadBytes: 256 },
        standing: { kind: 'may-be-baseline' },
        limits: ['a limit'],
        measures: {
            deliveries: [toPair()],
            chargedRetries: [],
            online: { room: [{ phase: 'bad', online: 45, offline: 15, notJudged: 0 }] },
            recovery: {
                untilOnline: { kind: 'online', afterMs: 2000 },
                untilNormal: { live: { kind: 'back-to-normal', afterMs: 1000 }, command: { kind: 'not-recovered' } }
            },
            wayBack: [{ disconnections: 0, gaveUp: [], triggeredReturns: [] }],
            ...measures
        },
        spentReceipts: {
            phases: ['settled', 'bad', 'recovery'].map((phase) => ({ phase, rtc: 0, ws: 0 })),
            reachedEveryReceiverAtLeast: 0
        },
        serverResends: [],
        cells: ['missing-recipient-retry', 'edge-order-stream', 'delivery-reload'].map((scenarioKey) => ({
            scenarioKey,
            outcome: { kind: 'passed' }
        })),
        ...change
    };
}

export function toRefusedFile(runId: string, change: Readonly<Record<string, ApiJsonValue>> = {}): ApiJsonObject {
    const { standing: _, limits: __, measures: ___, spentReceipts: ____, serverResends: _____, ...setup } = toRunFile({
        runId
    });
    return { ...setup, kind: 'refused-run', issues: ['no first send', 'no last send'], ...change };
}
