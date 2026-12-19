import { describe, expect, it } from 'vitest';

import { newALRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    newALAckControlMessage,
    newALNackControlMessage,
    newALRepairControlMessage,
    parseALControlMessage
} from '@shared/al-contracts/al-control.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALOutboundControlAdmissionPhases } from '@shared/alm/outbound/control/al-outbound-control-admission-phases.ts';
import type { ALOutboundControlAdmissionResult } from '@shared/alm/outbound/control/read-al-outbound-recipient-proof.ts';
import { writeALOutboundControlAdmissionDiagnostic } from '@shared/alm/outbound/control/write-al-outbound-control-admission-diagnostic.ts';
import type { ALWorkClaimRun } from '@shared/alm/work/al-work-loop.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../../al-control-test-payloads.ts';

const CONTROL_ID = newALUnicastMessage({
    createdAtEpochMs: Date.now(),
    senderId: 'b',
    route: newALRoute('control', 'room-1', 'nack'),
    toPeerId: 'a',
    typeId: 'chat.v1',
    resource: {}
}).id;

/**
 * The event the origin states for one control, as its diagnostics sink receives it; absent a verdict, committed, and
 * absent a claim run, admitted on arrival at 1 000 ms. Either way it began at 1 004 ms and settled at 1 011 ms.
 */
function writeAdmitted(
    control: ALMessage,
    admitted: ALOutboundControlAdmissionResult = { kind: 'committed' },
    claimRun?: ALWorkClaimRun
): ALOutboundRuntimeDiagnosticsEvent {
    const events: ALOutboundRuntimeDiagnosticsEvent[] = [];
    writeALOutboundControlAdmissionDiagnostic((event) => events.push(event), {
        control,
        parsed: parseALControlMessage(control)!,
        admitted,
        pass: claimRun === undefined ? { kind: 'arrival', arrivedAtMs: 1_000 } : { kind: 'replay', claimRun },
        startedAtMs: 1_004,
        settledAtMs: 1_011,
        phases: undefined
    });
    return events[0]!;
}

const FORGED_NACK = newALNackControlMessage(
    CONTROL_ID,
    toTestALNackPayload({
        msgId: 'sent-3',
        fromPeerId: 'b',
        toPeerId: 'a',
        logicalRecipientPeerId: 'c',
        reason: 'gap',
        observedAtEpochMs: 1,
        orderingKey: 'chat:a:0',
        expectedSeq: 2,
        missingRanges: [{ from: 2, to: 2 }]
    })
);

describe('the control-admission event of a NACK', () => {
    it('names the NACK\'s reason, its track, its request number, its recipient and its sender, after the verdict and before the trace', () => {
        const nack = newALNackControlMessage(
            CONTROL_ID,
            toTestALNackPayload({
                msgId: 'sent-3',
                fromPeerId: 'b',
                toPeerId: 'a',
                logicalRecipientPeerId: 'c',
                reason: 'gap',
                observedAtEpochMs: 1,
                orderingKey: 'chat:a:0',
                expectedSeq: 2,
                missingRanges: [{ from: 2, to: 2 }],
                gapRequestNumber: 3
            })
        );

        expect(JSON.stringify(writeAdmitted(nack))).toContain(
            '"typeId":"al.control.nack.v5","targetMsgId":"sent-3","outcome":"committed","reason":"none",' +
                '"nackReason":"gap","nackOrderingKey":"chat:a:0","nackGapRequestNumber":3,' +
                '"nackLogicalRecipientPeerId":"c","nackFromPeerId":"b","admission":"direct","traceId":'
        );
    });

    it('names the reason and the peers, and no track or request number, for a NACK about no track', () => {
        const nack = newALNackControlMessage(
            CONTROL_ID,
            toTestALNackPayload({
                msgId: 'sent-3',
                fromPeerId: 'b',
                toPeerId: 'a',
                logicalRecipientPeerId: 'b',
                reason: 'not-subscribed',
                observedAtEpochMs: 1
            })
        );

        expect(writeAdmitted(nack)).toMatchObject({
            nackReason: 'not-subscribed',
            nackLogicalRecipientPeerId: 'b',
            nackFromPeerId: 'b'
        });
        expect(writeAdmitted(nack)).not.toHaveProperty('nackOrderingKey');
        expect(writeAdmitted(nack)).not.toHaveProperty('nackGapRequestNumber');
    });

    it('states none of the NACK\'s fields for a control that is no NACK', () => {
        const ack = newALAckControlMessage(
            CONTROL_ID,
            toTestALAckPayload({
                ackedMsgId: 'sent-3',
                fromPeerId: 'b',
                toPeerId: 'a',
                originPeerId: 'a',
                logicalRecipientPeerId: 'b',
                carrier: 'rtc',
                status: 'delivered',
                observedAtEpochMs: 1
            })
        );

        for (const field of ['nackReason', 'nackGapRequestNumber', 'nackLogicalRecipientPeerId', 'nackFromPeerId']) {
            expect(Object.keys(writeAdmitted(ack))).not.toContain(field);
        }
    });
});

