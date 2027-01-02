import type { Page } from '@playwright/test';

import { MarkedPageFrames } from '../../../tests/playwright/marked-page-frames.ts';
import type { FrameCarrier, FrameDirection } from '../../../tests/playwright/page-frame.ts';

const framesByPage = new WeakMap<Page, MarkedPageFrames>();

/** Must run before the page loads the app. It covers this page only, and no window that the page opens. */
export async function observeTraffic(page: Page): Promise<void> {
    // Every frame holds the empty mark, so every frame is kept.
    framesByPage.set(page, await MarkedPageFrames.observe(page, { marks: [''], withheldMarks: [] }));
    await page.addInitScript(keepServerSocket);
}

interface TrafficSelection {
    /** Without one: the server and the other devices. */
    readonly carrier?: FrameCarrier;
    readonly direction: FrameDirection;
    /** Only messages whose JSON text contains this text. */
    readonly text: string;
}

/** The messages that crossed the page's connections since it loaded, each as JSON text, whatever form it had. */
export async function readTraffic(
    page: Page,
    { carrier, direction, text }: TrafficSelection
): Promise<readonly string[]> {
    const frames = await framesByPage.get(page)!.read();
    return frames
        .filter((frame) => frame.direction === direction && (!carrier || frame.carrier === carrier))
        .map((frame) => frame.text)
        .filter((message) => message.includes(text));
}

/** Sends a frame past all code of the app and the platform, as a changed browser could. */
export function sendRawFrame(page: Page, frame: string): Promise<void> {
    return page.evaluate((text) => (window as ServerSocketWindow).stageSocket!.send(text), frame);
}

type ServerSocketWindow = Window & { stageSocket?: WebSocket; };

/** Runs in the page: the socket that it sent on last is its connection to the server. */
function keepServerSocket(): void {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (frame) {
        (window as ServerSocketWindow).stageSocket = this;
        send.call(this, frame);
    };
}
