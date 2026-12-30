import { dlopen, FFIType, ptr } from 'bun:ffi';

/**
 * Holds every packet routed into a TUN device for a fixed time and hands it back, because this machine's kernel has no
 * network emulator. Usage: bun delay-packets.ts <device> <delay in ms>
 */
const [device, delayText] = process.argv.slice(2);
const delayMs = Number(delayText);

const O_RDWR_NONBLOCK = 0o4002;
const TUNSETIFF = 0x400454ca;
const IFF_TUN_WITHOUT_HEADER = 0x1001;
const LARGEST_PACKET = 65_536;

const { symbols: libc } = dlopen('libc.so.6', {
    open: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 },
    ioctl: { args: [FFIType.i32, FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
    read: { args: [FFIType.i32, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
    write: { args: [FFIType.i32, FFIType.ptr, FFIType.u64], returns: FFIType.i64 }
});

const tun = libc.open(ptr(Buffer.from('/dev/net/tun\0')), O_RDWR_NONBLOCK);
const request = Buffer.alloc(40);
request.write(device!, 0, 'latin1');
request.writeInt16LE(IFF_TUN_WITHOUT_HEADER, 16);
if (tun < 0 || libc.ioctl(tun, BigInt(TUNSETIFF), ptr(request)) < 0) {
    throw new Error(`Could not open the TUN device ${device}.`);
}
console.log('ready');

let held: { readonly dueAtMs: number; readonly packet: Uint8Array; }[] = [];
const buffer = new Uint8Array(LARGEST_PACKET);
let latestMs = 0;
process.on('SIGTERM', () => {
    console.log(`latest hand-back ${latestMs.toFixed(1)} ms after its time`);
    process.exit(0);
});
while (true) {
    for (let size = Number(libc.read(tun, ptr(buffer), LARGEST_PACKET)); size > 0;) {
        held.push({ dueAtMs: performance.now() + delayMs, packet: buffer.slice(0, size) });
        size = Number(libc.read(tun, ptr(buffer), LARGEST_PACKET));
    }
    const nowMs = performance.now();
    const due = held.findIndex(({ dueAtMs }) => dueAtMs > nowMs);
    const released = due === -1 ? held : held.slice(0, due);
    held = due === -1 ? [] : held.slice(due);
    for (const { dueAtMs, packet } of released) {
        latestMs = Math.max(latestMs, nowMs - dueAtMs);
        libc.write(tun, ptr(packet), packet.length);
    }
    await Bun.sleep(1);
}
