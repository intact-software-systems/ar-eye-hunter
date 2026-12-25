import { AL_CONTROL_REPAIR_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { AppTopics } from '@shared/api/api-config.ts';

import type {
    BlackBoxProductSocketAction,
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestWaitCommand
} from '../../../../rallar-black-box-test-contracts.ts';

import { toBudgetMs } from '../../alm-conformance-budgets.ts';
import { ALM_INBOUND_DIAGNOSTICS_TOPIC, toDiagnosticWait } from '../../alm-conformance-diagnostic-waits.ts';
import { FAULT_TIMEOUT_MS } from '../../alm-conformance-fault-commands.ts';
import { ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../../alm-conformance-step-identities.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCellRequestIdSuffix } from '../../cell/to-alm-cell-request-id.ts';
import { toResultComparisonAssertion } from '../../to-result-comparison-assertion.ts';
import { toPrincipalUpsertCommands, toPrincipalWriteName, toWriteArrivalWait } from '../server-ordered-entry.ts';
import { SUBSCRIPTION_ABSENCE_MS } from '../topic-subscription/topic-subscription-budgets.ts';

const LOST_WRITE = 2;
const LAST_WRITE = 3;
const ASKED = 'asked-server';
const EVENT_ORDINAL = 'event.history.ordinal';

/**
 * A page asks the server for an ordered message it missed, the other direction of `ordering-gap-repair` over `ws`. The
 * sender writes its principal three times, and the server sends each client-state event to both of the principal's
 * sessions on one track. The sibling's page loses every copy of the second until it admitted its own request for it for
 * sending, so no copy that came before the page asked can fill the gap; the first copy that answers may be lost too,
 * and then the page asks again. These events ask for no receipt, so no receipt retry sends one again either.
 *
 * The page asks in two ways at once, a gap NACK and a `missing-seq` repair request, and the server takes either as the
 * same ask. The hold ends once the request is admitted, which does not show the frame leaving; the event's arrival
 * shows the server answered. Either may bring the event, and the cell does not tell them apart.
 *
 * Another event of the principal, such as a heartbeat, can take a sequence between the writes, so the lost sequence is
 * read from the event itself and no sequence is counted.
 */
export const serverOrderedGapRepair: AlmConformanceScenarioDefinition = {
    scenarioId: 'server-ordered-gap-repair',
    scenarioKey: 'server-ordered-gap-repair',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('server-ordered-gap-repair'),
    roles: ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES,
    laneFamily: 'same-principal',
    messageSelector: { topicId: AppTopics.clientStateEvent },
    principalRoles: ['sender'],
    toSenderCommands: (sender) => [
        ...toPrincipalUpsertCommands(sender, LAST_WRITE),
        toWriteArrivalWait(sender, LAST_WRITE)
    ],
    toRecipientCommands: (recipient) => recipient.role === 'sibling' ? toAskingPageCommands(recipient) : []
};

function toAskingPageCommands(sibling: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    return [
        toReceiveFaultCommand(sibling, 'withhold-lost', { withholdReceived: toLostEventText(sibling) }),
        toWriteArrivalWait(sibling, 1),
        toServerAskedWait(sibling),
        toReceiveFaultCommand(sibling, 'receive-all', 'receive-all'),
        toWriteArrivalWait(sibling, LOST_WRITE),
        toWriteArrivalWait(sibling, LAST_WRITE),
        toAskedForLostWait(sibling),
        toArrivedAfterAssertion(sibling, toArrivalName(LOST_WRITE), ASKED),
        toArrivedAfterAssertion(sibling, toArrivalName(LAST_WRITE), toArrivalName(LOST_WRITE)),
        toEachWriteOnceWait(sibling)
    ];
}

function toReceiveFaultCommand(
    step: AlmConformanceStepInput,
    name: string,
    action: BlackBoxProductSocketAction
): RallarBlackBoxTestCommand {
    return {
        kind: 'fault.inject',
        commandId: toCommandId(step, name),
        faultId: `${step.scenarioKey}.received`,
        carrier: 'product-socket',
        action,
        timeoutMs: toBudgetMs(FAULT_TIMEOUT_MS, step.input.deadlineMs)
    };
}

/** The message id of the lost write's event: `<request id>:principal-state:event:revision=<n>`. */
function toLostEventText(step: AlmConformanceStepInput): string {
    return `${toAlmCellRequestIdSuffix({ ...step, role: 'sender' }, toPrincipalWriteName(LOST_WRITE))}` +
        ':principal-state:event:';
}

/**
 * The page admitted its repair request about the sender principal's track for sending: the claim of a `send-control`
 * row completes once the outbound commit returned, before the frame is submitted. The effect id of a request an arrival
 * causes ends in the track's key, the arrival's sequence, the sequence expected and the ranges missing, each
 * URI-encoded.
 */
function toServerAskedWait(step: AlmConformanceStepInput): RallarBlackBoxTestWaitCommand {
    const event = `resultCache.${toCommandId(step, toArrivalName(1))}.value.event.payload`;
    return toCompletedRepairRequestWait(step, ASKED, `:{${event}.contextId}%3A{${event}.senderId}%3A`);
}

function toCompletedRepairRequestWait(
    step: AlmConformanceStepInput,
    name: string,
    effectIdText: string
): RallarBlackBoxTestWaitCommand {
    return toDiagnosticWait({
        step,
        name,
        topic: ALM_INBOUND_DIAGNOSTICS_TOPIC,
        historyFrom: 'cell',
        contains: effectIdText,
        payloadFields: {
            'data.kind': 'claim-settled',
            'data.payloadKind': 'send-control',
            'data.typeId': AL_CONTROL_REPAIR_TYPE_ID,
            'data.outcome': 'completed'
        }
    });
}

/**
 * The request asks for the lost event's sequence, its `snapshotVersion`, alone. Only a request that the arrival of a
 * later sequence caused has this form: a renewed one ends in its range and its number.
 */
function toAskedForLostWait(step: AlmConformanceStepInput): RallarBlackBoxTestWaitCommand {
    const lost = `resultCache.${toCommandId(step, toArrivalName(LOST_WRITE))}.value.event.payload.data`;
    const seq = `{${lost}.payload.snapshotVersion}`;
    return toCompletedRepairRequestWait(step, 'asked-for-lost', `:${seq}:${seq}-${seq}`);
}

/** Two events of one page never share an ordinal, so a floor is an order. */
function toArrivedAfterAssertion(
    step: AlmConformanceStepInput,
    later: string,
    earlier: string
): RallarBlackBoxTestCommand {
    return toResultComparisonAssertion({
        step,
        name: `${later}-after-${earlier}`,
        resultName: later,
        field: EVENT_ORDINAL,
        operator: 'gte',
        comparedResultName: earlier,
        comparedField: EVENT_ORDINAL
    });
}

/** Each write's event arrived above, so a count of exactly three is one arrival of each. */
function toEachWriteOnceWait(step: AlmConformanceStepInput): RallarBlackBoxTestWaitCommand {
    const arrival = toWriteArrivalWait(step, LAST_WRITE);
    return {
        ...arrival,
        commandId: toCommandId(step, 'each-write-once'),
        match: { ...arrival.match, contains: toAlmCellRequestIdSuffix({ ...step, role: 'sender' }, 'profile-') },
        count: LAST_WRITE,
        timeoutMs: SUBSCRIPTION_ABSENCE_MS
    };
}

function toArrivalName(n: number): string {
    return `${toPrincipalWriteName(n)}-arrived`;
}
