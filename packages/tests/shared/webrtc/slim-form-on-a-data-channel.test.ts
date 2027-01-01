import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALSlimWireText } from '@shared/al-contracts/wire-form/to-al-slim-wire-text.ts';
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

const SLIM = { protocol: 'al5' };
const MESSAGE = toMessage('a');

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

describe('the side that opens the data channel', () => {
    it('names the slim form as the channel\'s protocol', async () => {
        const { native } = await openLane();

        expect(native.protocol).toBe('al5');
    });

    it('leaves a lane the protocol its application gave it', async () => {
        const { native } = await openLane({ dataChannelInit: { ordered: false, protocol: 'game.v1' } });

        expect({ ordered: native.ordered, protocol: native.protocol }).toEqual({ ordered: false, protocol: 'game.v1' });
    });

    it('sends JSON until it has read the slim form, so a page that only reads JSON loses nothing', async () => {
        const { lane, native, read } = await openLane();

        lane.sendMessage(MESSAGE);
        await native.receive(JSON.stringify(toMessage('today')));
        lane.sendMessage(MESSAGE);
        await native.receive(toALSlimWireText(toMessage('slim'))!);
        lane.sendMessage(MESSAGE);

        expect(native.sent).toEqual([JSON.stringify(MESSAGE), JSON.stringify(MESSAGE), toALSlimWireText(MESSAGE)]);
        expect(read).toEqual(['today', 'slim']);
    });

    it('sends JSON after a text that starts as the slim form and cannot be read', async () => {
        const { lane, native, read } = await openLane();

        await native.receive('al5{}');
        lane.sendMessage(MESSAGE);

        expect(native.sent).toEqual([JSON.stringify(MESSAGE)]);
        expect(read).toEqual([]);
    });

    it('starts again with JSON when it opens its lane again after one that read the slim form', async () => {
        const { lane, native: connection } = createLane();
        lane.connect(true);
        const first = connection.channels[0]!;
        await first.open();
        await first.receive(toALSlimWireText(toMessage('slim'))!);
        await first.close();

        lane.connect(true);
        const next = connection.channels[1]!;
        await next.open();
        lane.sendMessage(MESSAGE);

        expect(next.sent).toEqual([JSON.stringify(MESSAGE)]);
    });
});

describe('the side that accepts the data channel', () => {
    it('sends the slim form at once on a channel whose protocol names it', async () => {
        const { lane, accept } = createLane();
        lane.connect(false);

        const native = await accept(SLIM);
        lane.sendMessage(MESSAGE);

        expect(native.sent).toEqual([toALSlimWireText(MESSAGE)]);
    });

    it('sends JSON on a channel of an older page, also after one that read the slim form', async () => {
        const { lane, accept } = createLane();
        lane.connect(false);
        await accept(SLIM);

        const native = await accept();
        lane.sendMessage(MESSAGE);

        expect(native.sent).toEqual([JSON.stringify(MESSAGE)]);
    });

    it('reads the protocol of the channel that takes the place of its own', async () => {
        const { lane, accept } = await openLane();

        const native = await accept(SLIM);
        lane.sendMessage(MESSAGE);

        expect(native.sent).toEqual([toALSlimWireText(MESSAGE)]);
    });
});

describe('a data channel whose other end reads the slim form', () => {
    it('sends what is no message as it is', async () => {
        const { lane, native } = await acceptSlimLane();

        lane.sendJson({ type: 'ping', ts: 1 });
        lane.sendJson(MESSAGE);
        lane.sendRaw('{ "x": 1 }');

        expect(native.sent).toEqual(['{"type":"ping","ts":1}', JSON.stringify(MESSAGE), '{ "x": 1 }']);
    });

    it('sends a message that waited behind a full buffer in the slim form', async () => {
        const { lane, native } = await acceptSlimLane({ flowControl: { overflow: 'queue' } });
        native.bufferedAmount = 128 * 1024;

        expect(lane.sendMessage(MESSAGE).status).toBe('queued');
        native.bufferedAmount = 0;
        await native.drain();

        expect(native.sent).toEqual([toALSlimWireText(MESSAGE)]);
    });

    it('lets a scripted fault match and rewrite the JSON text of a message', async () => {
        const faultPort = createScriptedTransportFaultPort();
        const match = { controlType: undefined, typeId: 'note.v1', msgId: undefined };
        faultPort.inject({ faultId: 'drop', carrier: 'rtc', match, action: 'drop', remaining: 1 });
        const { lane, native, read } = await acceptSlimLane({ faultPort });

        expect(lane.sendMessage(MESSAGE).status).toBe('dropped');
        faultPort.inject({ faultId: 'forge', carrier: 'rtc', match, action: { rewrite: { kind: 'forge-unsigned-sender', senderId: 'other' } }, remaining: 1 });
        lane.sendMessage(MESSAGE);

        expect(native.sent).toHaveLength(1);
        await native.receive(String(native.sent[0]));
        expect(read).toEqual(['a']);
        expect(native.sent[0]).toContain('"senderId":"other"');
    });
});

interface LaneOptions extends Partial<Pick<QRtcDataChannel.InputDto, 'dataChannelInit' | 'flowControl' | 'faultPort'>> {}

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
    const accept = async (init?: RTCDataChannelInit): Promise<SimulatedNativeRtcDataChannel> => {
        const channel = await native.receiveDataChannel('room', init);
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

async function acceptSlimLane(options?: LaneOptions) {
    const fixture = createLane(options);
    fixture.lane.connect(false);
    return { ...fixture, native: await fixture.accept(SLIM) };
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
