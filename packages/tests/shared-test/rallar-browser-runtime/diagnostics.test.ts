import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    createBlackBoxRallarRuntime,
    type BlackBoxRallarRuntimeInstallationTarget
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime.ts';
import { BlackBoxRallarOrderedTrackRate } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-ordered-track-rate.ts';
import { BlackBoxRallarPublicationLimits } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-publication-limits.ts';
import { BlackBoxRallarVolatileLimits } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/black-box-rallar-volatile-limits.ts';
import { installSpaBrowserRallarEventBridge } from '@shared-test/rallar-bb-test/browser-rallar-runtime-bridge.ts';
import type { RallarBlackBoxBrowserRallarEvent } from '@shared-test/rallar-bb-test/browser/browser-command-contracts.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import { toRallarBlackBoxRuntimeDiagnostic } from '@shared-test/rallar-bb-test/diagnostics.ts';
import { decodeRecord } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import type { RallarPageReloadSignal } from '@shared-web/browser/page-reload/rallar-page-reload-facade.ts';
import {
    emitBrowserStateReadDiagnostic,
    type BrowserStateReadDiagnosticEvent
} from '@shared-web/browser/state-read/diagnostics.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { ALStorageHealth } from '@shared/alm/storage/al-storage-health.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { ObservableValueEventType } from '@shared/cache/RepositoryInterfaces.ts';
import type { GroupStateSnapshotChange } from '@shared/repository/group-state-snapshots-repository.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import { createGroupSnapshot } from '../../shared-server/rallar-system/group-state/snapshot/group-state-snapshot-test-fixtures.ts';
import { SERVER_BUILD_NEWER } from '../../shared-web/page-reload/page-reload-fixtures.ts';
import {
    createReceiptTrackingFixture,
    receiptMessage,
    roomMessage
} from '../../shared/services/receipt-tracking-test-fixture.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import {
    events,
    facade,
    loadRuntime,
    resetFacade,
    topics
} from './browser-rallar-runtime-test-harness.ts';

import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { toTestALAckPayload } from '../../al-control-test-payloads.ts';

beforeEach(() => {
    resetFacade();
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    TestWebSocket.instances.length = 0;
});

it.each(['success', 'failure'] as const)('certifies only no-data connect progress on a real %s attempt', async (outcome) => {
    if (outcome === 'failure') {
        facade.behavior.login.mockRejectedValue(new Error('bad credentials'));
    }
    const recorder = createDefaultRallarBlackBoxBrowserTestRuntime({ routineBrowserDiagnostics: 'disabled' });
    const published: RallarBlackBoxBrowserRallarEvent[] = [];
    const target: BlackBoxRallarRuntimeInstallationTarget = {};
    vi.stubGlobal('window', target);
    const restoreBridge = installSpaBrowserRallarEventBridge({
        receiveRallarBrowserEvent: (event) => {
            published.push(event);
            recorder.receiveRallarBrowserEvent(event);
        }
    });
    const page = createBlackBoxRallarRuntime({
        facade: facade.rallar,
        volatileLimits: new BlackBoxRallarVolatileLimits(),
        publicationLimits: new BlackBoxRallarPublicationLimits(),
        orderedTrackRate: new BlackBoxRallarOrderedTrackRate(),
        targetWindow: target,
        clock: { now: Date.now },
        readDocument: () => ({ timeOrigin: 1_700_000_000_000.25, origin: 'https://runtime.example.test' }),
        delay: async () => undefined
    });
    onTestFinished(async () => {
        try {
            await page.close();
        }
        finally {
            restoreBridge();
        }
    });
    const attempt = page.connect({
        connection: 'certified-progress',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret', almDiagnostics: false }
    });
    if (outcome === 'failure') {
        await expect(attempt).rejects.toThrow('bad credentials');
    }
    else {
        await expect(attempt).resolves.toMatchObject({ status: 'connected', almDiagnostics: false });
    }

    expect(published.filter((event) => event.routineBrowserDiagnostic === true).map((event) => event.topic))
        .toEqual(['rallar.browser.connect_started']);
    const health = await recorder.run({ kind: 'health' });
    expect(health.value).toMatchObject({
        browserDiagnostics: { routineBrowserDiagnostics: 'disabled', omittedRoutineBrowserDiagnostics: 1 },
        stats: { rallar: { connected: outcome === 'success' } }
    });
    if (outcome === 'success') {
        expect(recorder.state().events).toEqual(expect.arrayContaining([
            expect.objectContaining({
                topic: 'rallar.browser.connect_completed',
                payload: expect.objectContaining({ data: expect.objectContaining({ status: 'connected' }) })
            }),
            expect.objectContaining({
                topic: 'rallar.browser.connect.phase_completed',
                payload: expect.objectContaining({ data: expect.objectContaining({ phase: 'rallar-connect', almDiagnostics: false }) })
            })
        ]));
    }
    else {
        expect(recorder.state().events).toEqual(expect.arrayContaining([
            expect.objectContaining({ topic: 'rallar.browser.auth.login_failed', severity: 'error' }),
            expect.objectContaining({ topic: 'rallar.browser.connect_failed', severity: 'error' })
        ]));
    }
});

