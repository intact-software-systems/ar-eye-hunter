import { execFileSync } from 'node:child_process';

/**
 * A network namespace for each player. All of a player's traffic, its peer connections, its WebSocket and its HTTP
 * requests, leaves through one interface and arrives through its other end, so that one shaped queue holds it all.
 */
export const HOST_ADDRESS = '10.77.0.1';

export interface WeakPath {
    readonly bytesPerSecond: number;
    /** How much traffic the path holds before it drops a packet. */
    readonly queueMs: number;
    /** The share of packets lost in each direction, from 0 to 1. */
    readonly lossShare: number;
    /** Only what the player sends is capped; what it is sent is not. */
    readonly isUploadOnly: boolean;
}

/** Runs of two lanes at a time must not share a namespace. */
export function toNamespace(lane: number, player: number): string {
    return `full${lane}p${player}`;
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

/** Each direction that is capped gets the same rate and queue; every flow of the player shares each queue. */
export function weakenPath(namespace: string, { bytesPerSecond, queueMs, lossShare, isUploadOnly }: WeakPath): void {
    const shape = [
        'root',
        'tbf',
        'rate',
        `${bytesPerSecond * 8}bit`,
        'burst',
        '3200',
        'limit',
        String(Math.round(3200 + bytesPerSecond * queueMs / 1000))
    ];
    inside(namespace, 'tc', 'qdisc', 'replace', 'dev', 'path', ...shape);
    if (!isUploadOnly) {
        run('tc', 'qdisc', 'replace', 'dev', `${namespace}h`, ...shape);
    }
    if (lossShare > 0) {
        // This kernel has no `netem`; the firewall of the player's own namespace loses packets of every kind instead.
        for (const chain of ['INPUT', 'OUTPUT']) {
            inside(
                namespace,
                'iptables',
                '-A',
                chain,
                '-m',
                'statistic',
                '--mode',
                'random',
                '--probability',
                String(lossShare),
                '-j',
                'DROP'
            );
        }
    }
}

export function restorePath(namespace: string): void {
    inside(namespace, 'iptables', '-F');
    inside(namespace, 'tc', 'qdisc', 'del', 'dev', 'path', 'root');
    const [shape] = JSON.parse(run('tc', '-j', 'qdisc', 'show', 'dev', `${namespace}h`)) as { kind: string; }[];
    if (shape?.kind === 'tbf') {
        run('tc', 'qdisc', 'del', 'dev', `${namespace}h`, 'root');
    }
}

/** Nothing the player sends or is sent passes, and neither end is told. */
export function silencePath(namespace: string): void {
    for (const chain of ['INPUT', 'OUTPUT']) {
        inside(namespace, 'iptables', '-I', chain, '-j', 'DROP');
    }
}

export function endSilence(namespace: string): void {
    for (const chain of ['INPUT', 'OUTPUT']) {
        inside(namespace, 'iptables', '-D', chain, '-j', 'DROP');
    }
}

/** Ends every connection the player has open to the server, the WebSocket among them; both ends are told at once. */
export function cutServerSocket(namespace: string, address: string, port: number): void {
    inside(namespace, 'ss', '-K', 'dst', address, 'dport', '=', String(port));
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
