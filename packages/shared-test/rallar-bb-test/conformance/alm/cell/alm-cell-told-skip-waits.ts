import type { ALInboundOrderingSkipReason } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../rallar-black-box-test-contracts.ts';

import { ALM_TOLD_SKIP_TOPIC, toDiagnosticWait } from '../alm-conformance-diagnostic-waits.ts';
import { toOrderingKey } from '../alm-conformance-ordering-commands.ts';
import { isAlmRecipientRole } from '../alm-conformance-roles.ts';
import type { AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';

/** One range of the cell's track its recipient's app is told it skips, and why. */
export interface AlmConformanceToldSkip {
    readonly fromSeq: number;
    readonly throughSeq: number;
    readonly reason: ALInboundOrderingSkipReason;
}

/**
 * The skip the recipient's app is told, as its recording listener states it. One sender holds the cell's track, so its
 * ordering key names it; the fields are matched whatever their key order. Only a recipient whose connect records track
 * breaks states one (`trackBreakListener`).
 */
export function toToldSkipWait(
    step: AlmConformanceStepInput,
    skip: AlmConformanceToldSkip
): RallarBlackBoxTestWaitCommand {
    return toDiagnosticWait({
        step,
        name: `told-${skip.reason}-${skip.fromSeq}-${skip.throughSeq}`,
        topic: ALM_TOLD_SKIP_TOPIC,
        historyFrom: 'cell',
        payloadFields: {
            'data.orderingKey': toOrderingKey(step),
            'data.fromSeq': skip.fromSeq,
            'data.throughSeq': skip.throughSeq,
            'data.reason': skip.reason
        }
    });
}

/** Whether the recipient's connect records the skips its app is told, so a cell may wait for them. */
export function isAlmToldSkipRecorded(step: AlmConformanceStepInput): boolean {
    return step.input.trackBreakListener === 'record';
}

/**
 * Only a recipient is told of skips in most of the lane's cells, so only its connect installs the recording listener;
 * a cell whose every page receives a track it may give up installs it on every page.
 */
export function isAlmTrackBreakListenerInstalled(step: AlmConformanceStepInput): boolean {
    return isAlmToldSkipRecorded(step) &&
        (isAlmRecipientRole(step.role) || step.connect?.toldSkipsOnEveryRole === true);
}

/**
 * A role whose page records the skips its app is told ends its cell proving it was told none of the cell's keys its
 * commands do not judge: a session that gives a sequence up delivers on, so the cell would otherwise pass over a
 * sender's fault. A role that waits for skips of the cell's track, or for any skip it does not name by key, keeps its
 * own list instead. A role that judges only some of the cell's per-origin tracks (`<track>:<origin>`), or the track
 * its scenario's bare key names, is still guarded on every other key of the cell: the track itself, its numbered
 * tracks, each other origin's track, and the scenario's bare key where it judges none of it.
 */
export function toToldSkipGuardWaits(
    step: AlmConformanceStepInput,
    commands: readonly RallarBlackBoxTestCommand[]
): readonly RallarBlackBoxTestWaitCommand[] {
    if (!isAlmTrackBreakListenerInstalled(step)) {
        return [];
    }
    const judged = commands.flatMap(toToldSkipWaits).map(toJudgedOrderingKey);
    if (judged.length === 0) {
        return toNoneToldSkipWaits(step);
    }
    const track = toOrderingKey(step);
    const origins = step.roles.map((role) => `${track}:${role}`);
    const judgeable = [...origins, step.scenarioKey];
    return judged.every((key) => key !== undefined && judgeable.includes(key))
        ? toUnjudgedToldSkipWaits(step, judgeable.filter((key) => !judged.includes(key)))
        : [];
}

/**
 * The page told its app no skip of the cell's tracks in the cell: the one its prefix names, each numbered after it,
 * and one keyed by the scenario's bare key. An earlier cell's track can still be told a skip on the same page, so the
 * guard reads its own cell's history, and only after the role's every arrival wait, at no cost: a skip is told in its
 * place in the delivery chain, before any copy above it is delivered.
 */
function toNoneToldSkipWaits(step: AlmConformanceStepInput): readonly RallarBlackBoxTestWaitCommand[] {
    return [
        toNoneToldSkipWait(step, 'none-told-on-track', `"orderingKey":"${toOrderingKey(step)}`),
        toNoneToldSkipWait(step, 'none-told-on-key', `"orderingKey":"${step.scenarioKey}"`)
    ];
}

/**
 * {@link toNoneToldSkipWaits} with the cell's prefix spelled out key by key, leaving out the judged keys: the
 * `unjudged` keys are the per-origin tracks and the bare key the role's commands do not judge.
 */
function toUnjudgedToldSkipWaits(
    step: AlmConformanceStepInput,
    unjudged: readonly string[]
): readonly RallarBlackBoxTestWaitCommand[] {
    const track = toOrderingKey(step);
    return [
        toNoneToldSkipWait(step, 'none-told-on-track', `"orderingKey":"${track}"`),
        toNoneToldSkipWait(step, 'none-told-on-numbered-track', `"orderingKey":"${track}-`),
        ...unjudged.filter((key) => key !== step.scenarioKey).map((origin) =>
            toNoneToldSkipWait(
                step,
                `none-told-on-track-${origin.slice(track.length + 1)}`,
                `"orderingKey":"${origin}"`
            )
        ),
        ...(unjudged.includes(step.scenarioKey)
            ? [toNoneToldSkipWait(step, 'none-told-on-key', `"orderingKey":"${step.scenarioKey}"`)]
            : [])
    ];
}

/** The key a told-skip wait names, or `undefined` for one that names none. */
function toJudgedOrderingKey(wait: RallarBlackBoxTestWaitCommand): string | undefined {
    const key = wait.match.payloadFields?.['data.orderingKey'];
    return typeof key === 'string' ? key : undefined;
}

function toNoneToldSkipWait(
    step: AlmConformanceStepInput,
    name: string,
    contains: string
): RallarBlackBoxTestWaitCommand {
    const absence = toDiagnosticWait({
        step,
        name,
        topic: ALM_TOLD_SKIP_TOPIC,
        historyFrom: 'cell',
        contains,
        absent: true
    });
    return { ...absence, timeoutMs: 0 };
}

/** The waits for a told skip among the commands; one nested in a parallel group or a loop counts. */
function toToldSkipWaits(command: RallarBlackBoxTestCommand): readonly RallarBlackBoxTestWaitCommand[] {
    switch (command.kind) {
        case 'wait':
            return command.match.topic === ALM_TOLD_SKIP_TOPIC && command.absent !== true ? [command] : [];
        case 'parallel':
            return command.groups.flatMap((group) => group.commands.flatMap(toToldSkipWaits));
        case 'loop':
            return command.commands.flatMap(toToldSkipWaits);
        default:
            return [];
    }
}
