import { build, type Plugin } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createFullStackApiProfileEnvironment } from '../../../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import type { SimulatedRealm } from './simulated-realm.ts';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../../../../..');
/** Where the bundled server finds the clock, timers and randomness of its realm. */
const SERVER_GLOBALS = 'edgeRoomBenchServer';
const HIGH_AUTH_LIMIT = '100000';
export const SIMULATED_API_ORIGIN = 'http://api.simulated';

/** Bun's `ServerWebSocket`, as far as the server and Hono use it. */
interface BunServerSocket {
    readonly data: unknown;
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

export interface SimulatedServerInput {
    readonly realm: SimulatedRealm;
    readonly degreeLimit: number;
    readonly meshMinSize: number;
    readonly bundleDirectory: string;
    readonly log: Console;
}

/**
 * The real API server, all of it, in this process. Only Bun's own HTTP and WebSocket listener is replaced: requests
 * and sockets reach the server's handlers directly, at the time that the simulated network brings them.
 */
export class SimulatedServer {
    private readonly options: BunServeOptions;

    private constructor(options: BunServeOptions) {
        this.options = options;
    }

    static async start(input: SimulatedServerInput): Promise<SimulatedServer> {
        const { realm } = input;
        let options: BunServeOptions | undefined;
        const globals = {
            ...realm.globals,
            Response: createBunResponse(),
            console: input.log,
            navigator: { hardwareConcurrency: 4 },
            process: {
                ...process,
                env: toServerEnvironment(input),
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
        return new SimulatedServer(options);
    }

    async fetch(request: Request): Promise<Response> {
        return await this.options.fetch(request, { requestIP: () => ({ address: '127.0.0.1' }), upgrade: () => false });
    }

    /** Answers false when the server refused the socket. */
    async upgrade(
        url: string,
        sink: SimulatedSocketSink,
        onOpen: (socket: SimulatedServerSocket) => void
    ): Promise<boolean> {
        const request = new Request(url.replace(/^ws/, 'http'), { headers: { upgrade: 'websocket' } });
        let data: unknown;
        let isUpgraded = false;
        await this.options.fetch(request, {
            requestIP: () => ({ address: '127.0.0.1' }),
            upgrade: (_request: Request, upgrade: { readonly data: unknown; }) => {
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
        data: unknown,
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

function toServerEnvironment({ degreeLimit, meshMinSize }: SimulatedServerInput): Record<string, string> {
    return {
        ...createFullStackApiProfileEnvironment(),
        RALLAR_REGISTRATION_IP_RATE_LIMIT: HIGH_AUTH_LIMIT,
        RALLAR_LOGIN_IP_RATE_LIMIT: HIGH_AUTH_LIMIT,
        RALLAR_ICE_RATE_LIMIT_REQUESTS: HIGH_AUTH_LIMIT,
        RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT: String(degreeLimit),
        RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: String(meshMinSize),
        RALLAR_API_BASE_URL: SIMULATED_API_ORIGIN,
        RALLAR_WS_BASE_URL: SIMULATED_API_ORIGIN.replace('http', 'ws'),
        CORS_ORIGINS: SIMULATED_API_ORIGIN,
        PORT: '80'
    };
}

/** Bun answers an upgraded socket with status 101, which Node's `Response` refuses; nobody reads that answer here. */
function createBunResponse(): typeof Response {
    return new Proxy(Response, {
        construct: (target, [body, init]: [BodyInit | null, ResponseInit | undefined]) =>
            new target(body, init?.status === 101 ? { ...init, status: 200 } : init)
    });
}

/** Code that names a global through `globalThis` finds the realm's own; every other global is the machine's. */
export function createRealmGlobal(globals: Readonly<Record<string, unknown>>): object {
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
        plugins: [KEEP_SOURCE_LOCATIONS],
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
