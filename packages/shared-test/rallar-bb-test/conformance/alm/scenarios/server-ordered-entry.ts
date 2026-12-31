import { AppTopics } from '@shared/api/api-config.ts';

import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestHttpRequestCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../rallar-black-box-test-contracts.ts';

import { toBudgetMs } from '../alm-conformance-budgets.ts';
import {
    ALM_INBOUND_DIAGNOSTICS_TOPIC,
    toDiagnosticWait,
    toVerdictTimeoutMs
} from '../alm-conformance-diagnostic-waits.ts';
import { toResultAssertion } from '../alm-conformance-message-commands.ts';
import { STALE_DROP_REASON } from '../alm-conformance-repair-waits.ts';
import { ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES } from '../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../alm-conformance-scenario-definition.ts';
import { toCommandId, toConnectionName } from '../alm-conformance-step-identities.ts';
import { toAlmCellRequestId, toAlmCellRequestIdSuffix } from '../cell/to-alm-cell-request-id.ts';
import { toPrincipalPlaceholder } from '../resolve-alm-conformance-principals.ts';
import { toCueStep } from './receipted-audience.ts';
import { SUBSCRIPTION_ABSENCE_MS } from './topic-subscription/topic-subscription-budgets.ts';
import {
    toCueListenCommands,
    toCueSendCommands,
    toCueWait
} from './topic-subscription/topic-subscription-publications.ts';

const PRINCIPAL_WRITE_COUNT = 3;
const PRINCIPAL_WRITE_PREFIX = 'profile-';
const WRITTEN_CUE = 'written';
const PRINCIPAL_WRITE_TIMEOUT_MS = 5_000;
const ORDERING_POSITION = 'ordering-position';

/**
 * The server orders a principal's client-state events on its own producer track, and a principal's event reaches its
 * own sessions only: a co-member learns the principal's change through the co-member view, never the event. The
 * sender writes its principal three times.
 * The lane starts the sender last and each recipient only once its connect barrier released
 * (`runRecipesOnAgents` with `toStartOrder` in `tests/playwright/rallar-black-box/full-stack-agent-run.ts`,
 * `startRecipientRecipeRun` in `tests/playwright/rallar-black-box/full-stack-helpers.ts`), so in the family's first
 * cell the sender principal's track carries at least the sibling's connect event before the sender's own: the sender's
 * session enters above seq 1, prior 0, the nonzero-entry witness that before Slice 5 read a gap from 1. The exact seq
 * is not the cell's: on one API the track also carries every earlier lane connect of the principal.
 * The sibling, the principal's second session, enters the same track, prior 0, at its session's first copy on it.
 * The prior-0 entry is a fact of the session, which outlives the cell (the rule at `toCellHistoryMarkedCommands`), so
 * the entry wait reads the page's whole history, matched on the track of the cell's own arrival: an earlier cell's
 * entry satisfies it, so it does not show that this cell's connects produced one. Neither page drops a copy as stale
 * in the window after the last write's copy arrived.
 * The receiver, a session of another principal in the same room, waits for the sender's cue that its writes arrived
 * and hears no client-state event of the sender's principal in the cell.
 */
export const serverOrderedEntry: AlmConformanceScenarioDefinition = {
    scenarioId: 'server-ordered-entry',
    scenarioKey: 'server-ordered-entry',
    tags: FULL_TAGS,
    carriers: ['ws'],
    roles: ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES,
    laneFamily: 'same-principal',
    messageSelector: { topicId: AppTopics.clientStateEvent },
    principalRoles: ['sender'],
    toSenderCommands: (sender) => [
        ...toPrincipalUpsertCommands(sender, PRINCIPAL_WRITE_COUNT),
        ...toOrderingEntryCommands({ step: sender, aboveFirstSeq: true }),
        ...toCueSendCommands(toCueStep(sender), WRITTEN_CUE)
    ],
    toRecipientCommands: (recipient) =>
        recipient.role === 'sibling'
            ? toOrderingEntryCommands({ step: recipient, aboveFirstSeq: false })
            : toCoMemberCommands(recipient)
};

/**
 * The receiver arms its cue subscription first, so the sender's cue cannot pass it. The cue leaves the sender only
 * after its last write's copy arrived on its own page, so the absence covers the writes.
 */
function toCoMemberCommands(receiver: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const cue = toCueStep(receiver);
    return [
        ...toCueListenCommands(cue),
        toCueWait(cue, WRITTEN_CUE),
        {
            kind: 'wait',
            commandId: toCommandId(receiver, 'no-sender-event'),
            match: {
                kind: 'message',
                topic: 'rallar.browser.ws.message',
                connection: toConnectionName(receiver),
                payloadFields: {
                    'data.topicId': AppTopics.clientStateEvent,
                    'data.payload.principalId': toPrincipalPlaceholder('sender')
                },
                payloadPath: 'data.payload.requestId',
                contains: toAlmCellRequestIdSuffix({ ...receiver, role: 'sender' }, PRINCIPAL_WRITE_PREFIX)
            },
            absent: true,
            timeoutMs: SUBSCRIPTION_ABSENCE_MS
        }
    ];
}

