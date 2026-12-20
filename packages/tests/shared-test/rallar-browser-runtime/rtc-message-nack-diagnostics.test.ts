// @vitest-environment happy-dom
import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import { readBlackBoxRtcMessageNacks } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/browser-rallar-runtime-composition.ts';
import { deleteBrowserALRuntimeEntriesForSession } from '@shared-web/browser/al-runtime/browser-al-runtime-cleanup.ts';
import { configureBrowserALRuntimeStores, resolveBrowserRtcOverlayALOutboundRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';

import '../../setup-browser-indexeddb.ts';
import { createOutboundWorkPort, readOutboundTestAdmission } from '../../shared/alm/outbound-runtime-test-fixture.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from '../../shared/alm/to-test-al-outbound-control-admission.ts';

const diagnosticsPorts = toRallarDiagnosticsPorts(undefined);

describe('RTC message diagnostic receipts', () => {
    it.each(['not-yet-in-sync', 'membership-fenced'] as const)(
        'reads the admitted %s receiver receipt without creating sent messages or changing the evidence',
        async (reason) => {
            const sessionId = `nack-diagnostics-${crypto.randomUUID()}`;
            configureBrowserALRuntimeStores(sessionId, { scope: defaultStateScope(), diagnosticsPorts });
            try {
                const stores = resolveBrowserRtcOverlayALOutboundRuntimeStores(sessionId);
                const { admissionStore } = stores;
                const controlAdmission = admissionStore.createControlAdmission({
                    port: createOutboundWorkPort(stores.workQueue, admissionStore.namespace),
                    clock: { nowMs: Date.now },
                    settlements: () => {},
                    carrier: 'rtc',
                    recipientAuthentication: { kind: 'carrier' },
                    hopPeerIds: undefined,
                    relayPeerId: undefined
                });
                expect(await readBlackBoxRtcMessageNacks(sessionId, 'attempted')).toEqual([]);
                await admitAttemptedMessage(admissionStore, sessionId);
                const sentBefore = await admissionStore.readSentMessage('attempted');
                await controlAdmission.admit(
                    toTestALOutboundControlAdmission(
                        newALNackControlMessage(
                            {
                                v: 4,
                                msgId: `${sessionId}:nack-attempted`,
                                ts: 1,
                                senderId: 'receiver',
                                traceId: 'trace-rtc-message-nack-diagnostics'
                            },
                            toTestALNackPayload({
                                msgId: 'attempted',
                                fromPeerId: 'receiver',
                                logicalRecipientPeerId: 'receiver',
                                toPeerId: sessionId,
                                reason,
                                observedAtEpochMs: 1
                            })
                        ),
                        'peer',
                        undefined
                    )
                );
                const receipt = await readBlackBoxRtcMessageNacks(sessionId, 'attempted');
                expect(receipt).toEqual([expect.objectContaining({
                    msgId: 'attempted',
                    fromPeerId: 'receiver',
                    toPeerId: sessionId,
                    reason
                })]);
                expect(await readBlackBoxRtcMessageNacks(sessionId, 'another')).toEqual([]);
                expect(await readBlackBoxRtcMessageNacks(sessionId, 'attempted')).toEqual(receipt);
                expect(await admissionStore.readSentMessage('attempted')).toEqual(sentBefore);
            }
            finally {
                await deleteBrowserALRuntimeEntriesForSession(sessionId, {
                    currentScope: defaultStateScope(),
                    storage: diagnosticsPorts.storage
                });
            }
        }
    );
});

async function admitAttemptedMessage(
    store: ALOutboundAdmissionStore<ALOutboundTransportMessage>,
    sessionId: string
): Promise<void> {
    const nowMs = Date.now();
    const message = {
        id: { v: 4 as const, msgId: 'attempted', senderId: sessionId, ts: nowMs, traceId: 'trace-rtc-message-nack-diagnostics' },
        route: { topicId: 'diagnostic-test', resourceId: 'attempted', contextId: 'room' },
        targets: { mode: 'unicast' as const, toPeerId: 'receiver' },
        payload: { typeId: 'diagnostic-test', resource: '{}' },
        constraints: { expiresAtMs: nowMs + 30_000 }
    };
    const bundle = await readOutboundTestAdmission({
        store: store,
        message: message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() }
    });
    await store.commitBundle({
        ...bundle,
        mutations: [
            ...bundle.mutations,
            {
                kind: 'set-pending-ack',
                originPeerId: sessionId,
                snapshot: {
                    msgId: 'attempted',
                    mode: 'hop',
                    expectedPeerIds: ['receiver'],
                    ackedPeerIds: [],
                    outsideAudiencePeerIds: [],
                    refusedPeers: [],
                    timeoutMs: 2000,
                    maxAttempts: 3,
                    attempts: 0,
                    deadlineAtMs: Date.now() + 2000,
                    firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
                },
                expireAtTimestamp: Date.now() + 30_000
            }
        ],
        durableEffects: []
    });
}
