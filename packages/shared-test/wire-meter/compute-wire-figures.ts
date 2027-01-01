import { parseALWireText } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';
import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';
import { SOCKET_CLOCK_REPLY_PREFIX, SOCKET_CLOCK_REQUEST_PREFIX } from '@shared/websocket/socket-clock.ts';

import { computeDeflatedByteLengthsInBun } from './compute-deflated-byte-lengths-in-bun.ts';
import { computeDeflatedByteLengths, type DeflatedByteLengths } from './compute-deflated-byte-lengths.ts';
import { computeSum } from './compute-sum.ts';
import { toFullyUnnestedText, toPlatformUnnestedText, toWireObject } from './to-unnested-wire-text.ts';
import {
    isRoomRenewalPath,
    type WireDirection,
    type WireExchange,
    type WireFrame,
    type WireMember,
    type WireWindow
} from './wire-window.ts';

export interface WireMessageFigures {
    /** Null for a frame that names no topic. */
    readonly topicId: string | null;
    /** A clock frame's own name, and `unrecognized` for any other frame that names no type. */
    readonly typeId: string;
    readonly count: number;
    readonly byteLength: number;
    /** Derived: its share of the direction's `deflated` bytes. */
    readonly deflatedByteLength: number;
}

export interface WireStreamFigures {
    /** The bytes of the text, before compression and without frame headers. */
    readonly plain: number;
    /** The bytes on the wire, frame headers included, with one compression context kept since the connection opened. */
    readonly deflated: number;
    /** The same with a fresh context for each message. */
    readonly resetDeflated: number;
}

export interface WireDirectionFigures {
    readonly captured: WireStreamFigures;
    readonly platformUnnested: WireStreamFigures;
    readonly fullyUnnested: WireStreamFigures;
    /** The WebSocket frame headers the messages need when none is compressed. */
    readonly headerByteLength: number;
    readonly connectionByteLength: number;
    readonly messages: readonly WireMessageFigures[];
}

export interface WireHttpFigures {
    readonly count: number;
    readonly receivedBytes: number;
    readonly sentBytes: number;
}

export interface WireRoomRenewalFigures {
    readonly count: number;
    readonly preflightCount: number;
    /** The answers that travelled compressed. */
    readonly compressedCount: number;
    /** The answers as they travelled, without the preflights. */
    readonly receivedBytes: number;
    /** How many sessions the answers say the room has, each number once; null for an answer that says none. */
    readonly listedSessionCounts: readonly (number | null)[];
}

/** Every HTTP exchange of the window, preflights included. */
export interface WireExchangeFigures {
    readonly count: number;
    /** Those that got a whole answer over HTTP/2. */
    readonly http2Count: number;
    readonly plainReceivedBytes: number;
    readonly roomRenewals: WireRoomRenewalFigures;
}

export interface WireMemberFigures extends Pick<WireMember, 'httpConnectionBytes'> {
    readonly role: string;
    readonly directions: Readonly<Record<WireDirection, WireDirectionFigures>>;
    /** The answered requests, without preflights: the browser does not tell what one of those received. */
    readonly http: WireHttpFigures;
    /** The part of `http` that renews the member's client session and room presence. */
    readonly heartbeats: WireHttpFigures;
    readonly exchanges: WireExchangeFigures;
}

/** A window's figures. They name topics and types and hold no frame, so they can be kept and quoted. */
export interface WireFigures extends Omit<WireWindow, 'members'> {
    readonly members: readonly WireMemberFigures[];
}

interface DirectionInput {
    readonly member: WireMember;
    readonly direction: WireDirection;
    readonly serverCompressesFromCharacters: number;
}

const CLOCK_TYPE_IDS = [SOCKET_CLOCK_REQUEST_PREFIX, SOCKET_CLOCK_REPLY_PREFIX].map((prefix) => prefix.trimEnd());
const UNRECOGNIZED_TYPE_ID = 'unrecognized';

export async function computeWireFigures(window: WireWindow): Promise<WireFigures> {
    const { serverCompressesFromCharacters } = window;
    const members = window.members.map((member) => computeMemberFigures(member, serverCompressesFromCharacters));
    return { ...window, members: await Promise.all(members) };
}

async function computeMemberFigures(
    member: WireMember,
    serverCompressesFromCharacters: number
): Promise<WireMemberFigures> {
    const answered = member.exchanges.filter(({ kind, protocol }) => kind === 'request' && protocol !== undefined);
    return {
        role: member.role,
        directions: {
            received: await computeDirectionFigures({ member, direction: 'received', serverCompressesFromCharacters }),
            sent: await computeDirectionFigures({ member, direction: 'sent', serverCompressesFromCharacters })
        },
        httpConnectionBytes: member.httpConnectionBytes,
        http: computeHttpFigures(answered),
        heartbeats: computeHttpFigures(answered.filter(({ path }) => path.includes('/heartbeat/'))),
        exchanges: computeExchangeFigures(member.exchanges)
    };
}

