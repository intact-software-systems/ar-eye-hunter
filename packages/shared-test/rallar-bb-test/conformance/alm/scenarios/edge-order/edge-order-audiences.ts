import type { RallarBlackBoxTestCommand } from '../../../../rallar-black-box-test-contracts.ts';

import { ALM_CONFORMANCE_CARRIERS, type AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import { toHeldMessageFaultCommands, toHeldSendCommands } from '../../alm-conformance-fault-commands.ts';
import { toReceivedCommand } from '../../alm-conformance-receiver-commands.ts';
import { ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES, type AlmConformanceRole } from '../../alm-conformance-roles.ts';
import {
    FULL_TAGS,
    type AlmConformanceScenarioDefinition,
    type AlmConformanceStepInput
} from '../../alm-conformance-scenario-definition.ts';
import { toSettledStateCommands } from '../../to-settled-state-commands.ts';
import {
    toEdgeOrderArrivalWait,
    toEdgeOrderSendCommands,
    toEdgeOrderSendWait,
    toHandedOverAfterAssertion,
    toNoOrderGapWait,
    type EdgeOrderSendFacts
} from './edge-order-commands.ts';

/** The room send the cell holds, and the room send that overtakes it. */
const HELD_SEND = 6;
const OVERTAKING_SEND = 7;

/** The room sends, which every recipient is handed. */
const ROOM_SENDS: readonly number[] = [1, HELD_SEND, OVERTAKING_SEND];

/**
 * Over RTC alone the product refuses a room send that names only its exclusions and asks a `receiver` or
 * `all-logical-recipients` receipt (D756), since its origin cannot freeze and sign it.
 */
const EXCEPT_STREAM_CARRIERS: readonly AlmConformanceCarrier[] = ['ws', 'rtc-with-ws-fallback'];

/** The recipient roles of the cell: each is inside some narrowed streams and outside the others. */
type NarrowedStreamRole = 'receiver' | 'sibling';

/** A narrowed audience, the recipient inside it, the two sends to it, and the carriers it runs on. */
interface NarrowedStream {
    readonly role: NarrowedStreamRole;
    readonly facts: EdgeOrderSendFacts;
    readonly sends: readonly [first: number, second: number];
    readonly carriers: readonly AlmConformanceCarrier[];
}

const NARROWED_STREAMS: readonly NarrowedStream[] = [
    {
        role: 'receiver',
        facts: { audience: { recipientPeers: ['receiver'] } },
        sends: [2, 8],
        carriers: ALM_CONFORMANCE_CARRIERS
    },
    {
        role: 'sibling',
        facts: { audience: { scope: 'principal', principalId: '{auth.clientId}' } },
        sends: [3, 9],
        carriers: ALM_CONFORMANCE_CARRIERS
    },
    {
        role: 'receiver',
        facts: { audience: { toPeer: 'receiver' } },
        sends: [4, 10],
        carriers: ALM_CONFORMANCE_CARRIERS
    },
    {
        role: 'sibling',
        facts: { audience: { exceptPeers: ['receiver'] } },
        sends: [5, 11],
        carriers: EXCEPT_STREAM_CARRIERS
    }
];

/**
 * One sender's sends on an `order: 'edge'` channel to five audiences, each a stream of its own: the room, a fixed list
 * of the receiver alone, the sender's own principal (its sibling), the receiver as peer, and every session but the
 * receiver. The receiver is inside the room, the list and the peer stream; the sibling inside the room, the principal
 * and the except stream, and outside the others. The except stream is absent on `rtc`: the product refuses it there,
 * since its origin cannot freeze and sign a send that names only its exclusions and asks a `receiver` or
 * `all-logical-recipients` receipt (D756). Room send 6 is held at the sender while room send 7 and each narrowed
 * stream's second send are acknowledged, so each recipient holds send 7 for its turn and hands its narrowed sends over
 * meanwhile: one stream does not wait for another. Each recipient is handed each of its streams in send order and
 * states no gap: a stream it is outside leaves no hole in another. The order is judged pairwise, since nothing orders
 * two streams against each other.
 */
export const edgeOrderAudiences: AlmConformanceScenarioDefinition = {
    scenarioId: 'edge-order-audiences',
    scenarioKey: 'edge-order-audiences',
    tags: FULL_TAGS,
    carriers: ALM_CONFORMANCE_CARRIERS,
    roles: ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES,
    laneFamily: 'same-principal',
    order: 'edge',
    toSenderCommands: toAudienceStreamSenderCommands,
    toRecipientCommands: toAudienceStreamRecipientCommands
};

function toAudienceStreamSenderCommands(sender: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const streams = toCarrierStreams(sender);
    const held = { ...sender, index: HELD_SEND };
    const beforeHold = [1, ...streams.map((stream) => stream.sends[0])];
    const whileHeld = [OVERTAKING_SEND, ...streams.map((stream) => stream.sends[1])];
    return [
        ...beforeHold.flatMap((seq) => toAudienceSendCommands(sender, seq)),
        ...beforeHold.flatMap((seq) => toSettledStateCommands({ ...sender, index: seq }, 'acknowledged')),
        ...toHeldSendCommands(held, toAudienceSendCommands(sender, HELD_SEND)),
        ...whileHeld.flatMap((seq) => [
            ...toAudienceSendCommands(sender, seq),
            ...toSettledStateCommands({ ...sender, index: seq }, 'acknowledged')
        ]),
        ...toHeldMessageFaultCommands(held, `release-message-${HELD_SEND}`, 0),
        ...toSettledStateCommands(held, 'acknowledged')
    ];
}

/** A send to no narrowed stream goes to the room. */
function toAudienceSendCommands(sender: AlmConformanceStepInput, seq: number): readonly RallarBlackBoxTestCommand[] {
    const stream = NARROWED_STREAMS.find((candidate) => candidate.sends.includes(seq));
    return toEdgeOrderSendCommands(sender, seq, stream?.facts);
}

/** Each recipient is handed the room's stream and the narrowed streams it is inside on the carrier. */
function toAudienceStreamRecipientCommands(recipient: AlmConformanceStepInput): readonly RallarBlackBoxTestCommand[] {
    const { role } = recipient;
    assertNarrowedStreamRole(role);
    const inside = toCarrierStreams(recipient).filter((stream) => stream.role === role).map((stream) => stream.sends);
    const received = [...ROOM_SENDS, ...inside.flat()];
    const handedOver: ReadonlyArray<readonly [later: number, earlier: number]> = [
        [HELD_SEND, 1],
        [OVERTAKING_SEND, HELD_SEND],
        ...inside.flatMap(([first, second]) => [[second, first], [OVERTAKING_SEND, second]] as const)
    ];
    return [
        toEdgeOrderArrivalWait(recipient, 'held-overtaking-send', 'held'),
        ...received.map((seq) => toEdgeOrderSendWait(recipient, `received-seq-${seq}`, seq)),
        ...handedOver.map(([later, earlier]) =>
            toHandedOverAfterAssertion(recipient, `seq-${later}`, `seq-${earlier}`)
        ),
        toReceivedCommand({ ...recipient, index: received.length, count: received.length, absent: false }),
        toReceivedCommand({ ...recipient, index: received.length + 1, count: received.length + 1, absent: true }),
        toNoOrderGapWait(recipient)
    ];
}

/** The narrowed streams the sender sends and the recipients are handed on the step's carrier. */
function toCarrierStreams(step: AlmConformanceStepInput): readonly NarrowedStream[] {
    return NARROWED_STREAMS.filter((stream) => stream.carriers.includes(step.input.carrier));
}

/** The cell declares the sender and the two recipient roles, so a recipient's recipe is never written for another role. */
function assertNarrowedStreamRole(role: AlmConformanceRole): asserts role is NarrowedStreamRole {
    if (!NARROWED_STREAMS.some((stream) => stream.role === role)) {
        throw new Error(`edge-order-audiences has no narrowed stream for the ${role} role.`);
    }
}
