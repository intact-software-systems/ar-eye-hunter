import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../../shared/api/api-json-value.ts';

import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';

import {
    SocketTimeline,
    type ActivitySecond,
    type SocketActivity
} from './socket-timeline.ts';

export interface BrowserSocketSnapshot {
    readonly sent: readonly number[];
    readonly received: readonly number[];
    readonly lastActivityAtEpochMs: number | null;
    readonly createdAtEpochMs: number;
    readonly openedAtEpochMs: number | null;
    readonly closeRequestedAtEpochMs: number | null;
    readonly closedAtEpochMs: number | null;
    readonly code: number | null;
    readonly wasClean: boolean | null;
}

interface ReplicaObservations {
    readonly pressureStartedAtEpochMs: number | null;
    readonly browsers: readonly (readonly BrowserSocketSnapshot[])[];
    readonly server: readonly ApiJsonValue[];
    readonly timings: readonly ApiJsonObject[];
    readonly firstCleanupAtEpochMs: number | null;
}

interface Keepalive extends SocketActivity {
    readonly kind: 'ping' | 'pong';
    readonly socket: number;
}

interface SocketClose extends SocketActivity {
    readonly code: number | null;
    readonly requested: boolean;
}

interface BrowserClose extends SocketClose {
    readonly wasClean: boolean | null;
    readonly position: number;
}

interface ReplicaClosures {
    readonly keepalives: readonly Keepalive[];
    readonly timeline: readonly ActivitySecond[] | null;
    readonly observedAgents: number;
    readonly serverOpens: number;
    readonly serverCloses: readonly ServerClose[];
    readonly serverTraffic: ServerTraffic;
    readonly browserCloses: readonly BrowserClose[];
    readonly formation: DurationSummary;
}

interface Pressure {
    backpressured: number;
    drains: number;
    dropped: number;
    sendErrors: number;
}
interface ServerTraffic extends Pressure {
    readonly sendingSockets: number;
}
interface ServerClose extends SocketClose, Pressure {
    readonly socket: number;
}

interface SocketObservation {
    readonly kind: ApiJsonValue | undefined;
    readonly socket: number;
    readonly atEpochMs: number;
    readonly code: number | null;
    readonly lastActivityAtEpochMs: ApiJsonValue | undefined;
}

// Clocks share a local host. Socket ordinals belong to the API process only.
// Neither timestamps nor close codes establish cross-process identity.
export function computeSocketClosures(input: ReplicaObservations): ReplicaClosures | null {
    const { firstCleanupAtEpochMs: cutoff, browsers } = input;
    if (cutoff === null) {
        return null;
    }
    const timeline = new SocketTimeline(input.pressureStartedAtEpochMs, cutoff);
    const browserCloses: BrowserClose[] = [];
    browsers.forEach((sockets, position) => {
        for (const socket of sockets) {
            timeline.browser(socket.sent, socket.received);
            const { closedAtEpochMs, code, wasClean, closeRequestedAtEpochMs } = socket;
            if (closedAtEpochMs !== null && closedAtEpochMs < cutoff) {
                browserCloses.push({
                    ...timeline.activity(closedAtEpochMs, socket.lastActivityAtEpochMs, socket.openedAtEpochMs),
                    position,
                    code,
                    wasClean,
                    requested: closeRequestedAtEpochMs !== null && closeRequestedAtEpochMs <= closedAtEpochMs
                });
            }
        }
    });
    const durations = input.timings.flatMap((row) =>
        row.component === 'http' && row.operation === 'request' && row.method === 'GET' &&
            typeof row.path === 'string' && row.path.endsWith('/formation') && typeof row.atEpochMs === 'number' &&
            row.atEpochMs < cutoff && typeof row.durationMs === 'number'
            ? [row.durationMs]
            : []
    );
    return {
        observedAgents:
            browsers.filter((sockets) => sockets.some((s) => s.openedAtEpochMs !== null && s.openedAtEpochMs < cutoff))
                .length,
        browserCloses,
        formation: computeDurationSummary(durations),
        ...serverEvidence(input.server, timeline),
        timeline: timeline.seconds
    };
}

function emptyPressure(): Pressure {
    return { backpressured: 0, drains: 0, dropped: 0, sendErrors: 0 };
}

function serverEvidence(
    rows: readonly ApiJsonValue[],
    timeline: SocketTimeline
): Pick<ReplicaClosures, 'serverOpens' | 'serverCloses' | 'serverTraffic' | 'keepalives'> {
    const keepalives: Keepalive[] = [];
    const opens = new Map<number, number>();
    const requests = new Set<number>();
    const sending = new Set<number>();
    const pressure = new Map<number, Pressure>();
    const serverCloses: ServerClose[] = [];
    const totals = emptyPressure();
    for (const row of rows) {
        const { kind, socket, atEpochMs, code, lastActivityAtEpochMs } = toSocketObservation(row);
        if (atEpochMs >= timeline.cutoff) {
            continue;
        }
        if (kind === 'ping' || kind === 'pong') {
            const activity = timeline.activity(atEpochMs, lastActivityAtEpochMs, opens.get(socket) ?? null);
            keepalives.push({ kind, socket, ...activity });
            continue;
        }
        const counts = pressure.get(socket) ?? emptyPressure();
        pressure.set(socket, counts);
        if (kind === 'sent' || kind === 'backpressure') {
            sending.add(socket);
            timeline.api(socket, atEpochMs, 'apiSent');
        }
        if (kind === 'received') {
            timeline.api(socket, atEpochMs, 'apiReceived');
        }
        else if (kind === 'open') {
            opens.set(socket, atEpochMs);
        }
        else if (kind === 'close-requested') {
            requests.add(socket);
        }
        else if (kind === 'close') {
            // Application traffic excludes protocol keepalives. Silence alone cannot identify a timeout.
            serverCloses.push({
                socket,
                code,
                requested: requests.has(socket),
                ...timeline.activity(atEpochMs, lastActivityAtEpochMs, opens.get(socket) ?? null),
                ...counts
            });
        }
        else if (kind !== 'sent') {
            const key = pressureCounter(kind);
            totals[key]++;
            counts[key]++;
        }
    }
    return {
        keepalives,
        serverOpens: opens.size,
        serverCloses,
        serverTraffic: { ...totals, sendingSockets: sending.size }
    };
}

function pressureCounter(kind: ApiJsonValue | undefined): keyof Pressure {
    switch (kind) {
        case 'drain':
            return 'drains';
        case 'backpressure':
            return 'backpressured';
        case 'dropped':
            return 'dropped';
        case 'send-error':
            return 'sendErrors';
        default:
            throw new Error('Unexpected socket event');
    }
}

function toSocketObservation(row: ApiJsonValue): SocketObservation {
    if (!isApiJsonObject(row)) {
        throw new Error('Invalid socket event');
    }
    const { kind, socket, atEpochMs, code, lastActivityAtEpochMs } = row;
    if (
        typeof socket !== 'number' || typeof atEpochMs !== 'number' || (code !== null && typeof code !== 'number')
    ) {
        throw new Error('Invalid socket observation');
    }
    return { kind, socket, atEpochMs, code, lastActivityAtEpochMs };
}
