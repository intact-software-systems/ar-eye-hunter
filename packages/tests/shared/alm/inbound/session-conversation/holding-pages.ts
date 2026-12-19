import { onTestFinished } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    readInboundTestWorkRows,
    runInboundWorkDueNow,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { createNoticePage, setPageTime, type Heard, type NoticePage, type NoticePageInput } from './notice-pages.ts';
import { T0 } from './session-look-pages.ts';

/** An app handler that holds the copy at `seq` until the case ends it, then notes that it returned. */
export interface Hold {
    readonly receive: (msg: ALMessage, heard: Heard[]) => Promise<void>;
    /** When the page handed the held copy to the handler, after `T0`. */
    readonly claimedAtMs: () => number;
    /** Returns from the handler; with an error, the handler throws it, as a tab that is gone. */
    readonly end: (error?: Error) => void;
}

export function createHold(seq: number): Hold {
    const state: { claimedAtMs: number | undefined; end: (error?: Error) => void; } = {
        claimedAtMs: undefined,
        end: () => undefined
    };
    return {
        receive: async (msg, heard) => {
            if (msg.ordering?.seq !== seq) {
                return;
            }
            state.claimedAtMs = Date.now() - T0;
            await new Promise<void>((resolve, reject) => {
                state.end = (error) => error === undefined ? resolve() : reject(error);
            });
            heard.push(`handled ${seq}`);
        },
        claimedAtMs: () => {
            if (state.claimedAtMs === undefined) {
                throw new Error(`The page has not handed ${seq} to the handler`);
            }
            return state.claimedAtMs;
        },
        end: (error) => state.end(error)
    };
}

/** A page whose app holds the copy at `seq`; the handler is ended when the case ends, so the page can be disposed. */
export function createHoldingPage(name: string, storage: InboundTestStorage, hold: Hold, input: NoticePageInput = {}): NoticePage {
    const notices = createNoticePage(name, storage, { ...input, receive: hold.receive });
    onTestFinished(() => hold.end(new Error('The case ended')));
    return notices;
}

/**
 * Moves the clock to `atMs` after `T0` in steps of `stepMs`, a quarter second unless named, the last at `atMs`, running
 * each tab's due work at each.
 */
export async function runTabsUntil(tabs: readonly InboundTestRuntime[], atMs: number, stepMs = 250): Promise<void> {
    const fromMs = Date.now() - T0;
    for (let nowMs = fromMs; nowMs < atMs + stepMs; nowMs += stepMs) {
        for (const tab of tabs) {
            setPageTime(tab, Math.min(nowMs, atMs));
            await runInboundWorkDueNow(tab);
        }
    }
}

/**
 * When the lease of the claim that holds a delivery ends, after `T0`, as its row states it: one lease after the claim's
 * start, rounded up to the millisecond, so up to a millisecond past the handler's first clock reading.
 */
export async function readLeaseEndMs(page: InboundTestRuntime): Promise<number> {
    const rows = await readInboundTestWorkRows(page.stores);
    const [leaseUntilMs, ...others] = rows.flatMap((row) => row.leaseUntilMs === undefined ? [] : [row.leaseUntilMs]);
    if (leaseUntilMs === undefined || others.length > 0) {
        throw new Error('The page does not hold exactly one claim');
    }
    return leaseUntilMs - T0;
}

export async function readEndedForGood(page: InboundTestRuntime): Promise<readonly string[]> {
    const rows = await readInboundTestWorkRows(page.stores);
    return rows.flatMap((row) => row.entry.status === EntityStatus.FAILED || row.entry.status === EntityStatus.NON_RETRYABLE ? [row.effectId] : []);
}

/** How many delivery rows a claim holds now, read as another tab of the page reads them. */
export async function countClaimedDeliveries(page: InboundTestRuntime): Promise<number> {
    const rows = await readInboundTestWorkRows(page.stores);
    return rows.filter((row) =>
        row.entry.status === EntityStatus.RESERVED &&
        (row.payload.kind === 'dispatch-local' || row.payload.kind === 'release-buffered')
    ).length;
}