it('emits auth restore failure diagnostics when no session or credentials exist', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });

    await expect(runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test'
        }
    })).rejects.toThrow('Rallar credentials are required');

    expect(topics()).toEqual(expect.arrayContaining([
        'rallar.browser.auth.restore_started',
        'rallar.browser.auth.restore_failed',
        'rallar.browser.connect.phase_failed',
        'rallar.browser.connect_failed'
    ]));
});

it('emits login failure diagnostics for bad credentials', async () => {
    facade.behavior.login.mockRejectedValue(new Error('bad credentials'));
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });

    await expect(runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'wrong'
        }
    })).rejects.toThrow('bad credentials');

    expect(topics()).toEqual(expect.arrayContaining([
        'rallar.browser.auth.login_started',
        'rallar.browser.auth.login_failed',
        'rallar.browser.connect.phase_failed'
    ]));
});

it('omits browser RTC diagnostics counters from default health snapshots', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });

    await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret',
            transport: 'realtime',
            laneId: 'control-lane'
        }
    });

    const health = await runtime.health();

    expect(facade.records.rtcDiagnosticsReads).toHaveLength(0);
    expect(health).not.toHaveProperty('rtcDiagnostics');
    expect(health).not.toHaveProperty('rtcDiagnosticsError');
});

it('includes browser RTC diagnostics counters in health snapshots when requested', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });

    await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret',
            transport: 'realtime',
            laneId: 'control-lane'
        }
    });

    const health = await runtime.health({ includeRtcDiagnostics: true });

    expect(facade.records.rtcDiagnosticsReads).toContainEqual([{
        laneIds: ['control-lane']
    }]);
    expect(health).toMatchObject({
        rtcDiagnostics: {
            peerCount: 1,
            peers: [{
                peerId: 'peer-1',
                connectionDiagnostics: {
                    connectCallCount: 1,
                    outboundOfferCount: 1,
                    inboundAnswerCount: 1
                }
            }]
        }
    });
});

it('reads the peer-free RTC diagnostics summary when health names no peers', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });

    await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret',
            transport: 'realtime',
            laneId: 'control-lane'
        }
    });

    await runtime.health({ includeRtcDiagnostics: true, rtcDiagnosticsPeerIds: [] });

    // An empty peer list reads no per-peer stats: only the summary counters.
    expect(facade.records.rtcDiagnosticsReads).toEqual([[{ laneIds: ['control-lane'], peerIds: [] }]]);
});

