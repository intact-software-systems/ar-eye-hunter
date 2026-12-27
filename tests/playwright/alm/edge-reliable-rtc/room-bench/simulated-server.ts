import { build, type Plugin } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import apiV1Defaults from '../../../../../apps/api-v1/resources/configuration/defaults-config.json' with {
    type: 'json'
};
import { createEdgeTrialApiEnvironment } from '../run/create-edge-trial-api-environment.ts';
import type { SimulatedGlobals, SimulatedRealm } from './simulated-realm.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');
/** Where the bundled server finds the clock, timers and randomness of its realm. */
const SERVER_GLOBALS = 'edgeRoomBenchServer';
const ADDRESS_RATE_LIMIT = 100_000;
export const SIMULATED_API_ORIGIN = 'http://api.simulated';

/** Bun's `ServerWebSocket`, as far as the server and Hono use it. */
interface BunServerSocket {
    readonly data: object | undefined;
    readonly readyState: number;
    send(text: string): number;
    close(code?: number, reason?: string): void;
    getBufferedAmount(): number;
}

interface BunServeOptions {
    readonly fetch: (request: Request, server: object) => Response | Promise<Response>;
    readonly websocket: {
        open(socket: BunServerSocket): void;
        message(socket: BunServerSocket, message: string): void;
        close(socket: BunServerSocket, code: number, reason: string): void;
    };
}

/** The way from the server back to one page's socket. */
export interface SimulatedSocketSink {
    readonly send: (text: string) => void;
    readonly close: (code: number, reason: string) => void;
    readonly getHeldBytes: () => number;
}

/** The server's end of one socket, as the network reaches it. */
export interface SimulatedServerSocket {
    receive(text: string): void;
    receiveClose(code: number, reason: string): void;
}

/** What a page reaches of the server. */
export interface SimulatedApi {
    fetch(request: Request): Promise<Response>;
    /** Answers false when the server refused the socket. */
    upgrade(url: string, sink: SimulatedSocketSink, onOpen: (socket: SimulatedServerSocket) => void): Promise<boolean>;
}

export interface SimulatedServerInput {
    readonly realm: SimulatedRealm;
    readonly degreeLimit: number;
    readonly meshMinSize: number;
    readonly serverStatementMs: number;
    readonly bundleDirectory: string;
    readonly log: Console;
}

/**
 * The real API server, all of it, in this process. Only Bun's own HTTP and WebSocket listener is replaced: requests
 * and sockets reach the server's handlers directly, at the time that the simulated network brings them.
 */
export class SimulatedServer implements SimulatedApi {
    private readonly options: BunServeOptions;

    private constructor(options: BunServeOptions) {
        this.options = options;
    }

    static async start(input: SimulatedServerInput): Promise<SimulatedServer> {
        const { realm } = input;
        let options: BunServeOptions | undefined;
        let hasStarted = false;
        const globals = {
            ...realm.globals,
            databaseConnections: apiV1Defaults.database.applicationPool.maxConnections,
            // The clock stands until the server has started, so its schema takes no time.
            passStatementTime: async (statements: number) => {
                if (hasStarted) {
                    await new Promise<void>((resolve) => realm.schedule(statements * input.serverStatementMs, resolve));
                }
            },
            Response: createBunResponse(),
            console: input.log,
            navigator: { hardwareConcurrency: 4 },
            process: {
                ...process,
                env: createEdgeTrialApiEnvironment({
                    advertisedBaseUrl: SIMULATED_API_ORIGIN,
                    pageOrigin: SIMULATED_API_ORIGIN,
                    listenPort: 80,
                    meshMinSize: input.meshMinSize,
                    degreeLimit: input.degreeLimit,
                    addressRateLimit: ADDRESS_RATE_LIMIT
                }),
                on: () => undefined,
                once: () => undefined,
                off: () => undefined,
                cwd: () => REPOSITORY_ROOT
            },
            Bun: {
                serve: (served: BunServeOptions) => {
                    options = served;
                    return { port: 80, hostname: 'api.simulated', stop: async () => undefined, pendingRequests: 0 };
                }
            }
        };
        Reflect.set(globalThis, SERVER_GLOBALS, { ...globals, globalThis: createRealmGlobal(globals) });
        await import(pathToFileURL(await bundleServer(input.bundleDirectory, Object.keys(globals))).href);
        if (options === undefined) {
            throw new Error('The server started without serving');
        }
        hasStarted = true;
        return new SimulatedServer(options);
    }

    async fetch(request: Request): Promise<Response> {
        return await this.options.fetch(request, { requestIP: () => ({ address: '127.0.0.1' }), upgrade: () => false });
    }

