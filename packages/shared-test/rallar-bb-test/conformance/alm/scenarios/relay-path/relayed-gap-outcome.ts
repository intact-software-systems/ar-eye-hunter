import type { ALInboundOrderingSkipReason } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestLoopCommand,
    RallarBlackBoxTestWaitCommand,
    RallarBlackBoxTestWaitMatch
} from '../../../../rallar-black-box-test-contracts.ts';

import { RESPONSE_MARGIN_MS } from '../../alm-conformance-budgets.ts';
import { ALM_TOLD_SKIP_TOPIC, toDiagnosticWait } from '../../alm-conformance-diagnostic-waits.ts';
import { toObserveCommand, toResultAssertion } from '../../alm-conformance-message-commands.ts';
import type { AlmConformanceRole } from '../../alm-conformance-roles.ts';
import type {
    AlmConformanceMessageStepInput,
    AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../../alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from '../../cell/compute-commands-timeout-ms.ts';

/** The held sequence of every origin's track: the one a receiver either is handed in order or gives up. */
export const HELD_SEQ = 2;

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
    /** The ordering key of `origin`'s track. */
    readonly toOrderingKey: (origin: AlmConformanceRole) => string;
    /** The wait for the page's copy of `origin`'s held send, or with `absent` for none; the judge names it. */
    readonly toHeldCopyWait: (origin: AlmConformanceRole, absent: boolean) => RallarBlackBoxTestWaitCommand;
    /**
     * The claims, named after `name`, on the page's count of copies once `toldCount` heard tracks gave their held send
     * up; none where every copy the page holds is named by its own wait.
     */
    readonly toCountCommands: (name: string, toldCount: number) => readonly RallarBlackBoxTestCommand[];
}

/** One of several exclusive outcomes: its name and the claims that hold when it is the one that happened. */
interface RelayedGapOutcomeBranchInput {
    readonly name: string;
    readonly commands: readonly RallarBlackBoxTestCommand[];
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
    return toOneOutcomeCommands(
        step,
        'gap-outcome',
        toToldSets(input.origins).map((told) => toBranch(step, input, told))
    );
}

/** The origin's read of its held send's handle, which resolves at any end; `toHeldHandleOutcomeCommands` judges it. */
export function toHeldHandleObserveCommand(step: AlmConformanceMessageStepInput): RallarBlackBoxTestCommand {
    return toObserveCommand({ ...step, state: 'acknowledged' });
}

/**
 * The origin's held send ended one way or the other: `acknowledged` when every receiver was handed it, or `failed`
 * with `receipt-exhausted` when a receiver gave it up and refused the late copy, which it then never confirms. The
 * second holds only once `gaveUpCueWait` heard a receiver say it was told the `gave-up` skip of the send, so a receipt
 * that ran out with every receiver handed the send fails. Any other end fails. The branches read what the observe
 * `toHeldHandleObserveCommand` built returned.
 */
export function toHeldHandleOutcomeCommands(
    step: AlmConformanceMessageStepInput,
    gaveUpCueWait: RallarBlackBoxTestWaitCommand
): readonly RallarBlackBoxTestCommand[] {
    const resultName = `observe-acknowledged-${step.index}`;
    const claim = (name: string, field: string, expected: string) =>
        toResultAssertion({
            step,
            name: `assert-held-handle-${name}-${step.index}`,
            resultName,
            field,
            operator: 'equals',
            expected
        });
    return toOneOutcomeCommands(step, 'held-handle-outcome', [
        {
            name: `held-handle-acknowledged-${step.index}`,
            commands: [claim('acknowledged', 'state', 'acknowledged')]
        },
        {
            name: `held-handle-receipt-exhausted-${step.index}`,
            commands: [
                claim('failed', 'state', 'failed'),
                claim('receipt-exhausted', 'failure.kind', 'receipt-exhausted'),
                gaveUpCueWait
            ]
        }
    ]);
}

/** A receiver's statement that it was told the `gave-up` skip of one origin's held send. */
export interface HeldSendGaveUpCueInput {
    /** Names the statement after the origin whose track it speaks of. */
    readonly name: string;
    /** The ordering key of the origin's track. */
    readonly orderingKey: string;
    /** The commands that tell the origin so. */
    readonly cueCommands: readonly RallarBlackBoxTestCommand[];
}