it('bridges relevant browser console warnings into structured diagnostics', async () => {
    const runtime = await loadRuntime();
    const originalWarn = console.warn;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    onTestFinished(() => warnSpy.mockRestore());
    onTestFinished(async () => {
        await runtime.close();
    });

    await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret'
        }
    });

    console.warn('Unhandled WS message: room.unknown');
    console.warn('Received data channel for different data channel name: rtc-data-channel vs rtc-realtime');

    expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({
            kind: 'diagnostic',
            topic: 'rallar.browser.ws.unhandled_message',
            transport: 'ws',
            severity: 'warning',
            data: { pattern: 'unhandled-ws-message', source: 'console.warn' }
        }),
        expect.objectContaining({
            kind: 'diagnostic',
            topic: 'rallar.browser.rtc.data_channel_warning',
            transport: 'realtime',
            severity: 'warning',
            data: { pattern: 'data-channel-name-mismatch', source: 'console.warn' }
        })
    ]));

    await runtime.close();
    warnSpy.mockRestore();
    expect(console.warn).toBe(originalWarn);
});

it('never serializes a native console argument, even a circular one', async () => {
    const runtime = await loadRuntime();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    onTestFinished(() => warnSpy.mockRestore());
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'aliceRtc',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret'
        }
    });

    const circularArgument: object[] = [];
    circularArgument.push(circularArgument);
    console.warn('Unhandled WS message: circular', circularArgument);

    const nativeWarning = warnSpy.mock.calls.at(-1);
    expect(nativeWarning?.[0]).toBe('Unhandled WS message: circular');
    expect(nativeWarning?.[1]).toBe(circularArgument);
    expect(events.at(-1)).toMatchObject({
        kind: 'diagnostic',
        topic: 'rallar.browser.ws.unhandled_message',
        severity: 'warning',
        data: { pattern: 'unhandled-ws-message', source: 'console.warn' }
    });
    expect(JSON.stringify(events.at(-1))).not.toContain('circular');
});

it('emits room join failure diagnostics for permission-style failures', async () => {
    facade.behavior.roomJoin.mockRejectedValue(new Error('forbidden room'));
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });

    await expect(runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'forbidden-room',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret'
        }
    })).rejects.toThrow('forbidden room');

    expect(topics()).toEqual(expect.arrayContaining([
        'rallar.browser.connect.phase_started',
        'rallar.browser.connect.phase_failed',
        'rallar.browser.connect_failed'
    ]));
});

it('emits send failure diagnostics for forbidden targets', async () => {
    facade.behavior.realtimeSend.mockRejectedValue(new Error('forbidden target'));
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });

    await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret'
        }
    });
    await expect(runtime.send({
        roomId: 'room-1',
        peerIds: ['forbidden-session'],
        data: {
            text: 'hello'
        }
    })).rejects.toThrow('forbidden target');

    expect(topics()).toContain('rallar.browser.realtime.send_failed');
});

it('emits expected-session and duplicate-session diagnostics', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });

    await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret',
            expectedSessionId: 'expected-session'
        }
    });
    await runtime.connect({
        connection: 'aliceRtc2',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret',
            expectedSessionId: 'session-1'
        }
    });

    expect(topics()).toEqual(expect.arrayContaining([
        'rallar.browser.session.expected_mismatch',
        'rallar.browser.session.duplicate_detected',
        'rallar.browser.cleanup.unsubscribe_completed'
    ]));
});

it('records an AL outbound admission diagnostics event into the agent event log', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });

    facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.outboundDiagnostics?.({
        kind: 'readiness-probe',
        lane: 'durable',
        workerId: 'worker-1',
        cause: 'own-commit',
        readyAtMs: 'none',
        durationMs: 42
    });

    expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({
            kind: 'diagnostic',
            topic: 'rallar.browser.alm.outbound_diagnostics',
            data: {
                kind: 'readiness-probe',
                lane: 'durable',
                workerId: 'worker-1',
                cause: 'own-commit',
                readyAtMs: 'none',
                durationMs: 42
            }
        })
    ]));
});

