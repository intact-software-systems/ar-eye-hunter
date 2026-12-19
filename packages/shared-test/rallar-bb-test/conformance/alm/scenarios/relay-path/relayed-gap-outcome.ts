import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestLoopCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { ALM_TOLD_SKIP_TOPIC, toDiagnosticWait } from '../../alm-conformance-diagnostic-waits.ts';
import { toResultAssertion } from '../../alm-conformance-message-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import type { AlmConformanceRole } from '../../alm-conformance-roles.ts';
import type { AlmConformanceStepInput } from '../../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from '../../cell/compute-commands-timeout-ms.ts';

/** The held sequence of every origin's track: the one a receiver either is handed in order or gives up. */
const HELD_SEQ = 2;

export interface RelayedGapOutcomeInput {
    /** The origins whose tracks the page hears. */
    readonly origins: readonly AlmConformanceRole[];
    /** The copies of the cell's type the page holds when every held send arrived. */
    readonly deliveredCount: number;
    /** The ordering key of `origin`'s track. */
    readonly toOrderingKey: (origin: AlmConformanceRole) => string;
}

/**
 * A receiver whose wait for a held send outlasts its give-up is told a skip of it and refuses the late copy, so for
 * each track it hears the page ends with exactly one outcome of the held send: handed over in order, or one told
 * `gave-up` skip in its place. One branch per set of tracks the page was told a skip of claims exactly those skips,
 * none on the other tracks, and exactly the copies that leaves; the branches are exclusive, so exactly one passes. A
 * page that holds fewer copies than its skips leave (silence) or as many as if none were skipped while told one
 * (both) passes none, and the assertion after them fails. Order is the track waits' claim: a held send handed over
 * after its successor was released could only follow a give-up, so it is a page that was told and handed both.
 * Every branch runs after the page released every track's third send: each outcome is decided by then, so the
 * claims read what is recorded and wait for nothing.
 */
export function toRelayedGapOutcomeCommands(
    step: AlmConformanceStepInput,
    input: RelayedGapOutcomeInput
): readonly RallarBlackBoxTestCommand[] {
    const branches = toToldSets(input.origins).map((told) => toBranch(step, input, told));
    return [
        {
            kind: 'parallel',
            commandId: toCommandId(step, 'gap-outcomes'),
            continueOnFailure: true,
            timeoutMs: Math.max(...branches.map((branch) => branch.timeoutMs)),
            groups: branches.map((branch) => ({ groupId: branch.commandId, commands: [branch] }))
        },
        toResultAssertion({
            step,
            name: 'assert-one-gap-outcome',
            resultName: 'gap-outcomes',
            field: 'failed',
            operator: 'equals',
            expected: branches.length - 1
        })
    ];
}

/** Every subset of the origins, in the origins' order: the tracks one branch claims a skip of. */
function toToldSets(origins: readonly AlmConformanceRole[]): readonly (readonly AlmConformanceRole[])[] {
    return origins.reduce<readonly (readonly AlmConformanceRole[])[]>(
        (sets, origin) => [...sets, ...sets.map((set) => [...set, origin])],
        [[]]
    );
}

/** One branch: a loop of one iteration whose id names it and whose timeout covers its claims. */
type RelayedGapOutcomeBranch = RallarBlackBoxTestLoopCommand & {
    readonly commandId: string;
    readonly timeoutMs: number;
};

/** One iteration that stops at its first false claim; the skip claims come first, so a false branch ends at once. */
function toBranch(
    step: AlmConformanceStepInput,
    input: RelayedGapOutcomeInput,
    told: readonly AlmConformanceRole[]
): RelayedGapOutcomeBranch {
    const name = `gap-outcome-told-${told.length === 0 ? 'none' : told.join('-')}`;
    const count = input.deliveredCount - told.length;
    const commands: readonly RallarBlackBoxTestCommand[] = [
        ...input.origins.map((origin) =>
            told.includes(origin)
                ? toGaveUpWait(step, `${name}-gave-up-${origin}`, input.toOrderingKey(origin))
                : toNoneToldWait(step, `${name}-none-${origin}`, input.toOrderingKey(origin))
        ),
        {
            ...toReceivedCommand({ ...step, index: count, count, absent: false }),
            commandId: toCommandId(step, `${name}-received-${count}`)
        },
        {
            ...toReceivedCommand({ ...step, index: count + 1, count: count + 1, absent: true }),
            commandId: toCommandId(step, `${name}-not-received-${count + 1}`),
            windowMs: 0,
            timeoutMs: RESPONSE_MARGIN_MS
        }
    ];
    return {
        kind: 'loop',
        commandId: toCommandId(step, name),
        until: 'first-success',
        count: 1,
        timeoutMs: computeCommandsTimeoutMs(commands, `${step.role}'s ${name}`),
        commands
    };
}

function toGaveUpWait(step: AlmConformanceStepInput, name: string, orderingKey: string): RallarBlackBoxTestWaitCommand {
    const wait = toDiagnosticWait({
        step,
        name,
        topic: ALM_TOLD_SKIP_TOPIC,
        historyFrom: 'cell',
        payloadFields: {
            'data.orderingKey': orderingKey,
            'data.fromSeq': HELD_SEQ,
            'data.throughSeq': HELD_SEQ,
            'data.reason': 'gave-up'
        }
    });
    return { ...wait, timeoutMs: 0 };
}

function toNoneToldWait(
    step: AlmConformanceStepInput,
    name: string,
    orderingKey: string
): RallarBlackBoxTestWaitCommand {
    const wait = toDiagnosticWait({
        step,
        name,
        topic: ALM_TOLD_SKIP_TOPIC,
        historyFrom: 'cell',
        contains: `"orderingKey":"${orderingKey}"`,
        absent: true
    });
    return { ...wait, timeoutMs: 0 };
}
