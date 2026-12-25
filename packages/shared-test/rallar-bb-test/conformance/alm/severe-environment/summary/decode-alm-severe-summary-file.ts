import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import { validateJsonSchema, type JsonSchema } from '../../../../schema/json-schema-validation.ts';
import type { AlmSevereCellRecord } from '../cells/alm-severe-cell-record.ts';
import type { AlmSevereRunMeasures } from '../measures/compute-alm-severe-run-measures.ts';
import type { AlmSevereServerResendMeasure } from '../run/compute-alm-severe-server-resends.ts';
import type { AlmSevereRefusedRunFile, AlmSevereRunFile } from '../run/create-alm-severe-run-file.ts';

/** What every file states of its run, which decides whether two may be joined. */
export interface AlmSevereSummarySetup extends
    Pick<
        AlmSevereRunFile,
        | 'runId'
        | 'build'
        | 'entryLimit'
        | 'condition'
        | 'carrier'
        | 'seed'
        | 'phaseLengths'
        | 'apiMode'
        | 'serverSettings'
        | 'stream'
    > {
    readonly schemaVersion: number;
    /** The files of versions 1 and 2 are of runs without them. */
    readonly cells: readonly Pick<AlmSevereCellRecord, 'scenarioKey' | 'outcome'>[] | 'not-recorded';
}

export interface AlmSevereSummaryRun
    extends AlmSevereSummarySetup, Pick<AlmSevereRunFile, 'kind' | 'standing' | 'limits'> {
    readonly measures:
        & Pick<AlmSevereRunMeasures, 'deliveries' | 'resends' | 'recovery' | 'wayBack'>
        & Readonly<{
            online: Pick<AlmSevereRunMeasures['online'], 'room'>;
        }>;
    /** Version 1 of the file did not measure it. */
    readonly serverResends: readonly AlmSevereServerResendMeasure[] | 'not-measured';
}

export type AlmSevereSummaryRefusedRun = AlmSevereSummarySetup & Pick<AlmSevereRefusedRunFile, 'kind' | 'issues'>;

export type AlmSevereSummaryFile = AlmSevereSummaryRun | AlmSevereSummaryRefusedRun;

const TEXT: JsonSchema = { type: 'string' };
const NUMBER: JsonSchema = { type: 'number' };
const FLAG: JsonSchema = { type: 'boolean' };
const RECORD: JsonSchema = { type: 'object' };
const NUMBER_OR_TEXT: JsonSchema = { type: ['number', 'string'] };
const PHASE: JsonSchema = { enum: ['settled', 'bad', 'recovery'] };
const MESSAGE_KIND: JsonSchema = { enum: ['live', 'command'] };
const MISSING_PART = toObject({ count: NUMBER });
const CAME_BACK_BY: JsonSchema = { enum: ['itself', 'send', 'trigger', 'not-back'] };
/** An outcome that has a time states it in `afterMs`. */
const UNTIL_ONLINE = toOutcome('online', ['not-recovered', 'not-judged', 'never-left-online']);
const UNTIL_NORMAL = toOutcome('back-to-normal', ['not-recovered', 'not-judged']);
const UNTIL_NORMAL_BY_KIND = toObject({ live: UNTIL_NORMAL, command: UNTIL_NORMAL });

const SETUP: Readonly<Record<string, JsonSchema>> = {
    schemaVersion: { enum: [1, 2, 3] },
    runId: TEXT,
    build: toObject({ commit: TEXT, mainCommit: TEXT, hasUncommittedChanges: FLAG }),
    entryLimit: toObject({ maxRoundTripMs: NUMBER }),
    condition: toObject({ name: TEXT }),
    carrier: { enum: ['ws', 'rtc', 'rtc-with-ws-fallback'] },
    seed: NUMBER,
    phaseLengths: toObject({ settledMs: NUMBER, badMs: NUMBER, recoveryMs: NUMBER }),
    apiMode: TEXT,
    serverSettings: RECORD,
    stream: RECORD
};