it('records a relay\'s refused forward into the agent event log with the message, its type, the outcome and the reason', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });

    facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.outboundDiagnostics?.({
        kind: 'relay-forward-not-enqueued',
        msgId: 'frame-1',
        typeId: 'chat.message.v1',
        outcome: 'skipped',
        reason: 'planner-drop',
        traceId: 'trace-1',
        corrId: 'frame-1'
    });

    expect(events.filter((event) => event.topic === 'rallar.browser.alm.outbound_diagnostics')).toEqual([
        expect.objectContaining({
            kind: 'diagnostic',
            topic: 'rallar.browser.alm.outbound_diagnostics',
            data: {
                kind: 'relay-forward-not-enqueued',
                msgId: 'frame-1',
                typeId: 'chat.message.v1',
                outcome: 'skipped',
                reason: 'planner-drop',
                traceId: 'trace-1',
                corrId: 'frame-1'
            }
        })
    ]);
});

it.each([
    { confirmed: ['b'], unconfirmed: ['c'], complete: false },
    { confirmed: ['b', 'c'], unconfirmed: [], complete: true }
])('records actual receipt confirmation facts for $confirmed into the agent event log', async ({ confirmed, unconfirmed, complete }) => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });
    const diagnosticsSink = facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.outboundDiagnostics;
    expect(diagnosticsSink).toBeDefined();
    const fixture = await createReceiptTrackingFixture({
        serverPeerId: 'server',
        diagnosticsSink,
        settlementSink: (settlement) => {
            if (settlement.kind === 'acknowledgement' && settlement.confirmedRecipientPeerIds.length > 0) {
                Reflect.set(settlement.expectedRecipientPeerIds, '0', 'mutated-expected');
                Reflect.set(settlement.confirmedRecipientPeerIds, '0', 'mutated-confirmed');
                Reflect.set(settlement.unconfirmedRecipientPeerIds, '0', 'mutated-unconfirmed');
                Reflect.set(settlement.confirmedHopPeerIds, '0', 'mutated-confirmed-hop');
                Reflect.set(settlement.unconfirmedHopPeerIds, '0', 'mutated-unconfirmed-hop');
            }
        }
    });
    await fixture.service.enqueueOutboxIfAbsent(roomMessage());
    await fixture.service.acceptIncomingMessage(receiptMessage('admitted', []));
    await fixture.service.acceptIncomingMessage(receiptMessage('complete', confirmed));
    await fixture.service.acceptIncomingMessage(receiptMessage('complete', ['b'], { msgId: 'unsent-message', expectedRecipientPeerIds: ['b', 'c'] }));

    const recorded = JSON.parse(JSON.stringify(events.filter((event) => event.topic === 'rallar.browser.alm.outbound_diagnostics').map((event) => event.data)));
    expect(recorded).toEqual(expect.arrayContaining([
        expect.objectContaining({
            kind: 'receipt-confirmation',
            msgId: 'receipt-complete',
            typeId: 'al.control.receipt.v1',
            targetMsgId: 'room-message-1',
            originPeerId: 'self',
            controlSenderId: 'server',
            snapshotVersion: 7,
            phase: 'complete',
            expectedRecipientPeerIds: ['b', 'c'],
            confirmedRecipientPeerIds: confirmed,
            pendingBefore: expect.objectContaining({ expectedPeerIds: ['b', 'c'], ackedPeerIds: [] }),
            candidateAfter: expect.objectContaining({ expectedPeerIds: ['b', 'c'], ackedPeerIds: confirmed }),
            attempt: 1,
            commitOutcome: 'committed',
            settlement: expect.objectContaining({
                expectedRecipientPeerIds: ['b', 'c'],
                confirmedRecipientPeerIds: confirmed,
                unconfirmedRecipientPeerIds: unconfirmed,
                complete
            })
        }),
        expect.objectContaining({
            kind: 'receipt-confirmation',
            targetMsgId: 'unsent-message',
            pendingBefore: null,
            candidateAfter: null,
            // The sender's one send reads no row its other messages share, so no commit wrote its version row.
            senderVersion: null,
            candidateExpiresAtMs: null,
            settlement: null,
            commitOutcome: 'not-attempted'
        })
    ]));
    expect(JSON.stringify(recorded)).not.toContain('secret');
    await runtime.close();
});

