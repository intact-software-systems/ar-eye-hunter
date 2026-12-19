import { expect, test, type JSHandle, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { RallarRtcPeerStatus } from '@shared-web/browser/rtc-diagnostics/rallar-rtc-diagnostics-contracts.ts';

import { createUniqueRegisteredUser } from './create-unique-registered-user.ts';
import { expectFullStackApiReady, loginThroughUi, readFullStackConfig, uniqueSuffix } from './full-stack-helpers.ts';

/** One native connection the page created, as the init script saw it. */
interface NativeConnectionRecord {
    readonly createdAtEpochMs: number;
    readonly connectedAtEpochMs: number | null;
    readonly connectionState: string;
    readonly signalingState: string;
    readonly refusedOffer: boolean;
    readonly dataChannelCount: number;
    readonly negotiationNeededCount: number;
    readonly localDescriptionCount: number;
}

interface RefusedOfferObservation {
    readonly refusedOfferCount: number;
    readonly refusedAtEpochMs: number | null;
    readonly connections: readonly NativeConnectionRecord[];
}

interface LifecycleRecord {
    readonly kind: string;
    readonly atEpochMs: number;
    readonly peerId?: string;
    readonly signalKind?: string;
    readonly reason?: string;
}

interface RoomPeerProbe {
    readonly sessionId: string;
    readonly lifecycle: LifecycleRecord[];
    cleanup(): Promise<void>;
}

interface RoomReadiness {
    readonly state: string;
    readonly readyPeerIds: readonly string[];
    readonly reason: string | null;
    readonly startedAtEpochMs: number;
    readonly settledAtEpochMs: number;
    /** The page's RTC peers when the wait settled, for the observation file. */
    readonly peers: readonly RallarRtcPeerStatus[];
}

/** The page-global the init script installs; armed on the offering page only. */
interface RefusedOfferProbe {
    armed: boolean;
    read(): RefusedOfferObservation;
}

const config = readFullStackConfig();
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const rallarModuleUrl = `/@fs${path.join(repoRoot, 'packages/shared-web/browser/rallar.ts')}`;

/** The lane's RTC readiness budget (CONNECT_READINESS_TIMEOUT_MS) and the establishment timeout it used to meet. */
const RTC_READINESS_BUDGET_MS = 30_000;
/** A re-dial on a fresh connection forms the pair in seconds; half the budget still separates it from the timeout. */
const RECOVERED_READINESS_LIMIT_MS = RTC_READINESS_BUDGET_MS / 2;

/**
 * Hosted run 50354920816 met Chromium refusing the offering side's `setLocalDescription()` with "Fingerprint provided
 * but no identity available". Why the browser had no DTLS identity is not reproduced here: the init script injects
 * the refusal once, at the native seam, so `QRtcPeerConnection` and everything above it run unchanged.
 */
function installRefusedOfferProbe(): void {
    const NativeRtcPeerConnection = window.RTCPeerConnection;
    const nativeSetLocalDescription = NativeRtcPeerConnection.prototype.setLocalDescription;
    const nativeCreateDataChannel = NativeRtcPeerConnection.prototype.createDataChannel;
    const connections: Array<{ readonly native: RTCPeerConnection; record: NativeConnectionRecord; }> = [];
    let refusedOfferCount = 0;
    let refusedAtEpochMs: number | null = null;
    const probe: RefusedOfferProbe = {
        armed: false,
        read: () => ({
            refusedOfferCount,
            refusedAtEpochMs,
            connections: connections.map(({ native, record }) => ({
                ...record,
                connectionState: native.connectionState,
                signalingState: native.signalingState
            }))
        })
    };
    Object.defineProperty(window, '__rallarRefusedOfferProbe', { value: probe });
    const count = (
        native: RTCPeerConnection,
        field: 'dataChannelCount' | 'negotiationNeededCount' | 'localDescriptionCount'
    ) => {
        const entry = connections.find((candidate) => candidate.native === native);
        if (entry) {
            entry.record = { ...entry.record, [field]: entry.record[field] + 1 };
        }
    };
    NativeRtcPeerConnection.prototype.createDataChannel = function (
        this: RTCPeerConnection,
        ...args: Parameters<RTCPeerConnection['createDataChannel']>
    ): RTCDataChannel {
        count(this, 'dataChannelCount');
        return Reflect.apply(nativeCreateDataChannel, this, args);
    };
    NativeRtcPeerConnection.prototype.setLocalDescription = function (
        this: RTCPeerConnection,
        description?: RTCLocalSessionDescriptionInit
    ): Promise<void> {
        count(this, 'localDescriptionCount');
        // The implicit form on a stable connection is the one that creates an offer.
        if (probe.armed && refusedOfferCount === 0 && description === undefined && this.signalingState === 'stable') {
            refusedOfferCount++;
            refusedAtEpochMs = Date.now();
            const entry = connections.find(({ native }) => native === this);
            if (entry) {
                entry.record = { ...entry.record, refusedOffer: true };
            }
            return Promise.reject(
                new DOMException(
                    'Failed to execute \'setLocalDescription\' on \'RTCPeerConnection\': Failed to set local offer sdp: Fingerprint provided but no identity available.',
                    'OperationError'
                )
            );
        }
        return Reflect.apply(nativeSetLocalDescription, this, description === undefined ? [] : [description]);
    };
    window.RTCPeerConnection = class extends NativeRtcPeerConnection {
        constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) {
            super(...args);
            const record: NativeConnectionRecord = {
                createdAtEpochMs: Date.now(),
                connectedAtEpochMs: null,
                connectionState: this.connectionState,
                signalingState: this.signalingState,
                refusedOffer: false,
                dataChannelCount: 0,
                negotiationNeededCount: 0,
                localDescriptionCount: 0
            };
            const entry = { native: this, record };
            connections.push(entry);
            this.addEventListener('negotiationneeded', () => count(this, 'negotiationNeededCount'));
            this.addEventListener('connectionstatechange', () => {
                if (this.connectionState === 'connected' && entry.record.connectedAtEpochMs === null) {
                    entry.record = { ...entry.record, connectedAtEpochMs: Date.now() };
                }
            });
        }
    };
}

