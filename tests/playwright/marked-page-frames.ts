import type { Page } from '@playwright/test';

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

/** What the page itself keeps of its marked frames. */
interface PageFrameLog {
    readonly kept: MarkedPageFrame[];
    /** A received frame that holds one of these does not reach the page. */
    withheldMarks: readonly string[];
    /** A frame the page sends on a WebSocket and that holds one of these does not leave the page. */
    withheldSentMarks: readonly string[];
    withholdsOne: boolean;
    /** The one frame the page was denied, and how to hand it over; undefined while there is none. */
    withheld: { readonly frame: MarkedPageFrame; readonly handOver: () => void; } | undefined;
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
        withholdsOne: false,
        withheld: undefined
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
        if (direction === 'received' && log.withheldMarks.some((mark) => text.includes(mark))) {
            if (log.withholdsOne) {
                log.withheldMarks = [];
                log.withheld = {
                    frame,
                    handOver: () => transport.dispatchEvent(new MessageEvent('message', { data: payload }))
                };
            }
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
                toFrameText.toString(),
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

    /** The page is not handed the next frame that holds `mark`. One withheld before is given up. */
    public async withholdNext(mark: string): Promise<void> {
        await this.withhold([mark], true);
    }

    /** The page is handed no frame that holds one of `marks`, until it is told to withhold none. */
    public async withholdEvery(marks: readonly string[]): Promise<void> {
        await this.withhold(marks, false);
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

    public async isFrameWithheld(): Promise<boolean> {
        return await this.page.evaluate(() => (window as PageFrameLogWindow).__markedPageFrames.withheld !== undefined);
    }

    /** Hands the page the frame `withholdNext` kept from it, as an arrival of this instant. */
    public async handOverWithheld(): Promise<MarkedPageFrame> {
        const frame = await this.page.evaluate(() => {
            const log = (window as PageFrameLogWindow).__markedPageFrames;
            const withheld = log.withheld;
            if (withheld === undefined) {
                return undefined;
            }
            log.withheld = undefined;
            withheld.handOver();
            return { ...withheld.frame, atEpochMs: Date.now() };
        });
        if (frame === undefined) {
            throw new Error('No frame was withheld from the page.');
        }
        return frame;
    }

    private async withhold(marks: readonly string[], one: boolean): Promise<void> {
        await this.page.evaluate(({ marks, one }) => {
            const log = (window as PageFrameLogWindow).__markedPageFrames;
            log.withheldMarks = marks;
            log.withholdsOne = one;
            log.withheld = undefined;
        }, { marks, one });
    }
}
