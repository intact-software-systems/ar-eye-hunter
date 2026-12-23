import { describe, expect, it } from 'vitest';

import {
    computePublicationWorkloadVerdict,
    type PublicationWorkloadVerdictInput
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import {
    OVERTAKEN_RUN,
    toAdmissionRow,
    toDiagnosticRow,
    toSentAtApiEpochMs,
    toVerdictInput,
    without,
    type RunEvidenceInput
} from './publication-workload-run-evidence.ts';
import { toAdmissionsOnlyVerdictInput } from './to-admissions-only-verdict-input.ts';

const AGENT_2_LOST = 'agent-2 lost 1 of the 60 frames of agent-1 it was owed: 31';
const AGENT_3_LOST = 'agent-3 lost 1 of the 60 frames of agent-1 it was owed: 31';

/** What a page with every ALM diagnostic on records beside its admissions, once a frame. */
function toOtherAlmRows(agentId: string): readonly ApiJsonObject[] {
    return without().flatMap((seq) => {
        const atEpochMs = toSentAtApiEpochMs(seq) + 30;
        return [
            toDiagnosticRow(agentId, atEpochMs, 'alm.inbound_diagnostics', { kind: 'dispatch-decision', msgId: `msg-${seq}`, carrier: 'ws' }),
            toDiagnosticRow(agentId, atEpochMs, 'alm.outbound_diagnostics', { kind: 'commit-phases' }),
            toDiagnosticRow(agentId, atEpochMs, 'alm.storage', { kind: 'conversations-listed' }),
            toDiagnosticRow(agentId, atEpochMs, 'alm.storage_reset', { dbName: 'db' })
        ];
    });
}

/** The overtaken run with every ALM diagnostic of its three pages, and `rows` more on one of them. */
function toFullInput(rows: RunEvidenceInput['extraRows'], changes: Partial<RunEvidenceInput> = {}): PublicationWorkloadVerdictInput {
    const extraRows = Object.fromEntries(
        ['agent-1', 'agent-2', 'agent-3'].map((agentId) => [agentId, [...toOtherAlmRows(agentId), ...rows[agentId] ?? []]])
    );
    return toVerdictInput({ ...OVERTAKEN_RUN, ...changes, extraRows });
}

function toAdmission(agentId: string, afterSendMs: number, outcome: string, reason: string): ApiJsonObject {
    return toAdmissionRow({ agentId, seq: 31, afterSendMs, outcome, reason });
}

describe('publication workload verdict on pages that record their admissions alone', () => {
    it.each<readonly [string, RunEvidenceInput['extraRows'], Partial<RunEvidenceInput>, readonly string[]]>([
        ['a frame one page refused for a newer one and the page below it never got', {}, {}, []],
        ['a frame a page admitted and never handed on to the app', { 'agent-3': [toAdmission('agent-3', 40, 'committed', 'admitted')] }, {}, [
            AGENT_3_LOST
        ]],
        ['a frame a page first refused for another reason', { 'agent-2': [toAdmission('agent-2', 40, 'rejected', 'not-yet-in-sync: Awaiting')] }, {}, [
            AGENT_2_LOST,
            AGENT_3_LOST
        ]],
        [
            'a frame whose second copy came from the server',
            { 'agent-2': [JSON.parse(JSON.stringify(toAdmission('agent-2', 950, 'not-handled', 'duplicate')).replace('"rtc"', '"ws"'))] },
            {},
            [AGENT_3_LOST]
        ],
        ['a frame no page refused', {}, { refusedSeqs: {} }, [AGENT_2_LOST, AGENT_3_LOST]]
    ])('is the one on pages that record everything: %s', (_, rows, changes, failures) => {
        const full = toFullInput(rows, changes);
        const admissionsOnly = toAdmissionsOnlyVerdictInput(full);
        const verdict = computePublicationWorkloadVerdict(admissionsOnly);

        expect(full.evidence.eventRows.length - admissionsOnly.evidence.eventRows.length).toBe(3 * 60 * 4);
        expect(verdict).toMatchObject({ outcome: failures.length === 0 ? 'passed' : 'failed', evidence: 'whole', failures });
        expect(verdict).toEqual(computePublicationWorkloadVerdict(full));
    });
});