describe('the control-admission event of a refused proof', () => {
    it('names the refusal, the recipient it claimed and its channel peer exactly on a proof refusal, after the NACK\'s sender and before the trace', () => {
        const refused = writeAdmitted(FORGED_NACK, {
            kind: 'rejected',
            reason: 'AL control proof is refused: key-mismatch',
            proofRefusal: { kind: 'key-mismatch', claimedRecipientPeerId: 'c', channelPeerId: 'b' }
        });
        const rejected = writeAdmitted(FORGED_NACK, { kind: 'rejected', reason: 'AL control was already admitted' });

        expect(JSON.stringify(refused)).toContain(
            '"outcome":"rejected","reason":"AL control proof is refused: key-mismatch","nackReason":"gap",' +
                '"nackOrderingKey":"chat:a:0","nackGapRequestNumber":1,"nackLogicalRecipientPeerId":"c",' +
                '"nackFromPeerId":"b","proofRefusal":"key-mismatch","claimedRecipientPeerId":"c","channelPeerId":"b",' +
                '"admission":"direct","traceId":'
        );
        for (const event of [rejected, writeAdmitted(FORGED_NACK)]) {
            expect(Object.keys(event)).not.toContain('proofRefusal');
            expect(Object.keys(event)).not.toContain('claimedRecipientPeerId');
            expect(Object.keys(event)).not.toContain('channelPeerId');
        }
    });
});

describe('the control-admission event of a duplicate', () => {
    it('reads `duplicate` with every issue it repeats, where a committed control reads no reason', () => {
        const repeat = 'AL control was already admitted; AL acknowledgement confirms a peer the receipt already counted';

        expect(JSON.stringify(writeAdmitted(FORGED_NACK, { kind: 'duplicate', reason: repeat }))).toContain(
            `"outcome":"duplicate","reason":"${repeat}","nackReason":"gap"`
        );
        expect(writeAdmitted(FORGED_NACK)).toMatchObject({ outcome: 'committed', reason: 'none' });
    });
});

describe('the control-admission event of a repair', () => {
    it('names the gap request it travels with and the peer that asked, where a NACK\'s fields go', () => {
        const repair = newALRepairControlMessage(CONTROL_ID, {
            msgId: 'sent-3',
            fromPeerId: 'b',
            toPeerId: 'a',
            reason: 'missing-seq',
            observedAtEpochMs: 1,
            orderingKey: 'chat:a:0',
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }],
            gapRequestNumber: 2
        });

        expect(JSON.stringify(writeAdmitted(repair))).toContain(
            '"targetMsgId":"sent-3","outcome":"committed","reason":"none","repairGapRequestNumber":2,' +
                '"repairFromPeerId":"b","admission":"direct","traceId":'
        );
    });

    it('names the asking peer and no request number for a repair that travels with no gap NACK', () => {
        const repair = newALRepairControlMessage(CONTROL_ID, {
            msgId: 'sent-3',
            fromPeerId: 'b',
            toPeerId: 'a',
            reason: 'retransmit',
            observedAtEpochMs: 1
        });

        expect(writeAdmitted(repair)).toMatchObject({ repairFromPeerId: 'b' });
        expect(Object.keys(writeAdmitted(repair))).not.toContain('repairGapRequestNumber');
        expect(Object.keys(writeAdmitted(FORGED_NACK))).not.toContain('repairFromPeerId');
    });
});

