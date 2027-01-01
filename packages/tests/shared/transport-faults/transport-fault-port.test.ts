import { newALRoute, newALUntargetedMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    newALAckControlMessage,
    newALNackControlMessage,
    newALRepairControlMessage
} from '@shared/al-contracts/al-control.ts';
import { newALMessageId } from '@shared/al-contracts/message-id/al-message-id.ts';
import { toEdgeConfirmationFrames } from '@shared/alm/edge-delivery/edge-confirmation-bundle.ts';
import { toEdgeConfirmationMessage, toEdgeCopyMessage } from '@shared/alm/edge-delivery/edge-delivery-frames.ts';
import {
    createPassThroughTransportFaultPort,
    createScriptedTransportFaultPort,
    type TransportFaultMatch
} from '@shared/transport-faults/transport-fault-port.ts';
import { describe, expect, it } from 'vitest';

import { toTestALAckPayload, toTestALNackPayload } from '../../al-control-test-payloads.ts';

const ROOM = { applicationId: 'app', workspaceId: 'default', groupId: 'room-1' };
/** Both carriers put `JSON.stringify(ALMessage)` on the wire, so the frames here are built, not hand-written. */
const ackFrame = JSON.stringify(newALAckControlMessage(
    { v: 4, msgId: 'ctl-1', senderId: 'b', ts: 1, traceId: 'trace-transport-fault-port' },
    toTestALAckPayload({
        ackedMsgId: 'msg-1',
        originPeerId: 'a',
        logicalRecipientPeerId: 'b',
        fromPeerId: 'b',
        toPeerId: 'a',
        status: 'delivered',
        observedAtEpochMs: 1,
        carrier: 'ws'
    })
));
const nackFrame = JSON.stringify(newALNackControlMessage(
    { v: 4, msgId: 'ctl-2', senderId: 'b', ts: 1, traceId: 'trace-transport-fault-port' },
    toTestALNackPayload({
        msgId: 'msg-2',
        fromPeerId: 'b',
        logicalRecipientPeerId: 'b',
        toPeerId: 'a',
        reason: 'gap',
        orderingKey: 'track',
        expectedSeq: 1,
        missingRanges: [{ from: 1, to: 1 }],
        observedAtEpochMs: 1
    })
));
const repairFrame = JSON.stringify(newALRepairControlMessage(
    { v: 4, msgId: 'ctl-3', senderId: 'b', ts: 1, traceId: 'trace-transport-fault-port' },
    {
        msgId: 'msg-3',
        fromPeerId: 'b',
        toPeerId: 'a',
        reason: 'retransmit',
        observedAtEpochMs: 1
    }
));
const dataFrame = JSON.stringify(newALUntargetedMessage(
    {
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: newALRoute('room.chat', 'room-1', 'resource-1'),
        typeId: 'chat',
        resource: { text: 'hello' }
    }
));
const signedFrame = JSON.stringify({
    ...JSON.parse(dataFrame),
    proof: { alg: 'ES256', keyId: 'origin-key', signature: 'origin-signature' }
});
const chatMatch = { controlType: undefined, typeId: 'chat', msgId: undefined };

function toRenamedId(id: ALMessage['id']): ALMessage['id'] {
    return { ...id, msgId: id.msgId.replace(`.${id.senderId}`, '.forged-session'), senderId: 'forged-session' };
}