    async upgrade(
        url: string,
        sink: SimulatedSocketSink,
        onOpen: (socket: SimulatedServerSocket) => void
    ): Promise<boolean> {
        const request = new Request(url.replace(/^ws/, 'http'), { headers: { upgrade: 'websocket' } });
        let data: object | undefined;
        let isUpgraded = false;
        await this.options.fetch(request, {
            requestIP: () => ({ address: '127.0.0.1' }),
            upgrade: (_request: Request, upgrade: { readonly data: object | undefined; }) => {
                isUpgraded = true;
                data = upgrade.data;
                return true;
            }
        });
        if (isUpgraded) {
            this.openSocket(data, sink, onOpen);
        }
        return isUpgraded;
    }

    private openSocket(
        data: object | undefined,
        sink: SimulatedSocketSink,
        onOpen: (socket: SimulatedServerSocket) => void
    ): void {
        const { websocket } = this.options;
        let readyState = 1;
        const end = (code: number, reason: string) => {
            if (readyState !== 3) {
                readyState = 3;
                websocket.close(socket, code, reason);
            }
        };
        const socket: BunServerSocket = {
            data,
            get readyState() {
                return readyState;
            },
            send: (text) => {
                if (readyState !== 1) {
                    return 0;
                }
                sink.send(text);
                return Buffer.byteLength(text);
            },
            close: (code = 1000, reason = '') => {
                if (readyState === 1) {
                    sink.close(code, reason);
                    end(code, reason);
                }
            },
            getBufferedAmount: () => sink.getHeldBytes()
        };
        onOpen({
            receive: (text) => {
                if (readyState === 1) {
                    websocket.message(socket, text);
                }
            },
            receiveClose: end
        });
        websocket.open(socket);
    }
}

/** Bun answers an upgraded socket with status 101, which Node's `Response` refuses; nobody reads that answer here. */
function createBunResponse(): typeof Response {
    return new Proxy(Response, {
        construct: (target, [body, init]: [BodyInit | null, ResponseInit | undefined]) =>
            new target(body, init?.status === 101 ? { ...init, status: 200 } : init)
    });
}

/** Code that names a global through `globalThis` finds the realm's own; every other global is the machine's. */
export function createRealmGlobal(globals: Readonly<SimulatedGlobals>): object {
    return Object.create(globalThis, Object.getOwnPropertyDescriptors({ ...globals }));
}

/**
 * The server reads its configuration and its schema from beside the source file that asks for them, and PGlite, the
 * database of the trial's server, its WebAssembly. PGlite is bundled too, so that SQL's `now()` reads the realm's clock.
 */
const KEEP_SOURCE_LOCATIONS: Plugin = {
    name: 'keep-source-locations',
    setup: ({ onLoad }) =>
        onLoad({ filter: /\/(apps|packages|@electric-sql)\/.*\.[jt]s$/ }, async ({ path }) => {
            const source = await readFile(path, 'utf8');
            const contents = source.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(path).href));
            return { contents, loader: 'ts' };
        })
};

/** The server's database, with one that takes the time of each statement on the room's clock. */
const TIMED_DATABASE: Plugin = {
    name: 'timed-database',
    setup: ({ onResolve }) =>
        onResolve({ filter: /^@electric-sql\/pglite$/ }, ({ importer }) => {
            const path = join(import.meta.dirname, 'timed-pglite.ts');
            return importer === path ? undefined : { path };
        })
};

async function bundleServer(directory: string, globalNames: readonly string[]): Promise<string> {
    const names = [...globalNames, 'globalThis'].join(', ');
    const sourceDirectory = join(REPOSITORY_ROOT, 'apps/api-v1/src');
    const { outputFiles } = await build({
        absWorkingDir: REPOSITORY_ROOT,
        entryPoints: [join(sourceDirectory, 'main.ts')],
        tsconfig: join(REPOSITORY_ROOT, 'apps/api-v1/tsconfig.json'),
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'es2022',
        write: false,
        logLevel: 'error',
        plugins: [TIMED_DATABASE, KEEP_SOURCE_LOCATIONS],
        banner: {
            js: `import { createRequire as createServerRequire } from 'node:module';\n` +
                `const require = createServerRequire(${JSON.stringify(join(sourceDirectory, 'main.ts'))});\n` +
                `const { ${names} } = global[${JSON.stringify(SERVER_GLOBALS)}];`
        }
    });
    await mkdir(directory, { recursive: true });
    const path = join(directory, 'simulated-server.mjs');
    await writeFile(path, outputFiles[0]!.text);
    return path;
}
