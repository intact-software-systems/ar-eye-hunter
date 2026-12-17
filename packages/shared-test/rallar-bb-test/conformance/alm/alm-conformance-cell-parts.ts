import type { RallarBlackBoxTestCommand } from '../../rallar-black-box-test-contracts.ts';

import { toStorageCountersCommand } from './alm-conformance-message-commands.ts';
import type { AlmConformanceRole } from './alm-conformance-roles.ts';
import type {
    AlmConformanceOrderedTrackRateFigure,
    AlmConformanceRoomTopology,
    AlmConformanceStepInput
} from './alm-conformance-scenario-definition.ts';
import {
    toConnectCommand,
    toEnsureGroupCommand,
    toSelfMembershipCommand,
    toStatsCommand
} from './alm-conformance-session-commands.ts';
import { toCommandId, toConnectionName } from './alm-conformance-step-identities.ts';
import { computeCommandsTimeoutMs } from './cell/compute-commands-timeout-ms.ts';
import { isAlmCellCueSubscription } from './cell/to-alm-cell-arming.ts';
import { toSkipGuardAssertion, toSkipGuardedCommands } from './cell/to-alm-cell-skip-guard.ts';
import { toCellHistoryMarkedCommands } from './cell/to-cell-history-marked-commands.ts';
import { toPathTopologyConfigCommand } from './cell/to-path-topology-config-command.ts';
import { toAlmCellStartState } from './granted-topic/to-alm-cell-start-state.ts';
import { toOrderedTrackRateConnectCommands } from './to-ordered-track-rate-commands.ts';
import { toOwnerLeaseLapseWait } from './to-pause-command.ts';

/**
 * A role's recipe in two parts. The prologue opens the role's page through the connect; a delivery-diagnostics
 * recipe's prologue also holds the freshness waits before it and the wait for the connect's applied selection after it,
 * none of them marked. The body is the cell itself, opened by the sender's own storage baseline, after a cue
 * subscription that leads the sender's commands, and every wait in it reads its own cell's history. A combined recipe
 * shares one prologue and runs each cell's body.
 */
export interface AlmConformanceCellParts {
    readonly prologue: readonly RallarBlackBoxTestCommand[];
    /**
     * What the room owner writes once every role is a member: a granted cell's start grants, then a reshaped cell's
     * path. Empty for every other role, and for a cell that neither grants its topic nor reshapes its room.
     */
    readonly startState: readonly RallarBlackBoxTestCommand[];
    readonly body: readonly RallarBlackBoxTestCommand[];
}

export interface AlmConformanceCellPartsInput extends AlmConformanceStepInput {
    /** The definition's own commands for the role. */
    readonly commands: readonly RallarBlackBoxTestCommand[];
    readonly almDiagnostics: boolean;
    readonly deliveryDiagnostics: boolean;
    readonly roomTopology: AlmConformanceRoomTopology;
    /** The figure this role's prologue connects at; undefined, the figure its session already holds. */
    readonly orderedTrackRate: AlmConformanceOrderedTrackRateFigure | undefined;
    /** A recipient of a hop-ordered cell proves its page gave no message up in the cell (`isAlmCellSkipGuarded`). */
    readonly skipGuarded: boolean;
}

/** A cell's parts by role; a role the cell does not declare has none. */
export type AlmCellPartsByRole = Readonly<Partial<Record<AlmConformanceRole, AlmConformanceCellParts>>>;

export function requireAlmCellParts(
    partsByRole: AlmCellPartsByRole,
    scenarioKey: string,
    role: AlmConformanceRole
): AlmConformanceCellParts {
    const parts = partsByRole[role];
    if (parts === undefined) {
        throw new Error(`ALM scenario ${scenarioKey} declares ${role} without its parts.`);
    }
    return parts;
}

const ALM_DIAGNOSTIC_TOPICS = [
    'rallar.browser.alm.outbound_diagnostics',
    'rallar.browser.alm.inbound_diagnostics',
    'rallar.browser.alm.storage',
    'rallar.browser.alm.storage_reset'
];

export function toAlmConformanceCellParts(input: AlmConformanceCellPartsInput): AlmConformanceCellParts {
    const connect = toConnectCommand(input);
    return {
        prologue: [
            ...(input.deliveryDiagnostics ? toFreshDiagnosticHistoryCommands(input) : []),
            toEnsureGroupCommand(input),
            toSelfMembershipCommand(input, 'active'),
            ...(input.role === 'successor' ? [toOwnerLeaseLapseWait(input)] : []),
            ...toOrderedTrackRateConnectCommands(input, {
                ...connect,
                rallar: { ...connect.rallar, almDiagnostics: input.almDiagnostics }
            }, input.orderedTrackRate),
            ...(input.deliveryDiagnostics ? [toAppliedDiagnosticsWait(input)] : [])
        ],
        startState: [...toAlmCellStartState(input), ...toReshapeCommands(input)],
        body: toCellHistoryMarkedCommands(input, [
            ...toBaselinedCommands(input),
            toStatsCommand(input, 'stats'),
            ...(input.skipGuarded ? [toSkipGuardAssertion(input)] : []),
            ...(input.deliveryDiagnostics ? toDeliveryDiagnosticEvidenceCommands(input) : [])
        ])
    };
}

