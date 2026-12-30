import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

/**
 * A network namespace for each player. All of a player's traffic, its peer connections, its WebSocket and its HTTP
 * requests, leaves through one interface and arrives through its other end, so that one shaped queue holds it all.
 */
export const HOST_ADDRESS = '10.77.0.1';

/** One direction or both of one player's whole path; every flow of the player shares each queue. */
export interface WeakPath {
    readonly player: number;
    readonly upBytesPerSecond?: number;
    readonly downBytesPerSecond?: number;
    /** How much traffic the path holds before it drops a packet. */
    readonly queueMs: number;
    /** The share of packets lost at random in each direction, beside what a full queue drops. */
    readonly lossShare?: number;
}

/** Runs of two lanes at a time must not share a namespace. */
export function toNamespace(lane: number, player: number): string {
    return `pace${lane}p${player}`;
}

export function openPlayerNetworks(lane: number, count: number): void {
    run('sysctl', '-qw', 'net.ipv4.ip_forward=1', 'net.ipv4.tcp_congestion_control=cubic');
    run('ip', 'addr', 'replace', `${HOST_ADDRESS}/32`, 'dev', 'lo');
    for (let player = 0; player < count; player += 1) {
        const namespace = toNamespace(lane, player);
        const subnet = `10.77.${1 + lane * 64 + player}`;
        closeNamespace(namespace);
        run('ip', 'netns', 'add', namespace);
        run('ip', 'link', 'add', `${namespace}h`, 'type', 'veth', 'peer', 'name', 'path', 'netns', namespace);
        run('ip', 'addr', 'add', `${subnet}.1/24`, 'dev', `${namespace}h`);
        run('ip', 'link', 'set', `${namespace}h`, 'up');
        inside(namespace, 'ip', 'addr', 'add', `${subnet}.2/24`, 'dev', 'path');
        inside(namespace, 'ip', 'link', 'set', 'dev', 'path', 'up');
        inside(namespace, 'ip', 'link', 'set', 'dev', 'lo', 'up');
        inside(namespace, 'ip', 'route', 'add', 'default', 'via', `${subnet}.1`);
        inside(namespace, 'sysctl', '-qw', 'net.ipv4.tcp_congestion_control=cubic');
    }
}

export function closePlayerNetworks(lane: number, count: number): void {
    for (let player = 0; player < count; player += 1) {
        closeNamespace(toNamespace(lane, player));
    }
}

export function weakenPath(namespace: string, path: WeakPath): void {
    if (path.upBytesPerSecond !== undefined) {
        inside(namespace, 'tc', 'qdisc', 'replace', 'dev', 'path', ...toShape(path.upBytesPerSecond, path.queueMs));
    }
    if (path.downBytesPerSecond !== undefined) {
        run('tc', 'qdisc', 'replace', 'dev', `${namespace}h`, ...toShape(path.downBytesPerSecond, path.queueMs));
    }
    if (path.lossShare !== undefined) {
        run('iptables', '-t', 'raw', '-A', 'PREROUTING', '-i', `${namespace}h`, ...toLoss(path.lossShare));
        inside(namespace, 'iptables', '-A', 'INPUT', '-i', 'path', ...toLoss(path.lossShare));
    }
}

export function restorePath(namespace: string, path: WeakPath): void {
    if (path.upBytesPerSecond !== undefined) {
        inside(namespace, 'tc', 'qdisc', 'del', 'dev', 'path', 'root');
    }
    if (path.downBytesPerSecond !== undefined) {
        run('tc', 'qdisc', 'del', 'dev', `${namespace}h`, 'root');
    }
    if (path.lossShare !== undefined) {
        run('iptables', '-t', 'raw', '-D', 'PREROUTING', '-i', `${namespace}h`, ...toLoss(path.lossShare));
        inside(namespace, 'iptables', '-F', 'INPUT');
    }
}

