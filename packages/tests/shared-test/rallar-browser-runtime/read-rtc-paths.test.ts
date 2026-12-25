import { beforeEach, expect, it } from 'vitest';

import { facade, loadRuntime, resetFacade } from './browser-rallar-runtime-test-harness.ts';

const CONNECTION = {
    connection: 'paths',
    rallar: { apiBaseUrl: 'https://api.example.test', applicationId: 'app-1', username: 'alice', password: 'secret' }
};

beforeEach(() => {
    resetFacade();
});

it('answers how the page reaches each peer, without an address, port or server name', async () => {
    const runtime = await loadRuntime();
    await runtime.connect(CONNECTION);
    const diagnostics = await facade.behavior.rtcDiagnostics();
    const [peer] = diagnostics.peers;
    facade.behavior.rtcDiagnostics.mockResolvedValue({
        ...diagnostics,
        peers: [
            {
                ...peer,
                connection: { ...peer.connection, connectionState: 'connected' },
                usesRelay: true,
                selectedCandidatePair: {
                    id: 'CP1',
                    bytesSent: 100,
                    bytesReceived: 200,
                    usesRelay: true,
                    local: { candidateType: 'relay', address: '10.0.0.1', port: 1234, url: 'turn:turn.example.test' },
                    remote: { candidateType: 'srflx', address: '203.0.113.10', ip: '203.0.113.10', port: 4321 }
                }
            },
            { ...peer, peerId: 'peer-2' }
        ]
    });

    const paths = await runtime.readRtcPaths();

    expect(paths).toEqual({
        sessionId: 'session-1',
        peers: [
            {
                peerId: 'peer-1',
                connectionState: 'connected',
                candidatePairId: 'CP1',
                localCandidateType: 'relay',
                remoteCandidateType: 'srflx',
                bytesSent: 100,
                bytesReceived: 200
            },
            { peerId: 'peer-2' }
        ]
    });
    expect(JSON.stringify(paths)).not.toMatch(/10\.0\.0\.1|203\.0\.113|1234|4321|turn/);
});

it('answers undefined before the facade is connected', async () => {
    const runtime = await loadRuntime();
    facade.behavior.isConnected.mockReturnValue(false);

    await expect(runtime.readRtcPaths()).resolves.toBeUndefined();
});
