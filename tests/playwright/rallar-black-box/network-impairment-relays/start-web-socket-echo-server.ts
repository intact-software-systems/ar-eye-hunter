import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

export interface WebSocketEchoServer {
    readonly port: number;
    /** Closes every connection and resolves when the port is free. */
    stop(): Promise<void>;
}

/** The part of a frame's payload still to come, and the key that unmasks it. */
interface FramePayload {
    remainingBytes: number;
    readonly maskingKey: Buffer;
    maskingKeyOffset: number;
}

interface FrameHeader {
    /** The first byte: the final-fragment bit and the opcode. */
    readonly finAndOpcode: number;
    readonly opcode: number;
    readonly payloadLength: number;
    readonly headerLength: number;
    readonly payload: FramePayload;
}

/** The fixed text a server appends to the client's key to prove it speaks WebSocket (RFC 6455, section 1.3). */
const WEB_SOCKET_ACCEPT_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const EMPTY_PAGE = '<!doctype html><title>WebSocket echo</title>';
const FRAME_OPCODE_CLOSE = 0x8;

/**
 * An HTTP server on the loopback address that answers every request with an empty page and echoes every WebSocket
 * frame of every connection as its bytes arrive, without waiting for the frame's end. No workspace declares a
 * WebSocket server package, and a Playwright worker has no Bun, so the framing is done here: a client's frame is
 * sent back with its header as it came and its payload unmasked, which is all an echo needs.
 */
export async function startWebSocketEchoServer(): Promise<WebSocketEchoServer> {
    const sockets = new Set<Duplex>();
    const server = createServer((_request, response) => {
        response.writeHead(200, { 'content-type': 'text/html' }).end(EMPTY_PAGE);
    });
    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
    });
    server.on('upgrade', acceptWebSocket);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return {
        port: (server.address() as AddressInfo).port,
        stop: async () => {
            const closed = new Promise<void>((resolve) => server.close(() => resolve()));
            sockets.forEach((socket) => socket.destroy());
            await closed;
        }
    };
}

function acceptWebSocket(request: IncomingMessage, socket: Duplex, firstBytes: Buffer): void {
    const accept = createHash('sha1')
        .update(`${request.headers['sec-websocket-key']}${WEB_SOCKET_ACCEPT_GUID}`)
        .digest('base64');
    socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    const echoFrames = createFrameEcho(socket);
    socket.on('data', echoFrames);
    socket.on('error', () => socket.destroy());
    echoFrames(firstBytes);
}

/** Echoes the frames in the bytes it is given, which may end anywhere in a frame; it keeps where they ended. */
function createFrameEcho(socket: Duplex): (bytes: Buffer) => void {
    let headerBytes: Buffer = Buffer.alloc(0);
    let payload: FramePayload | undefined = undefined;
    const echoHeader = (bytes: Buffer): Buffer => {
        headerBytes = Buffer.concat([headerBytes, bytes]);
        const header = decodeFrameHeader(headerBytes);
        if (header === undefined) {
            return Buffer.alloc(0);
        }
        const bytesAfterHeader = headerBytes.subarray(header.headerLength);
        headerBytes = Buffer.alloc(0);
        payload = header.payload;
        writeBehindBackpressure(socket, encodeUnmaskedFrameHeader(header));
        if (header.opcode === FRAME_OPCODE_CLOSE) {
            socket.end();
        }
        return bytesAfterHeader;
    };
    return (bytes) => {
        let rest = bytes;
        while (rest.length > 0) {
            rest = payload === undefined ? echoHeader(rest) : echoPayload(socket, payload, rest);
            if (payload?.remainingBytes === 0) {
                payload = undefined;
            }
        }
    };
}

/** The header at the start of the bytes, once all of it has arrived. A client always masks its frames. */
function decodeFrameHeader(bytes: Buffer): FrameHeader | undefined {
    if (bytes.length < 2) {
        return undefined;
    }
    const shortLength = bytes[1] & 0x7F;
    const lengthBytes = shortLength === 126 ? 2 : shortLength === 127 ? 8 : 0;
    const headerLength = 2 + lengthBytes + 4;
    if (bytes.length < headerLength) {
        return undefined;
    }
    const payloadLength = lengthBytes === 0
        ? shortLength
        : lengthBytes === 2
        ? bytes.readUInt16BE(2)
        : Number(bytes.readBigUInt64BE(2));
    return {
        finAndOpcode: bytes[0],
        opcode: bytes[0] & 0x0F,
        payloadLength,
        headerLength,
        payload: {
            remainingBytes: payloadLength,
            maskingKey: Buffer.from(bytes.subarray(headerLength - 4, headerLength)),
            maskingKeyOffset: 0
        }
    };
}

function encodeUnmaskedFrameHeader(header: FrameHeader): Buffer {
    if (header.payloadLength < 126) {
        return Buffer.from([header.finAndOpcode, header.payloadLength]);
    }
    if (header.payloadLength < 65_536) {
        const encoded = Buffer.from([header.finAndOpcode, 126, 0, 0]);
        encoded.writeUInt16BE(header.payloadLength, 2);
        return encoded;
    }
    const encoded = Buffer.alloc(10);
    encoded[0] = header.finAndOpcode;
    encoded[1] = 127;
    encoded.writeBigUInt64BE(BigInt(header.payloadLength), 2);
    return encoded;
}

/** Sends back the payload bytes at the start of `bytes`, unmasked, and answers the bytes after them. */
function echoPayload(socket: Duplex, payload: FramePayload, bytes: Buffer): Buffer {
    const byteCount = Math.min(payload.remainingBytes, bytes.length);
    const unmasked = Buffer.allocUnsafe(byteCount);
    for (let index = 0; index < byteCount; index += 1) {
        unmasked[index] = bytes[index] ^ payload.maskingKey[(payload.maskingKeyOffset + index) % 4];
    }
    payload.remainingBytes -= byteCount;
    payload.maskingKeyOffset = (payload.maskingKeyOffset + byteCount) % 4;
    writeBehindBackpressure(socket, unmasked);
    return bytes.subarray(byteCount);
}

/** Stops reading the client while the answer to it is not being taken, as a server that echoes in step would. */
function writeBehindBackpressure(socket: Duplex, bytes: Buffer): void {
    if (!socket.write(bytes)) {
        socket.pause();
        socket.once('drain', () => socket.resume());
    }
}
