import type { RallarBlackBoxDistributedGroupRef } from '../../../distributed-run.ts';
import type {
    RallarBlackBoxTestHttpRequestCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../rallar-black-box-test-contracts.ts';

import { CONNECT_READINESS_TIMEOUT_MS, MESSAGE_CONTROL_TIMEOUT_MS, toBudgetMs } from '../alm-conformance-budgets.ts';
import type { AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../alm-conformance-step-identities.ts';
import { toAlmGroupRead } from './to-alm-cell-group-read.ts';
import { toWaitHistoryMetadata, type AlmWaitHistory } from './to-cell-history-marked-commands.ts';
import { toHeldGroupAppliedMatch } from './to-held-group-applied-match.ts';

export const CAUSAL_REVISION_KEYS = ['groupRevision', 'presenceRevision'] as const;

export interface AppliedHeadWaitInput {
    readonly step: AlmConformanceStepInput;
    /** The read is `<name>-read` and the wait `<name>-applied`, so a name is unique within its cell and role. */
    readonly name: string;
    readonly purpose: string;
    /**
     * `page` reads the page's whole history, which the settle's wait needs. In a room no earlier cell used (a room per
     * cell, a cell's own room or a fresh shared room) no earlier cell left a `held` event of the room. In a room the
     * family shares, a connect writes the page's presence session, but the room's `presenceRevision` advances only when
     * its presence-summary work runs, so the head's floor can equal the revisions of a `held` event an earlier cell
     * left, which matches even when the page's cache dropped the room since: an open window of D647. A `removed` event,
     * which the page emits when its cache drops the group, is not matched. A re-settle's wait needs it too on a page
     * the cell reloaded, which holds no earlier cell's event. `cell` reads from the cell's own first event on the page,
     * as every other wait of the cell does.
     */
    readonly historyFrom: AlmWaitHistory;
}

/** A page's read of a group's head and its wait to apply it, named and timed by the caller. */
export interface GroupAppliedHeadInput {
    readonly group: RallarBlackBoxDistributedGroupRef;
    readonly readCommandId: string;
    readonly waitCommandId: string;
    readonly purpose: string;
    readonly readTimeoutMs: number;
    readonly waitTimeoutMs: number;
}

/**
 * The page reads the room's head, then waits until it applied that head or a later one: the head read after a write
 * committed is at or past it, so the page holds the write once the wait passes. The read is a request of its own.
 */
export function toAppliedHeadWaitCommands(
    input: AppliedHeadWaitInput
): readonly [RallarBlackBoxTestHttpRequestCommand, RallarBlackBoxTestWaitCommand] {
    const [read, wait] = toGroupAppliedHeadCommands({
        group: input.step.input.group,
        readCommandId: toCommandId(input.step, `${input.name}-read`),
        waitCommandId: toCommandId(input.step, `${input.name}-applied`),
        purpose: input.purpose,
        readTimeoutMs: toBudgetMs(MESSAGE_CONTROL_TIMEOUT_MS, input.step.input.deadlineMs),
        waitTimeoutMs: CONNECT_READINESS_TIMEOUT_MS
    });
    return [read, { ...wait, ...toWaitHistoryMetadata(input.historyFrom) }];
}

/** The same read and wait for a page of any group, over the page's whole history. */
export function toGroupAppliedHeadCommands(
    input: GroupAppliedHeadInput
): readonly [RallarBlackBoxTestHttpRequestCommand, RallarBlackBoxTestWaitCommand] {
    const read = toAlmGroupRead({
        group: input.group,
        commandId: input.readCommandId,
        timeoutMs: input.readTimeoutMs,
        resource: 'snapshot',
        purpose: input.purpose
    });
    const head = `resultCache.${input.readCommandId}.value.body.causalRevision`;
    return [read, {
        kind: 'wait',
        commandId: input.waitCommandId,
        match: {
            ...toHeldGroupAppliedMatch(input.group, {}),
            payloadMinimums: Object.fromEntries(
                CAUSAL_REVISION_KEYS.map((key) => [`data.${key}`, `{${head}.${key}}`])
            )
        },
        timeoutMs: input.waitTimeoutMs
    }];
}