async function openRoomPeerProbe(page: Page): Promise<JSHandle<RoomPeerProbe>> {
    return await page.evaluateHandle(async ({ apiBaseUrl, moduleUrl }) => {
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
        rallar.configure({ apiBaseUrl });
        rallar.setDefaults({ applicationId: 'ar-eye-hunter', workspaceId: 'default' });
        const lifecycle: LifecycleRecord[] = [];
        const unsubscribe = rallar.rtc.onLifecycle((event) => {
            lifecycle.push({
                kind: event.kind,
                atEpochMs: event.atEpochMs,
                ...(event.peerId === undefined ? {} : { peerId: event.peerId }),
                ...(event.signaling === undefined
                    ? {}
                    : { signalKind: event.signaling.signalKind, reason: event.signaling.reason })
            });
        });
        await rallar.connect({ timeoutMs: 20_000 });
        await rallar.ws.waitForOpen({ timeoutMs: 20_000 });
        const session = rallar.session();
        if (!session) {
            throw new Error('Expected a Rallar session after connect.');
        }
        return {
            sessionId: session.sessionId,
            lifecycle,
            cleanup: async () => {
                unsubscribe();
                await rallar.disconnect();
            }
        };
    }, { apiBaseUrl: config.apiBaseUrl, moduleUrl: rallarModuleUrl });
}

async function waitForRoomReadiness(page: Page, groupId: string): Promise<RoomReadiness> {
    return await page.evaluate(async ({ moduleUrl, groupId, timeoutMs }) => {
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
        const startedAtEpochMs = Date.now();
        const readiness = await rallar.rtc.waitForRoom(groupId, { connect: true, minReadyPeers: 1, timeoutMs });
        return {
            state: readiness.rtc.state,
            readyPeerIds: readiness.rtc.readyPeerIds,
            reason: readiness.rtc.reason ?? null,
            startedAtEpochMs,
            settledAtEpochMs: Date.now(),
            peers: rallar.rtc.status().peers
        };
    }, { moduleUrl: rallarModuleUrl, groupId, timeoutMs: RTC_READINESS_BUDGET_MS });
}

async function readRefusedOfferObservation(page: Page): Promise<RefusedOfferObservation> {
    return await page.evaluate(() =>
        (window as unknown as { __rallarRefusedOfferProbe: RefusedOfferProbe; }).__rallarRefusedOfferProbe.read()
    );
}