const DELIVERY = toObject({
    phase: PHASE,
    kind: MESSAGE_KIND,
    scheduled: NUMBER,
    offered: NUMBER,
    arrived: NUMBER,
    arrivedInTime: NUMBER,
    canStillArrive: NUMBER,
    missing: toObject({
        count: NUMBER,
        neverAdmitted: MISSING_PART,
        refused: toList(toObject({ reason: TEXT, count: NUMBER })),
        keptBack: MISSING_PART,
        noTrace: MISSING_PART
    }),
    copiesReceivedTwice: NUMBER,
    ageMs: {
        oneOf: [
            toObject({ kind: { const: 'no-samples' } }),
            toObject({
                kind: { const: 'recorded' },
                median: NUMBER,
                p95: toObject({ value: NUMBER, tooFewSamples: FLAG }),
                max: NUMBER
            })
        ]
    }
});

const MEASURES = toObject({
    deliveries: toList(DELIVERY),
    resends: toList(toObject({ phase: PHASE, kind: MESSAGE_KIND, copiesSentAgain: NUMBER })),
    online: toObject({
        room: toList(toObject({ phase: PHASE, online: NUMBER, offline: NUMBER, notJudged: NUMBER }))
    }),
    recovery: toObject({ untilOnline: UNTIL_ONLINE, untilNormal: UNTIL_NORMAL_BY_KIND }),
    wayBack: toList(toObject({
        disconnections: NUMBER,
        gaveUp: toList(toObject({ afterMs: NUMBER, cameBackBy: CAME_BACK_BY })),
        triggeredReturns: toList(toObject({
            cameBackBy: CAME_BACK_BY,
            untilOnline: UNTIL_ONLINE,
            untilNormal: UNTIL_NORMAL_BY_KIND
        }))
    }))
});

/** Of the files from version 3 on. */
const CELLS = toList(toObject({
    scenarioKey: TEXT,
    outcome: {
        oneOf: [
            toObject({ kind: { const: 'passed' } }),
            toObject({ kind: { const: 'failed' }, reasons: toList(TEXT) }),
            toObject({ kind: { const: 'not-run' }, reason: TEXT })
        ]
    }
}));

const REFUSED_RUN = { ...SETUP, kind: { const: 'refused-run' }, issues: toList(TEXT) };
const RUN_V1: Readonly<Record<string, JsonSchema>> = {
    ...SETUP,
    kind: { const: 'run' },
    standing: {
        oneOf: [
            toObject({ kind: { const: 'may-be-baseline' } }),
            toObject({ kind: { const: 'trial' }, reasons: toList(TEXT) })
        ]
    },
    limits: toList(TEXT),
    measures: MEASURES
};
const RUN_V2: Readonly<Record<string, JsonSchema>> = {
    ...RUN_V1,
    serverResends: toList(toObject({
        phase: { enum: ['settled', 'bad', 'recovery', 'tail'] },
        republications: NUMBER_OR_TEXT,
        copiesPublishedAgain: NUMBER_OR_TEXT
    }))
};

/** The left names every part of the file that a summary reads and that is not as a run of the profile writes it. */
export function decodeAlmSevereSummaryFile(content: ApiJsonValue): Either<readonly string[], AlmSevereSummaryFile> {
    if (!isApiJsonObject(content) || (content.kind !== 'run' && content.kind !== 'refused-run')) {
        return Either.ofLeft(['it is no file of a severe-environment run']);
    }
    const isVersion1 = content.schemaVersion === 1;
    const hasCells = !isVersion1 && content.schemaVersion !== 2;
    const kindSchema = content.kind === 'refused-run' ? REFUSED_RUN : isVersion1 ? RUN_V1 : RUN_V2;
    const issues =
        validateJsonSchema(toObject(hasCells ? { ...kindSchema, cells: CELLS } : kindSchema), content).errors;
    if (issues.length > 0) {
        return Either.ofLeft(issues.map(({ path, message }) => `${path}: ${message}`));
    }
    // The schema holds every member the types below name and a summary reads.
    return Either.ofRight({
        ...content,
        ...(content.kind === 'run' && isVersion1 ? { serverResends: 'not-measured' } : {}),
        ...(hasCells ? {} : { cells: 'not-recorded' })
    } as object as AlmSevereSummaryFile);
}

function toObject(properties: Readonly<Record<string, JsonSchema>>): JsonSchema {
    return { type: 'object', required: Object.keys(properties), properties };
}

function toList(items: JsonSchema): JsonSchema {
    return { type: 'array', items };
}

function toOutcome(timed: string, others: readonly string[]): JsonSchema {
    return {
        oneOf: [toObject({ kind: { const: timed }, afterMs: NUMBER }), toObject({ kind: { enum: others } })]
    };
}
