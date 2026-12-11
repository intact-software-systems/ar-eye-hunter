import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';

import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { toVerdictCommands } from '../../alm-conformance-receipt-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { ALM_CONFORMANCE_GRANTED_TOPIC_ID } from '../../alm-conformance-step-identities.ts';
import { ALM_CARRIER_MATRIX } from '../../carrier-matrix/alm-carrier-matrix.ts';
import { resolveAlmCarrierMatrixCellCarriers } from '../../carrier-matrix/resolve-alm-carrier-matrix-cell-carriers.ts';
import { toAlmCarrierOutcomeFacts } from '../../carrier-matrix/to-alm-carrier-outcome-facts.ts';
import {
    PUBLICATION_CADENCE_MS,
    PUBLICATION_DRAIN_BYTES,
    toPublicationSendCommand,
    toPublicationTtlMs
} from '../publication/publication-commands.ts';

const LIVE_PUBLICATION: ALPublicationPolicy = {
    cadenceMs: PUBLICATION_CADENCE_MS,
    retainNewest: 1,
    drain: { messages: 1, bytes: PUBLICATION_DRAIN_BYTES }
};

/**
 * A7 row 2. The sender publishes once on the paced cells' live channel onto the topic whose fanout on the lane's server
 * is `outbox`, through a members connect: the page asks the advertised fanout before the topic's participation, so
 * the sender needs no grant, and refuses the send `unsupported` before it is staged and before any carrier attempt.
 * The receiver receives no copy.
 */
export const livePublicationOnOutboxTopic: AlmConformanceScenarioDefinition = {
    scenarioId: 'live-publication-on-outbox-topic',
    scenarioKey: 'live-publication-on-outbox-topic',
    tags: FULL_TAGS,
    carriers: resolveAlmCarrierMatrixCellCarriers('live-publication-on-outbox-topic'),
    roles: ['sender', 'receiver'],
    laneFamily: 'two-agent',
    toSenderCommands: toOutboxLiveSendCommands,
    toRecipientCommands: (receiver) => [toReceivedCommand({ ...receiver, index: 1, count: 1, absent: true })]
};

function toOutboxLiveSendCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const send = toPublicationSendCommand({
        step: sender,
        index: 1,
        publication: LIVE_PUBLICATION,
        ttlMs: toPublicationTtlMs(0),
        stream: undefined,
        recipientPeers: undefined
    });
    return [
        { ...send, topicId: ALM_CONFORMANCE_GRANTED_TOPIC_ID },
        ...toVerdictCommands(
            sender,
            'rejected',
            toAlmCarrierOutcomeFacts(
                ALM_CARRIER_MATRIX['live-publication-on-outbox-topic'].cells[sender.input.carrier].outcome
            )
        )
    ];
}
