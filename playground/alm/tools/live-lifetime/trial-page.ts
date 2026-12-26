import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { StretchRule, type StretchBounds } from './stretch-rule.ts';

/** Runs in each player's page and drives the product's own browser object; nothing of ALM is replaced here. */

type Carrier = 'ws' | 'rtc' | 'rtc-with-ws-fallback';

interface TrialPayload {
    readonly label: string;
    readonly n: number;
    readonly atMs: number;
    readonly fill: string;
}

export interface TrialArrival {
    readonly label: string;
    readonly from: string;
    readonly n: number;
    readonly sentAtMs: number;
    readonly atMs: number;
    readonly carrier: string;
}

export interface TrialPageRecord {
    readonly sessionId: string;
    readonly sent: readonly Readonly<{ label: string; n: number; atMs: number; ttlMs: number; msgId?: string; }>[];
    readonly arrivals: readonly TrialArrival[];
    /** Every admission of a value of the trial, by its outcome and reason. */
    readonly admissions: readonly Readonly<{
        msgId: string;
        origin: string | undefined;
        hop: string | null;
        carrier: string;
        outcome: string;
        reason: string;
        atMs: number;
    }>[];
    /** Controls that crossed this page's connections, by direction, carrier and what they say. */
    readonly controls: Readonly<Record<string, number>>;
    readonly handleStates: Readonly<Record<string, number>>;
    /** Of the page's server clock: how far its latest bound is ahead of the machine's own clock, and its width. */
    readonly clock: readonly Readonly<{ atMs: number; latestAheadMs: number; earliestAheadMs: number; }>[];
    readonly bufferedMax: number;
    /** What ALM did not hand to a peer channel, and why. */
    readonly handoffRefusals: readonly Readonly<{ atMs: number; reason: string; }>[];
    readonly reports: Readonly<{ sent: number; bytes: number; received: number; }>;
}

/** What one player tells all others of the values it got; keys and times are cut short to keep the report small. */
interface TrialReport {
    readonly label: string;
    readonly asOfMs: number;
    /** `<key>:<ms before asOfMs>:<1 arrived, 0 refused>` of every sender's values, joined by commas. */
    readonly outcomes: string;
}

const TOPIC = 'app.lifetime.trial';
const TYPE = 'app.lifetime.trial.v1';
const REPORT_TOPIC = 'app.lifetime.report';
const REPORT_TYPE = 'app.lifetime.report.v1';
const REPORT_EVERY_MS = 500;
/** Each outcome is told twice, so that one lost report costs nothing. */
const REPORT_SPAN_MS = 1000;
const toKey = (msgId: string): string => msgId.slice(-8);
const nowMs = (): number => performance.timeOrigin + performance.now();

const sent: { label: string; n: number; atMs: number; ttlMs: number; msgId?: string; }[] = [];
const arrivals: TrialArrival[] = [];
const admissions: Record<string, unknown>[] = [];
const controls: Record<string, number> = {};
const handleStates: Record<string, number> = {};
const clock: Record<string, number>[] = [];
const channels = new Set<RTCDataChannel>();
const handoffRefusals: { atMs: number; reason: string; }[] = [];
const outcomes: { key: string; atMs: number; arrived: boolean; }[] = [];
const reports = { sent: 0, bytes: 0, received: 0 };
let stretching: { label: string; rule: StretchRule; } | undefined;
let bufferedMax = 0;
let stopSending = (): void => {};
let roomRef: GroupRef | undefined;

