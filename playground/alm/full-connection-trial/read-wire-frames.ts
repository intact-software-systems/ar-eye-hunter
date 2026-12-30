import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * Reads the packets a run kept of the weak player's path and writes one row for each data frame of its WebSockets to
 * `<run file>.frames.jsonl`: [first byte at, last byte at, up | down, compressed 1 | plain 0, payload bytes, connection, class,
 * characters]. A class and characters are known for `down` only, by the order of the server's own writes, and only on a
 * connection where both counts agree and every plain frame has its text's length; else they are `unknown` and -1.
 * Usage: node read-wire-frames.ts <run file>...
 */
type Direction = 'up' | 'down';
type Frame = readonly [number, number, Direction, 0 | 1, number, number, string, number];
interface Segment {
    readonly at: number;
    readonly port: number;
    readonly direction: Direction;
    readonly isStart: boolean;
    readonly sequence: number;
    readonly data: Buffer;
}
interface Stream {
    bytes: Buffer;
    /** Where each packet's bytes end in `bytes`, and when it completed them. */
    readonly ends: (readonly [number, number])[];
}

const PCAP_HEADER = 24;
const PACKET_HEADER = 16;
const ETHERNET_HEADER = 14;

function readSegments(file: string): readonly Segment[] {
    const all = readFileSync(file);
    const segments: Segment[] = [];
    for (let offset = PCAP_HEADER; offset + PACKET_HEADER <= all.length;) {
        const at = all.readUInt32LE(offset) * 1000 + all.readUInt32LE(offset + 4) / 1000;
        const kept = all.readUInt32LE(offset + 8);
        if (kept !== all.readUInt32LE(offset + 12)) {
            throw new Error(`${file} holds a packet cut short`);
        }
        const ip = all.subarray(offset + PACKET_HEADER + ETHERNET_HEADER, offset + PACKET_HEADER + kept);
        const tcp = ip.subarray((ip[0]! & 15) * 4, ip.readUInt16BE(2));
        const isUp = ip.toString('latin1', 12, 13) === '\n' && ip[13] === 77 && ip[15] === 2;
        segments.push({
            at,
            port: tcp.readUInt16BE(isUp ? 0 : 2),
            direction: isUp ? 'up' : 'down',
            isStart: (tcp[13]! & 2) !== 0,
            sequence: tcp.readUInt32BE(4),
            data: tcp.subarray((tcp[12]! >> 4) * 4)
        });
        offset += PACKET_HEADER + kept;
    }
    return segments;
}

/** The bytes of one direction in order, without what was sent twice; it stops at the first hole. */
function toStream(segments: readonly Segment[]): Stream {
    const start = segments.find(({ isStart }) => isStart)!.sequence + 1;
    const waiting = new Map<number, Buffer>();
    const parts: Buffer[] = [];
    const ends: [number, number][] = [];
    let length = 0;
    for (const { at, isStart, sequence, data } of segments) {
        if (isStart || data.length === 0) {
            continue;
        }
        const place = (sequence - start) >>> 0;
        if ((waiting.get(place)?.length ?? 0) < data.length) {
            waiting.set(place, data);
        }
        const before = length;
        for (let isMoving = true; isMoving;) {
            isMoving = false;
            for (const [from, part] of waiting) {
                if (from > length && from < 2 ** 31) {
                    continue;
                }
                waiting.delete(from);
                if (from + part.length > length && from < 2 ** 31) {
                    parts.push(part.subarray(length - from));
                    length = from + part.length;
                    isMoving = true;
                }
            }
        }
        if (length > before) {
            ends.push([length, at]);
        }
    }
    return { bytes: Buffer.concat(parts), ends };
}

function toFrames({ bytes, ends }: Stream, direction: Direction, connection: number): readonly Frame[] {
    const frames: Frame[] = [];
    let packet = 0;
    const toTime = (place: number): number => {
        while (ends[packet]![0] <= place) {
            packet += 1;
        }
        return ends[packet]![1];
    };
    for (let offset = bytes.indexOf('\r\n\r\n') + 4; offset + 2 <= bytes.length;) {
        const short = bytes[offset + 1]! & 127;
        const lengthBytes = short === 126 ? 2 : short === 127 ? 8 : 0;
        if (offset + 2 + lengthBytes > bytes.length) {
            break;
        }
        const length = lengthBytes === 0
            ? short
            : bytes.readUIntBE(offset + 2 + Math.max(0, lengthBytes - 6), Math.min(6, lengthBytes));
        const end = offset + 2 + lengthBytes + (bytes[offset + 1]! & 128 ? 4 : 0) + length;
        if (end > bytes.length) {
            break;
        }
        if ((bytes[offset]! & 15) < 8) {
            const isCompressed = (bytes[offset]! & 0x40) === 0 ? 0 : 1;
            frames.push([toTime(offset), toTime(end - 1), direction, isCompressed, length, connection, 'unknown', -1]);
        }
        offset = end;
    }
    return frames;
}

function readWrites(runFile: string, address: string): readonly (readonly [string, number][])[] {
    const byConnection = new Map<number, [string, number][]>();
    for (const line of readFileSync(`${runFile}.server.jsonl`, 'utf8').trimEnd().split('\n')) {
        const [, to, name, , characters, , status, connection] = JSON.parse(line);
        if (String(to).endsWith(address) && status !== 0) {
            const own = byConnection.get(connection) ?? [];
            byConnection.set(connection, own);
            own.push([name, characters]);
        }
    }
    return [...byConnection].toSorted(([left], [right]) => left - right).map(([, writes]) => writes);
}

function withClasses(frames: readonly Frame[], writes: readonly (readonly [string, number])[]): readonly Frame[] {
    const isSame = frames.length === writes.length &&
        frames.every((frame, index) => frame[3] === 1 || frame[4] === writes[index]![1]);
    return isSame
        ? frames.map(([first, last, way, isCompressed, length, connection], index) =>
            [first, last, way, isCompressed, length, connection, ...writes[index]!] as const
        )
        : frames;
}

export function readWireFrames(runFile: string): readonly Frame[] {
    const { run } = JSON.parse(readFileSync(runFile, 'utf8'));
    const segments = readSegments(`${runFile}.pcap`);
    const writes = readWrites(runFile, `10.77.${1 + run.lane * 64 + run.weak[0]}.2`);
    const streams = [...Map.groupBy(segments, ({ port }) => port).values()]
        .filter((own) => own.some(({ isStart, direction }) => isStart && direction === 'down'))
        .map((own) => ({
            up: toStream(own.filter(({ direction }) => direction === 'up')),
            down: toStream(own.filter(({ direction }) => direction === 'down'))
        }))
        .filter(({ down }) => down.bytes.toString('latin1', 0, 12) === 'HTTP/1.1 101');
    return streams.flatMap(({ up, down }, connection) => [
        ...toFrames(up, 'up', connection),
        ...withClasses(toFrames(down, 'down', connection), streams.length === writes.length ? writes[connection]! : [])
    ]);
}

if (import.meta.main) {
    for (const file of process.argv.slice(2).filter((one) => existsSync(`${one}.pcap`))) {
        const frames = readWireFrames(file);
        writeFileSync(`${file}.frames.jsonl`, `${frames.map((frame) => JSON.stringify(frame)).join('\n')}\n`);
        console.log(
            `${file}: ${frames.length} frames, ${
                frames.filter(([, , way, , , , name]) => way === 'down' && name === 'unknown').length
            } down of unknown class`
        );
    }
}
