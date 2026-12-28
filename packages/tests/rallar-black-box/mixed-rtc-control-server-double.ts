/** Preloaded into the mixed RTC CLI: stands in for the control server, which issues the agents' run tokens. */
globalThis.fetch = async (input, init) => {
    const [, , runId, , agentId, action] = new URL(String(input)).pathname.split('/');
    if (action !== 'tokens' || new Headers(init?.headers).get('authorization') !== 'Bearer operator') {
        throw new Error('Unexpected request');
    }
    return Response.json({ runId, agentId, token: 'run-token', issuedAtEpochMs: 1, expiresAtEpochMs: 2 });
};