function countControl(direction: string, carrier: string, frame: unknown): void {
    if (typeof frame !== 'string') {
        return;
    }
    for (const kind of frame.matchAll(/al.control.(ack|nack|repair|receipt|ordering-report)[^"]*/gi)) {
        const reason = /\\?"reason\\?":\\?"([a-z-]+)/.exec(frame)?.[1] ?? '';
        const key = `${direction} ${carrier} ${kind[1]} ${reason}`;
        controls[key] = (controls[key] ?? 0) + 1;
        return;
    }
}

function watchConnections(): void {
    const socketSend = WebSocket.prototype.send;
    const watched = new WeakSet<WebSocket>();
    WebSocket.prototype.send = function (this: WebSocket, frame) {
        if (!watched.has(this)) {
            watched.add(this);
            this.addEventListener('message', (event) => countControl('in', 'ws', event.data));
        }
        countControl('out', 'ws', frame);
        return socketSend.call(this, frame);
    };
    const channelSend = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, frame: never) {
        if (!channels.has(this)) {
            channels.add(this);
            this.addEventListener('message', (event) => countControl('in', 'rtc', event.data));
        }
        countControl('out', 'rtc', frame);
        return channelSend.call(this, frame);
    };
}

function readLatestServerMs(): number | undefined {
    return rallar.advanced.middleware().serverTime.readWindow().right?.latestEpochMs;
}

async function open(input: Readonly<{ apiBaseUrl: string; username: string; }>): Promise<string> {
    watchConnections();
    await rallar.setup({
        apiBaseUrl: input.apiBaseUrl,
        applicationId: 'lifetime-trial',
        workspaceId: 'lifetime-trial',
        start: { connect: false, restoreSession: false },
        diagnosticsPorts: {
            outboundDiagnostics: (event) => {
                if (event.kind === 'rtc-handoff-refusal') {
                    handoffRefusals.push({ atMs: nowMs(), reason: event.reason });
                }
            },
            inboundDiagnostics: (event) => {
                if (event.kind === 'admission-outcome' && event.typeId === TYPE) {
                    const { msgId, senderId, fromPeerId, carrier, outcome, reason } = event as typeof event & {
                        senderId?: string;
                    };
                    admissions.push({
                        msgId,
                        origin: senderId,
                        hop: fromPeerId,
                        carrier,
                        outcome,
                        reason,
                        atMs: nowMs()
                    });
                    const atMs = readLatestServerMs();
                    if (atMs !== undefined) {
                        outcomes.push({ key: toKey(msgId), atMs, arrived: outcome === 'committed' });
                    }
                }
            }
        }
    });
    const login = await rallar.auth.registerAndLogin({ username: input.username, password: 'trial-secret-1' });
    await rallar.connect();
    return (login as unknown as { sessionId?: string; }).sessionId ?? rallar.session()!.sessionId;
}

async function createRoom(name: string): Promise<GroupRef> {
    const room = await rallar.rooms.create({ groupId: name, displayName: name, joinMode: 'open' });
    roomRef = (room as unknown as { groupRef?: GroupRef; }).groupRef ??
        { applicationId: 'lifetime-trial', workspaceId: 'lifetime-trial', groupId: name } as GroupRef;
    return roomRef;
}

function openChannel(ref: GroupRef) {
    return rallar.messages.room<TrialPayload>({
        roomRef: ref,
        topicId: TOPIC,
        typeId: TYPE,
        purpose: 'live',
        access: 'members',
        publication: { cadenceMs: 20, retainNewest: 1, drain: { messages: 8, bytes: 262_144 } }
    });
}

function openReportChannel(ref: GroupRef) {
    return rallar.messages.room<TrialReport>({
        roomRef: ref,
        topicId: REPORT_TOPIC,
        typeId: REPORT_TYPE,
        purpose: 'live',
        access: 'members',
        publication: { cadenceMs: 20, retainNewest: 1, drain: { messages: 8, bytes: 262_144 } }
    });
}

/** Runs only while a segment stretches, so that no other lifetime pays for the reports. */
function startReporting(label: string): () => void {
    const channel = openReportChannel(roomRef!);
    const timer = setInterval(() => {
        const asOfMs = readLatestServerMs();
        if (asOfMs === undefined) {
            return;
        }
        const report: TrialReport = {
            label,
            asOfMs,
            outcomes: outcomes.filter(({ atMs }) => atMs > asOfMs - REPORT_SPAN_MS)
                .map(({ key, atMs, arrived }) => `${key}:${Math.round(asOfMs - atMs)}:${arrived ? 1 : 0}`).join(',')
        };
        reports.sent += 1;
        reports.bytes += JSON.stringify(report).length;
        void channel.send(report, { resourceId: `report-${reports.sent}`, ttlMs: 2000, strategy: 'ws' })
            .catch(() => {});
    }, REPORT_EVERY_MS);
    return () => clearInterval(timer);
}

function noteReport(report: TrialReport, receiver: string): void {
    reports.received += 1;
    if (stretching?.label !== report.label) {
        return;
    }
    const told = report.outcomes.split(',').filter((entry) => entry !== '');
    stretching.rule.noteReport({
        receiver,
        asOfMs: report.asOfMs,
        outcomes: told.map((entry) => {
            const [key, agoMs, arrived] = entry.split(':');
            return { key, atMs: report.asOfMs - Number(agoMs), arrived: arrived === '1' };
        })
    });
}

async function enter(ref: GroupRef): Promise<void> {
    const entered = await rallar.rooms.enter(ref);
    roomRef = entered.roomRef;
    const channel = openChannel(roomRef);
    const note = (payload: TrialPayload, message: { senderId: string; transport: string; }): void => {
        arrivals.push({
            label: payload.label,
            from: message.senderId,
            n: payload.n,
            sentAtMs: payload.atMs,
            atMs: nowMs(),
            carrier: message.transport
        });
    };
    channel.onRtc(note);
    channel.onWs(note);
    openReportChannel(roomRef).onWs((report, message) => noteReport(report, message.senderId));
    setInterval(() => {
        const window = rallar.advanced.middleware().serverTime.readWindow().right;
        if (window !== undefined) {
            const atMs = nowMs();
            clock.push({
                atMs,
                latestAheadMs: window.latestEpochMs - atMs,
                earliestAheadMs: window.earliestEpochMs - atMs
            });
        }
    }, 1000);
    setInterval(() => {
        channels.forEach(({ bufferedAmount }) => bufferedMax = Math.max(bufferedMax, bufferedAmount));
    }, 50);
}

function getStatus(): Readonly<{ activePeers: readonly string[]; }> {
    return { activePeers: rallar.rtc.activePeerIds() };
}

type TrialLifetime = Readonly<{ kind: 'fixed'; ttlMs: number; }> | Readonly<{ kind: 'stretch'; }> & StretchBounds;

interface TrialStart {
    readonly label: string;
    readonly carrier: Carrier;
    readonly lifetime: TrialLifetime;
    readonly intervalMs: number;
    readonly fillBytes: number;
    readonly randomFill: boolean;
}

function start(input: TrialStart): void {
    const channel = openChannel(roomRef!);
    const toFill = (): string =>
        input.randomFill
            ? btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(input.fillBytes * 3 / 4))))
            : 'x'.repeat(input.fillBytes);
    const { lifetime } = input;
    const rule = lifetime.kind === 'stretch' ? new StretchRule(lifetime) : undefined;
    stretching = rule === undefined ? undefined : { label: input.label, rule };
    const stopReporting = rule === undefined ? undefined : startReporting(input.label);
    let n = 0;
    const timer = setInterval(() => {
        const atMs = nowMs();
        n += 1;
        const ttlMs = lifetime.kind === 'fixed' ? lifetime.ttlMs : Math.round(rule!.getTtlMs());
        const startMs = readLatestServerMs();
        const value: typeof sent[number] = { label: input.label, n, atMs, ttlMs };
        sent.push(value);
        void channel.send({ label: input.label, n, atMs, fill: toFill() }, {
            resourceId: 'pose',
            ttlMs,
            strategy: input.carrier
        }).then(async (handle) => {
            value.msgId = handle.msgId;
            if (startMs !== undefined) {
                rule?.noteSent(toKey(handle.msgId), startMs, ttlMs);
            }
            const end = await handle.wait({ timeoutMs: 4000 });
            const { state } = end.lifecycle;
            const key = `${input.label} ${state}`;
            handleStates[key] = (handleStates[key] ?? 0) + 1;
        }).catch((error: Error) => {
            const key = `${input.label} threw ${error.message.slice(0, 80)}`;
            handleStates[key] = (handleStates[key] ?? 0) + 1;
        });
    }, input.intervalMs);
    stopSending = () => {
        clearInterval(timer);
        stopReporting?.();
    };
}

const trial = {
    open,
    createRoom,
    enter,
    getStatus,
    start,
    stop: () => stopSending(),
    read: () => ({
        sessionId: rallar.session()!.sessionId,
        sent,
        arrivals,
        admissions,
        controls,
        handleStates,
        clock,
        bufferedMax,
        handoffRefusals,
        reports,
        linkEstimates: rallar.messages.readLinkEstimateDiagnostics(),
        congestion: rallar.messages.readUsage()
    })
};

export type TrialPage = typeof trial;

declare global {
    interface Window {
        trial: TrialPage;
    }
}

window.trial = trial;
