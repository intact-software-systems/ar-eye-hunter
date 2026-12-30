/** Preloaded into the mixed RTC CLI: stands in for the control server, which issues the agents' run tokens, and for the API. */
globalThis.fetch = async (input, init) => {
    const { pathname } = new URL(String(input));
    const [, authOperation] = /^\/api\/auth\/([a-z-]+)\/requests\//.exec(pathname) ?? [];
    if (authOperation !== undefined) {
        return answerAuth(authOperation, JSON.parse(String(init?.body)));
    }
    const [, , runId, , agentId, action] = pathname.split('/');
    if (action !== 'tokens' || new Headers(init?.headers).get('authorization') !== 'Bearer operator') {
        throw new Error('Unexpected request');
    }
    return Response.json({ runId, agentId, token: 'run-token', issuedAtEpochMs: 1, expiresAtEpochMs: 2 });
};

function answerAuth(operation: string, body: { readonly agentIds?: readonly string[]; }): Response {
    switch (operation) {
        case 'register':
            return Response.json({}, { status: 201 });
        case 'login':
            return Response.json({ accessToken: 'private', clientId: 'private' });
        case 'agent-session-tickets':
            return Response.json({ tickets: body.agentIds!.map((agentId) => ({ agentId, ticket: 'agent-ticket' })) });
        default:
            throw new Error('Unexpected request');
    }
}
