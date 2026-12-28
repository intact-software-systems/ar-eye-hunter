import { compileFunction } from 'node:vm';

import { EDGE_TRIAL_GLOBAL, type EdgeTrialPage } from '../edge-trial-contract.ts';
import { bundleBrowserScript, EDGE_TRIAL_PAGE_ENTRY } from '../run/bundle-edge-trial-page.ts';
import { SimulatedEventTarget } from './simulated-event-target.ts';
import type { SimulatedNetwork, SimulatedTcpConnection } from './simulated-network.ts';
import {
    SimulatedDataChannel,
    SimulatedPeerConnection,
    type SimulatedPeerNetwork
} from './simulated-peer-connection.ts';
import { SimulatedRealm, type SimulatedGlobal, type SimulatedGlobals } from './simulated-realm.ts';
import { createRealmGlobal, type SimulatedApi } from './simulated-server.ts';
import { createSimulatedPageSockets } from './simulated-web-socket.ts';
import type { VirtualClock } from './virtual-clock.ts';

/** Under which a profile names the page's code. */
export const SIMULATED_PAGE_FILENAME = 'simulated-page.js';
const REQUEST_HEADER_BYTES = 400;
/**
 * What a joining page does itself before each of these requests, from the server's last answer on: the mean of 119 joins
 * in the browser runs, by the server's log. It is a time of one machine, with 7 pages and about 45 % of it in use.
 */
