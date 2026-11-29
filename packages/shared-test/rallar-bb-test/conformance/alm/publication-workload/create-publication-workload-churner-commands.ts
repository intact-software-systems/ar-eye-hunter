import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRtcConnectCommand
} from '../../../rallar-black-box-test-contracts.ts';

import { RESPONSE_MARGIN_MS } from '../alm-conformance-budgets.ts';
import { createAlmCohortSetupCommands, type AlmCohortSetupInput } from '../cohort/create-alm-cohort-setup-commands.ts';
import { toAlmCohortCommandPrefix } from '../cohort/to-alm-cohort-command-prefix.ts';
import { toPauseWait } from '../to-pause-command.ts';
import { computePublicationWorkloadLostFrameCount } from './compute-publication-workload-lost-frame-count.ts';
import { computePublicationWorkloadMinimumCount } from './compute-publication-workload-plan.ts';
import type { PublicationWorkloadChurnCycles } from './validate-publication-workload-churn.ts';
import type { PublicationWorkloadParameters } from './validate-publication-workload-parameters.ts';

/** The commands of one cycle whose results time it. */
export interface PublicationWorkloadChurnCycleCommandIds {
    readonly leave: string;
    readonly rejoin: string;
    readonly layoutAccepted: string;
}

export interface PublicationWorkloadChurnerCyclesInput {
    /** The room's cohort as a subscriber's setup names it: the member is the subscriber. */
    readonly cohort: AlmCohortSetupInput;
    readonly churn: PublicationWorkloadChurnCycles;
}

/**
 * Each cycle stays, leaves, stays away and joins again under the setup's own member connect, then waits for an audience
 * of every agent and for an accepted layout, whose end is the cycle's ready point. It waits for no stable layout: that
 * wait sits out a re-plan, which can take over 15 s, and would push the next cycle out of the window. The cohort's
 * commands run under the cycle's own command ids, `<subscriber>-cycle-<k>-`, so each cycle's results stay readable: the
 * accepted-layout gate reads its own loop's child results, which a loop of cycles would rename. No barrier stands in a
 * cycle, so the cycles hold no other agent.
 */
export function createPublicationWorkloadChurnerCycles(
    input: PublicationWorkloadChurnerCyclesInput
): readonly RallarBlackBoxTestCommand[] {
    return Array.from({ length: input.churn.cycleCount }, (_, index) => createCycle(input, index + 1)).flat();
}

/**
 * Cycle `cycle`'s command ids, counted from 1, for the churner's role name in the cohort `scope`: the rejoin and the
 * gate are named as the cohort's setup names a member's connect and accepted-layout gate.
 */
export function toPublicationWorkloadChurnCycleCommandIds(
    cohort: Pick<AlmCohortSetupInput, 'scope' | 'roleNames'>,
    cycle: number
): PublicationWorkloadChurnCycleCommandIds {
    const prefix = toAlmCohortCommandPrefix(cohort.scope, toCycleRoleName(cohort, cycle));
    return { leave: `${prefix}-leave`, rejoin: `${prefix}-connect`, layoutAccepted: `${prefix}-layout-accepted` };
}

/**
 * A close leaves the room only where the connection says so, and a headless worker's page says it stays: the churner's
 * connects say it leaves, so its close writes a departure the room's other members hear.
 */
export function toPublicationWorkloadLeavingConnect(
    connect: RallarBlackBoxTestRtcConnectCommand
): RallarBlackBoxTestRtcConnectCommand {
    return { ...connect, rallar: { ...connect.rallar, leaveRoomOnClose: true } };
}

/**
 * What a churner's own count asks for: the frames every publisher of its room is sure to have sent before its first
 * leave, `presentMs` after the window opened, less those a `ws` loss drops, at `minReceiveRatio`. Its later stretches
 * depend on how long each rejoin takes, which the record measures from the run.
 */
export function computePublicationWorkloadChurnerMinimumCount(
    parameters: PublicationWorkloadParameters,
    churn: PublicationWorkloadChurnCycles
): number {
    const firstStretchFrames = Math.floor(churn.presentMs / parameters.publishIntervalMs);
    const owedFrames = (firstStretchFrames - computePublicationWorkloadLostFrameCount(parameters, firstStretchFrames)) *
        parameters.publisherCount;
    return computePublicationWorkloadMinimumCount(owedFrames, parameters.minReceiveRatio);
}

function createCycle(
    input: PublicationWorkloadChurnerCyclesInput,
    cycle: number
): readonly RallarBlackBoxTestCommand[] {
    const { cohort, churn } = input;
    const cycleRoleName = toCycleRoleName(cohort, cycle);
    const prefix = toAlmCohortCommandPrefix(cohort.scope, cycleRoleName);
    const ids = toPublicationWorkloadChurnCycleCommandIds(cohort, cycle);
    const leaveCommandId = ids.leave;
    const rejoin = createAlmCohortSetupCommands(
        { ...cohort, roleNames: { ...cohort.roleNames, member: cycleRoleName } },
        'member'
    );
    return [
        toPauseWait(`${prefix}-present`, churn.presentMs),
        // The page's leave runs under the SDK's timeout, and its disconnect after it.
        { kind: 'close', commandId: leaveCommandId, timeoutMs: cohort.readyTimeoutMs + RESPONSE_MARGIN_MS },
        toPauseWait(`${prefix}-absent`, churn.absentMs),
        ...[
            ...rejoin.gathering.filter((command) => command.kind !== 'barrier'),
            ...rejoin.settling.filter((command) => command.commandId === ids.layoutAccepted)
        ].map((command) => toCycleCommand(command, { cohort, leaveCommandId }))
    ];
}

/**
 * The connect keeps the subscriber's connection, so the page's one inbound log holds every stretch. The audience wait
 * reads only what follows the cycle's leave: the setup's audience is still on the log.
 */
function toCycleCommand(
    command: RallarBlackBoxTestCommand,
    cycle: Readonly<{ cohort: AlmCohortSetupInput; leaveCommandId: string; }>
): RallarBlackBoxTestCommand {
    if (command.kind === 'rtc.connect') {
        const connection = toAlmCohortCommandPrefix(cycle.cohort.scope, cycle.cohort.roleNames.member);
        return { ...toPublicationWorkloadLeavingConnect(command), connection };
    }
    return command.kind === 'wait'
        ? { ...command, match: { ...command.match, sinceCommandIdPrefix: cycle.leaveCommandId } }
        : command;
}

function toCycleRoleName(cohort: Pick<AlmCohortSetupInput, 'roleNames'>, cycle: number): string {
    return `${cohort.roleNames.member}-cycle-${cycle}`;
}