/**
 * Runs `cueCommands` only where the page was told the `gave-up` skip of the held send on the track, and passes either
 * way: whether the skip was told is the outcome's claim, not this statement's. The page runs it once it released the
 * track's third send, by which the skip is decided and recorded.
 */
export function toHeldSendGaveUpCueCommands(
    step: AlmConformanceStepInput,
    input: HeldSendGaveUpCueInput
): RallarBlackBoxTestCommand {
    const branch = toLoopBranch(step, {
        name: `${input.name}-told`,
        commands: [toGaveUpWait(step, `${input.name}-gave-up`, input.orderingKey), ...input.cueCommands]
    });
    return {
        kind: 'parallel',
        commandId: toCommandId(step, input.name),
        continueOnFailure: true,
        timeoutMs: branch.timeoutMs,
        groups: [{ groupId: branch.commandId, commands: [branch] }]
    };
}

/**
 * Exclusive branches run side by side, each a loop of one iteration that stops at its first false claim, and the
 * assertion after them holds only when exactly one passed.
 */
function toOneOutcomeCommands(
    step: AlmConformanceStepInput,
    name: string,
    inputs: readonly RelayedGapOutcomeBranchInput[]
): readonly RallarBlackBoxTestCommand[] {
    const branches = inputs.map((branch) => toLoopBranch(step, branch));
    return [
        {
            kind: 'parallel',
            commandId: toCommandId(step, `${name}s`),
            continueOnFailure: true,
            timeoutMs: Math.max(...branches.map((branch) => branch.timeoutMs)),
            groups: branches.map((branch) => ({ groupId: branch.commandId, commands: [branch] }))
        },
        toResultAssertion({
            step,
            name: `assert-one-${name}`,
            resultName: `${name}s`,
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

/**
 * One branch: a loop of one iteration whose id names it and whose timeout covers its claims, and at least the response
 * margin, so a branch whose every claim reads at once still has the time to run them.
 */
type RelayedGapOutcomeBranch = RallarBlackBoxTestLoopCommand & {
    readonly commandId: string;
    readonly timeoutMs: number;
};

function toLoopBranch(
    step: AlmConformanceStepInput,
    { name, commands }: RelayedGapOutcomeBranchInput
): RelayedGapOutcomeBranch {
    return {
        kind: 'loop',
        commandId: toCommandId(step, name),
        until: 'first-success',
        count: 1,
        timeoutMs: Math.max(computeCommandsTimeoutMs(commands, `${step.role}'s ${name}`), RESPONSE_MARGIN_MS),
        commands
    };
}

/** The claims of the branch in which the page was told a skip of the held send on the `told` tracks alone. */
function toBranch(
    step: AlmConformanceStepInput,
    input: RelayedGapOutcomeInput,
    told: readonly AlmConformanceRole[]
): RelayedGapOutcomeBranchInput {
    const name = `gap-outcome-told-${told.length === 0 ? 'none' : told.join('-')}`;
    return {
        name,
        commands: [
            ...input.origins.flatMap((origin) =>
                told.includes(origin)
                    ? toToldTrackClaims(step, input, { name, origin })
                    : [
                        toNoneToldWait(step, `${name}-none-${origin}`, input.toOrderingKey(origin)),
                        toHeldCopyWait(step, input, { name, origin, absent: false })
                    ]
            ),
            ...input.toCountCommands(name, told.length)
        ]
    };
}

interface RelayedGapTrackClaim {
    /** The branch's name. */
    readonly name: string;
    readonly origin: AlmConformanceRole;
}

/**
 * A told track: exactly one `gave-up` skip of the held send, counted so a second identical skip fails, no told skip of
 * any other reason or range on it, and no copy of the held send.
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

/** The page's copy of `origin`'s held send, or its absence, read from what is recorded. */
function toHeldCopyWait(
    step: AlmConformanceStepInput,
    input: RelayedGapOutcomeInput,
    { name, origin, absent }: RelayedGapTrackClaim & { readonly absent: boolean; }
): RallarBlackBoxTestWaitCommand {
    return {
        ...input.toHeldCopyWait(origin, absent),
        commandId: toCommandId(step, `${name}-${absent ? 'no-' : ''}held-copy-${origin}`),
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
    return { ...wait, timeoutMs: 0, count: 1 };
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
