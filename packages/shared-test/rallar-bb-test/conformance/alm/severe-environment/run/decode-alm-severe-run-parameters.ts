import { Either } from '@shared/resilience/Either.ts';

import { ALM_CONFORMANCE_CARRIERS, type AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import {
    decodeAlmLaneNetworkRelayParameters,
    type AlmLaneNetworkRelayParameters,
    type AlmLaneNetworkRelayValues
} from '../../lane-network-relays/decode-alm-lane-network-relay-parameters.ts';
import {
    createAlmSevereConditions,
    type AlmSevereCondition,
    type AlmSevereEntryLimit
} from '../create-alm-severe-conditions.ts';
import { resolveAlmSevereConditionUnderEntryLimit } from '../resolve-alm-severe-condition-under-entry-limit.ts';

/** The profile's environment as read; an absent or empty variable takes its default where the parameter has one. */
export interface AlmSevereRunValues extends AlmLaneNetworkRelayValues {
    /** `RALLAR_BLACK_BOX_ALM_SEVERE_CONDITION`; absent runs no profile at all, which its reader decides. */
    readonly condition: string | undefined;
    readonly carrier: string | undefined;
    readonly seed: string | undefined;
    readonly outputDirectory: string | undefined;
    readonly settledMs: string | undefined;
    readonly badMs: string | undefined;
    readonly recoveryMs: string | undefined;
    /** `RALLAR_BLACK_BOX_API_MODE`. */
    readonly apiMode: string | undefined;
    /** `RALLAR_BLACK_BOX_STORAGE_DIR`, where the control server journals every event the pages forward. */
    readonly recorderDirectory: string | undefined;
}

/** How long each phase of a run lasts; the judging tail is the command lifetime and no choice of a run. */
export interface AlmSeverePhaseLengths {
    readonly settledMs: number;
    readonly badMs: number;
    readonly recoveryMs: number;
}

export interface AlmSevereRunParameters {
    readonly condition: AlmSevereCondition;
    readonly entryLimit: AlmSevereEntryLimit;
    readonly carrier: AlmConformanceCarrier;
    readonly seed: number;
    readonly outputDirectory: string;
    readonly recorderDirectory: string;
    readonly phaseLengths: AlmSeverePhaseLengths;
    /** Whether a phase is not of the profile's own length, as a trial of the profile itself may have it. */
    readonly hasTrialPhases: boolean;
    readonly networkRelays: AlmLaneNetworkRelayParameters;
}

const VARIABLE_PREFIX = 'RALLAR_BLACK_BOX_ALM_SEVERE_';
const SETTLED_MS = 30_000;
const RECOVERY_MS = 60_000;
/** The streams' two intervals divide it, so a window of whole phases holds a whole number of messages of each. */
const PHASE_STEP_MS = 1000;
const MAX_PHASE_MS = 300_000;
const MAX_SEED = 0xFFFF_FFFF;

/**
 * Every refused value is named with the values the profile accepts, so a run fails before any page opens. A condition
 * meant to be under the entry limit of the build and that is not is refused here too.
 */
export function decodeAlmSevereRunParameters(
    values: AlmSevereRunValues,
    entryLimit: AlmSevereEntryLimit
): Either<readonly string[], AlmSevereRunParameters> {
    const condition = decodeCondition(values.condition, entryLimit);
    const carrier = decodeCarrier(values.carrier);
    const seed = decodeSeed(values.seed);
    const outputDirectory = decodeDirectory(`${VARIABLE_PREFIX}OUTPUT_DIR`, values.outputDirectory);
    const recorderDirectory = decodeDirectory('RALLAR_BLACK_BOX_STORAGE_DIR', values.recorderDirectory);
    const phaseLengths = decodePhaseLengths(values, condition.right?.badPhaseMs.value);
    const networkRelays = decodeNetworkRelays(values);
    const issues = [
        ...(condition.left ?? []),
        ...(carrier.left ?? []),
        ...(seed.left ?? []),
        ...(outputDirectory.left ?? []),
        ...(recorderDirectory.left ?? []),
        ...(phaseLengths.left ?? []),
        ...(networkRelays.left ?? []),
        ...(toPresent(values.apiMode) === 'memory' ? [] : [
            `RALLAR_BLACK_BOX_API_MODE=${values.apiMode ?? ''} is not accepted; accepted values: memory, so that ` +
            'database time does not enter a network figure.'
        ])
    ];
    if (
        issues.length > 0 || condition.right === undefined || carrier.right === undefined ||
        seed.right === undefined || outputDirectory.right === undefined || recorderDirectory.right === undefined ||
        phaseLengths.right === undefined || networkRelays.right === undefined
    ) {
        return Either.ofLeft(issues);
    }
    const lengths = phaseLengths.right;
    return Either.ofRight({
        condition: condition.right,
        entryLimit,
        carrier: carrier.right,
        seed: seed.right,
        outputDirectory: outputDirectory.right,
        recorderDirectory: recorderDirectory.right,
        phaseLengths: lengths,
        hasTrialPhases: lengths.settledMs !== SETTLED_MS || lengths.recoveryMs !== RECOVERY_MS ||
            lengths.badMs !== condition.right.badPhaseMs.value,
        networkRelays: networkRelays.right
    });
}

function decodeCondition(
    value: string | undefined,
    entryLimit: AlmSevereEntryLimit
): Either<readonly string[], AlmSevereCondition> {
    const conditions = createAlmSevereConditions(entryLimit);
    const name = toPresent(value) ?? '';
    const condition = conditions.find((candidate) => candidate.name === name);
    if (condition === undefined) {
        return Either.ofLeft([
            `${VARIABLE_PREFIX}CONDITION=${name} is not accepted; accepted values: ` +
            `${conditions.map((candidate) => candidate.name).join(', ')}.`
        ]);
    }
    if (condition.bytesPerSecond.value !== 'uncapped') {
        return Either.ofLeft([
            `${VARIABLE_PREFIX}CONDITION=${name} is not accepted yet: the payload that fills its bandwidth cap is not ` +
            'sized, so a run would offer less than the cap and measure no narrow network.'
        ]);
    }
    return resolveAlmSevereConditionUnderEntryLimit(condition, entryLimit)
        .mapLeft(({ reason }) => [`${VARIABLE_PREFIX}CONDITION=${name} is refused: ${reason}.`]);
}

function decodeCarrier(value: string | undefined): Either<readonly string[], AlmConformanceCarrier> {
    const name = toPresent(value) ?? '';
    const carrier = ALM_CONFORMANCE_CARRIERS.find((candidate) => candidate === name);
    return carrier === undefined
        ? Either.ofLeft([
            `${VARIABLE_PREFIX}CARRIER=${name} is not accepted; accepted values: ${
                ALM_CONFORMANCE_CARRIERS.join(', ')
            }.`
        ])
        : Either.ofRight(carrier);
}

function decodeSeed(value: string | undefined): Either<readonly string[], number> {
    const text = toPresent(value) ?? '';
    return /^\d+$/.test(text) && Number(text) <= MAX_SEED
        ? Either.ofRight(Number(text))
        : Either.ofLeft([
            `${VARIABLE_PREFIX}SEED=${text} is not accepted; accepted values: an integer from 0 to ${MAX_SEED}.`
        ]);
}

/** The control server starts in another working directory than the run, so a relative path would name two places. */
function decodeDirectory(name: string, value: string | undefined): Either<readonly string[], string> {
    const directory = toPresent(value) ?? '';
    return directory.startsWith('/')
        ? Either.ofRight(directory)
        : Either.ofLeft([`${name}=${directory} is not accepted; accepted values: an absolute path.`]);
}

function decodePhaseLengths(
    values: AlmSevereRunValues,
    conditionBadMs: number | undefined
): Either<readonly string[], AlmSeverePhaseLengths> {
    const settledMs = decodePhaseMs('SETTLED_MS', values.settledMs, SETTLED_MS);
    // A refused condition has no length of its own; its own refusal says so.
    const badMs = decodePhaseMs('BAD_MS', values.badMs, conditionBadMs ?? PHASE_STEP_MS);
    const recoveryMs = decodePhaseMs('RECOVERY_MS', values.recoveryMs, RECOVERY_MS);
    if (settledMs.right === undefined || badMs.right === undefined || recoveryMs.right === undefined) {
        return Either.ofLeft([...(settledMs.left ?? []), ...(badMs.left ?? []), ...(recoveryMs.left ?? [])]);
    }
    return Either.ofRight({ settledMs: settledMs.right, badMs: badMs.right, recoveryMs: recoveryMs.right });
}

function decodePhaseMs(
    name: string,
    value: string | undefined,
    profileMs: number
): Either<readonly string[], number> {
    const text = toPresent(value) ?? String(profileMs);
    const lengthMs = Number(text);
    return /^\d+$/.test(text) && lengthMs > 0 && lengthMs <= MAX_PHASE_MS && lengthMs % PHASE_STEP_MS === 0
        ? Either.ofRight(lengthMs)
        : Either.ofLeft([
            `${VARIABLE_PREFIX}${name}=${text} is not accepted; accepted values: whole seconds in milliseconds, up to ` +
            `${MAX_PHASE_MS}.`
        ]);
}

function decodeNetworkRelays(
    values: AlmLaneNetworkRelayValues
): Either<readonly string[], AlmLaneNetworkRelayParameters> {
    if (toPresent(values.networkImpairment) !== undefined) {
        return Either.ofLeft([
            'RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT is not accepted: the profile\'s condition says what the relays do.'
        ]);
    }
    return decodeAlmLaneNetworkRelayParameters(values).flatMap<readonly string[], AlmLaneNetworkRelayParameters>(
        (issues) => Either.ofLeft(issues),
        (parameters) =>
            parameters === 'unrelayed'
                ? Either.ofLeft([
                    'RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT is required: the relays are what a condition is applied by.'
                ])
                : Either.ofRight(parameters)
    );
}

function toPresent(value: string | undefined): string | undefined {
    const trimmed = value?.trim() ?? '';
    return trimmed.length === 0 ? undefined : trimmed;
}
