import type { Locator, Page } from '@playwright/test';

import { bundlePageFrameScript } from './bundle-page-frame-script.ts';
import { observeRtcChannels } from './observe-rtc-channels.ts';
import {
    toFrameText,
    type FrameCarrier,
    type FrameDirection,
    type FramePayload
} from './page-frame.ts';

/** A text frame that holds one of the observed marks, as the page sent it or was handed it. */
export interface MarkedPageFrame {
    readonly carrier: FrameCarrier;
    readonly direction: FrameDirection;
    readonly atEpochMs: number;
    readonly text: string;
}

export interface MarkedPageFramesInput {
    /** A frame that holds one of these is kept. */
    readonly marks: readonly string[];
    /** The page is handed no frame that holds one of these, from its load until it is told otherwise. */
    readonly withheldMarks: readonly string[];
}

export interface WithheldHandOver {
    /** Where the page shows the count that the steps wait for. */
    readonly shownCount: Locator;
    /** Each hands over the frame that arrived as number `arrival`, from 1, and lasts until the page counts `untilCount`. */
    readonly steps: readonly { readonly arrival: number; readonly untilCount: number; }[];
    readonly stepTimeoutMs: number;
}

/** What the page itself keeps of its marked frames. */
interface PageFrameLog {
    readonly kept: MarkedPageFrame[];
    /** A received frame that holds one of these does not reach the page. */
    withheldMarks: readonly string[];
    /** A frame the page sends on a WebSocket and that holds one of these does not leave the page. */
    withheldSentMarks: readonly string[];
    /** The received frames the page was denied, and how to hand each over. */
    withheld: { readonly frame: MarkedPageFrame; readonly handOver: () => void; }[];
    /** A withheld frame is being handed over now, which no mark withholds again. */
    handsOver: boolean;
}

type PageFrameLogWindow = Window & typeof globalThis & { __markedPageFrames: PageFrameLog; };

// The two functions below run in the page: the init script carries their source beside `observeRtcChannels` and
// `toFrameText`.

/** As `observeRtcChannels`, for every WebSocket the page opens. A sent frame can be withheld here too. */
function observeWebSockets(
    record: (socket: WebSocket, direction: FrameDirection, payload: FramePayload) => 'withhold' | void
): void {
    const NativeWebSocket = window.WebSocket;
    window.WebSocket = class extends NativeWebSocket {
        constructor(...args: ConstructorParameters<typeof WebSocket>) {
            super(...args);
            this.addEventListener('message', (event) => {
                if (record(this, 'received', event.data) === 'withhold') {
                    event.stopImmediatePropagation();
                }
            });
        }

        override send(payload: Parameters<WebSocket['send']>[0]): void {
            if (record(this, 'sent', payload) !== 'withhold') {
                super.send(payload);
            }
        }
    };
}

function installPageFrameLog({ marks, withheldMarks }: MarkedPageFramesInput): void {
    const log: PageFrameLog = {
        kept: [],
        withheldMarks,
        withheldSentMarks: [],
        withheld: [],
        handsOver: false
    };
    Object.assign(window, { __markedPageFrames: log });
    const recordOver = (carrier: FrameCarrier) =>
    (
        transport: EventTarget,
        direction: FrameDirection,
        payload: FramePayload
    ): 'withhold' | void => {
        const text = toFrameText(payload);
        if (text === undefined) {
            return;
        }
        const frame: MarkedPageFrame = { carrier, direction, atEpochMs: Date.now(), text };
        if (
            direction === 'received' && !log.handsOver && log.withheldMarks.some((mark) => text.includes(mark))
        ) {
            log.withheld.push({
                frame,
                handOver: () => {
                    log.handsOver = true;
                    transport.dispatchEvent(new MessageEvent('message', { data: payload }));
                    log.handsOver = false;
                }
            });
            return 'withhold';
        }
        if (marks.some((mark) => text.includes(mark))) {
            log.kept.push(frame);
        }
        if (carrier === 'ws' && direction === 'sent' && log.withheldSentMarks.some((mark) => text.includes(mark))) {
            return 'withhold';
        }
    };
    observeRtcChannels(recordOver('rtc'));
    observeWebSockets(recordOver('ws'));
}