it('records an AL inbound admission diagnostics event into the agent event log', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });

    facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.inboundDiagnostics?.({
        kind: 'admission-outcome',
        workerId: 'al-inbound:worker-1',
        msgId: 'msg-7',
        typeId: 'alm.conformance.delivery-baseline',
        carrier: 'rtc',
        outcome: 'unauthorized',
        reason: 'unauthorized',
        fromPeerId: 'sender-7',
        traceId: 'trace-msg-7',
        corrId: 'msg-7'
    });

    expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({
            kind: 'diagnostic',
            topic: 'rallar.browser.alm.inbound_diagnostics',
            data: {
                kind: 'admission-outcome',
                workerId: 'al-inbound:worker-1',
                msgId: 'msg-7',
                typeId: 'alm.conformance.delivery-baseline',
                carrier: 'rtc',
                outcome: 'unauthorized',
                reason: 'unauthorized',
                fromPeerId: 'sender-7',
                traceId: 'trace-msg-7',
                corrId: 'msg-7'
            }
        })
    ]));
});

it('states on rallar.browser.group_state.applied the revision each raw group change leaves held', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });
    const created = createGroupSnapshot(4, ['session-a']);
    const advanced = createGroupSnapshot(5, ['session-a', 'session-b']);
    const renewed = withSessionLease(advanced, 10_000);
    const reduced: GroupSnapshot = { ...renewed, activeSessions: renewed.activeSessions.slice(0, 1) };
    const sink = facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.groupStateDiagnostics;

    sink?.(toGroupStateChange(ObservableValueEventType.Created, created, undefined));
    sink?.(toGroupStateChange(ObservableValueEventType.Updated, advanced, created));
    sink?.(toGroupStateChange(ObservableValueEventType.Updated, renewed, advanced));
    sink?.(toGroupStateChange(ObservableValueEventType.Updated, reduced, renewed));
    sink?.(toGroupStateChange(ObservableValueEventType.Deleted, reduced, reduced));

    const groupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' };
    expect(events.filter((event) => event.topic === 'rallar.browser.group_state.applied')).toEqual([
        { groupRevision: 4, presenceRevision: 1, activeSessionCount: 1, change: 'held' },
        { groupRevision: 5, presenceRevision: 2, activeSessionCount: 2, change: 'held' },
        { groupRevision: 5, presenceRevision: 2, activeSessionCount: 1, change: 'held' },
        { groupRevision: 5, presenceRevision: 2, activeSessionCount: 1, change: 'removed' }
    ].map((stated) =>
        expect.objectContaining({
            kind: 'diagnostic',
            topic: 'rallar.browser.group_state.applied',
            data: { groupRef, rosterVersion: 1, ...stated }
        })
    ));
});

it('states each failed server-clock renewal on rallar.browser.server_clock.renewal_failed as a warning', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });
    const sink = facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.serverClockDiagnostics;

    sink?.({ code: 'timeout', roundTripMs: undefined, remainingAgeMs: 14_200 });
    sink?.({ code: 'invalid-observation', roundTripMs: 612, remainingAgeMs: 12_900 });

    expect(events.filter((event) => event.topic === 'rallar.browser.server_clock.renewal_failed')).toEqual([
        { code: 'timeout', remainingAgeMs: 14_200 },
        { code: 'invalid-observation', roundTripMs: 612, remainingAgeMs: 12_900 }
    ].map((data) =>
        expect.objectContaining({
            kind: 'diagnostic',
            topic: 'rallar.browser.server_clock.renewal_failed',
            severity: 'warning',
            data
        })
    ));
});

it('records each page reload signal in the run evidence on rallar.browser.page_reload.signal', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    const reclaimed: RallarPageReloadSignal = { reason: 'storage-reclaimed', pageBuild: null };

    facade.pageReload.signal(SERVER_BUILD_NEWER);
    facade.pageReload.signal(reclaimed);

    expect(events.filter((event) => event.topic === 'rallar.browser.page_reload.signal')).toEqual(
        [SERVER_BUILD_NEWER, reclaimed].map((data) =>
            expect.objectContaining({
                kind: 'diagnostic',
                topic: 'rallar.browser.page_reload.signal',
                severity: 'warning',
                data
            })
        )
    );
});

