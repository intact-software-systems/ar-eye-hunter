import type { RallarBlackBoxDistributedGroupRef } from '../../../../distributed-run.ts';
import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { toAlmGroupRead } from '../../cell/to-alm-cell-group-read.ts';
import type {
    PublicationWorkloadStatedTopology,
    PublicationWorkloadTopology
} from './validate-publication-workload-topology.ts';

/** The owner's topology reads at each of their places; both are empty for a point that states no topology. */
export interface PublicationWorkloadTopologyCommands {
    /** After the owner's own connect and before any member is let in: a room on another config fails at once. */
    readonly config: readonly RallarBlackBoxTestCommand[];
    /** Once the room is settled and before the first frame: the layout that carries the window is the stated kind. */
    readonly layout: readonly RallarBlackBoxTestCommand[];
    /** What each place's one read may take, which the barrier the cohort meets at behind it waits through; 0 with no read. */
    readonly readTimeoutMs: number;
}

export interface PublicationWorkloadTopologyCommandsInput {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly topology: PublicationWorkloadTopology;
    /** The prefix of the owner's commands. */
    readonly commandPrefix: string;
    /** One group request's allowance. */
    readonly readTimeoutMs: number;
}

/** One read of the room and where its answer holds the room's effective config. */
interface TopologyRead {
    readonly name: 'config' | 'view';
    readonly resource: 'topology-config' | 'topology';
    readonly purpose: string;
    readonly effectiveField: string;
    readonly effectiveAssertName: string;
}

const CONFIG_READ: TopologyRead = {
    name: 'config',
    resource: 'topology-config',
    purpose: 'The room\'s effective topology config, before any member joins.',
    effectiveField: 'effective',
    effectiveAssertName: 'config'
};
const VIEW_READ: TopologyRead = {
    name: 'view',
    resource: 'topology',
    purpose: 'The settled room\'s accepted layout and its effective config, before the first frame.',
    effectiveField: 'config.effective',
    effectiveAssertName: 'view-config'
};

/**
 * Each place is one idempotent GET under the owner's session and asserts on the answer's body, which read the page's
 * own results and take no time of their own. The layout's read answers the room's config too, so it is held to the
 * stated one again: a config written between the two reads fails the owner before its first frame.
 */
export function createPublicationWorkloadTopologyCommands(
    input: PublicationWorkloadTopologyCommandsInput
): PublicationWorkloadTopologyCommands {
    const { topology, commandPrefix, readTimeoutMs } = input;
    if (topology.kind === 'not-checked') {
        return { config: [], layout: [], readTimeoutMs: 0 };
    }
    return {
        config: createEffectiveConfigCheck(input, topology, CONFIG_READ),
        layout: [
            ...createEffectiveConfigCheck(input, topology, VIEW_READ),
            {
                kind: 'assert',
                commandId: `${commandPrefix}-assert-topology-layout`,
                source: `resultCache.${commandPrefix}-topology-${VIEW_READ.name}.value.body.acceptedSnapshot.topology`,
                operator: 'equals',
                expected: topology.layout
            }
        ],
        readTimeoutMs
    };
}

/**
 * The read, and the assert that its answer holds every stated field with the stated value, in whatever order the
 * answer's fields come: `equals` compares the two JSON texts, which a reordered answer would fail with the same config
 * on both sides.
 */
function createEffectiveConfigCheck(
    input: PublicationWorkloadTopologyCommandsInput,
    stated: PublicationWorkloadStatedTopology,
    read: TopologyRead
): readonly RallarBlackBoxTestCommand[] {
    const readId = `${input.commandPrefix}-topology-${read.name}`;
    return [
        toAlmGroupRead({
            group: input.group,
            commandId: readId,
            timeoutMs: input.readTimeoutMs,
            resource: read.resource,
            purpose: read.purpose
        }),
        {
            kind: 'assert',
            commandId: `${input.commandPrefix}-assert-topology-${read.effectiveAssertName}`,
            source: `resultCache.${readId}.value.body.${read.effectiveField}`,
            operator: 'matchesShapeComplete',
            expected: { ...stated.effective }
        }
    ];
}