async function computeDirectionFigures(input: DirectionInput): Promise<WireDirectionFigures> {
    const { member, direction } = input;
    const toTexts = (frames: readonly WireFrame[]) =>
        frames.filter((frame) => frame.direction === direction).map(({ text }) => text);
    const texts = toTexts(member.frames);
    const earlierTexts = toTexts(member.earlierFrames);
    const [captured, platformUnnested, fullyUnnested] = await Promise.all(
        [(text: string) => text, toPlatformUnnestedText, toFullyUnnestedText].map(async (toForm) => {
            const form = texts.map(toForm);
            return { form, wire: await computeWireByteLengths(earlierTexts.map(toForm), form, input) };
        })
    );
    return {
        captured: toStreamFigures(captured.form, captured.wire),
        platformUnnested: toStreamFigures(platformUnnested.form, platformUnnested.wire),
        fullyUnnested: toStreamFigures(fullyUnnested.form, fullyUnnested.wire),
        headerByteLength: computeSum(
            texts.map((text) => computeHeaderByteLength(Buffer.byteLength(text), direction))
        ),
        connectionByteLength: member.connectionBytes[direction],
        messages: computeMessageFigures(texts, captured.wire.oneContext)
    };
}

/** Each text's compressed payload with its frame header, in the context that the earlier texts leave behind. */
async function computeWireByteLengths(
    earlierTexts: readonly string[],
    windowTexts: readonly string[],
    { direction, serverCompressesFromCharacters }: DirectionInput
): Promise<DeflatedByteLengths> {
    const texts = [...earlierTexts, ...windowTexts];
    // A browser compresses everything it sends.
    const payloads = direction === 'received'
        ? await computeDeflatedByteLengthsInBun({ texts, compressesFromCharacters: serverCompressesFromCharacters })
        : await computeDeflatedByteLengths({ texts, compressesFromCharacters: 0 });
    const toFrameByteLength = (byteLength: number) => byteLength + computeHeaderByteLength(byteLength, direction);
    return {
        oneContext: payloads.oneContext.slice(earlierTexts.length).map(toFrameByteLength),
        reset: payloads.reset.slice(earlierTexts.length).map(toFrameByteLength)
    };
}

function toStreamFigures(texts: readonly string[], wire: DeflatedByteLengths): WireStreamFigures {
    return {
        plain: computeSum(texts.map((text) => Buffer.byteLength(text))),
        deflated: computeSum(wire.oneContext),
        resetDeflated: computeSum(wire.reset)
    };
}

/** RFC 6455: two bytes, a longer length field from 126 bytes and from 64 KiB, and a mask on what a browser sends. */
function computeHeaderByteLength(payloadByteLength: number, direction: WireDirection): number {
    const lengthField = payloadByteLength < 126 ? 0 : payloadByteLength < 65_536 ? 2 : 8;
    return 2 + lengthField + (direction === 'sent' ? 4 : 0);
}

function computeMessageFigures(
    texts: readonly string[],
    deflatedByteLengths: readonly number[]
): readonly WireMessageFigures[] {
    const figuresByKey = new Map<string, WireMessageFigures>();
    for (const [index, text] of texts.entries()) {
        const { topicId, typeId } = toMessageIdentity(text);
        const key = JSON.stringify([topicId, typeId]);
        const figures = figuresByKey.get(key) ?? { topicId, typeId, count: 0, byteLength: 0, deflatedByteLength: 0 };
        figuresByKey.set(key, {
            ...figures,
            count: figures.count + 1,
            byteLength: figures.byteLength + Buffer.byteLength(text),
            deflatedByteLength: figures.deflatedByteLength + deflatedByteLengths[index]
        });
    }
    return [...figuresByKey.values()].toSorted((left, right) => right.byteLength - left.byteLength);
}

/** A frame it does not know gives none of its text away: the figures are kept, and its words can be a session's. */
function toMessageIdentity(text: string): Pick<WireMessageFigures, 'topicId' | 'typeId'> {
    const message = parseALMessage(text);
    if (message === undefined) {
        const clockTypeId = CLOCK_TYPE_IDS.find((typeId) => text.startsWith(`${typeId} `));
        return { topicId: null, typeId: clockTypeId ?? UNRECOGNIZED_TYPE_ID };
    }
    const { topicId } = toWireObject(message.route);
    const { typeId } = toWireObject(message.payload);
    return {
        topicId: typeof topicId === 'string' ? topicId : null,
        typeId: typeof typeId === 'string' ? typeId : UNRECOGNIZED_TYPE_ID
    };
}

function parseALMessage(text: string): ApiJsonObject | undefined {
    try {
        const message = parseALWireText(text);
        return isApiJsonObject(message) ? message : undefined;
    }
    catch {
        return undefined;
    }
}

function computeHttpFigures(exchanges: readonly WireExchange[]): WireHttpFigures {
    return {
        count: exchanges.length,
        receivedBytes: computeSum(exchanges.map(({ receivedBytes }) => receivedBytes)),
        sentBytes: computeSum(exchanges.map(({ sentBytes }) => sentBytes))
    };
}

function computeExchangeFigures(exchanges: readonly WireExchange[]): WireExchangeFigures {
    const ofRoomRenewals = exchanges.filter(({ path }) => isRoomRenewalPath(path));
    const renewals = ofRoomRenewals.filter(({ kind }) => kind === 'request');
    return {
        count: exchanges.length,
        http2Count: exchanges.filter(({ protocol }) => protocol === 'h2').length,
        plainReceivedBytes: computeSum(exchanges.map(({ plainReceivedBytes }) => plainReceivedBytes)),
        roomRenewals: {
            count: renewals.length,
            preflightCount: ofRoomRenewals.length - renewals.length,
            compressedCount: renewals.filter(({ contentEncoding }) => contentEncoding !== undefined).length,
            receivedBytes: computeSum(renewals.map(({ receivedBytes }) => receivedBytes)),
            listedSessionCounts: [...new Set(renewals.map(({ listedSessionCount }) => listedSessionCount ?? null))]
        }
    };
}