// The black-box page installs the agent runtime only when a run first needs it, after its own facade may have connected.
it('records a page already stale when the runtime is installed once, then each later signal', async () => {
    const reclaimed: RallarPageReloadSignal = { reason: 'storage-reclaimed', pageBuild: null };
    facade.pageReload.signal(SERVER_BUILD_NEWER);
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });

    facade.pageReload.signal(reclaimed);

    expect(events.filter((event) => event.topic === 'rallar.browser.page_reload.signal').map((event) => event.data))
        .toEqual([SERVER_BUILD_NEWER, reclaimed]);
});

/** A deletion names the snapshot it removed and holds none. */
function toGroupStateChange(
    kind: ObservableValueEventType,
    named: GroupSnapshot,
    previous: GroupSnapshot | undefined
): GroupStateSnapshotChange {
    return {
        kind,
        groupRef: named.group,
        snapshot: kind === ObservableValueEventType.Deleted ? undefined : named,
        previous,
        version: named.group.snapshotVersion
    };
}

function withSessionLease(snapshot: GroupSnapshot, addedMs: number): GroupSnapshot {
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => ({
            ...session,
            lastHeartbeatAtEpochMs: session.lastHeartbeatAtEpochMs + addedMs,
            expiresAtEpochMs: session.expiresAtEpochMs + addedMs
        }))
    };
}

it('forwards a state-read event to rallar.browser.state-read and removes its sink on close', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });
    const read: BrowserStateReadDiagnosticEvent = {
        name: 'rallar.browser.state-read',
        feature: 'group',
        operation: 'delta-apply',
        result: 'applied',
        durationMs: 3
    };

    emitBrowserStateReadDiagnostic(read);

    expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'diagnostic', topic: 'rallar.browser.state-read', data: read })
    ]));

    await runtime.close();
    const before = events.filter((event) => event.topic === 'rallar.browser.state-read').length;
    emitBrowserStateReadDiagnostic(read);

    expect(events.filter((event) => event.topic === 'rallar.browser.state-read')).toHaveLength(before);
});

it('records an AL storage reset diagnostics event into the agent event log', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });

    facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.storage?.({
        kind: 'reset',
        storeId: 'browser-ws-client:session-1',
        event: {
            dbName: 'rallar-al-runtime',
            schemaId: 'rallar-alm-2026-09-f2',
            reason: 'other-context'
        }
    });

    expect(events).toEqual(expect.arrayContaining([
        expect.objectContaining({
            kind: 'diagnostic',
            topic: 'rallar.browser.alm.storage_reset',
            data: {
                dbName: 'rallar-al-runtime',
                schemaId: 'rallar-alm-2026-09-f2',
                reason: 'other-context'
            }
        })
    ]));
});

// The reset keeps its own topic and payload; recovery, health and persist share the storage topic.
it('records AL storage recovery, health and persist events on the storage topic', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });
    const storage = facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.storage;

    storage?.({ kind: 'recovery', storeId: 'browser-ws-client:session-1', outcome: { kind: 'storage-created' } });
    storage?.({
        kind: 'health',
        storeId: 'browser-ws-client:session-1',
        status: 'failing',
        lastFailure: { cause: 'quota', detail: 'QuotaExceededError: full' },
        lastRecoveryPointAtMs: 1_000,
        oldestUnsavedAgeMs: undefined
    });
    storage?.({ kind: 'persist', outcome: 'granted' });

    expect(events.filter((event) => event.topic === 'rallar.browser.alm.storage').map((event) => event.data)).toEqual([
        { kind: 'recovery', storeId: 'browser-ws-client:session-1', outcome: { kind: 'storage-created' } },
        {
            kind: 'health',
            storeId: 'browser-ws-client:session-1',
            status: 'failing',
            lastFailure: { cause: 'quota', detail: 'QuotaExceededError: full' },
            lastRecoveryPointAtMs: 1_000
        },
        { kind: 'persist', outcome: 'granted' }
    ]);
    expect(events.filter((event) => event.topic === 'rallar.browser.alm.storage_reset')).toEqual([]);
});

