/**
 * A port the operating system just handed out, so test files running in parallel workers never draw the same one.
 * The port is free again when this returns, so another process can take it before the caller binds it; a test
 * that loses that race fails at its bind.
 */
export function readFreePort(): number {
    const probe = Bun.listen({ hostname: '0.0.0.0', port: 0, socket: { data: () => undefined } });
    const { port } = probe;
    probe.stop(true);
    return port;
}