/**
 * Every packet of a player to another player or to the server, and of the server to a player, is held for `delayMs`
 * once. A queue of a weak path stands before the delay on the way up and behind it on the way down.
 */
export async function startPathDelay(lane: number, count: number, delayMs: number): Promise<ChildProcess> {
    const device = `delay${lane}`;
    const table = String(100 + lane);
    const forwarder = spawn('bun', [path.join(import.meta.dirname, 'delay-packets.ts'), device, String(delayMs)], {
        stdio: ['ignore', 'pipe', 'inherit']
    });
    await new Promise((resolve) => forwarder.stdout!.once('data', resolve));
    forwarder.stdout!.on('data', (text) => console.log(String(text).trim()));
    run('ip', 'link', 'set', device, 'up', 'txqueuelen', '5000');
    for (const name of ['all', 'default', device]) {
        run('sysctl', '-qw', `net.ipv4.conf.${name}.rp_filter=0`);
    }
    run('sysctl', '-qw', `net.ipv4.conf.${device}.accept_local=1`);
    run('ip', 'route', 'replace', 'default', 'dev', device, 'table', table);
    // With it the kernel hands a known flow's packet straight to its socket, past the rules below.
    run('sysctl', '-qw', 'net.ipv4.ip_early_demux=0');
    // The local table comes first by default, and then a packet to the server would pass the delay by.
    if (!run('ip', 'rule').includes('200:')) {
        run('ip', 'rule', 'add', 'pref', '200', 'lookup', 'local');
        run('ip', 'rule', 'del', 'pref', '0');
    }
    for (let player = 0; player < count; player += 1) {
        const network = `10.77.${1 + lane * 64 + player}.0/24`;
        // The gateway itself answers a player's ARP.
        run('ip', 'rule', 'add', 'pref', String(10 + lane), 'to', network.replace('.0/24', '.1'), 'lookup', 'local');
        run('ip', 'rule', 'add', 'pref', String(10 + lane), 'iif', `${toNamespace(lane, player)}h`, 'lookup', table);
        run('ip', 'rule', 'add', 'pref', String(10 + lane), 'iif', 'lo', 'to', network, 'lookup', table);
    }
    return forwarder;
}

export function stopPathDelay(lane: number, count: number, forwarder: ChildProcess): void {
    for (let rule = 0; rule < 3 * count; rule += 1) {
        run('ip', 'rule', 'del', 'pref', String(10 + lane));
    }
    forwarder.kill('SIGTERM');
}

function toLoss(share: number): readonly string[] {
    return ['-m', 'statistic', '--mode', 'random', '--probability', String(share), '-j', 'DROP'];
}

function toShape(bytesPerSecond: number, queueMs: number): readonly string[] {
    return [
        'root',
        'tbf',
        'rate',
        `${bytesPerSecond * 8}bit`,
        'burst',
        '3200',
        'limit',
        String(Math.round(3200 + bytesPerSecond * queueMs / 1000))
    ];
}

export interface PathBytes {
    readonly up: number;
    readonly down: number;
}

export function readPathBytes(namespace: string): PathBytes {
    const [link] = JSON.parse(run('ip', '-s', '-j', 'link', 'show', `${namespace}h`)) as {
        stats64: { rx: { bytes: number; }; tx: { bytes: number; }; };
    }[];
    return { up: link!.stats64.rx.bytes, down: link!.stats64.tx.bytes };
}

function closeNamespace(namespace: string): void {
    try {
        execFileSync('ip', ['netns', 'del', namespace], { stdio: 'ignore' });
    }
    catch { /* It was not there. */ }
    try {
        execFileSync('ip', ['link', 'del', `${namespace}h`], { stdio: 'ignore' });
    }
    catch { /* It went with its namespace. */ }
}

function inside(namespace: string, ...command: readonly string[]): string {
    return run('ip', 'netns', 'exec', namespace, ...command);
}

function run(program: string, ...args: readonly string[]): string {
    return execFileSync(program, args, { encoding: 'utf8' });
}