test.describe('full-stack RTC refused local offer', () => {
    test.skip(!config.enabled, config.skipReason);

    test('re-dials a fresh native connection at once when the offering side refuses its first offer', async ({
        browser,
        page,
        request
    }, testInfo) => {
        test.setTimeout(150_000);
        await expectFullStackApiReady(request, config);
        const suffix = uniqueSuffix();
        const contextB = await browser.newContext();
        const pageB = await contextB.newPage();
        const probes: JSHandle<RoomPeerProbe>[] = [];
        try {
            await Promise.all([
                page.addInitScript(installRefusedOfferProbe),
                pageB.addInitScript(installRefusedOfferProbe)
            ]);
            await loginThroughUi({
                page,
                config,
                user: createUniqueRegisteredUser(config.userA, 'offer-a'),
                suffix: `offer-a-${suffix}`,
                registerBeforeLogin: true
            });
            await loginThroughUi({
                page: pageB,
                config,
                user: createUniqueRegisteredUser(config.userB, 'offer-b'),
                suffix: `offer-b-${suffix}`,
                registerBeforeLogin: true
            });
            const probeA = await openRoomPeerProbe(page);
            probes.push(probeA);
            const probeB = await openRoomPeerProbe(pageB);
            probes.push(probeB);
            const sessionA = await probeA.evaluate((probe) => probe.sessionId);
            const sessionB = await probeB.evaluate((probe) => probe.sessionId);

            // The impolite side (the greater session id) makes the offer; only its first offer is refused.
            const [offering, answering] = sessionA > sessionB
                ? [{ page, sessionId: sessionA, probe: probeA }, { page: pageB, sessionId: sessionB, probe: probeB }]
                : [{ page: pageB, sessionId: sessionB, probe: probeB }, { page, sessionId: sessionA, probe: probeA }];
            await offering.page.evaluate(() => {
                (window as unknown as { __rallarRefusedOfferProbe: RefusedOfferProbe; }).__rallarRefusedOfferProbe
                    .armed = true;
            });

            const groupId = await page.evaluate(async ({ moduleUrl, roomName }) => {
                const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
                const snapshot = await rallar.rooms.create({
                    displayName: roomName,
                    timeoutMs: 20_000,
                    joinMode: 'open',
                    maxAttempts: 3
                });
                return snapshot.group.groupId;
            }, { moduleUrl: rallarModuleUrl, roomName: `Refused Offer Room ${suffix}` });
            await pageB.evaluate(async ({ moduleUrl, groupId }) => {
                const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(moduleUrl);
                await rallar.rooms.join(groupId, { timeoutMs: 20_000, maxAttempts: 3 });
            }, { moduleUrl: rallarModuleUrl, groupId });

            const [offeringReadiness, answeringReadiness] = await Promise.all([
                waitForRoomReadiness(offering.page, groupId),
                waitForRoomReadiness(answering.page, groupId)
            ]);
            const native = await readRefusedOfferObservation(offering.page);
            const offeringLifecycle = await offering.probe.evaluate((probe) => probe.lifecycle);
            const refusedAt = native.refusedAtEpochMs ?? Number.NaN;
            const measured = {
                offeringSessionId: offering.sessionId,
                answeringSessionId: answering.sessionId,
                refusalToOfferingReadyMs: offeringReadiness.settledAtEpochMs - refusedAt,
                refusalToAnsweringReadyMs: answeringReadiness.settledAtEpochMs - refusedAt,
                offeringWaitMs: offeringReadiness.settledAtEpochMs - offeringReadiness.startedAtEpochMs,
                answeringWaitMs: answeringReadiness.settledAtEpochMs - answeringReadiness.startedAtEpochMs,
                offeringReadiness,
                answeringReadiness,
                native,
                offeringLifecycle
            };
            const observationPath = testInfo.outputPath('refused-local-offer-observation.json');
            await writeFile(observationPath, JSON.stringify(measured, null, 2));
            await testInfo.attach('refused-local-offer-observation', {
                path: observationPath,
                contentType: 'application/json'
            });
            console.log(
                `refused local offer: offering ready ${measured.refusalToOfferingReadyMs} ms and answering ready ${measured.refusalToAnsweringReadyMs} ms after the refusal; native connections ${native.connections.length}`
            );

            expect(native.refusedOfferCount).toBe(1);
            expect(offeringLifecycle).toContainEqual(expect.objectContaining({
                kind: 'signaling-failed',
                peerId: answering.sessionId,
                signalKind: 'offer'
            }));
            const refusedIndex = native.connections.findIndex((connection) => connection.refusedOffer);
            expect(refusedIndex).toBeGreaterThanOrEqual(0);
            expect(native.connections[refusedIndex]?.signalingState).toBe('closed');
            const redialed = native.connections.slice(refusedIndex + 1);
            expect(redialed.some((connection) => connection.connectedAtEpochMs !== null)).toBe(true);
            expect({ state: offeringReadiness.state, readyPeerIds: offeringReadiness.readyPeerIds }).toEqual({
                state: 'open',
                readyPeerIds: [answering.sessionId]
            });
            expect({ state: answeringReadiness.state, readyPeerIds: answeringReadiness.readyPeerIds }).toEqual({
                state: 'open',
                readyPeerIds: [offering.sessionId]
            });
            expect(measured.refusalToOfferingReadyMs).toBeLessThan(RECOVERED_READINESS_LIMIT_MS);
            expect(measured.refusalToAnsweringReadyMs).toBeLessThan(RECOVERED_READINESS_LIMIT_MS);
        }
        finally {
            try {
                const cleanup = await Promise.allSettled(probes.map(async (probe) => {
                    await probe.evaluate((opened) => opened.cleanup());
                }));
                const failures = cleanup.filter((result) => result.status === 'rejected').map((result) =>
                    result.reason
                );
                if (failures.length > 0) {
                    throw new AggregateError(failures, 'RTC probe cleanup failed.');
                }
            }
            finally {
                await Promise.all([...probes.map(async (probe) => await probe.dispose()), contextB.close()]);
            }
        }
    });
});
