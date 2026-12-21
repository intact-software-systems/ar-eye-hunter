import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { describe, expect, it } from 'vitest';

import {
    activateRallarBlackBoxAgentSession,
    authenticateRallarBlackBox,
    authErrorMessage,
    bootstrapMatchesAuthSession,
    bootstrapPatchFromAuthSession,
    type RallarBlackBoxAuthFacade,
    type RallarBlackBoxSessionFacade
} from '../../../apps/rallar-black-box/src/auth-flow.ts';
import { resolveRallarBlackBoxBootstrapConfig } from '../../../packages/shared-test/rallar-bb-test/browser-control-agent-config.ts';

function session(username = 'alice') {
    return {
        clientId: `${username}-client`,
        accessToken: `${username}-token`,
        username,
        sessionId: `${username}-session`,
        expiresAtEpochMs: Date.now() + 60_000
    };
}

describe('rallar-black-box auth flow', () => {
    it('configures Rallar and logs in with username/password', async () => {
        const calls: string[] = [];
        const loginSession = session('alice');
        const facade: RallarBlackBoxAuthFacade = {
            configure: (config) => {
                calls.push(`configure:${config.apiBaseUrl}`);
            },
            auth: {
                login: async (request) => {
                    calls.push(`login:${request.username}:${request.password}`);
                    return loginSession;
                },
                registerAndLogin: async () => {
                    throw new Error('not expected');
                }
            }
        };

        await expect(authenticateRallarBlackBox(facade, {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret'
        })).resolves.toBe(loginSession);
        expect(calls).toEqual([
            'configure:https://api.example.test',
            'login:alice:secret'
        ]);
    });

    it('can register and log in through the same auth path', async () => {
        const calls: string[] = [];
        const registeredSession = session('bob');
        const facade: RallarBlackBoxAuthFacade = {
            configure: (config) => {
                calls.push(`configure:${config.apiBaseUrl}`);
            },
            auth: {
                login: async () => {
                    throw new Error('not expected');
                },
                registerAndLogin: async (request) => {
                    calls.push(`register:${request.username}:${request.password}`);
                    return registeredSession;
                }
            }
        };

        await expect(authenticateRallarBlackBox(facade, {
            apiBaseUrl: 'https://api.example.test',
            username: 'bob',
            password: 'secret',
            register: true
        })).resolves.toBe(registeredSession);
        expect(calls).toEqual([
            'configure:https://api.example.test',
            'register:bob:secret'
        ]);
    });

    it('falls back to login when register-before-login finds an existing user', async () => {
        const calls: string[] = [];
        const loginSession = session('alice');
        const facade: RallarBlackBoxAuthFacade = {
            configure: (config) => {
                calls.push(`configure:${config.apiBaseUrl}`);
            },
            auth: {
                login: async (request) => {
                    calls.push(`login:${request.username}:${request.password}`);
                    return loginSession;
                },
                registerAndLogin: async (request) => {
                    calls.push(`register:${request.username}:${request.password}`);
                    throw apiMutationError(
                        '/api/auth/register/requests/register-request-id',
                        409,
                        'auth-user-exists',
                        'Auth user already exists: alice'
                    );
                }
            }
        };

        await expect(authenticateRallarBlackBox(facade, {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret',
            register: true
        })).resolves.toBe(loginSession);
        expect(calls).toEqual([
            'configure:https://api.example.test',
            'register:alice:secret',
            'login:alice:secret'
        ]);
    });

    it('creates a restore-session bootstrap patch after login', () => {
        expect(bootstrapPatchFromAuthSession(session('alice'), 'https://api.example.test'))
            .toMatchObject({
                apiBaseUrl: 'https://api.example.test',
                actor: 'alice',
                sessionId: 'alice-session',
                rallarUsername: 'alice',
                rallarRegister: false,
                rallarRestoreSession: true
            });
    });

    it('recognizes only the exact auth-session bootstrap merge as ready', () => {
        const authSession = session('alice');
        const initial = resolveRallarBlackBoxBootstrapConfig(
            '?provider=browser-rallar&apiBaseUrl=https%3A%2F%2Fapi.example.test',
            {},
            ''
        );
        expect(bootstrapMatchesAuthSession(initial, authSession)).toBe(false);

        const ready = {
            ...initial,
            ...bootstrapPatchFromAuthSession(
                authSession,
                'https://api.example.test'
            )
        };
        expect(bootstrapMatchesAuthSession(ready, authSession)).toBe(true);
        expect(bootstrapMatchesAuthSession(
            { ...ready, actor: 'mallory' },
            authSession
        )).toBe(false);
        expect(bootstrapMatchesAuthSession(
            { ...ready, sessionId: 'other-session' },
            authSession
        )).toBe(false);
        expect(bootstrapMatchesAuthSession(
            { ...ready, rallarUsername: 'mallory' },
            authSession
        )).toBe(false);
        expect(bootstrapMatchesAuthSession(
            { ...ready, rallarPassword: 'retained-secret' },
            authSession
        )).toBe(false);
        expect(bootstrapMatchesAuthSession(
            { ...ready, rallarRegister: true },
            authSession
        )).toBe(false);
        expect(bootstrapMatchesAuthSession(
            { ...ready, rallarRestoreSession: false },
            authSession
        )).toBe(false);
    });

    it('classifies common login failures', () => {
        expect(authErrorMessage(new Error('Failed to fetch'))).toContain('CORS');
        expect(authErrorMessage(apiMutationError(
            '/api/auth/login/requests/login-request-id',
            401,
            'authentication-required',
            'Invalid username or password'
        ))).toBe('Invalid username or password.');
        expect(authErrorMessage(apiMutationError(
            '/api/auth/login/requests/login-request-id',
            403,
            'authorization-denied',
            'Login forbidden'
        ))).toBe('Login is forbidden for this user.');
    });
});

function apiMutationError(
    path: string,
    status: number,
    code: string,
    message: string
): ApiHttpError {
    return new ApiHttpError(
        'POST',
        path,
        status,
        JSON.stringify({
            type: 'api-mutation-failure',
            version: 'canonical.v2',
            code,
            status,
            message,
            issues: null,
            denial: null,
            retry: null
        })
    );
}

// D1135: the tab takes an agent ticket's session through its facade, which pins it as the tab's own.
describe('rallar-black-box agent ticket session', () => {
    it('ends the tab\'s own session, consumes the ticket, then activates its session in the tab', async () => {
        const calls: string[] = [];
        const agent = session('agent');

        const activated = await activateRallarBlackBoxAgentSession(toSessionFacade(calls), {
            consume: async () => {
                calls.push('consume');
                return agent;
            },
            isCancelled: () => false
        });

        expect({ activated, calls }).toEqual({ activated: agent, calls: ['end local', 'consume', 'activate:agent-session'] });
    });

    it('activates nothing when the ticket is consumed after the screen gave it up', async () => {
        const calls: string[] = [];

        const activated = await activateRallarBlackBoxAgentSession(toSessionFacade(calls), {
            consume: async () => session('agent'),
            isCancelled: () => true
        });

        expect({ activated, calls }).toEqual({ activated: undefined, calls: ['end local'] });
    });
});

function toSessionFacade(calls: string[]): RallarBlackBoxSessionFacade {
    return {
        auth: {
            endLocalSession: async () => {
                calls.push('end local');
            },
            activateSession: async (activated) => {
                calls.push(`activate:${activated.sessionId}`);
            }
        }
    };
}