interface OrderingEntryInput {
    readonly step: AlmConformanceStepInput;
    /** The sender also asserts that it entered above seq 1, past the sibling's connect event. */
    readonly aboveFirstSeq: boolean;
}

/**
 * Writes of the sender's principal. The sender writes again only once its own page received the copy of the write
 * before, so each event leaves the server as its own copy. The last write's copy is the first wait of the entry
 * commands.
 */
export function toPrincipalUpsertCommands(
    sender: AlmConformanceStepInput,
    count: number
): readonly RallarBlackBoxTestCommand[] {
    return Array.from({ length: count }, (_, offset) => offset + 1).flatMap((n) => [
        toPrincipalUpsertCommand(sender, n),
        ...(n < count ? [toWriteArrivalWait(sender, n)] : [])
    ]);
}

function toPrincipalUpsertCommand(sender: AlmConformanceStepInput, n: number): RallarBlackBoxTestHttpRequestCommand {
    const { applicationId, workspaceId } = sender.input.group;
    return {
        kind: 'http.request',
        commandId: toCommandId(sender, toPrincipalWriteName(n)),
        timeoutMs: toBudgetMs(PRINCIPAL_WRITE_TIMEOUT_MS, sender.input.deadlineMs),
        metadata: {
            purpose: 'Write the signed-in principal, so the server publishes a client-state event to its sessions.'
        },
        request: {
            method: 'PUT',
            path: `/api/state/apps/${applicationId}/workspaces/${workspaceId}/clients/{auth.clientId}/principal` +
                `/requests/${toAlmCellRequestId(sender, toPrincipalWriteName(n))}`,
            body: {
                username: '{auth.username}',
                displayName: `${sender.scenarioKey} ${n}`,
                status: 'active',
                roles: ['black-box']
            }
        },
        response: { body: 'json', acceptedStatusCodes: [200, 201] }
    };
}

export function toPrincipalWriteName(n: number): string {
    return `${PRINCIPAL_WRITE_PREFIX}${n}`;
}

/**
 * The page's lanes hear `client-state.event` alone on this cell. A page also enters its other sessions' tracks, so an
 * entry on the sender principal's track names it: the ordering key and the server's peer id of the
 * last write's copy, which the page waits for first, so the absence window after it covers every write.
 */
function toOrderingEntryCommands({ step, aboveFirstSeq }: OrderingEntryInput): readonly RallarBlackBoxTestCommand[] {
    const arrival = toWriteArrivalWait(step, PRINCIPAL_WRITE_COUNT);
    const event = `resultCache.${arrival.commandId}.value.event.payload`;
    return [
        arrival,
        toDiagnosticWait({
            step,
            name: 'entered',
            topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
            contains: `"trackKey":"{${event}.contextId}:{${event}.senderId}:`,
            payloadFields: { 'data.kind': ORDERING_POSITION, 'data.status': 'entered', 'data.priorSeq': 0 },
            historyFrom: 'page'
        }),
        ...(aboveFirstSeq
            ? [toResultAssertion({
                step,
                name: 'entered-above-first',
                resultName: 'entered',
                field: 'event.payload.data.seq',
                operator: 'gt',
                expected: 1
            })]
            : []),
        toDiagnosticWait({
            step,
            name: 'no-stale',
            topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
            historyFrom: 'cell',
            payloadFields: {
                'data.kind': 'admission-outcome',
                'data.typeId': AppTopics.clientStateEvent,
                'data.reason': STALE_DROP_REASON
            },
            absent: true
        })
    ];
}

/**
 * The copy of the sender's principal write `n`, whose event names the write's request id. Every page's copy carries
 * the writer page's runtime identity, so a page names the write by the id's sender part; the wait contract has no
 * anchored text operator, so the part is matched by `contains`.
 */
export function toWriteArrivalWait(step: AlmConformanceStepInput, n: number): RallarBlackBoxTestWaitCommand {
    return {
        kind: 'wait',
        commandId: toCommandId(step, `${toPrincipalWriteName(n)}-arrived`),
        match: {
            kind: 'message',
            topic: 'rallar.browser.ws.message',
            connection: toConnectionName(step),
            payloadFields: {
                'data.topicId': AppTopics.clientStateEvent,
                'data.payload.principalId': toPrincipalPlaceholder('sender')
            },
            payloadPath: 'data.payload.requestId',
            contains: toAlmCellRequestIdSuffix({ ...step, role: 'sender' }, toPrincipalWriteName(n))
        },
        timeoutMs: toVerdictTimeoutMs(step.input.deadlineMs)
    };
}