const PAGE_WORK_MS: readonly (readonly [RegExp, number])[] = [
    [/\/auth\/login\//, 10],
    [/\/auth\/ws-ticket\//, 48],
    [/\/webrtc\/ice$/, 98],
    [/\/clients$/, 29],
    [/\/clients\/[^/]+$/, 27],
    [/\/join\/requests\//, 12],
    [/\/sessions\/[^/]+\/requests\//, 180]
];

/** The globals a page of its own; every other name the page uses is the machine's. */
const PAGE_GLOBAL_NAMES = [
    'globalThis',
    'window',
    'document',
    'navigator',
    'location',
    'localStorage',
    'sessionStorage',
    'indexedDB',
    'IDBKeyRange',
    'BroadcastChannel',
    'RTCPeerConnection',
    'RTCDataChannel',
    'WebSocket',
    'fetch',
    'console',
    'setTimeout',
    'setInterval',
    'setImmediate',
    'clearTimeout',
    'clearInterval',
    'Date',
    'Temporal',
    'Math',
    'AbortSignal',
    'MessageChannel',
    'SubtleCrypto',
    'crypto',
    'performance'
] as const;

type PageProgram = (...globals: SimulatedGlobal[]) => void;
type DatabaseProgram = (
    globalThis: object,
    setImmediate: SimulatedGlobal
) => { IDBFactory: new() => IDBFactory; IDBKeyRange: object; };

/** Compiled once and run once for each page, so each page has its own module state and all share the compiled code. */
export interface SimulatedPagePrograms {
    readonly page: PageProgram;
    readonly database: DatabaseProgram;
}

export interface SimulatedPageInput {
    readonly name: string;
    readonly seed: number;
    readonly clock: VirtualClock;
    readonly network: SimulatedNetwork;
    readonly peers: SimulatedPeerNetwork;
    readonly server: SimulatedApi;
    readonly programs: SimulatedPagePrograms;
}

export type SimulatedFrameListener = (way: 'in' | 'out', text: string) => void;

/** One player's tab: the trial's own page, as the browser runs would load it, on a simulated browser. */
export interface SimulatedPage {
    readonly page: EdgeTrialPage;
    readonly realm: SimulatedRealm;
    /** Tells each frame on the page's data channels from now on, outside the page's own work. */
    watchFrames(tell: SimulatedFrameListener): void;
    readonly consoleErrors: readonly string[];
    /**
     * Ends the tab after `afterMs`, until which the page runs on. Measured in Chromium: a page whose browser context is
     * closed, as the trial does with a leaver, hears no `pagehide`. The server hears its socket close at once, and the other
     * pages find only silence.
     */
    close(afterMs: number): void;
}

export async function bundleSimulatedPage(): Promise<string> {
    return await bundleBrowserScript({
        ...EDGE_TRIAL_PAGE_ENTRY,
        format: 'iife',
        // The page puts counting classes in place of these, and all its code must then find those.
        define: { WebSocket: 'globalThis.WebSocket', RTCPeerConnection: 'globalThis.RTCPeerConnection' }
    });
}

export async function compileSimulatedPagePrograms(): Promise<SimulatedPagePrograms> {
    const [page, database] = await Promise.all([
        bundleSimulatedPage(),
        bundleBrowserScript({
            stdin: {
                contents: `export { IDBFactory, IDBKeyRange } from 'fake-indexeddb';`,
                resolveDir: import.meta.dirname
            },
            format: 'iife',
            globalName: 'database'
        })
    ]);
    return {
        page: compileFunction(page, [...PAGE_GLOBAL_NAMES], { filename: SIMULATED_PAGE_FILENAME }) as PageProgram,
        database: compileFunction(`${database}\nreturn database;`, ['globalThis', 'setImmediate'], {
            filename: 'simulated-database.js'
        }) as DatabaseProgram
    };
}

export function openSimulatedPage(input: SimulatedPageInput): SimulatedPage {
    const realm = new SimulatedRealm(input.name, input.clock, input.seed);
    const sockets = createSimulatedPageSockets({ realm, network: input.network, server: input.server });
    const connections = new Set<SimulatedPeerConnection>();
    // Of its own for each page: the trial's page counts frames by patching the prototype.
    let tellFrame: SimulatedFrameListener | undefined;
    const DataChannel = class extends SimulatedDataChannel {
        override send(text: string): void {
            super.send(text);
            tellFrame?.('out', text);
        }

        override accept(text: string): void {
            tellFrame?.('in', text);
            super.accept(text);
        }
    };
    const consoleErrors: string[] = [];
    const document = Object.assign(new SimulatedEventTarget(), {
        visibilityState: 'visible',
        baseURI: 'http://page.simulated/'
    });
    const globals: SimulatedGlobals = {
        ...realm.globals,
        ...createDatabaseGlobals(realm, input.programs),
        document,
        navigator: { onLine: true, userAgent: 'simulated', locks: createSimulatedLocks(), hardwareConcurrency: 4 },
        location: new URL('http://page.simulated/'),
        localStorage: createSimulatedStorage(),
        sessionStorage: createSimulatedStorage(),
        // One tab of its own browser profile, as each page of the trial is: nobody else listens.
        BroadcastChannel: class extends SimulatedEventTarget {
            postMessage(): void {}
            close(): void {}
        },
        RTCDataChannel: DataChannel,
        RTCPeerConnection: class extends SimulatedPeerConnection {
            constructor() {
                super(realm, input.peers, DataChannel);
                connections.add(this);
            }
        },
        WebSocket: sockets.WebSocket,
        fetch: createSimulatedFetch(realm, input),
        console: createPageConsole(consoleErrors)
    };
    const window = new SimulatedEventTarget();
    const global = createRealmGlobal(globals) as SimulatedGlobals;
    global.window = window;
    global.globalThis = global;
    input.programs.page(...PAGE_GLOBAL_NAMES.map((name) => global[name]));
    return {
        page: global[EDGE_TRIAL_GLOBAL] as EdgeTrialPage,
        realm,
        watchFrames: (tell) => {
            tellFrame = tell;
        },
        consoleErrors,
        close: (afterMs) => {
            input.clock.schedule(afterMs, () => {
                realm.close();
                sockets.closeAll();
                connections.forEach((connection) => connection.abandon());
            });
        }
    };
}

function createDatabaseGlobals(realm: SimulatedRealm, { database }: SimulatedPagePrograms): SimulatedGlobals {
    const { setImmediate } = realm.globals;
    const { IDBFactory, IDBKeyRange } = database(createRealmGlobal({ setImmediate }), setImmediate);
    return { indexedDB: new IDBFactory(), IDBKeyRange };
}

/** Measured in Chromium: a request takes a connection that has none under way, and opens one when there is none. */
function createSimulatedFetch(realm: SimulatedRealm, { network, server }: SimulatedPageInput): typeof fetch {
    const idle: SimulatedTcpConnection[] = [];
    return async (resource, init) => {
        const request = new Request(resource, init);
        await passPageWork(realm, new URL(request.url).pathname);
        const body = init?.body === undefined || init.body === null ? 0 : String(init.body).length;
        const connection = idle.pop() ?? network.openTcpConnection();
        const { signal } = request;
        try {
            const answer = await new Promise<Response>((resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                connection.toServer.write(REQUEST_HEADER_BYTES + body, () => {
                    void server.fetch(request).then(async (response) => {
                        const text = await response.text();
                        connection.toPage.write(
                            REQUEST_HEADER_BYTES + text.length,
                            () => realm.getIsClosed() || resolve(new Response(text === '' ? null : text, response))
                        );
                    }).catch(reject);
                });
            });
            idle.push(connection);
            return answer;
        }
        catch (error) {
            connection.close();
            throw error;
        }
    };
}

async function passPageWork(realm: SimulatedRealm, path: string): Promise<void> {
    const workMs = PAGE_WORK_MS.find(([requested]) => requested.test(path))?.[1];
    if (workMs !== undefined) {
        await new Promise<void>((resolve) => realm.schedule(workMs, resolve));
    }
}

/** Web Locks for the one tab that asks for them. */
function createSimulatedLocks(): object {
    const tails = new Map<string, Promise<SimulatedGlobal>>();
    return {
        request: async (name: string, ...rest: SimulatedGlobal[]) => {
            const work = rest.at(-1) as (lock: object | null) => Promise<SimulatedGlobal>;
            const options = (rest.length > 1 ? rest[0] : {}) as { readonly ifAvailable?: boolean; };
            if (options.ifAvailable === true && tails.has(name)) {
                return await work(null);
            }
            const held = (tails.get(name) ?? Promise.resolve()).then(async () =>
                await work({ name, mode: 'exclusive' })
            );
            const tail = held.catch(() => undefined);
            tails.set(name, tail);
            void tail.then(() => tails.get(name) === tail && tails.delete(name));
            return await held;
        }
    };
}

function createSimulatedStorage(): object {
    const values = new Map<string, string>();
    return {
        get length() {
            return values.size;
        },
        key: (index: number) => [...values.keys()][index] ?? null,
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, String(value)),
        removeItem: (key: string) => void values.delete(key),
        clear: () => values.clear()
    };
}

function createPageConsole(errors: string[]): Console {
    const silent = () => undefined;
    return Object.assign(Object.create(console) as Console, {
        log: silent,
        info: silent,
        debug: silent,
        warn: silent,
        error: (...values: SimulatedGlobal[]) => errors.push(values.map(String).join(' ').slice(0, 300))
    });
}