/**
 * A cell that reshapes its room starts from the reshaped room: the owner writes the path after its start grants, so a
 * barriered cell's settle polls the reshaped room and every page applies its head before any role's body runs.
 */
function toReshapeCommands(input: AlmConformanceCellPartsInput): readonly RallarBlackBoxTestCommand[] {
    return input.role === 'receiver' && input.roomTopology === 'reshaped'
        ? [toPathTopologyConfigCommand(input, 'tree')]
        : [];
}

/**
 * A sender's definition commands after its pre-send evidence. A sender whose send exhausts its budget stops the recipe
 * before the post-receipts counters run, so this reading is the only IndexedDB operation count a timed-out scenario
 * leaves behind, and the pair brackets the operations one typed send spends. A cue subscription leading the sender's
 * commands runs before the reading, so it arms with every other role's. That is safe only because no cell whose sender
 * subscribes to cues reads its storage counters again, and the subscription is a cue, not a typed send of the cell.
 */
function toBaselinedCommands(input: AlmConformanceCellPartsInput): readonly RallarBlackBoxTestCommand[] {
    if (input.role !== 'sender') {
        return input.skipGuarded ? toSkipGuardedCommands(input, input.commands) : input.commands;
    }
    const subscriptionEnd = input.commands.findIndex((command) => !isAlmCellCueSubscription(command));
    const end = subscriptionEnd < 0 ? input.commands.length : subscriptionEnd;
    return [...input.commands.slice(0, end), toSenderStorageBaselineCommand(input), ...input.commands.slice(end)];
}

/** The sender's storage counters read before its definition's commands, after any cue subscription leading them. */
export function toSenderStorageBaselineCommand(sender: AlmConformanceStepInput): RallarBlackBoxTestCommand {
    return toStorageCountersCommand(sender, 'storage-counters-connected', false);
}

/**
 * The time the sender's body may take up to the end of the commands `toSends` builds, its storage baseline first, for
 * a step of another role that opens with that body and must outlast it (`coveredBy`). A command's timeout reads only
 * the cell's input, so any role's step sizes the sender's commands.
 */
export function computeSenderBodyMs(
    step: AlmConformanceStepInput,
    toSends: (sender: AlmConformanceStepInput) => readonly RallarBlackBoxTestCommand[],
    coveredBy: string
): number {
    const sender: AlmConformanceStepInput = { ...step, role: 'sender' };
    return computeCommandsTimeoutMs([toSenderStorageBaselineCommand(sender), ...toSends(sender)], coveredBy);
}

/** The page is fresh: none of these has been emitted on it yet, so these read the page's whole history. */
function toFreshDiagnosticHistoryCommands(step: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [...ALM_DIAGNOSTIC_TOPICS, 'rallar.browser.connect.phase_completed'].map((topic) => ({
        kind: 'wait',
        commandId: toCommandId(step, `fresh-${topic.split('.').at(-1)}`),
        match: { kind: 'diagnostic', topic },
        absent: true,
        timeoutMs: 0
    }));
}

function toAppliedDiagnosticsWait(input: AlmConformanceCellPartsInput): RallarBlackBoxTestCommand {
    return toAlmDiagnosticsAppliedWait({
        commandId: toCommandId(input, 'applied-diagnostics'),
        connection: toConnectionName(input),
        almDiagnostics: input.almDiagnostics
    });
}

/** A connection's ALM diagnostics setting as its connect applied it, which a recipe names by its own ids. */
export interface AlmDiagnosticsAppliedInput {
    readonly commandId: string;
    readonly connection: string;
    readonly almDiagnostics: boolean;
}

/**
 * The connection's `rallar-connect` phase applied `almDiagnostics` as stated: the page's history already holds the
 * phase, so the wait reads it at once. A recipe that reads the page's ALM diagnostics, or their absence, proves first
 * that they are on, or off.
 */
export function toAlmDiagnosticsAppliedWait(input: AlmDiagnosticsAppliedInput): RallarBlackBoxTestCommand {
    return {
        kind: 'wait',
        commandId: input.commandId,
        match: {
            kind: 'diagnostic',
            connection: input.connection,
            topic: 'rallar.browser.connect.phase_completed',
            payloadFields: { 'data.phase': 'rallar-connect', 'data.almDiagnostics': input.almDiagnostics }
        },
        timeoutMs: 0
    };
}

function toDeliveryDiagnosticEvidenceCommands(
    input: AlmConformanceCellPartsInput
): readonly RallarBlackBoxTestCommand[] {
    const topics = input.almDiagnostics
        ? [
            input.role === 'sender'
                ? 'rallar.browser.alm.outbound_diagnostics'
                : 'rallar.browser.alm.inbound_diagnostics'
        ]
        : ALM_DIAGNOSTIC_TOPICS;
    return topics.map((topic) => ({
        kind: 'wait',
        commandId: toCommandId(input, `diagnostic-${topic.split('.').at(-1)}`),
        match: { kind: 'diagnostic', topic },
        ...(input.almDiagnostics ? {} : { absent: true }),
        // Delivery and the receiver's authored negative-control window bound this already retained interval.
        timeoutMs: 0
    }));
}
