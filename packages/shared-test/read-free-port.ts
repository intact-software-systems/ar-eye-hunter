const PORT_RANGE_START = 20_000;
/** Linux gives 32768 and above to outgoing connections and to every bind of port 0, in any process. */
const PORT_RANGE_END = 32_768;
const PORTS_PER_WORKER = 512;
const WORKER_COUNT = Math.floor((PORT_RANGE_END - PORT_RANGE_START) / PORTS_PER_WORKER);

/** Starts anywhere, so that two test runs on one machine seldom read the same port at once. */
let nextOffset = Math.floor(Math.random() * PORTS_PER_WORKER);

/**
 * A port nothing listens on, for a Bun test that must know its port before it binds it. The system gives the port to
 * nobody else in between, and each worker of a parallel test run reads its own block of ports in turn, so neither
 * another worker nor a second read takes it.
 */
export function readFreePort(): number {
    const worker = Number(process.env['BUN_TEST_WORKER_ID'] ?? 0) % WORKER_COUNT;
    const blockStart = PORT_RANGE_START + worker * PORTS_PER_WORKER;
    for (let attempt = 0; attempt < PORTS_PER_WORKER; attempt += 1) {
        const port = blockStart + nextOffset;
        nextOffset = (nextOffset + 1) % PORTS_PER_WORKER;
        if (isPortFree(port)) {
            return port;
        }
    }
    throw new Error(`No port from ${blockStart} to ${blockStart + PORTS_PER_WORKER - 1} is free.`);
}

/** Binds every address: a probe of the loopback address alone would miss a listener on another one. */
function isPortFree(port: number): boolean {
    try {
        Bun.listen({ hostname: '0.0.0.0', port, socket: { data: () => undefined } }).stop(true);
        return true;
    }
    catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'EADDRINUSE') {
            return false;
        }
        throw error;
    }
}
