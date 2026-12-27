import { describe, expect, it } from 'vitest';

import { decodePublicationWorkloadRoutingEvidence } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/decode-publication-workload-routing-evidence.ts';
import { decodeJsonValue } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { recordALInboundAdmissionOutcome } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import { createInboundTestRoomMessage } from '../../shared/alm/create-inbound-test-room-message.ts';

const OFFSETS_MS = new Map([['agent-1', 400], ['agent-2', -1_200]]);

function toRow(agentId: string, topic: string, detail: ApiJsonValue, atEpochMs = 10_000): ApiJsonObject {
    return { agentId, atEpochMs, value: { topic: `rallar.browser.${topic}`, payload: { data: detail } } };
}

function toAdmissionDetail(outcome: string, reason: string): ApiJsonObject {
    return { kind: 'admission-outcome', msgId: 'older', carrier: 'rtc', outcome, reason };
}

function decodeSupersededBy(detail: ApiJsonValue): readonly (string | undefined)[] {
    const { admissionsByMsgId } = decodePublicationWorkloadRoutingEvidence([toRow('agent-1', 'alm.inbound_diagnostics', detail)], OFFSETS_MS);
    return [...admissionsByMsgId.values()].flat().map(({ supersededByMsgId }) => supersededByMsgId);
}

