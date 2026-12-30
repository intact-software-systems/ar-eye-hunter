import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { describe, expect, it } from 'vitest';

import {
    authenticateRallarBlackBox,
    authErrorMessage,
    bootstrapMatchesAuthSession,
    bootstrapPatchFromAuthSession,
    type RallarBlackBoxAuthFacade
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

const REGISTRATION_PATH = '/api/auth/register/requests/register-request-id';
const LOGIN_PATH = '/api/auth/login/requests/login-request-id';
const REGISTERING_INPUT = {
    apiBaseUrl: 'https://api.example.test',
    username: 'alice',
    password: 'secret',
    register: true
};

function createRefusingFacade(
    refusal: ApiHttpError,
    login: RallarBlackBoxAuthFacade['auth']['login']
): RallarBlackBoxAuthFacade {
    return { configure: () => {}, auth: { login, registerAndLogin: async () => await Promise.reject(refusal) } };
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

    it.each([
        { status: 401, code: 'authentication-required' },
        { status: 403, code: 'authorization-denied' }
    ])('signs an existing user in when the server answers its registration with HTTP $status', async ({ status, code }) => {
        const loginSession = session('alice');

        await expect(authenticateRallarBlackBox(
            createRefusingFacade(apiMutationError(REGISTRATION_PATH, status, code, 'Forbidden'), async () => loginSession),
            REGISTERING_INPUT
        )).resolves.toBe(loginSession);
    });

    it.each([
        {
            code: 'authorization-denied',
            told: 'No account has this name and password, and new accounts are not made on this page.'
        },
        {
            code: 'invitation-code-required',
            told: 'No account has this name and password. New accounts are not made on this page: make one with the ' +
                'invitation code in a game that uses this server.'
        }
    ])('says where an account is made when the server answers $code and knows no such user', async ({ code, told }) => {
        const failure = await authenticateRallarBlackBox(
            createRefusingFacade(apiMutationError(REGISTRATION_PATH, 403, code, 'Forbidden'), async () => {
                throw apiMutationError(LOGIN_PATH, 401, 'authentication-required', 'Invalid username or password');
            }),
            REGISTERING_INPUT
        ).catch((error) => error);

        expect(authErrorMessage(failure)).toBe(told);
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