/** The frames of one page's data channels and WebSockets that hold a mark. It can also withhold frames. */
export class MarkedPageFrames {
    private readonly page: Page;

    private constructor(page: Page) {
        this.page = page;
    }

    /** Must run before the page loads the app, whose transports it observes from their creation. */
    public static async observe(page: Page, input: MarkedPageFramesInput): Promise<MarkedPageFrames> {
        await page.addInitScript({
            content: [
                await bundlePageFrameScript(),
                observeRtcChannels.toString(),
                observeWebSockets.toString(),
                `(${installPageFrameLog.toString()})(${JSON.stringify(input)});`
            ].join(';\n')
        });
        return new MarkedPageFrames(page);
    }

    /** Every marked frame the page sent or was handed since it loaded, in order. A withheld sent frame is one of them. */
    public async read(): Promise<readonly MarkedPageFrame[]> {
        return await this.page.evaluate(() => (window as PageFrameLogWindow).__markedPageFrames.kept);
    }

    /** The page is handed no frame that holds one of `marks`, until it is told to withhold none. Earlier ones are given up. */
    public async withholdEvery(marks: readonly string[]): Promise<void> {
        await this.page.evaluate((marks) => {
            const log = (window as PageFrameLogWindow).__markedPageFrames;
            log.withheldMarks = marks;
            log.withheld = [];
        }, marks);
    }

    /**
     * No frame that holds one of `marks` leaves the page on a WebSocket, though the page sees it sent. It lasts for as
     * long as the page is loaded: once reloaded, the page sends every frame.
     */
    public async withholdEverySentOnWebSockets(marks: readonly string[]): Promise<void> {
        await this.page.evaluate((marks) => {
            (window as PageFrameLogWindow).__markedPageFrames.withheldSentMarks = marks;
        }, marks);
    }

    /**
     * Hands the page the frames `withholdEvery` keeps from it, step by step, as arrivals of that instant, and answers when
     * the last step ended. It all runs in the page, so a frame's life is not spent between the page and the test. When it
     * ends, or a step takes longer than `stepTimeoutMs`, the page is handed new frames again.
     */
    public async handOverWithheld(input: WithheldHandOver): Promise<{ readonly endedAtEpochMs: number; }> {
        const { shownCount, steps, stepTimeoutMs } = input;
        return await shownCount.evaluate(async (cell, { steps, stepTimeoutMs }) => {
            const log = (window as PageFrameLogWindow).__markedPageFrames;
            const reach = async (what: string, isReached: () => boolean): Promise<void> => {
                const endsAtMs = performance.now() + stepTimeoutMs;
                while (!isReached()) {
                    if (performance.now() > endsAtMs) {
                        throw new Error(`Not within ${stepTimeoutMs} ms: ${what}`);
                    }
                    await new Promise((resolve) => setTimeout(resolve, 10));
                }
            };
            try {
                for (const { arrival, untilCount } of steps) {
                    await reach(`marked frame ${arrival} arrives`, () => log.withheld.length >= arrival);
                    log.withheld[arrival - 1].handOver();
                    await reach(`the page counts ${untilCount}`, () => Number(cell.textContent) >= untilCount);
                }
                return { endedAtEpochMs: Date.now() };
            }
            finally {
                log.withheldMarks = [];
            }
        }, { steps, stepTimeoutMs });
    }

    /** The frames withheld since `withholdEvery` was last called, in the order they arrived. */
    public async readWithheld(): Promise<readonly MarkedPageFrame[]> {
        return await this.page.evaluate(() =>
            (window as PageFrameLogWindow).__markedPageFrames.withheld.map(({ frame }) => frame)
        );
    }
}
