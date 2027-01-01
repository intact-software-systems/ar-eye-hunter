import type { ALMessage } from '../../al-contracts/al-contract.ts';
import {
    decodeALMessageValue,
    type ALMessageRejection
} from '../../al-contracts/al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../al-contracts/al-message-resource-limits.ts';
import { isALEdgeConfirmation } from '../../al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { Either } from '../../resilience/Either.ts';
import type { JsonObject } from './edge-wire-json.ts';

const EDGE_CONFIRMATION_BUNDLE_TYPE = 'edge-confirmations';

/** What the confirmations of one frame may come to before they are joined; as many as it may hold, of ordinary size, fit. */
const MAX_WHOLE_BYTES = 256 * 1024;

const MALFORMED_BUNDLE: ALMessageRejection = {
    code: 'malformed',
    message: 'A joined frame must hold confirmations, each under its own id'
};

/**
 * Several confirmations for one neighbour in one frame: the first whole, and of each other only what differs from it. It
 * crosses one link and is taken apart there, so each confirmation stays as its author signed it.
 */
export interface EdgeConfirmationBundle {
    readonly type: typeof EDGE_CONFIRMATION_BUNDLE_TYPE;
    readonly first: JsonObject;
    readonly others: readonly JsonObject[];
}

/** What one link carries for some confirmations: a bundle, or a confirmation by itself when nothing can join it. */
export interface EdgeConfirmationFrame {
    readonly frame: EdgeConfirmationBundle | ALMessage;
    readonly confirmations: readonly ALMessage[];
}

interface OpenBundle {
    readonly first: JsonObject;
    readonly others: JsonObject[];
    readonly confirmations: ALMessage[];
    bytes: number;
    wholeBytes: number;
}

/** In their order. One whose fields differ from the first's, or that would fill the frame, starts the next frame. */
export function toEdgeConfirmationFrames(confirmations: readonly ALMessage[]): readonly EdgeConfirmationFrame[] {
    const bundles: OpenBundle[] = [];
    for (const confirmation of confirmations) {
        const text = JSON.stringify(confirmation);
        const value = JSON.parse(text) as JsonObject;
        const last = bundles.at(-1);
        const difference = last && hasSameFields(last.first, value) ? toDifference(last.first, value) : undefined;
        const addedBytes = JSON.stringify(difference ?? {}).length + 1;
        if (
            last === undefined || difference === undefined ||
            last.others.length >= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries - 1 ||
            last.bytes + addedBytes > AL_MESSAGE_RESOURCE_LIMITS.payloadBytes ||
            last.wholeBytes + text.length > MAX_WHOLE_BYTES
        ) {
            bundles.push({
                first: value,
                others: [],
                confirmations: [confirmation],
                bytes: text.length,
                wholeBytes: text.length
            });
        }
        else {
            last.others.push(difference);
            last.confirmations.push(confirmation);
            last.bytes += addedBytes;
            last.wholeBytes += text.length;
        }
    }
    return bundles.map(({ first, others, confirmations: joined }) => ({
        frame: others.length === 0 ? joined[0]! : { type: EDGE_CONFIRMATION_BUNDLE_TYPE, first, others },
        confirmations: joined
    }));
}

/** Whether a frame says that it joins confirmations; its contents are not checked yet. */
export function isEdgeConfirmationBundle(value: unknown): value is JsonObject {
    return isJsonObject(value) && value.type === EDGE_CONFIRMATION_BUNDLE_TYPE;
}

/** Each confirmation as it was before it was joined, or why no page makes such a frame, which is then lost whole. */
export function decodeEdgeConfirmationBundle(
    { first, others }: JsonObject
): Either<ALMessageRejection, readonly ALMessage[]> {
    if (
        !isJsonObject(first) || !Array.isArray(others) ||
        others.length >= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries || !others.every(isJsonObject)
    ) {
        return Either.ofLeft(MALFORMED_BUNDLE);
    }
    const confirmations = new Map<string, ALMessage>();
    let wholeBytes = 0;
    for (const difference of [{}, ...others]) {
        const whole = toWhole(first, difference);
        wholeBytes += JSON.stringify(whole).length;
        if (wholeBytes > MAX_WHOLE_BYTES) {
            return Either.ofLeft({ code: 'oversized', message: 'A joined frame holds more than a page joins' });
        }
        const message = decodeALMessageValue(whole).right;
        if (message === undefined || !isALEdgeConfirmation(message) || confirmations.has(message.id.msgId)) {
            return Either.ofLeft(MALFORMED_BUNDLE);
        }
        confirmations.set(message.id.msgId, message);
    }
    return Either.ofRight([...confirmations.values()]);
}

/** Also in the same order, so that the text comes out as it was. */
function hasSameFields(left: JsonObject, right: JsonObject): boolean {
    const keys = Object.keys(left);
    return keys.join() === Object.keys(right).join() && keys.every((key) => {
        const [before, after] = [left[key]!, right[key]!];
        return isJsonObject(before) ? isJsonObject(after) && hasSameFields(before, after) : !isJsonObject(after);
    });
}

function toDifference(base: JsonObject, value: JsonObject): JsonObject {
    return Object.fromEntries(
        Object.entries(value).flatMap(([key, after]) => {
            const before = base[key]!;
            if (JSON.stringify(before) === JSON.stringify(after)) {
                return [];
            }
            return [[key, isJsonObject(before) && isJsonObject(after) ? toDifference(before, after) : after]];
        })
    );
}

function toWhole(base: JsonObject, difference: JsonObject): JsonObject {
    return Object.fromEntries(
        Object.entries(base).map(([key, before]) => {
            if (!Object.hasOwn(difference, key)) {
                return [key, before];
            }
            const after = difference[key]!;
            return [key, isJsonObject(before) && isJsonObject(after) ? toWhole(before, after) : after];
        })
    );
}

function isJsonObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