describe('transport fault port', () => {
    it.each(['ws', 'rtc'] as const)('holds matching %s traffic until explicit replacement or clear', (carrier) => {
        const port = createScriptedTransportFaultPort();
        const fault = {
            faultId: 'held',
            carrier,
            match: { controlType: undefined, typeId: 'chat', msgId: undefined },
            action: carrier === 'ws' ? 'not-ready' as const : 'drop' as const,
            remaining: 'until-cleared' as const
        };
        port.inject(fault);
        for (let attempt = 0; attempt < 150; attempt += 1) {
            if (carrier === 'ws') {
                expect(port.decideSubmissionReadiness(dataFrame)).toBe('not-ready');
                expect(port.decideSubmissionReadiness(ackFrame)).toBe('ready');
            }
            else {
                expect(port.decideSend('rtc', dataFrame)).toEqual({ kind: 'drop', faultId: 'held' });
                expect(port.decideSend('rtc', ackFrame)).toEqual({ kind: 'pass' });
                expect(port.decideSend('ws', dataFrame)).toEqual({ kind: 'pass' });
            }
        }
        port.inject({ ...fault, remaining: 0 });
        expect(port.decideSubmissionReadiness(dataFrame)).toBe('ready');
        expect(port.decideSend('rtc', dataFrame)).toEqual({ kind: 'pass' });
        port.inject(fault);
        port.clear();
        expect(port.decideSubmissionReadiness(dataFrame)).toBe('ready');
        expect(port.decideSend('rtc', dataFrame)).toEqual({ kind: 'pass' });
    });

    it('passes everything through by default', () => {
        const port = createPassThroughTransportFaultPort();
        expect(port.decideSend('ws', ackFrame)).toEqual({ kind: 'pass' });
        expect(port.decideBackpressure('rtc', JSON.parse(dataFrame))).toBe(false);
    });

    it('holds one carrier backpressured for a matching message, one decision per count', () => {
        const port = createScriptedTransportFaultPort();
        const message = JSON.parse(dataFrame);
        const match = { controlType: undefined, typeId: 'chat', msgId: undefined };
        port.inject({ faultId: 'full', carrier: 'rtc', match, action: 'backpressure', remaining: 2 });

        expect(port.decideBackpressure('ws', message)).toBe(false);
        expect(port.decideBackpressure('rtc', JSON.parse(ackFrame))).toBe(false);
        expect(port.decideSend('rtc', dataFrame)).toEqual({ kind: 'pass' });
        expect(port.decideSubmissionReadiness(dataFrame)).toBe('ready');
        expect(port.decideBackpressure('rtc', message)).toBe(true);
        expect(port.decideBackpressure('rtc', message)).toBe(true);
        expect(port.decideBackpressure('rtc', message)).toBe(false);
        expect(port.getObservations()).toEqual([
            { faultId: 'full', carrier: 'rtc', decision: 'backpressure' },
            { faultId: 'full', carrier: 'rtc', decision: 'backpressure' }
        ]);
    });

    it('keeps a carrier backpressured until the fault is cleared', () => {
        const port = createScriptedTransportFaultPort();
        const message = JSON.parse(dataFrame);
        port.inject({
            faultId: 'held-full',
            carrier: 'ws',
            match: { controlType: undefined, typeId: undefined, msgId: message.id.msgId },
            action: 'backpressure',
            remaining: 'until-cleared'
        });

        for (let decision = 0; decision < 50; decision += 1) {
            expect(port.decideBackpressure('ws', message)).toBe(true);
        }
        port.clear();
        expect(port.decideBackpressure('ws', message)).toBe(false);
    });

    it.each(
        [
            { action: 'drop', decision: { kind: 'drop', faultId: 'frame' }, observed: 'drop' },
            { action: { delayMs: 25 }, decision: { kind: 'delay', faultId: 'frame', delayMs: 25 }, observed: 'delay' }
        ] as const
    )('consumes readiness independently of a $observed frame fault', ({ action, decision, observed }) => {
        const port = createScriptedTransportFaultPort();
        const match = { controlType: undefined, typeId: 'chat', msgId: undefined };
        port.inject({ faultId: 'frame', carrier: 'ws', match, action, remaining: 1 });
        port.inject({ faultId: 'hold', carrier: 'ws', match, action: 'not-ready', remaining: 2 });
        expect(port.decideSubmissionReadiness(dataFrame)).toBe('not-ready');
        expect(port.decideSend('ws', dataFrame)).toEqual(decision);
        expect(port.decideSend('ws', dataFrame)).toEqual({ kind: 'pass' });
        expect(port.decideSubmissionReadiness(dataFrame)).toBe('not-ready');
        expect(port.decideSubmissionReadiness(dataFrame)).toBe('ready');
        expect(port.getObservations().map((event) => event.decision)).toEqual(['not-ready', observed, 'not-ready']);
    });

    it('drops a matching ACK the configured number of times and records it', () => {
        const port = createScriptedTransportFaultPort();
        port.inject({
            faultId: 'drop-ack',
            carrier: 'ws',
            match: { controlType: 'ack', typeId: undefined, msgId: 'msg-1' },
            action: 'drop',
            remaining: 1
        });

        expect(port.decideSend('ws', ackFrame)).toEqual({ kind: 'drop', faultId: 'drop-ack' });
        expect(port.decideSend('ws', ackFrame)).toEqual({ kind: 'pass' });
        expect(port.decideSend('rtc', ackFrame)).toEqual({ kind: 'pass' });
        expect(port.getObservations()).toEqual([{
            faultId: 'drop-ack',
            carrier: 'ws',
            decision: 'drop'
        }]);
    });

    it('drops a matching NACK by the msgId it references', () => {
        const port = createScriptedTransportFaultPort();
        port.inject({
            faultId: 'drop-nack',
            carrier: 'ws',
            match: { controlType: 'nack', typeId: undefined, msgId: 'msg-2' },
            action: 'drop',
            remaining: 1
        });

        expect(port.decideSend('ws', nackFrame)).toEqual({ kind: 'drop', faultId: 'drop-nack' });
        expect(port.decideSend('ws', nackFrame)).toEqual({ kind: 'pass' });
    });

    it('drops a matching REPAIR by the msgId it references', () => {
        const port = createScriptedTransportFaultPort();
        port.inject({
            faultId: 'drop-repair',
            carrier: 'ws',
            match: { controlType: 'repair', typeId: undefined, msgId: 'msg-3' },
            action: 'drop',
            remaining: 1
        });

        expect(port.decideSend('ws', repairFrame)).toEqual({ kind: 'drop', faultId: 'drop-repair' });
        expect(port.decideSend('ws', repairFrame)).toEqual({ kind: 'pass' });
    });

    it('delays a matching data message and ignores non-JSON frames', () => {
        const port = createScriptedTransportFaultPort();
        port.inject({
            faultId: 'slow-chat',
            carrier: 'rtc',
            match: { controlType: undefined, typeId: 'chat', msgId: undefined },
            action: { delayMs: 250 },
            remaining: 2
        });

        expect(port.decideSend('rtc', dataFrame)).toEqual({
            kind: 'delay',
            faultId: 'slow-chat',
            delayMs: 250
        });
        expect(port.decideSend('rtc', 'not json')).toEqual({ kind: 'pass' });
        port.clear();
        expect(port.decideSend('rtc', dataFrame)).toEqual({ kind: 'pass' });
    });

    it('matches an envelope typeId that a frame carries under its payload', () => {
        const port = createScriptedTransportFaultPort();
        port.inject({
            faultId: 'drop-chat',
            carrier: 'rtc',
            match: { controlType: undefined, typeId: 'chat', msgId: undefined },
            action: 'drop',
            remaining: 1
        });

        // A top-level typeId is not the AL wire shape and must never match.
        expect(port.decideSend('rtc', JSON.stringify({ id: { msgId: 'm' }, typeId: 'chat' })))
            .toEqual({ kind: 'pass' });
        expect(port.decideSend('rtc', dataFrame)).toEqual({ kind: 'drop', faultId: 'drop-chat' });
    });
});

