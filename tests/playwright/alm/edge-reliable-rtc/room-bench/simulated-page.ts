import { build } from 'esbuild';
import { join, resolve } from 'node:path';
import { compileFunction } from 'node:vm';

import { EDGE_TRIAL_GLOBAL, type EdgeTrialPage } from '../edge-trial-contract.ts';
import { SimulatedEventTarget } from './simulated-event-target.ts';
import type { SimulatedNetwork } from './simulated-network.ts';
import {
    SimulatedDataChannel,
    SimulatedPeerConnection,
    type SimulatedPeerNetwork
} from './simulated-peer-connection.ts';
import { SimulatedRealm } from './simulated-realm.ts';
import { createRealmGlobal, type SimulatedServer } from './simulated-server.ts';
import { createSimulatedPageSockets } from './simulated-web-socket.ts';
import type { VirtualClock } from './virtual-clock.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');
const REQUEST_HEADER_BYTES = 400;
/** Measured in Chromium: a closing tab hears `pagehide`, in which the page ends its links itself, and is gone 10 to 20 ms later. */
const PAGE_HIDE_MS = 10;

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

type PageProgram = (...globals: unknown[]) => void;
type DatabaseProgram = (
    globalThis: object,
    setImmediate: unknown
) => { IDBFactory: new() => IDBFactory; IDBKeyRange: unknown; };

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
    readonly server: SimulatedServer;
    readonly programs: SimulatedPagePrograms;
}

/** One player's tab: the trial's own page, as the browser runs would load it, on a simulated browser. */
export interface SimulatedPage {
    readonly page: EdgeTrialPage;
    readonly consoleErrors: readonly string[];
    /** Closes the tab: the page is told and then stops, and the server hears its socket close after `serverHearsAfterMs`. */
    close(serverHearsAfterMs: number): void;
}

export async function compileSimulatedPagePrograms(): Promise<SimulatedPagePrograms> {
    const [page, database] = await Promise.all([
        bundle({ entryPoints: ['tests/playwright/alm/edge-reliable-rtc/page/edge-trial-page.ts'] }),
        bundle({
            stdin: {
                contents: `export { IDBFactory, IDBKeyRange } from 'fake-indexeddb';`,
                resolveDir: REPOSITORY_ROOT
            },
            globalName: 'database'
        })
    ]);
    return {
        page: compileFunction(page, [...PAGE_GLOBAL_NAMES], { filename: 'simulated-page.js' }) as PageProgram,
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
    const DataChannel = class extends SimulatedDataChannel {};
    const consoleErrors: string[] = [];
    const document = Object.assign(new SimulatedEventTarget(), {
        visibilityState: 'visible',
        baseURI: 'http://page.simulated/'
    });
    const globals: Record<string, unknown> = {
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
    const global = createRealmGlobal(globals) as Record<string, unknown>;
    global.window = window;
    global.globalThis = global;
    input.programs.page(...PAGE_GLOBAL_NAMES.map((name) => global[name]));
    return {
        page: global[EDGE_TRIAL_GLOBAL] as EdgeTrialPage,
        consoleErrors,
        close: (serverHearsAfterMs) => {
            sockets.delayClosing(serverHearsAfterMs);
            document.visibilityState = 'hidden';
            window.tell(Object.assign(new Event('pagehide'), { persisted: false }));
            document.tell(new Event('visibilitychange'));
            input.clock.schedule(PAGE_HIDE_MS, () => {
                realm.close();
                sockets.closeAll();
                connections.forEach((connection) => connection.abandon());
            });
        }
    };
}

async function bundle(entry: Parameters<typeof build>[0]): Promise<string> {
    const { outputFiles } = await build({
        ...entry,
        absWorkingDir: REPOSITORY_ROOT,
        tsconfig: join(REPOSITORY_ROOT, 'tsconfig.json'),
        bundle: true,
        format: 'iife',
        platform: 'browser',
        target: 'es2022',
        write: false,
        logLevel: 'error',
        // The trial's page puts counting classes in place of these, and all its code must then find those.
        define: { WebSocket: 'globalThis.WebSocket', RTCPeerConnection: 'globalThis.RTCPeerConnection' }
    });
    return outputFiles![0]!.text;
}

function createDatabaseGlobals(realm: SimulatedRealm, { database }: SimulatedPagePrograms): Record<string, unknown> {
    const { setImmediate } = realm.globals;
    const { IDBFactory, IDBKeyRange } = database(createRealmGlobal({ setImmediate }), setImmediate);
    return { indexedDB: new IDBFactory(), IDBKeyRange };
}

function createSimulatedFetch(realm: SimulatedRealm, { network, server }: SimulatedPageInput): typeof fetch {
    return async (resource, init) => {
        const request = new Request(resource, init);
        const body = init?.body === undefined || init.body === null ? 0 : String(init.body).length;
        const toServer = network.openStream(`${realm.name}>server`);
        const toPage = network.openStream(`server>${realm.name}`);
        const { signal } = request;
        try {
            return await new Promise<Response>((resolve, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
                toServer.write(REQUEST_HEADER_BYTES + body, () => {
                    void server.fetch(request).then(async (response) => {
                        const text = await response.text();
                        toPage.write(
                            REQUEST_HEADER_BYTES + text.length,
                            () => realm.getIsClosed() || resolve(new Response(text === '' ? null : text, response))
                        );
                    }).catch(reject);
                });
            });
        }
        finally {
            network.closeStream(toServer);
            network.closeStream(toPage);
        }
    };
}

/** Web Locks for the one tab that asks for them. */
function createSimulatedLocks(): object {
    const tails = new Map<string, Promise<unknown>>();
    return {
        request: async (name: string, ...rest: unknown[]) => {
            const work = rest.at(-1) as (lock: object | null) => Promise<unknown>;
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
        error: (...values: unknown[]) => errors.push(values.map(String).join(' ').slice(0, 300))
    });
}