describe('publication workload routing evidence', () => {
    it.each([
        ['rejected', 'Message superseded by newer', 'newer'],
        ['not-handled', 'Message superseded by newer', undefined],
        ['committed', 'Message superseded by newer', undefined],
        ['rejected', 'Message expired or is too stale', undefined],
        ['rejected', 'not-yet-in-sync: Message superseded by newer', undefined],
        ['rejected', 'Message superseded by ', undefined]
    ])('reads a row of outcome %s for "%s" as superseded by %s', (outcome, reason, supersededBy) => {
        expect(decodeSupersededBy(toAdmissionDetail(outcome, reason))).toEqual([supersededBy]);
    });

    it.each([
        ['rejected', 'not-yet-in-sync: Awaiting the required room snapshot version', true],
        ['rejected', 'not-yet-in-sync: Awaiting room session authority', false],
        ['not-handled', 'not-yet-in-sync: Awaiting the required room snapshot version', false],
        ['rejected', 'Awaiting the required room snapshot version, or not', false]
    ])('reads a row of outcome %s for "%s" as a wait for the room\'s version: %s', (outcome, reason, awaited) => {
        const rows = [toRow('agent-1', 'alm.inbound_diagnostics', toAdmissionDetail(outcome, reason))];
        const { admissionsByMsgId } = decodePublicationWorkloadRoutingEvidence(rows, OFFSETS_MS);
        expect(admissionsByMsgId.get('older')?.map(({ awaitedRoomVersion }) => awaitedRoomVersion)).toEqual([awaited]);
    });

    it('reads the refusal the product itself words and records', () => {
        const message = createInboundTestRoomMessage('older', 'none', 'volatile');
        const { dropReason } = planALMessageHandling(message, {
            selfPeerId: 'self',
            nowMs: Date.now(),
            supersedenceObservation: { status: 'superseded', latestMsgId: 'newer' }
        });
        const recorded: ApiJsonValue[] = [];
        recordALInboundAdmissionOutcome((event) => recorded.push(decodeJsonValue(event) ?? null), {
            workerId: 'worker',
            msg: message,
            carrier: 'rtc',
            fromPeerId: 'peer',
            admitted: Either.ofRight({ kind: 'not-admitted', reason: dropReason ?? '' })
        });
        expect(recorded.map(decodeSupersededBy)).toEqual([['newer']]);
    });

    it('keeps every admission of a message, its page\'s clock put on the point\'s', () => {
        const { admissionsByMsgId } = decodePublicationWorkloadRoutingEvidence([
            toRow('agent-2', 'connect_completed', { sessionId: 'session-2' }),
            toRow('agent-1', 'alm.inbound_diagnostics', { ...toAdmissionDetail('committed', 'admitted'), fromPeerId: 'session-2' }),
            toRow('agent-2', 'alm.inbound_diagnostics', { ...toAdmissionDetail('not-handled', 'duplicate'), carrier: 'ws', fromPeerId: 'session of no agent' }),
            toRow('agent-2', 'alm.inbound_diagnostics', { ...toAdmissionDetail('committed', 'admitted'), kind: 'dispatch-decision' }),
            toRow('agent-of-another-room', 'alm.inbound_diagnostics', toAdmissionDetail('committed', 'admitted'))
        ], OFFSETS_MS);
        expect(admissionsByMsgId.get('older')).toEqual([
            {
                agentId: 'agent-1',
                pageOrder: 0,
                carrier: 'rtc',
                fromAgentId: 'agent-2',
                atEpochMs: 10_400,
                outcome: 'committed',
                supersededByMsgId: undefined,
                awaitedRoomVersion: false
            },
            {
                agentId: 'agent-2',
                pageOrder: 1,
                carrier: 'ws',
                fromAgentId: undefined,
                atEpochMs: 8_800,
                outcome: 'not-handled',
                supersededByMsgId: undefined,
                awaitedRoomVersion: false
            }
        ]);
    });

    it.each([
        ['every ALM diagnostic', [true], ['agent-1']],
        ['its admissions alone', ['admissions'], ['agent-1']],
        ['its admissions, and every diagnostic after it reconnected', ['admissions', true], ['agent-1']],
        ['no ALM diagnostic', [false], []],
        ['none after it reconnected', [true, false], []],
        ['ALM diagnostics no page knows', ['some'], []],
        ['no setting', [null], []],
        ['nothing of a connection', [], []]
    ])('takes an admission a page did not log for one it did not make only where the page says it logs them: %s', (_, settings, loggingAgentIds) => {
        const { admissionLoggingAgentIds } = decodePublicationWorkloadRoutingEvidence([
            ...settings.map((almDiagnostics) => toRow('agent-1', 'connect_completed', { sessionId: 'first', almDiagnostics })),
            toRow('agent-1', 'alm.inbound_diagnostics', toAdmissionDetail('committed', 'admitted'))
        ], OFFSETS_MS);
        expect([...admissionLoggingAgentIds]).toEqual(loggingAgentIds);
    });

    it('takes a page whose connection was configured without ALM diagnostics, and never completed, for one that does not log them all', () => {
        const { admissionLoggingAgentIds } = decodePublicationWorkloadRoutingEvidence([
            toRow('agent-1', 'connect_completed', { sessionId: 'first', almDiagnostics: true }),
            toRow('agent-1', 'connect.phase_completed', { phase: 'configure' }),
            toRow('agent-1', 'alm.inbound_diagnostics', toAdmissionDetail('committed', 'admitted')),
            toRow('agent-2', 'connect_completed', { sessionId: 'second', almDiagnostics: true }),
            toRow('agent-2', 'connect.phase_completed', { phase: 'rallar-connect', almDiagnostics: false }),
            toRow('agent-2', 'alm.inbound_diagnostics', toAdmissionDetail('committed', 'admitted'))
        ], OFFSETS_MS);
        expect([...admissionLoggingAgentIds]).toEqual(['agent-1']);
    });

    it('takes a page that says it logs its admissions and logged none for one that logs none', () => {
        const { admissionLoggingAgentIds } = decodePublicationWorkloadRoutingEvidence([
            toRow('agent-1', 'connect_completed', { sessionId: 'first', almDiagnostics: 'admissions' })
        ], OFFSETS_MS);
        expect(admissionLoggingAgentIds.size).toBe(0);
    });

    it('joins the edges of an agent with two sessions in one layout, and puts its acceptance on the point\'s clock', () => {
        const identity = { groupRevision: 1, presenceRevision: 1, version: 3 };
        const nextHopsBySessionId = { first: ['peer'], second: ['other', 'first'], peer: ['first'] };
        const { acceptedLayouts } = decodePublicationWorkloadRoutingEvidence([
            toRow('agent-1', 'connect_completed', { sessionId: 'first' }),
            toRow('agent-1', 'connect_completed', { sessionId: 'second' }),
            toRow('agent-2', 'connect_completed', { sessionId: 'peer' }),
            toRow('agent-1', 'formation.changed', { accepted: { identity, overlay: { nextHopsBySessionId } } }),
            toRow('agent-2', 'formation.layout', { kind: 'layoutAccepted', identity })
        ], OFFSETS_MS);
        expect(acceptedLayouts.get('agent-2')).toEqual([{
            acceptedAtEpochMs: 8_800,
            removedAtEpochMs: undefined,
            neighborsByAgentId: new Map([['agent-1', new Set(['agent-2', 'other', 'agent-1'])], ['agent-2', new Set(['agent-1'])]])
        }]);
    });

    it('ends the layout an agent accepted where its page logs that one removed, not where it logs a planned one so', () => {
        const toLayoutDetail = (kind: string, role: string, version: number) => ({
            kind,
            role,
            identity: { groupRevision: 1, presenceRevision: 1, version }
        });
        const { acceptedLayouts } = decodePublicationWorkloadRoutingEvidence([
            toRow('agent-1', 'formation.layout', toLayoutDetail('layoutAccepted', 'accepted', 4), 8_000),
            toRow('agent-1', 'formation.layout', toLayoutDetail('layoutRemoved', 'accepted', 4), 9_000),
            toRow('agent-1', 'formation.layout', toLayoutDetail('layoutRemoved', 'planned', 5), 9_990),
            toRow('agent-1', 'formation.layout', toLayoutDetail('layoutAccepted', 'accepted', 5), 10_000),
            toRow('agent-1', 'formation.layout', toLayoutDetail('layoutRemoved', 'planned', 6), 11_000)
        ], OFFSETS_MS);
        expect(acceptedLayouts.get('agent-1')).toMatchObject([
            { acceptedAtEpochMs: 8_400, removedAtEpochMs: 9_400 },
            { acceptedAtEpochMs: 10_400, removedAtEpochMs: undefined }
        ]);
    });

    it('puts a page\'s rows in its own order, and its runs of a runtime in the order of their times', () => {
        const toPlaced = (runtimeId: string, ordinal: number, atEpochMs: number, outcome: string) => {
            const row = toRow('agent-1', 'alm.inbound_diagnostics', toAdmissionDetail(outcome, 'any'), atEpochMs);
            return { ...row, value: { ...row.value as ApiJsonObject, history: { runtimeId, generation: 1, ordinal } } };
        };
        const { admissionsByMsgId } = decodePublicationWorkloadRoutingEvidence([
            toPlaced('later', 1, 9_000, 'third'),
            toPlaced('earlier', 9, 8_000, 'second'),
            toPlaced('earlier', 8, 8_500, 'first')
        ], OFFSETS_MS);
        expect(admissionsByMsgId.get('older')?.map(({ outcome }) => outcome)).toEqual(['first', 'second', 'third']);
    });

    it('takes the layouts an agent accepted, not those planned, in the order of their times', () => {
        const toLayoutDetail = (kind: string, version: number) => ({
            kind,
            identity: { groupRevision: 1, presenceRevision: 1, version }
        });
        const { acceptedLayouts } = decodePublicationWorkloadRoutingEvidence([
            toRow('agent-1', 'formation.layout', toLayoutDetail('layoutPlanned', 5), 9_000),
            toRow('agent-1', 'formation.layout', toLayoutDetail('layoutAccepted', 5), 10_000),
            toRow('agent-1', 'formation.layout', toLayoutDetail('layoutAccepted', 4), 8_000)
        ], OFFSETS_MS);
        expect(acceptedLayouts.get('agent-1')?.map(({ acceptedAtEpochMs }) => acceptedAtEpochMs)).toEqual([8_400, 10_400]);
    });
});
