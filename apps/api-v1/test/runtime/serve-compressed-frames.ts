import { toCompressingServerSocket } from '../../src/runtime/to-compressing-server-socket.ts';

/**
 * Sends the JSON array of texts on stdin to the first client that connects, through the socket API-v1 sends with, then
 * closes. Its argument is the compression both directions use. It prints its port once it listens.
 */
const compression = process.argv[2] === 'shared' ? 'shared' : 'dedicated';
const texts = await Bun.stdin.json() as readonly string[];
const server: Bun.Server<undefined> = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request, bunServer) => bunServer.upgrade(request) ? undefined : new Response(null, { status: 400 }),
    websocket: {
        perMessageDeflate: { compress: compression, decompress: compression },
        open: (webSocket) => {
            const socket = toCompressingServerSocket(webSocket);
            for (const text of texts) {
                socket.send(text);
            }
            webSocket.close(1000);
        },
        message: () => undefined,
        close: () => server.stop()
    }
});
console.log(String(server.port));
