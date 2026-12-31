import type { Page } from '@playwright/test';

import type { RecordedCallName } from '../room-bench/record-page.ts';
import { evaluateGlobalObject } from '../run/evaluate-trial-page.ts';
import type { MeasuredPageCounts, NeighbourFrame, NeighbourNotes } from './page-replay.ts';

export const MEASURED_PAGE_GLOBAL = 'measuredPage';
export const MEASURED_PAGE_GIVEN_GLOBAL = 'measuredPageGiven';
export const NEIGHBOURS_GLOBAL = 'neighbours';

/** Where the measured page asks for the next step of a handshake with a neighbour, a `HandshakeStep` after it. */
export const HANDSHAKE_PATH = '/replay/handshake/';

/** What the measured page finds before its own code runs. */
export interface MeasuredPageGiven {
    readonly epochMs: number;
    /** The recorded random ids, by the page's way to them, in their order. */
    readonly idsByPath: Readonly<Record<string, string[]>>;
    readonly signingKey: { readonly privateKey: JsonWebKey; readonly publicKey: JsonWebKey; };
}

/** What the bench did to the page. */
export interface RecordedCall {
    readonly atMs: number;
    readonly name: RecordedCallName;
    readonly input: readonly object[];
}

export interface MeasuredPageControl {
    /** Lets the clock run from the page's opening on, `atMs` since 1970, and makes the calls at their times. */
    start(calls: readonly RecordedCall[], atMs: number): void;
    readCounts(): MeasuredPageCounts;
    /** Called by the product's code, as the bundle of the replay has it. */
    countTry(channel: string, status: string, reason: string | undefined): void;
}

export interface NeighbourFrameToSend {
    readonly atMs: number;
    /** Who made it, and its label. */
    readonly channel: string;
    readonly text: string;
    /** The page's copy that it may answer, and how long after it the bench's neighbour sent it. */
    readonly answers: { readonly messageKey: string; readonly afterMs: number; } | undefined;
}

/** One neighbour of the recorded page. */
export interface NeighbourLink {
    readonly id: string;
    /** The labels of the channels that the neighbour made. */
    readonly madeByPeer: readonly string[];
    readonly frames: readonly NeighbourFrameToSend[];
    /** When the neighbour ended the link; undefined when it did not. */
    readonly endsAtMs: number | undefined;
}

export type HandshakeStep = 'offer' | 'answer' | 'acceptAnswer';

export interface HandshakeInput {
    readonly link: string;
    /** The measured page's description; empty where a neighbour begins. */
    readonly sdp: string;
}

export interface NeighboursControl
    extends Record<HandshakeStep, (input: HandshakeInput) => Promise<RTCSessionDescriptionInit | undefined>> {
    load(links: readonly NeighbourLink[]): Promise<void>;
    /** `atMs` since 1970 is the measured page's opening. */
    start(atMs: number): void;
    readOpenedLinks(): readonly string[];
    read(): { readonly notes: NeighbourNotes; readonly got: readonly NeighbourFrame[]; };
}

export async function evaluateMeasuredPage<TKey extends 'start' | 'readCounts'>(
    page: Page,
    operation: TKey,
    ...input: Parameters<MeasuredPageControl[TKey]>
): Promise<ReturnType<MeasuredPageControl[TKey]>> {
    return await evaluateGlobalObject(page, { name: MEASURED_PAGE_GLOBAL, operation, input });
}

export async function evaluateNeighbours<TKey extends keyof NeighboursControl>(
    page: Page,
    operation: TKey,
    ...input: Parameters<NeighboursControl[TKey]>
): Promise<Awaited<ReturnType<NeighboursControl[TKey]>>> {
    return await evaluateGlobalObject<Awaited<ReturnType<NeighboursControl[TKey]>>>(page, {
        name: NEIGHBOURS_GLOBAL,
        operation,
        input
    });
}
