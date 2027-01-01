import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

type JsonValue = string | number | boolean | null | readonly JsonValue[] | JsonObject;
interface JsonObject {
    readonly [key: string]: JsonValue;
}

/**
 * Several confirmations of one or many players in one frame: the first as it is, and of each other only what differs.
 * O's frame (`al-ack-bundle.ts`) does not fit them: it names one message and its ACKs, and these are signed room messages,
 * each with its own list of senders.
 */
interface ConfirmationBundle {
    readonly first: JsonObject;
    readonly others: readonly JsonObject[];
}

const BUNDLE_START = '{"first":';
/** The product's own edge delivery joins in the same form, under a name. */
const PRODUCT_BUNDLE_START = '{"type":"edge-confirmations",';

/** In their order. Neighbours whose fields differ, or that fill a frame, go in frames of their own. */
export function toConfirmationBundles(frames: readonly string[]): readonly string[] {
    const bundles: {
        readonly first: JsonObject;
        readonly texts: string[];
        readonly others: JsonObject[];
        bytes: number;
    }[] = [];
    for (const text of frames) {
        const message = JSON.parse(text) as JsonObject;
        const last = bundles.at(-1);
        const difference = last && hasSameFields(last.first, message) ? toDifference(last.first, message) : undefined;
        const addedBytes = JSON.stringify(difference ?? {}).length + 1;
        if (
            last === undefined || difference === undefined ||
            last.others.length >= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries - 1 ||
            last.bytes + addedBytes > AL_MESSAGE_RESOURCE_LIMITS.payloadBytes
        ) {
            bundles.push({ first: message, texts: [text], others: [], bytes: BUNDLE_START.length + text.length + 13 });
        }
        else {
            last.others.push(difference);
            last.bytes += addedBytes;
        }
    }
    return bundles.map(({ first, texts, others }) =>
        others.length === 0 ? texts[0]! : JSON.stringify({ first, others } satisfies ConfirmationBundle)
    );
}

/** Each message as it was before it was joined; any other frame as it is. */
export function toConfirmationsOfFrame(frame: string): readonly string[] {
    if (!frame.startsWith(BUNDLE_START) && !frame.startsWith(PRODUCT_BUNDLE_START)) {
        return [frame];
    }
    const { first, others } = JSON.parse(frame) as unknown as ConfirmationBundle;
    return [first, ...others.map((difference) => toWhole(first, difference))].map((message) => JSON.stringify(message));
}

/** Also in the same order, so the text comes out as it was. */
function hasSameFields(left: JsonObject, right: JsonObject): boolean {
    const keys = Object.keys(left);
    return keys.join() === Object.keys(right).join() && keys.every((key) => {
        const [before, after] = [left[key]!, right[key]!];
        return isObject(before) === isObject(after) &&
            (!isObject(before) || hasSameFields(before, after as JsonObject));
    });
}

function toDifference(base: JsonObject, message: JsonObject): JsonObject {
    return Object.fromEntries(
        Object.entries(message).flatMap(([key, value]) => {
            const before = base[key]!;
            if (JSON.stringify(before) === JSON.stringify(value)) {
                return [];
            }
            return [[key, isObject(value) ? toDifference(before as JsonObject, value) : value]];
        })
    );
}

function toWhole(base: JsonObject, difference: JsonObject): JsonObject {
    return Object.fromEntries(
        Object.entries(base).map(([key, before]) => {
            const value = difference[key];
            if (value === undefined) {
                return [key, before];
            }
            return [key, isObject(value) ? toWhole(before as JsonObject, value) : value];
        })
    );
}

function isObject(value: JsonValue): value is JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
