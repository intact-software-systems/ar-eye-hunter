import type { ALInboundOrderingSkipReason } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestLoopCommand,
    RallarBlackBoxTestWaitCommand,
    RallarBlackBoxTestWaitMatch
} from '../../../../rallar-black-box-test-contracts.ts';

import { RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { ALM_TOLD_SKIP_TOPIC, toDiagnosticWait } from '../../alm-conformance-diagnostic-waits.ts';
import { toResultAssertion } from '../../alm-conformance-message-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import type { AlmConformanceRole } from '../../alm-conformance-roles.ts';
import type { AlmConformanceStepInput } from '../../alm-conformance-scenario-definition.ts';
import { toCommandId, toConnectionName, toScenarioTypeId } from '../../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from '../../cell/compute-commands-timeout-ms.ts';

/** The held sequence of every origin's track: the one a receiver either is handed in order or gives up. */
const HELD_SEQ = 2;

/** Every reason a page can name for a skip, so a branch can claim none but `gave-up` on a told track. */
const SKIP_REASONS: Readonly<Record<ALInboundOrderingSkipReason, true>> = {
    'conversation-broken': true,
    'delivery-unfinished': true,
    'gave-up': true,
    'held-message-expired': true,
    'held-message-lost': true,
    'held-message-refused': true,
    'held-message-replaced': true,
    'started-here': true
};

export interface RelayedGapOutcomeInput {
    /** The origins whose tracks the page hears. */
    readonly origins: readonly AlmConformanceRole[];
    /** The copies of the cell's type the page holds when every held send arrived. */
    readonly deliveredCount: number;
    /** The ordering key of `origin`'s track. */
    readonly toOrderingKey: (origin: AlmConformanceRole) => string;
    /** A `{resultCache…}` reference to `origin`'s peer id, the sender id its copies arrive under. */
    readonly toPeerIdReference: (origin: AlmConformanceRole) => string;
}

/**
 * A receiver whose wait for a held send outlasts its give-up is told a skip of it and refuses the late copy, so for
 * each track it hears the page ends with exactly one outcome of the held send: handed over in order with no skip told
 * on the track, or one told `gave-up` skip of it alone and no copy of it. One branch per set of tracks the page was
 * told a skip of claims that outcome track by track, and exactly the copies it leaves; the branches are exclusive, so
 * exactly one passes. A track with no copy and no skip (silence), with both, or with a told skip of any other range
 * or reason passes no branch, and the assertion after them fails. Order is the track waits' claim. Every branch runs
 * after the page released every track's third send: each outcome is decided by then, so the claims read what is
 * recorded and wait for nothing.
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
        ...input.origins.flatMap((origin) =>
            told.includes(origin)
                ? toToldTrackClaims(step, input, { name, origin })
                : [
                    toNoneToldWait(step, `${name}-none-${origin}`, input.toOrderingKey(origin)),
                    toHeldCopyWait(step, input, { name, origin, absent: false })
                ]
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

interface RelayedGapTrackClaim {
    /** The branch's name. */
    readonly name: string;
    readonly origin: AlmConformanceRole;
}

/**
 * A told track: its one `gave-up` skip of the held send, no told skip of any other reason or range on it, and no copy
 * of the held send. A second identical skip matches the same claim; the waits cannot count it.
 */
function toToldTrackClaims(
    step: AlmConformanceStepInput,
    input: RelayedGapOutcomeInput,
    { name, origin }: RelayedGapTrackClaim
): readonly RallarBlackBoxTestWaitCommand[] {
    const orderingKey = input.toOrderingKey(origin);
    const otherReasons = Object.keys(SKIP_REASONS).filter((reason) => reason !== 'gave-up');
    return [
        toGaveUpWait(step, `${name}-gave-up-${origin}`, orderingKey),
        ...otherReasons.map((reason) =>
            toNoOtherSkipWait(step, `${name}-no-${reason}-${origin}`, {
                payloadFields: { 'data.orderingKey': orderingKey, 'data.reason': reason }
            })
        ),
        toNoOtherSkipWait(step, `${name}-no-seq-1-${origin}`, {
            payloadFields: { 'data.orderingKey': orderingKey, 'data.fromSeq': 1 }
        }),
        toNoOtherSkipWait(step, `${name}-no-seq-3-up-${origin}`, {
            payloadFields: { 'data.orderingKey': orderingKey },
            payloadMinimums: { 'data.throughSeq': HELD_SEQ + 1 }
        }),
        toHeldCopyWait(step, input, { name, origin, absent: true })
    ];
}

/** No told skip on the track matches `claim`: its fields, and any floors it names. */
function toNoOtherSkipWait(
    step: AlmConformanceStepInput,
    name: string,
    claim: Pick<RallarBlackBoxTestWaitMatch, 'payloadFields' | 'payloadMinimums'>
): RallarBlackBoxTestWaitCommand {
    const wait = toDiagnosticWait({
        step,
        name,
        topic: ALM_TOLD_SKIP_TOPIC,
        historyFrom: 'cell',
        payloadFields: claim.payloadFields,
        absent: true
    });
    return {
        ...wait,
        match: {
            ...wait.match,
            ...(claim.payloadMinimums === undefined ? {} : { payloadMinimums: claim.payloadMinimums })
        },
        timeoutMs: 0
    };
}

/** The page's copy of `origin`'s held send, named by the cell's type, the send's sequence, and the origin's peer id. */
function toHeldCopyWait(
    step: AlmConformanceStepInput,
    input: RelayedGapOutcomeInput,
    { name, origin, absent }: RelayedGapTrackClaim & { readonly absent: boolean; }
): RallarBlackBoxTestWaitCommand {
    return {
        kind: 'wait',
        commandId: toCommandId(step, `${name}-${absent ? 'no-' : ''}held-copy-${origin}`),
        match: {
            kind: 'message',
            connection: toConnectionName(step),
            payloadFields: { 'data.typeId': toScenarioTypeId(step), 'data.payload.seq': HELD_SEQ },
            contains: `"senderId":"${input.toPeerIdReference(origin)}"`
        },
        ...(absent ? { absent: true } : {}),
        timeoutMs: 0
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
