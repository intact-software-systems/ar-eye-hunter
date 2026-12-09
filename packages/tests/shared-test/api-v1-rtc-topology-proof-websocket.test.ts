import type { ProofSession } from '@shared-test/black-box-runner/topology-replay/api-v1-rtc-topology-proof-api.mts';
import {
    ApiV1RtcTopologyProofSocket,
    RTC_TOPOLOGY_PROOF_ASSERTION_TIMEOUT_MS
} from '@shared-test/black-box-runner/topology-replay/api-v1-rtc-topology-proof-websocket.mts';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';
import { TestWebSocket } from '../shared/websocket/test-web-socket.ts';

const session: ProofSession = {
    label: 'scope-proof',
    principal: 'alice',
    clientId: 'alice',
    sessionId: 'session/one',
    accessToken: 'unused-test-token',
    apiBaseUrl: 'http://localhost',
    wsBaseUrl: 'ws://localhost'
};

afterEach(() => vi.unstubAllGlobals());

it.each([
    { applicationId: 'proof-app', workspaceId: 'proof-workspace', groupId: 'room' },
    { applicationId: 'app &/?=é', workspaceId: 'workspace #+&', groupId: 'room' }
])('binds the proof socket authorization URL to its expected snapshot scope $applicationId', async (groupRef) => {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const opening = ApiV1RtcTopologyProofSocket.open({ session: session, ticket: 'ticket?&=+', groupRef: groupRef, now: Date.now });
    const socket = TestWebSocket.instances.at(-1)!;
    socket.open();
    const proof = await opening;
    try {
        const url = new URL(socket.url);
        expect(url.pathname).toBe('/api/ws/session%2Fone');
        expect(url.searchParams.get('ticket')).toBe('ticket?&=+');
        expect(url.searchParams.get('applicationId')).toBe(groupRef.applicationId);
        expect(url.searchParams.get('workspaceId')).toBe(groupRef.workspaceId);
        expect([...url.searchParams.keys()].sort()).toEqual(['applicationId', 'ticket', 'workspaceId']);
    }
    finally {
        proof.close();
    }
});

const groupRef = { applicationId: 'proof-app', workspaceId: 'proof-workspace', groupId: 'room' };
const expectation = {
    causalRevision: { groupRevision: 1, presenceRevision: 1 },
    causalMatch: 'exact'
} as const;

it('rejects the topology wait on a binary frame instead of ignoring it', async () => {
    const { proof, native } = await openTopologyProof();
    native.receive(new TextEncoder().encode('{}').buffer);

    await expect(proof.waitForTopology(expectation)).rejects.toThrow('received a frame that is not text');
});

it('rejects the topology wait on a text frame that is not an AL message', async () => {
    const { proof, native } = await openTopologyProof();
    native.receive(JSON.stringify({ route: { topicId: 'overlay.topology' } }));

    await expect(proof.waitForTopology(expectation)).rejects.toThrow();
    await expect(proof.waitForTopology(expectation)).rejects.not.toThrow(/timed out|did not receive/);
});

it('counts an AL frame on another topic in the diagnostics and keeps waiting for a topology', async () => {
    const { proof, native } = await openTopologyProof();
    native.receive(JSON.stringify(newALUntargetedMessage({
        senderId: 'api-v1',
        createdAtEpochMs: 1,
        route: newALRoute('view.invalidated', 'proof-context', 'proof-resource'),
        typeId: 'view.invalidated',
        resource: { proof: 'other-topic' }
    })));

    expect(proof.readDiagnostics().topicCounts).toEqual({ 'view.invalidated': 1 });
    await expect(proof.waitForTopology(expectation)).rejects.toThrow(/timed out|did not receive/);
});

/** Once open, every clock read jumps past the wait timeout, so a wait with nothing to find ends at once. */
async function openTopologyProof(): Promise<{ proof: ApiV1RtcTopologyProofSocket; native: TestWebSocket; }> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    let clock = 0;
    let step = 0;
    const opening = ApiV1RtcTopologyProofSocket.open({ session, ticket: 'ticket', groupRef, now: () => clock += step });
    const native = TestWebSocket.instances.at(-1)!;
    native.binaryType = 'arraybuffer';
    native.open();
    const proof = await opening;
    step = RTC_TOPOLOGY_PROOF_ASSERTION_TIMEOUT_MS;
    return { proof, native };
}
