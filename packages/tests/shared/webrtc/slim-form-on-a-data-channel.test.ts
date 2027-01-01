import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import {
    createPassThroughTransportFaultPort,
    createScriptedTransportFaultPort,
    type TransportFaultPort
} from '@shared/transport-faults/transport-fault-port.ts';
import { QRtcDataChannel } from '@shared/webrtc/qrtc-data-channel.ts';
import { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import {
    installNativeRtcRuntime,
    NativeRtcRuntime,
    SimulatedNativeRtcPeerConnection,
    type SimulatedNativeRtcDataChannel
} from '../native-rtc-connection-fixture.ts';
import { DeterministicRtcOfferIds } from './deterministic-rtc-offer-ids.ts';
import { createAgreeingRtcSendClocks } from './rtc-send-clocks-fixture.ts';

const MESSAGE = toMessage('a');
const SLIM = toALWireText(MESSAGE);

let runtime: NativeRtcRuntime;
const peers: QRtcPeerConnection[] = [];

beforeEach(() => {
    runtime = installNativeRtcRuntime();
});

afterEach(() => {
    for (const peer of peers.splice(0)) {
        peer.reset();
    }
    runtime.dispose();
});

describe('a data channel', () => {
    it('sends every message in the slim form on the side that opened it, without a protocol', async () => {
        const { lane, native } = await openLane();

        lane.sendMessage(MESSAGE);

        expect(SLIM).toMatch(/^al5/);
        expect(native.sent).toEqual([SLIM]);
        expect(native.protocol).toBe('');
    });

    it('sends every message in the slim form on the side that accepted it, also on the channel that takes its place', async () => {
        const { lane, accept } = createLane();
        lane.connect(false);

        const first = await accept();
        lane.sendMessage(MESSAGE);
        const next = await accept();
        lane.sendMessage(MESSAGE);

        expect([first.sent, next.sent]).toEqual([[SLIM], [SLIM]]);
    });

    it('reads JSON and the slim form, and answers each in the slim form', async () => {
        const { lane, native, read } = await openLane();

        await native.receive(JSON.stringify(toMessage('json')));
        lane.sendMessage(MESSAGE);
        await native.receive(toALWireText(toMessage('slim')));
        lane.sendMessage(MESSAGE);

        expect(read).toEqual(['json', 'slim']);
        expect(native.sent).toEqual([SLIM, SLIM]);
    });

    it('sends what is no message as it is', async () => {
        const { lane, native } = await openLane();

        lane.sendJson({ type: 'ping', ts: 1 });
        lane.sendJson(MESSAGE);
        lane.sendRaw('{ "x": 1 }');

        expect(native.sent).toEqual(['{"type":"ping","ts":1}', JSON.stringify(MESSAGE), '{ "x": 1 }']);
    });

    it('sends a message that waited behind a full buffer in the slim form', async () => {
        const { lane, native } = await openLane({ flowControl: { overflow: 'queue' } });
        native.bufferedAmount = 128 * 1024;

        expect(lane.sendMessage(MESSAGE).status).toBe('queued');
        native.bufferedAmount = 0;
        await native.drain();

        expect(native.sent).toEqual([SLIM]);
    });

    it('lets a scripted fault match and rewrite the JSON text of a message', async () => {
        const faultPort = createScriptedTransportFaultPort();
        const match = { controlType: undefined, typeId: 'note.v1', msgId: undefined };
        faultPort.inject({ faultId: 'drop', carrier: 'rtc', match, action: 'drop', remaining: 1 });
        const { lane, native, read } = await openLane({ faultPort });

        expect(lane.sendMessage(MESSAGE).status).toBe('dropped');
        faultPort.inject({ faultId: 'forge', carrier: 'rtc', match, action: { rewrite: { kind: 'forge-unsigned-sender', senderId: 'other' } }, remaining: 1 });
        lane.sendMessage(MESSAGE);

        expect(native.sent).toHaveLength(1);
        await native.receive(String(native.sent[0]));
        expect(read).toEqual(['a']);
        expect(native.sent[0]).toContain('"senderId":"other"');
    });
});

interface LaneOptions extends Partial<Pick<QRtcDataChannel.InputDto, 'flowControl' | 'faultPort'>> {}

function createLane(options: LaneOptions = {}) {
    const peerConnection = new QRtcPeerConnection({ send: async () => {} }, {
        sessionId: 'self',
        token: 'fixture-token',
        peerSessionId: 'peer-1',
        iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 60_000 },
        isPolite: false,
        connectionGeneration: 1
    }, new DeterministicRtcOfferIds());
    peerConnection.connect();
    peers.push(peerConnection);
    const native = peerConnection.status.pc;
    if (!(native instanceof SimulatedNativeRtcPeerConnection)) {
        throw new Error('Expected the installed native RTC fixture');
    }
    const lane = new QRtcDataChannel(peerConnection, {
        faultPort: createPassThroughTransportFaultPort(),
        clocks: createAgreeingRtcSendClocks(),
        peerId: 'peer-1',
        dataChannelName: 'room',
        ...options
    });
    const read: string[] = [];
    lane.onRtcMessageDo('read', {
        onMessage: async (value) => {
            read.push(JSON.parse((value as ALMessage).payload.resource).name);
        }
    });
    const accept = async (): Promise<SimulatedNativeRtcDataChannel> => {
        const channel = await native.receiveDataChannel('room');
        await channel.open();
        return channel;
    };
    return { lane, native, read, accept };
}

async function openLane(options?: LaneOptions) {
    const { native: connection, ...fixture } = createLane(options);
    fixture.lane.connect(true);
    const native = connection.channels[0]!;
    await native.open();
    return { ...fixture, native };
}

function toMessage(name: string): ALMessage {
    return newALUnicastMessage({
        createdAtEpochMs: 1_700_000_000_000,
        senderId: 'sender',
        route: { topicId: 'notes', resourceId: 'note-1', contextId: 'notes' },
        toPeerId: 'peer-1',
        typeId: 'note.v1',
        resource: { name }
    });
}
