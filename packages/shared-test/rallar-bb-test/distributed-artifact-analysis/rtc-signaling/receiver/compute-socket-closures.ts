import { isApiJsonObject, type ApiJsonObject, type ApiJsonValue } from '../../../../../shared/api/api-json-value.ts';
import { computeDurationSummary, type DurationSummary } from '../../mixed-rtc/timing/compute-duration-summary.ts';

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

interface SocketClose {
    readonly ageMs: number | null;
    readonly afterPressureMs: number | null;
    readonly quietMs: number | null;
    readonly atEpochMs: number;
    readonly code: number | null;
    readonly requested: boolean;
}

interface BrowserClose extends SocketClose {
    readonly wasClean: boolean | null;
    readonly position: number;
}

interface ReplicaClosures {
    readonly timeline: readonly ActivitySecond[] | null;
    readonly observedAgents: number;
    readonly serverOpens: number;
    readonly serverCloses: readonly ServerClose[];
    readonly serverTraffic: ServerTraffic;
    readonly browserCloses: readonly BrowserClose[];
    readonly formation: DurationSummary;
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
            timeline.browser(socket);
            const { closedAtEpochMs, code, wasClean, closeRequestedAtEpochMs } = socket;
            if (closedAtEpochMs !== null && closedAtEpochMs < cutoff) {
                browserCloses.push({
                    ...timeline.close(closedAtEpochMs, socket.lastActivityAtEpochMs, socket.openedAtEpochMs),
                    position,
                    atEpochMs: closedAtEpochMs,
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

interface Pressure {
    backpressured: number;
    drains: number;
    dropped: number;
    sendErrors: number;
}
interface ServerTraffic extends Pressure {
    readonly sendingSockets: number;
}
interface ServerClose extends SocketClose, Pressure {}

function emptyPressure(): Pressure {
    return { backpressured: 0, drains: 0, dropped: 0, sendErrors: 0 };
}

function serverEvidence(
    rows: readonly ApiJsonValue[],
    timeline: SocketTimeline
): Pick<ReplicaClosures, 'serverOpens' | 'serverCloses' | 'serverTraffic'> {
    const opens = new Map<number, number>();
    const requests = new Set<number>();
    const sending = new Set<number>();
    const pressure = new Map<number, Pressure>();
    const serverCloses: ServerClose[] = [];
    const totals = emptyPressure();
    for (const row of rows) {
        if (!isApiJsonObject(row)) {
            throw new Error('Invalid socket event');
        }
        const { kind, socket, atEpochMs, code, lastActivityAtEpochMs } = row;
        if (
            typeof socket !== 'number' || typeof atEpochMs !== 'number' || (code !== null && typeof code !== 'number')
        ) {
            throw new Error('Invalid socket observation');
        }
        if (atEpochMs >= timeline.cutoff) {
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
                atEpochMs,
                code,
                requested: requests.has(socket),
                ...timeline.close(atEpochMs, lastActivityAtEpochMs, opens.get(socket) ?? null),
                ...counts
            });
        }
        else if (kind !== 'sent') {
            const key = pressureCounter(kind);
            totals[key]++;
            counts[key]++;
        }
    }
    return { serverOpens: opens.size, serverCloses, serverTraffic: { ...totals, sendingSockets: sending.size } };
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

interface ActivitySecond {
    readonly secondStartAfterPressureMs: number;
    browserSent: number;
    browserReceived: number;
    apiSent: number;
    apiReceived: number;
}

// Count active sockets, never infer delivery. Include the entire UTC second containing onset,
// so the first bin can start before pressure. Clip the last bin strictly at first cleanup.
class SocketTimeline {
    readonly cutoff: number;
    readonly seconds: ActivitySecond[] | null = null;
    private readonly first: number;
    private readonly pressure: number | null;
    private readonly lastApiSend = new Map<number, number>();

    constructor(pressure: number | null, cutoff: number) {
        this.cutoff = cutoff;
        this.pressure = pressure;
        this.first = Math.floor((pressure ?? cutoff) / 1000);
        if (pressure === null || pressure >= cutoff) {
            return;
        }
        const length = Math.ceil(cutoff / 1000) - this.first;
        if (!Number.isSafeInteger(length) || length > 3600) {
            throw new Error('Unexpected socket pressure window');
        }
        this.seconds = Array.from({ length }, (_, index) => ({
            secondStartAfterPressureMs: (this.first + index) * 1000 - pressure,
            browserSent: 0,
            browserReceived: 0,
            apiSent: 0,
            apiReceived: 0
        }));
    }

    browser(socket: BrowserSocketSnapshot): void {
        for (const at of socket.sent) {
            this.count(at, 'browserSent');
        }
        for (const at of socket.received) {
            this.count(at, 'browserReceived');
        }
    }

    api(socket: number, at: number, direction: 'apiSent' | 'apiReceived'): void {
        // Backpressure reports may repeat in one second even though ordinary sends are sampled.
        if (direction === 'apiSent') {
            const second = Math.floor(at / 1000);
            if (this.lastApiSend.get(socket) === second) {
                return;
            }
            this.lastApiSend.set(socket, second);
        }
        this.count(at, direction);
    }

    private count(at: number, direction: Exclude<keyof ActivitySecond, 'secondStartAfterPressureMs'>): void {
        const bin = this.seconds?.[Math.floor(at / 1000) - this.first];
        if (bin && at < this.cutoff) {
            bin[direction]++;
        }
    }

    close(
        at: number,
        last: ApiJsonValue | undefined,
        opened: number | null
    ): Pick<SocketClose, 'ageMs' | 'quietMs' | 'afterPressureMs'> {
        return {
            ageMs: elapsedMs(at, opened),
            quietMs: elapsedMs(at, last),
            afterPressureMs: this.pressure === null ? null : at - this.pressure
        };
    }
}

function elapsedMs(at: number, since: ApiJsonValue | undefined): number | null {
    return typeof since === 'number' && since <= at ? at - since : null;
}