// The storage waits match a substring of the serialized event, so the key order a store emits must reach the topic.
it('keeps the key order a store emits its health and recovery in on the storage topic', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });
    const storage = facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.storage;
    const health = new ALStorageHealth({ storeId: 'browser-ws-client:session-1', storage: (event) => storage?.(event) });

    const serialized = () => events.filter((event) => event.topic === 'rallar.browser.alm.storage').map((event) => JSON.stringify(event.data));

    health.recordFailure({ cause: 'quota', detail: 'QuotaExceededError: full' });
    await vi.waitFor(() => expect(serialized()).toHaveLength(1));
    health.recordRecovery({ kind: 'restored', claimed: 1, expired: 0 }, 'ws');

    await vi.waitFor(() =>
        expect(serialized()).toEqual([
            '{"kind":"health","storeId":"browser-ws-client:session-1","status":"failing",' +
            '"lastFailure":{"cause":"quota","detail":"QuotaExceededError: full"}}',
            '{"kind":"recovery","storeId":"browser-ws-client:session-1/ws","outcome":{"kind":"restored","claimed":1,"expired":0}}'
        ])
    );
});

it('records synchronous connection producer diagnostics once across reconnect', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    const connect = { connection: 'early', rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' } };
    facade.behavior.connect.mockImplementation(async () => {
        const ports = facade.records.defaultWrites.at(-1)?.diagnosticsPorts;
        ports?.outboundDiagnostics?.({
            kind: 'readiness-probe',
            lane: 'durable',
            workerId: 'early',
            cause: 'no-memory',
            readyAtMs: 'none',
            durationMs: 0
        });
        ports?.storage?.({
            kind: 'reset',
            storeId: 'browser-ws-client:early',
            event: { dbName: 'early', schemaId: 'current', reason: 'other-context' }
        });
    });
    await runtime.connect(connect);
    await runtime.close();
    await runtime.connect(connect);
    expect(events.filter((event) => event.topic === 'rallar.browser.alm.outbound_diagnostics')).toHaveLength(2);
    expect(events.filter((event) => event.topic === 'rallar.browser.alm.storage_reset')).toHaveLength(2);
});

it.each([undefined, true, false])('preserves real terminal ACK acceptance with ALM recording %s', async (almDiagnostics) => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret', almDiagnostics }
    });
    const diagnostics = facade.records.defaultWrites.at(-1)?.diagnosticsPorts?.inboundDiagnostics;
    expect(diagnostics?.acknowledgementCapture !== undefined).toBe(almDiagnostics !== false);
    const accepted: string[] = [];
    const inbound = new ALInboundMessageRuntime({
        onOrderingSkip: () => {},
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: 'origin',
            queueEngine: new InboxOutboxEngine(),
            toInboxEntry: (msg) => QueueBoxUtilities.toResourceEntryFromMsg(msg, 'inbox', Temporal.Now.instant())
        }),
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: { kind: 'carrier-authenticated' },
        orderingObserver: 'addressed',
        carrier: 'ws',
        diagnostics,
        planIncomingMessage: (msg, _source, observations) => planALMessageHandling(msg, { ...observations, selfPeerId: 'origin' }),
        dispatchInboxEntry: async () => {},
        sendControlMessages: async () => {
            throw new Error('terminal ACK must not relay');
        },
        onControlMessage: async (msg) => {
            accepted.push(msg.id.msgId);
        }
    });
    onTestFinished(() => inbound.dispose());
    const ack = newALAckControlMessage(
        { v: 4, msgId: 'received-upward-17', senderId: 'relay', ts: 12, traceId: 'trace-diagnostics' },
        toTestALAckPayload({
            ackedMsgId: 'shot-4',
            originPeerId: 'origin',
            logicalRecipientPeerId: 'director',
            fromPeerId: 'relay',
            toPeerId: 'origin',
            carrier: 'rtc',
            status: 'delivered',
            observedAtEpochMs: 11
        })
    );
    expect((await inbound.admitIncomingMessage(ack, { kind: 'trusted-server' })).right).toEqual({ kind: 'control', handled: false });
    expect(accepted).toEqual(['received-upward-17']);
    if (almDiagnostics === false) {
        expect(events.filter((event) => event.topic?.startsWith('rallar.browser.alm.'))).toEqual([]);
        return;
    }
    const event = events.find((event) => decodeRecord(event.data).kind === 'acknowledgement-association');
    const normalized = toRallarBlackBoxRuntimeDiagnostic({ topic: event!.topic!, severity: 'info', source: 'browser-rallar', payload: event });
    expect(JSON.parse(JSON.stringify(normalized)).data).toMatchObject({
        kind: 'acknowledgement-association',
        phase: 'ingress',
        terminalOrigin: true,
        attempts: [],
        result: 'control',
        incoming: {
            controlMsgId: 'received-upward-17',
            subjectMsgId: 'shot-4',
            originPeerId: 'origin',
            logicalRecipientPeerId: 'director',
            fromPeerId: 'relay',
            toPeerId: 'origin',
            carrier: 'ws'
        }
    });
    expect(JSON.stringify(normalized)).not.toContain('secret');
});

