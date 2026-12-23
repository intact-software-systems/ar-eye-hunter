import type { RallarBlackBoxDistributedGroupRef } from '../../../distributed-run.ts';
import type { RallarBlackBoxTestHttpRequestCommand } from '../../../rallar-black-box-test-contracts.ts';

import { MESSAGE_CONTROL_TIMEOUT_MS, toBudgetMs } from '../alm-conformance-budgets.ts';
import type { AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';
import { toCommandId, toRoomRef } from '../alm-conformance-step-identities.ts';

/** What a read asks of a group: its snapshot, its formation view, its topology view, or its topology config. */
type AlmGroupResource = 'snapshot' | 'formation' | 'topology' | 'topology-config';

interface AlmCellGroupReadInput {
    readonly step: AlmConformanceStepInput;
    readonly name: string;
    readonly resource: AlmGroupResource;
    readonly purpose: string;
}

/** What the server holds of a group, read under the page's own session. */
export interface AlmGroupReadInput {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly commandId: string;
    readonly timeoutMs: number;
    readonly resource: AlmGroupResource;
    readonly purpose: string;
}

/** Each resource's path below its group's. */
const GROUP_RESOURCE_PATHS: Readonly<Record<AlmGroupResource, string>> = {
    snapshot: '',
    formation: '/formation',
    topology: '/topology',
    'topology-config': '/topology/config'
};

/** The REST path of a group, which every owner and member request extends. */
export function toAlmGroupPath(group: RallarBlackBoxDistributedGroupRef): string {
    return `/api/state/apps/${group.applicationId}/workspaces/${group.workspaceId}/groups/${group.groupId}`;
}

/** The REST path of the cell's room. */
export function toAlmCellGroupPath(step: AlmConformanceStepInput): string {
    return toAlmGroupPath(step.input.group);
}

/** What the server holds of the cell's group, read under the page's own session. */
export function toAlmCellGroupRead(read: AlmCellGroupReadInput): RallarBlackBoxTestHttpRequestCommand {
    return toAlmGroupRead({
        group: read.step.input.group,
        commandId: toCommandId(read.step, read.name),
        timeoutMs: toBudgetMs(MESSAGE_CONTROL_TIMEOUT_MS, read.step.input.deadlineMs),
        resource: read.resource,
        purpose: read.purpose
    });
}

/**
 * One idempotent GET of one resource of the group under the caller's command id and timeout: the read a lane cell and
 * the publication workload both build their applied-head waits on, and the workload its topology checks.
 */
export function toAlmGroupRead(read: AlmGroupReadInput): RallarBlackBoxTestHttpRequestCommand {
    return {
        kind: 'http.request',
        commandId: read.commandId,
        timeoutMs: read.timeoutMs,
        metadata: {
            purpose: read.purpose,
            idempotent: true,
            group: toRoomRef(read.group)
        },
        request: { method: 'GET', path: `${toAlmGroupPath(read.group)}${GROUP_RESOURCE_PATHS[read.resource]}` },
        response: { body: 'json', acceptedStatusCodes: [200] }
    };
}
