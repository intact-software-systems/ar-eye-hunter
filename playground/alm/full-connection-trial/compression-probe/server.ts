import { toCompressingServerSocket } from '../../../../apps/api-v1/src/runtime/to-compressing-server-socket.ts';
const text = Array.from(
    { length: 40 },
    (_, i) => JSON.stringify({ entityId: 'enemy-' + i, state: 'moving', health: 100 })
).join(',');
const s = Bun.serve({
    port: 0,
    fetch: (r, b) => b.upgrade(r) ? undefined : new Response('no'),
    websocket: {
        perMessageDeflate: { compress: process.argv[2] as any, decompress: process.argv[2] as any },
        open(ws) {
            const a = toCompressingServerSocket(ws as any);
            setInterval(() => a.send(text), 200);
        },
        message() {}
    }
});
console.log(s.port);