it('preserves sanitized native signaling and live ordering usage through the same connection diagnostics ports', async () => {
    const runtime = await loadRuntime();
    onTestFinished(async () => {
        await runtime.close();
    });
    await runtime.connect({
        connection: 'joint-diagnostics',
        rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
    });
    const ports = facade.records.defaultWrites.at(-1)?.diagnosticsPorts;
    const native = {
        kind: 'native-observation-status',
        localSessionId: 'session-1',
        peerSessionId: undefined,
        signalType: undefined,
        offerId: undefined,
        atEpochMs: 123,
        stage: 'initialized',
        availability: { status: 'observed', value: 'enabled' },
        capture: {
            scopeId: { status: 'observed', value: 'capture-1' },
            scope: 'active',
            ordinaryRowsSuppressed: false,
            admissionLimited: false,
            payloadLimited: false
        }
    } as const;
    ports?.signalingDiagnostics?.(native);
    ports?.storage?.({ kind: 'ordering-tracks', storeId: 'durable', tracks: 3 });
    ports?.signalingDiagnostics?.({ ...native, offerId: 'untrusted-offer' });
    ports?.storage?.({ kind: 'ordering-tracks', storeId: 'volatile', tracks: 5 });
    ports?.storage?.({ kind: 'ordering-tracks', storeId: 'durable', tracks: 4 });
    ports?.storage?.({
        kind: 'reset',
        storeId: 'durable',
        event: { dbName: 'joint', schemaId: 'current', reason: 'other-context' }
    });

    expect(events.filter((event) => event.topic === 'rallar.browser.rtc.signaling_diagnostics').map((event) => event.data))
        .toEqual([{
            kind: 'native-observation-status',
            localSessionId: 'session-1',
            atEpochMs: 123,
            stage: 'initialized',
            availability: { status: 'observed', value: 'enabled' },
            capture: {
                scopeId: { status: 'observed', value: 'capture-1' },
                scope: 'active',
                ordinaryRowsSuppressed: false,
                admissionLimited: false,
                payloadLimited: false
            }
        }]);
    expect(events.filter((event) => event.topic === 'rallar.browser.alm.storage').map((event) => event.data)).toEqual([
        { kind: 'ordering-tracks', storeId: 'durable', tracks: 3 },
        { kind: 'ordering-tracks', storeId: 'volatile', tracks: 5 },
        { kind: 'ordering-tracks', storeId: 'durable', tracks: 4 }
    ]);
    expect(events.filter((event) => event.topic === 'rallar.browser.alm.storage_reset').map((event) => event.data))
        .toEqual([{ dbName: 'joint', schemaId: 'current', reason: 'other-context' }]);
    await expect(runtime.readAlmUsage()).resolves.toMatchObject({ orderingTracks: 9 });
});