describe('transport faults on the frames of edge delivery', () => {
    const roomMessage: ALMessage = {
        ...JSON.parse(dataFrame),
        targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['b'], snapshotVersion: 1 }
    };
    const toCopy = (takesEveryWay: boolean) =>
        toEdgeCopyMessage({
            message: roomMessage,
            copy: {
                msgId: roomMessage.id.msgId,
                message: roomMessage,
                frameId: newALMessageId('a'),
                replacedFrameIds: [],
                number: 1,
                stream: 's1',
                position: 1,
                lowestOpenPosition: 1,
                recipients: ['b'],
                takesEveryWay
            }
        });
    const toConfirmation = (takesOtherWay: boolean) =>
        toEdgeConfirmationMessage({
            selfSessionId: 'b',
            groupRef: ROOM,
            statements: [{
                senderId: 'a',
                stream: 's1',
                ranges: [[1, 1]],
                latest: { position: 1, copyNumber: 1, heldMs: 0 },
                asksThrough: undefined
            }],
            takesOtherWay,
            nowMs: 1,
            expiresAtMs: 10
        });
    const inject = (match: Partial<TransportFaultMatch>, action: 'drop' | 'backpressure' = 'drop') => {
        const port = createScriptedTransportFaultPort();
        port.inject({
            faultId: 'held',
            carrier: 'rtc',
            match: { controlType: undefined, typeId: undefined, msgId: undefined, ...match },
            action,
            remaining: 'until-cleared'
        });
        return port;
    };

    it.each([false, true])('meets a copy by the type and the id of the message in it, every way %s', (takesEveryWay) => {
        const copy = toCopy(takesEveryWay);

        expect(inject({ typeId: 'chat' }).decideSend('rtc', JSON.stringify(copy))).toEqual({ kind: 'drop', faultId: 'held' });
        expect(inject({ msgId: roomMessage.id.msgId }).decideSend('rtc', JSON.stringify(copy)))
            .toEqual({ kind: 'drop', faultId: 'held' });
        expect(inject({ typeId: 'chat' }, 'backpressure').decideBackpressure('rtc', copy)).toBe(true);
        expect(inject({ typeId: 'other' }).decideSend('rtc', JSON.stringify(copy))).toEqual({ kind: 'pass' });
        expect(inject({ controlType: 'ack' }).decideSend('rtc', JSON.stringify(copy))).toEqual({ kind: 'pass' });
    });

    it('meets a confirmation as an ack, by itself and joined with others', () => {
        const [joined] = toEdgeConfirmationFrames([toConfirmation(false), toConfirmation(false)]);

        for (const frame of [toConfirmation(false), toConfirmation(true), joined.frame]) {
            expect(inject({ controlType: 'ack' }).decideSend('rtc', JSON.stringify(frame))).toEqual({ kind: 'drop', faultId: 'held' });
            expect(inject({ controlType: 'nack' }).decideSend('rtc', JSON.stringify(frame))).toEqual({ kind: 'pass' });
        }
        expect(joined.confirmations).toHaveLength(2);
    });
});

