import { computeDeflatedByteLengths, computeResetDeflatedByteLengths } from './compute-deflated-byte-lengths.ts';
import { parseWireObject, toFullyUnnestedText, toPlatformUnnestedText, toWireObject } from './to-unnested-wire-text.ts';
import type { WireDirection, WireExchange, WireMember, WireWindow } from './wire-window.ts';

export interface WireMessageFigures {
    /** Null for a frame that is no AL message, which names no topic; its first word is its type. */
    readonly topicId: string | null;
    readonly typeId: string;
    readonly count: number;
    readonly byteLength: number;
    /** Derived: its share of the direction's stream deflated with one context. */
    readonly deflatedByteLength: number;
}

/** A stream's bytes as sent, and deflated with one context or a fresh one per message. */
export interface WireStreamFigures {
    readonly plain: number;
    readonly deflated: number;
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

export interface WireMemberFigures {
    readonly role: string;
    readonly directions: Readonly<Record<WireDirection, WireDirectionFigures>>;
    readonly http: WireHttpFigures;
    /** The part of `http` that renews the member's client session and room presence. */
    readonly heartbeats: WireHttpFigures;
}

/** A window's figures. They name topics and types and hold no frame, so they can be kept and quoted. */
export interface WireFigures extends Omit<WireWindow, 'members'> {
    readonly members: readonly WireMemberFigures[];
}

export async function computeWireFigures(window: WireWindow): Promise<WireFigures> {
    return { ...window, members: await Promise.all(window.members.map(computeMemberFigures)) };
}

async function computeMemberFigures(member: WireMember): Promise<WireMemberFigures> {
    return {
        role: member.role,
        directions: {
            received: await computeDirectionFigures(member, 'received'),
            sent: await computeDirectionFigures(member, 'sent')
        },
        http: computeHttpFigures(member.exchanges),
        heartbeats: computeHttpFigures(member.exchanges.filter(({ path }) => path.includes('/heartbeat/')))
    };
}

async function computeDirectionFigures(member: WireMember, direction: WireDirection): Promise<WireDirectionFigures> {
    const texts = member.frames.filter((frame) => frame.direction === direction).map(({ text }) => text);
    return {
        captured: await computeStreamFigures(texts),
        platformUnnested: await computeStreamFigures(texts.map(toPlatformUnnestedText)),
        fullyUnnested: await computeStreamFigures(texts.map(toFullyUnnestedText)),
        headerByteLength: computeSum(texts.map((text) => computeHeaderByteLength(text, direction))),
        connectionByteLength: member.connectionBytes[direction],
        messages: await computeMessageFigures(texts)
    };
}

async function computeStreamFigures(texts: readonly string[]): Promise<WireStreamFigures> {
    return {
        plain: computeSum(texts.map((text) => Buffer.byteLength(text))),
        deflated: computeSum(await computeDeflatedByteLengths(texts)),
        resetDeflated: computeSum(computeResetDeflatedByteLengths(texts))
    };
}

/** RFC 6455: two bytes, a longer length field from 126 bytes and from 64 KiB, and a mask on what a browser sends. */
function computeHeaderByteLength(text: string, direction: WireDirection): number {
    const byteLength = Buffer.byteLength(text);
    const lengthField = byteLength < 126 ? 0 : byteLength < 65_536 ? 2 : 8;
    return 2 + lengthField + (direction === 'sent' ? 4 : 0);
}

async function computeMessageFigures(texts: readonly string[]): Promise<readonly WireMessageFigures[]> {
    const deflatedByteLengths = await computeDeflatedByteLengths(texts);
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

function toMessageIdentity(text: string): Pick<WireMessageFigures, 'topicId' | 'typeId'> {
    const message = parseWireObject(text);
    return message === undefined
        ? { topicId: null, typeId: text.split(' ', 1)[0] }
        : {
            topicId: String(toWireObject(message.route).topicId),
            typeId: String(toWireObject(message.payload).typeId)
        };
}

function computeHttpFigures(exchanges: readonly WireExchange[]): WireHttpFigures {
    return {
        count: exchanges.length,
        receivedBytes: computeSum(exchanges.map(({ receivedBytes }) => receivedBytes)),
        sentBytes: computeSum(exchanges.map(({ sentBytes }) => sentBytes))
    };
}

function computeSum(values: readonly number[]): number {
    return values.reduce((total, value) => total + value, 0);
}
