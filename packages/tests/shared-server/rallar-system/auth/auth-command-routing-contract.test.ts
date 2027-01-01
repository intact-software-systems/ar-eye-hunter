import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { toAuthAppInboxType, toAuthCommandContextId, toAuthCommandSenderId } from '@shared-server/rallar-system/auth/inbox/auth-app-inbox-routing.ts';

const user = {
    clientId: 'client-register',
    normalizedUsername: 'alice'
} as const;
const session = {
    clientId: 'client-session',
    username: 'alice',
    sessionId: 'session-1',
    accessTokenDigest: 'access-token-digest',
    issuedAtEpochMs: 1_000,
    expiresAtEpochMs: 2_000
} as const;

const routingFixtures = [
    [
        { kind: 'register-user', user },
        AppInboxType.AUTH_USER_REGISTER,
        'operation=register-user:username=alice',
        'client-register'
    ],
    [
        { kind: 'upgrade-user-verifier', expected: { clientId: 'client-register', normalizedUsername: 'alice' } },
        AppInboxType.AUTH_USER_VERIFIER_UPGRADE,
        'operation=upgrade-user-verifier:username=alice',
        'client-register'
    ],
    [
        {
            kind: 'issue-session',
            authority: { normalizedUsername: 'alice' },
            session
        },
        AppInboxType.AUTH_SESSION_ISSUE,
        'operation=issue-session:username=alice',
        'client-session'
    ],
    [
        { kind: 'logout-session', expected: session },
        AppInboxType.AUTH_SESSION_LOGOUT,
        'client=client-session:session=session-1',
        'client-session'
    ],
    [
        { kind: 'issue-ws-ticket', ticketRecord: session },
        AppInboxType.AUTH_WS_TICKET_ISSUE,
        'client=client-session:session=session-1',
        'client-session'
    ],
    [
        {
            kind: 'issue-agent-tickets',
            authority: session,
            tickets: [{ sessionId: 'agent-session-1' }, { sessionId: 'agent-session-2' }]
        },
        AppInboxType.AUTH_AGENT_SESSION_TICKETS_ISSUE,
        'client=client-session:session=session-1',
        'client-session'
    ],
    [
        { kind: 'consume-agent-ticket', ticketDigest: 'agent-digest' },
        AppInboxType.AUTH_AGENT_SESSION_TICKET_CONSUME,
        'credential=agent-digest',
        'agent-digest'
    ],
    [
        {
            kind: 'set-account-access',
            administrator: { clientId: 'client-admin' },
            target: { kind: 'username', normalizedUsername: 'player' }
        },
        AppInboxType.AUTH_ACCOUNT_ACCESS_SET,
        'operation=set-account-access:username=player',
        'client-admin'
    ],
    [
        {
            kind: 'set-account-access',
            administrator: { clientId: 'client-admin' },
            target: { kind: 'client-id', clientId: 'client-player' }
        },
        AppInboxType.AUTH_ACCOUNT_ACCESS_SET,
        'operation=set-account-access:client=client-player',
        'client-admin'
    ],
    [
        { kind: 'change-password', session },
        AppInboxType.AUTH_PASSWORD_CHANGE,
        'client=client-session:session=session-1',
        'client-session'
    ],
    [
        {
            kind: 'issue-password-reset',
            administrator: { clientId: 'client-admin' },
            target: { kind: 'username', normalizedUsername: 'player' }
        },
        AppInboxType.AUTH_PASSWORD_RESET_ISSUE,
        'operation=issue-password-reset:username=player',
        'client-admin'
    ],
    [
        { kind: 'reset-password', normalizedUsername: 'player' },
        AppInboxType.AUTH_PASSWORD_RESET,
        'operation=reset-password:username=player',
        'player'
    ]
] as const;

describe('auth command routing contract', () => {
    it('catches any command variant routed to the wrong queue type, context, or sender', () => {
        for (const [command, type, contextId, senderId] of routingFixtures) {
            expect(toAuthAppInboxType(command as never)).toBe(type);
            expect(toAuthCommandContextId(command as never)).toBe(contextId);
            expect(toAuthCommandSenderId(command as never)).toBe(senderId);
        }
    });
});
