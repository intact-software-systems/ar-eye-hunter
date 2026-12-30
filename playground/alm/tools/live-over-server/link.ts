// One player's network: two TUN devices joined by a seeded link (rate, queue, delay, loss) for ALL its IP traffic.
// bun link.ts <index> ; control lines on stdin: {"up":{...},"down":{...}} ; "stats" answers one JSON line.
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { closeSync, openSync, readSync, writeSync } from 'node:fs';
import { createInterface } from 'node:readline';

const libc = dlopen('libc.so.6', {
    ioctl: { args: [FFIType.i32, FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
    poll: { args: [FFIType.ptr, FFIType.u64, FFIType.i32], returns: FFIType.i32 },
    fcntl: { args: [FFIType.i32, FFIType.i32, FFIType.i32], returns: FFIType.i32 }
});
const index = Number(process.argv[2]);
const TUNSETIFF = 0x400454ca, IFF_TUN_NO_PI = 0x1001, O_NONBLOCK = 0x800, F_SETFL = 4;
function openTun(name: string): number {
    const fd = openSync('/dev/net/tun', 'r+');
    const request = new Uint8Array(40);
    request.set(new TextEncoder().encode(name));
    new DataView(request.buffer).setUint16(16, IFF_TUN_NO_PI, true);
    if (libc.symbols.ioctl(fd, TUNSETIFF, ptr(request)) < 0) {
        throw new Error(`TUNSETIFF ${name}`);
    }
    libc.symbols.fcntl(fd, F_SETFL, O_NONBLOCK | 2);
    return fd;
}
function sh(...cmd: string[]) {
    const r = Bun.spawnSync(cmd);
    if (r.exitCode !== 0) {
        throw new Error(cmd.join(' ') + ': ' + r.stderr.toString());
    }
}
const ns = `pl${index}`, inner = `in${index}`, outer = `out${index}`, address = `10.9.${index}.2`;
Bun.spawnSync(['ip', 'netns', 'del', ns]);
sh('ip', 'netns', 'add', ns);
const innerFd = openTun(inner), outerFd = openTun(outer);
sh('ip', 'link', 'set', inner, 'netns', ns);
sh('ip', '-n', ns, 'link', 'set', 'lo', 'up');
sh('ip', '-n', ns, 'addr', 'add', `${address}/24`, 'dev', inner);
sh('ip', '-n', ns, 'link', 'set', inner, 'up', 'mtu', '1400', 'txqueuelen', '1000');
sh('ip', '-n', ns, 'route', 'add', 'default', 'dev', inner);
sh('ip', 'link', 'set', outer, 'up', 'mtu', '1400', 'txqueuelen', '1000');
sh('ip', 'route', 'replace', `${address}/32`, 'dev', outer);

function random(seed: number) { // mulberry32
    return () => {
        seed |= 0;
        seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
interface Shape {
    bytesPerSecond: number | null;
    delayMs: number;
    loss: number;
    queueMs: number;
    serverDelayMs: number;
    serverCut: boolean;
    peerCut: boolean;
}
class Direction {
    shape: Shape = {
        bytesPerSecond: null,
        delayMs: 0,
        loss: 0,
        queueMs: 300,
        serverDelayMs: 0,
        serverCut: false,
        peerCut: false
    };
    freeAt = 0;
    draw = random(1);
    held: Record<'tcp' | 'udp', { at: number; packet: Uint8Array; }[]> = { tcp: [], udp: [] };
    bytes = { tcp: 0, udp: 0 };
    packets = 0;
    lost = 0;
    full = 0;
    constructor(readonly from: number, readonly to: number) {}
    accept(packet: Uint8Array, now: number) {
        if (packet[0]! >> 4 !== 4) {
            return;
        }
        const kind = packet[9] === 6 ? 'tcp' : 'udp';
        const lost = this.draw() < this.shape.loss || kind === 'tcp' && this.shape.serverCut ||
            kind === 'udp' && this.shape.peerCut;
        const start = Math.max(now, this.freeAt);
        if (this.shape.bytesPerSecond !== null) {
            if (start - now > Math.max(this.shape.queueMs, 15_000 / this.shape.bytesPerSecond * 1000)) {
                this.full++;
                return;
            }
            this.freeAt = start + packet.length / this.shape.bytesPerSecond * 1000;
        }
        else {
            this.freeAt = now;
        }
        this.packets++;
        this.bytes[kind] += packet.length;
        if (lost) {
            this.lost++;
            return;
        } // it used the link, and never arrives
        this.held[kind].push({
            at: this.freeAt + this.shape.delayMs + (kind === 'tcp' ? this.shape.serverDelayMs : 0),
            packet: packet.slice()
        });
    }
    release(now: number) {
        for (const queue of [this.held.tcp, this.held.udp]) {
            let n = 0;
            while (n < queue.length && queue[n]!.at <= now) {
                try {
                    writeSync(this.to, queue[n]!.packet);
                }
                catch {
                    this.full++;
                }
                n++;
            }
            if (n) {
                queue.splice(0, n);
            }
        }
        return Math.min(this.held.tcp[0]?.at ?? Infinity, this.held.udp[0]?.at ?? Infinity);
    }
}
const up = new Direction(innerFd, outerFd), down = new Direction(outerFd, innerFd);
createInterface({ input: process.stdin }).on('line', (line) => {
    if (line === 'stats') {
        const s = (d: Direction) => ({ ...d.bytes, packets: d.packets, lost: d.lost, full: d.full });
        console.log(JSON.stringify({ atMs: Date.now(), up: s(up), down: s(down) }));
        return;
    }
    const change = JSON.parse(line) as { up?: Partial<Shape>; down?: Partial<Shape>; seed?: number; };
    if (change.seed !== undefined) {
        up.draw = random(change.seed);
        down.draw = random(change.seed + 7919);
    }
    if (change.up) {
        up.shape = { ...up.shape, ...change.up };
    }
    if (change.down) {
        down.shape = { ...down.shape, ...change.down };
    }
}).on('close', () => {
    closeSync(innerFd);
    closeSync(outerFd);
    Bun.spawnSync(['ip', 'netns', 'del', ns]);
    process.exit(0);
});
console.log(JSON.stringify({ ready: true, address, ns }));

const buffer = new Uint8Array(2000), fds = new Int32Array(4);
const view = new DataView(fds.buffer);
view.setInt32(0, innerFd, true);
view.setInt16(4, 1, true);
view.setInt32(8, outerFd, true);
view.setInt16(12, 1, true);
function drain(d: Direction, now: number) {
    for (let i = 0; i < 256; i++) {
        let n = 0;
        try {
            n = readSync(d.from, buffer);
        }
        catch {
            return;
        }
        if (n <= 0) {
            return;
        }
        d.accept(buffer.subarray(0, n), now);
    }
}
function turn() {
    let now = performance.now();
    drain(up, now);
    drain(down, now);
    now = performance.now();
    const next = Math.min(up.release(now), down.release(now));
    const wait = Math.max(0, Math.min(5, Math.floor(next - now)));
    libc.symbols.poll(ptr(fds), 2, wait); // sleeps until a packet or the next release
    setImmediate(turn);
}
turn();
