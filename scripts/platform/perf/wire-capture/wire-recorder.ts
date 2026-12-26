import type { Page, Request } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface WireCaptureFrame {
    readonly atMs: number;
    readonly direction: 'received' | 'sent';
    readonly text: string;
}

export interface WireCaptureExchange {
    readonly atMs: number;
    readonly method: string;
    readonly path: string;
    readonly receivedBytes: number;
    readonly sentBytes: number;
}

export interface WireCaptureMember {
    readonly role: string;
    readonly frames: readonly WireCaptureFrame[];
    readonly exchanges: readonly WireCaptureExchange[];
}

export interface WireCapture {
    readonly scenario: string;
    readonly repeat: number;
    readonly memberCount: number;
    readonly windowMs: number;
    readonly members: readonly WireCaptureMember[];
}

/** Records what one page's sockets and requests carry, before any compression the browser undoes. */
export class WireRecorder {
    readonly role: string;
    /** Each socket the page opened, newest last. */
    readonly socketUrls: string[] = [];
    private frames: WireCaptureFrame[] = [];
    private pendingExchanges: Promise<WireCaptureExchange | undefined>[] = [];

    constructor(page: Page, role: string) {
        this.role = role;
        page.on('websocket', (socket) => {
            this.socketUrls.push(socket.url());
            socket.on('framereceived', ({ payload }) => this.recordFrame('received', payload));
            socket.on('framesent', ({ payload }) => this.recordFrame('sent', payload));
        });
        page.on('requestfinished', (request) => this.pendingExchanges.push(readExchange(request, Date.now())));
    }

    async record(fromMs: number, toMs: number): Promise<WireCaptureMember> {
        const isInWindow = ({ atMs }: { readonly atMs: number; }) => atMs >= fromMs && atMs < toMs;
        const exchanges = (await Promise.all(this.pendingExchanges)).filter((exchange) => exchange !== undefined);
        return {
            role: this.role,
            frames: this.frames.filter(isInWindow),
            exchanges: exchanges.filter(isInWindow)
        };
    }

    private recordFrame(direction: WireCaptureFrame['direction'], payload: string | Buffer): void {
        this.frames.push({ atMs: Date.now(), direction, text: String(payload) });
    }
}

export async function writeWireCapture(
    input: Readonly<{ scenario: string; repeat: number; windowMs: number; recorders: readonly WireRecorder[]; }>
): Promise<void> {
    const fromMs = Date.now();
    await new Promise((resolve) => setTimeout(resolve, input.windowMs));
    const members = await Promise.all(
        input.recorders.map((recorder) => recorder.record(fromMs, fromMs + input.windowMs))
    );
    const { scenario, repeat, windowMs } = input;
    if (members.some(({ frames }) => frames.some(({ text }) => isMembershipChange(text)))) {
        throw new Error(`${scenario} ${repeat} is no steady room: a session left or came back while it was recorded.`);
    }
    const capture: WireCapture = { scenario, repeat, memberCount: members.length, windowMs, members };
    const folder = path.resolve(import.meta.dirname, '../../../../tmp/perf/wire/captures');
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, `${scenario}-${repeat}.json`), JSON.stringify(capture));
}

/** Undefined for a request whose page closed before its sizes were read. */
async function readExchange(request: Request, atMs: number): Promise<WireCaptureExchange | undefined> {
    try {
        const sizes = await request.sizes();
        return {
            atMs,
            method: request.method(),
            path: new URL(request.url()).pathname,
            receivedBytes: sizes.responseBodySize + sizes.responseHeadersSize,
            sentBytes: sizes.requestBodySize + sizes.requestHeadersSize
        };
    }
    catch {
        return undefined;
    }
}

/** An overloaded machine lets leases lapse, and the room then pays for the reconnect; run fewer workers. */
function isMembershipChange(text: string): boolean {
    return text.includes('session-connected') || text.includes('session-disconnected');
}