describe('transport fault rewrite', () => {
    it('forges the sender: id.senderId, the message id that names it and proof.keyId change, the signature stays', () => {
        const port = createScriptedTransportFaultPort();
        const rewrite = { kind: 'forge-sender', senderId: 'forged-session', keyId: 'forged-key' } as const;
        port.inject({ faultId: 'forge', carrier: 'rtc', match: chatMatch, action: { rewrite }, remaining: 'until-cleared' });

        const decision = port.decideSend('rtc', signedFrame);
        const original = JSON.parse(signedFrame);
        expect(decision).toEqual({ kind: 'rewrite', faultId: 'forge', serialized: expect.any(String) });
        expect(decision.kind === 'rewrite' && JSON.parse(decision.serialized)).toEqual({
            ...original,
            id: toRenamedId(original.id),
            proof: { ...original.proof, keyId: 'forged-key' }
        });
        // An unsigned frame of the matched type has no proof to rename, and gains none.
        const unsigned = port.decideSend('rtc', dataFrame);
        expect(unsigned.kind === 'rewrite' && JSON.parse(unsigned.serialized)).toEqual({
            ...JSON.parse(dataFrame),
            id: toRenamedId(JSON.parse(dataFrame).id)
        });
        expect(port.decideSend('rtc', ackFrame)).toEqual({ kind: 'pass' });
        expect(port.decideSend('ws', signedFrame)).toEqual({ kind: 'pass' });
        expect(port.getObservations()).toEqual([
            { faultId: 'forge', carrier: 'rtc', decision: 'rewrite' },
            { faultId: 'forge', carrier: 'rtc', decision: 'rewrite' }
        ]);
    });

    it('strips the proof and leaves every other field as it was', () => {
        const port = createScriptedTransportFaultPort();
        port.inject({
            faultId: 'strip',
            carrier: 'rtc',
            match: chatMatch,
            action: { rewrite: { kind: 'strip-proof' } },
            remaining: 1
        });

        const decision = port.decideSend('rtc', signedFrame);
        const { proof: _proof, ...unsigned } = JSON.parse(signedFrame);
        expect(decision.kind === 'rewrite' && JSON.parse(decision.serialized)).toEqual(unsigned);
        expect(port.decideSend('rtc', signedFrame)).toEqual({ kind: 'pass' });
    });

    it('forges the sender of a copy it strips: id.senderId changes, the proof is gone, every other field stays', () => {
        const port = createScriptedTransportFaultPort();
        port.inject({
            faultId: 'forge-unsigned',
            carrier: 'rtc',
            match: chatMatch,
            action: { rewrite: { kind: 'forge-unsigned-sender', senderId: 'forged-session' } },
            remaining: 'until-cleared'
        });

        const decision = port.decideSend('rtc', signedFrame);
        const { proof: _proof, ...unsigned } = JSON.parse(signedFrame);
        expect(decision.kind === 'rewrite' && JSON.parse(decision.serialized)).toEqual({
            ...unsigned,
            id: toRenamedId(unsigned.id)
        });
    });

    it('refuses a rewrite on the ws carrier at injection, so a WS send never meets one', () => {
        const port = createScriptedTransportFaultPort();

        expect(() =>
            port.inject({
                faultId: 'strip-ws',
                carrier: 'ws',
                match: chatMatch,
                action: { rewrite: { kind: 'strip-proof' } },
                remaining: 'until-cleared'
            })
        ).toThrow('Transport fault strip-ws rewrites frames, which only the rtc carrier offers.');
        expect(port.decideSend('ws', signedFrame)).toEqual({ kind: 'pass' });
        expect(createPassThroughTransportFaultPort().decideSend('rtc', signedFrame)).toEqual({ kind: 'pass' });
        expect(port.getObservations()).toEqual([]);
    });
});
