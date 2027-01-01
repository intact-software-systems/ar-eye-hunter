import { AL_CONTROL_ACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import type { ALAckPayload } from '@shared/al-contracts/al-control.ts';

import { EDGE_TRIAL_CONFIRMATION_TYPE_ID, PRODUCT_EDGE_CONFIRMATION_TYPE } from '../edge-trial-contract.ts';
import type { EdgeConfirmation } from '../ledger/edge-receiver-streams.ts';
import { toConfirmationsOfFrame } from '../page/confirmation-bundle.ts';
import { toMessageKey } from './to-message-key.ts';

/** Of way O alone, whose recordings and replays come from another checkout: several ACKs of one message in one frame. */
const ACK_BUNDLE_TYPE_ID = 'al.control.ack.bundle.v1';

/** One frame on a data channel of the page. */
export interface PageFrame {
    readonly atMs: number;
    readonly way: 'in' | 'out';
    readonly text: string;
}

export interface MessageConfirmation {
    readonly messageKey: string;
    /** Who confirms; of a receipt of today's also its status, since a recipient sends one for each. */
    readonly confirmer: string;
    readonly atMs: number;
}

/** A trial payload as the ways of the two ends' ledger send it. */
export interface StreamPosition {
    readonly stream: string;
    readonly position: number;
    readonly lowestOpenPosition: number;
}

/** The head of a copy of the product's own edge delivery, and one statement of its confirmations. */
interface ProductEdgeCopyHead {
    readonly at: readonly [stream: string, position: number, lowestOpenPosition: number, number: number];
}
type ProductEdgeStatement = readonly [
    senderId: string,
    stream: string,
    ranges: readonly (readonly [number, number])[],
    ...rest: readonly number[]
];

interface TrialFrame {
    readonly id: { readonly msgId: string; readonly senderId: string; };
    readonly payload?: { readonly typeId: string; readonly resource: string; };
}

/** The trial messages of the frames, by the two names that a confirmation can give them. */
interface NamedMessages {
    readonly keyByMessageId: ReadonlyMap<string, string>;
    readonly keyByPosition: ReadonlyMap<string, string>;
}

type Naming = readonly [messageKey: string | undefined, confirmer: string];

/** When the page first passed on or sent each confirmation, by message and confirmer. */
export function computeFirstConfirmations(frames: readonly PageFrame[]): ReadonlyMap<string, MessageConfirmation> {
    const messages = toNamedMessages(frames);
    const first = new Map<string, MessageConfirmation>();
    for (const { atMs, way, text } of frames) {
        if (way === 'in' || !text.startsWith('{') || toMessageKey(text) !== undefined) {
            continue;
        }
        for (const [messageKey, confirmer] of toConfirmationsOfFrame(text).flatMap((one) => toNamings(one, messages))) {
            const name = `${messageKey} ${confirmer}`;
            if (messageKey !== undefined && !first.has(name)) {
                first.set(name, { messageKey, confirmer, atMs });
            }
        }
    }
    return first;
}

/** Undefined for a message of today's ways, which has no position. */
export function toStreamPosition(copy: string): StreamPosition | undefined {
    const { payload } = JSON.parse(copy) as TrialFrame;
    const resource = JSON.parse(payload!.resource) as Partial<StreamPosition> | readonly [ProductEdgeCopyHead, object];
    if (isProductEdgeCopy(resource)) {
        const [stream, position, lowestOpenPosition] = resource[0].at;
        return { stream, position, lowestOpenPosition };
    }
    return resource.position === undefined ? undefined : resource as StreamPosition;
}

function isProductEdgeCopy(
    resource: Partial<StreamPosition> | readonly [ProductEdgeCopyHead, object]
): resource is readonly [ProductEdgeCopyHead, object] {
    return Array.isArray(resource);
}

function toNamedMessages(frames: readonly PageFrame[]): NamedMessages {
    const keyByMessageId = new Map<string, string>();
    const keyByPosition = new Map<string, string>();
    for (const { text } of frames) {
        const messageKey = toMessageKey(text);
        if (messageKey === undefined) {
            continue;
        }
        keyByMessageId.set((JSON.parse(text) as TrialFrame).id.msgId, messageKey);
        const place = toStreamPosition(text);
        if (place !== undefined) {
            keyByPosition.set(`${place.stream} ${place.position}`, messageKey);
        }
    }
    return { keyByMessageId, keyByPosition };
}

/** The confirmations of one frame; the key is undefined for a message that is none of the trial's. */
function toNamings(text: string, { keyByMessageId, keyByPosition }: NamedMessages): readonly Naming[] {
    const { id, payload } = JSON.parse(text) as TrialFrame;
    const toPositionNamings = (stream: string, ranges: readonly (readonly [number, number])[]) =>
        ranges.flatMap(([from, to]) =>
            Array.from({ length: to - from + 1 }, (_, index): Naming => [
                keyByPosition.get(`${stream} ${from + index}`),
                id.senderId
            ])
        );
    if (payload !== undefined && PRODUCT_EDGE_CONFIRMATION_TYPE.test(payload.typeId)) {
        return (JSON.parse(payload.resource) as readonly ProductEdgeStatement[]).flatMap(([, stream, ranges]) =>
            toPositionNamings(stream, ranges)
        );
    }
    switch (payload?.typeId) {
        case EDGE_TRIAL_CONFIRMATION_TYPE_ID: {
            const { confirmations } = JSON.parse(payload.resource) as {
                readonly confirmations: readonly EdgeConfirmation[];
            };
            return confirmations.flatMap(({ stream, ranges }) => toPositionNamings(stream, ranges));
        }
        case AL_CONTROL_ACK_TYPE_ID: {
            const ack = JSON.parse(payload.resource) as ALAckPayload;
            return [[keyByMessageId.get(ack.ackedMsgId), ack.logicalRecipientPeerId + ack.status]];
        }
        case ACK_BUNDLE_TYPE_ID: {
            const bundle = JSON.parse(payload.resource) as {
                readonly ackedMsgId: string;
                readonly confirmations: readonly Pick<ALAckPayload, 'logicalRecipientPeerId' | 'status'>[];
            };
            return bundle.confirmations.map(({ logicalRecipientPeerId, status }) => [
                keyByMessageId.get(bundle.ackedMsgId),
                logicalRecipientPeerId + status
            ]);
        }
        default:
            return [];
    }
}