describe('what a control admission cost', () => {
    it('states the admission\'s duration and, on arrival, the wait for its turn, after the trace', () => {
        const event = writeAdmitted(FORGED_NACK);

        expect(event).toMatchObject({ admission: 'direct', durationMs: 7, turnWaitMs: 4 });
        expect(Object.keys(event).slice(-2)).toEqual(['durationMs', 'turnWaitMs']);
    });

    it('splits the duration of a peer control\'s admission into its phases after the turn\'s wait', async () => {
        const events: ALOutboundRuntimeDiagnosticsEvent[] = [];
        let nowMs = 1_004;
        const phases = new ALOutboundControlAdmissionPhases({ nowMs: () => nowMs, getReadOperationCount: () => 0 });
        const spend = async (ms: number) => {
            nowMs += ms;
        };
        await phases.withAuthorityRead(() => spend(1));
        await phases.withDecisionRead(() => spend(2));
        await phases.withCommit(() => spend(3));
        writeALOutboundControlAdmissionDiagnostic((event) => events.push(event), {
            control: FORGED_NACK,
            parsed: parseALControlMessage(FORGED_NACK)!,
            admitted: { kind: 'committed' },
            pass: { kind: 'arrival', arrivedAtMs: 1_000 },
            startedAtMs: 1_004,
            settledAtMs: 1_011,
            phases
        });

        // The phases spent six of the seven milliseconds; the one left is the admission's own.
        expect(Object.entries(events[0]!).slice(-10)).toEqual([
            ['durationMs', 7],
            ['turnWaitMs', 4],
            ['authorityReadDurationMs', 1],
            ['decisionReadDurationMs', 2],
            ['recipientProofDurationMs', 0],
            ['commitDurationMs', 3],
            ['retainDurationMs', 0],
            ['otherDurationMs', 1],
            ['readOperationCount', 0],
            ['commitAttemptCount', 1]
        ]);
    });

    it('states a replay\'s duration and no turn: a claim of the batch, not a turn, ran it', () => {
        const event = writeAdmitted(FORGED_NACK, { kind: 'committed' }, { expedited: true, run: 1 });

        expect(event).toMatchObject({ admission: 'expedited', durationMs: 7 });
        expect(Object.keys(event)).not.toContain('turnWaitMs');
    });
});

describe('how a control admission ran', () => {
    it('reads `direct` with no run for an admission on arrival', () => {
        const event = writeAdmitted(FORGED_NACK);

        expect(event).toMatchObject({ admission: 'direct' });
        expect(Object.keys(event)).not.toContain('run');
    });

    it.each([
        [{ expedited: false, run: 1 }, '"admission":"replay","run":1,"traceId":'],
        [{ expedited: true, run: 2 }, '"admission":"expedited","run":2,"traceId":']
    ])('reads a work claim\'s replay %o after the proof refusal and before the trace', (claimRun, expected) => {
        const refused = writeAdmitted(FORGED_NACK, {
            kind: 'rejected',
            reason: 'AL control proof is refused: key-mismatch',
            proofRefusal: { kind: 'key-mismatch', claimedRecipientPeerId: 'c', channelPeerId: 'b' }
        }, claimRun);

        expect(JSON.stringify(refused)).toContain(`"channelPeerId":"b",${expected}`);
    });
});
