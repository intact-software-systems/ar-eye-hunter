import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { RegisterRequest } from '@shared/api/api-config.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { ConfigRouteDependencies } from '../../src/routes/config-route.ts';
import { createConfigRouteTestApp, createConfigRouteTestDependencies } from './config-route-test-runtime.ts';

const CODE = 'summer-party-2027';
const ACCOUNT = { username: 'new-player', password: 'a-password-1' };

interface RegistrationInput {
    readonly mode: ConfigRouteDependencies['authentication']['registrationMode'];
    readonly code: string | null;
    readonly sessionClientId?: string;
}

function createRegistrationApp({ mode, code, sessionClientId }: RegistrationInput) {
    const registered: RegisterRequest[] = [];
    const { authentication } = createConfigRouteTestDependencies();
    const app = createConfigRouteTestApp({
        authentication: {
            ...authentication,
            // The limiters are shared by every test of the process.
            rateLimits: { ...authentication.rateLimits, registrationIp: 1_000, registrationUsername: 1_000 },
            registrationMode: mode,
            registrationInvitationCode: code
        },
        requireApiAuthSession: () => Promise.resolve({ clientId: sessionClientId }) as never,
        appAuthInbox: {
            registerUser: ({ request }: Parameters<AppAuthInboxService['registerUser']>[0]) => {
                registered.push(request);
                return Promise.resolve(Either.ofRight({
                    clientId: 'user-1',
                    username: request.username,
                    displayName: null,
                    registeredAtEpochMs: 1
                }));
            }
        } as never
    });
    async function register(body: object, headers: Record<string, string> = {}) {
        const response = await app.request('/api/auth/register/requests/RegistrationRequest_0001', {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify(body)
        });
        const text = await response.text();
        return { status: response.status, code: JSON.parse(text).code, text };
    }
    return { app, registered, register };
}

test('an invitation server registers an account that brings the code and hands the code no further', async () => {
    const { app, register, registered } = createRegistrationApp({ mode: 'invitation', code: CODE });
    assert.equal((await register({ ...ACCOUNT, invitationCode: CODE })).status, 201);
    assert.deepEqual(registered, [ACCOUNT]);
    assert.equal((await (await app.request('/api/config')).text()).includes(CODE), false);
});

test('an invitation server refuses a missing or a wrong code before AppInbox and never repeats it', async () => {
    const { register, registered } = createRegistrationApp({ mode: 'invitation', code: CODE });
    for (
        const [presented, code] of [
            [undefined, 'invitation-code-required'],
            ['', 'invitation-code-required'],
            ['another-code-2027', 'invitation-code-refused'],
            [CODE.slice(0, -1), 'invitation-code-refused'],
            [`${CODE}x`, 'invitation-code-refused']
        ]
    ) {
        const refused = await register({
            ...ACCOUNT,
            ...(presented === undefined ? {} : { invitationCode: presented })
        });
        assert.deepEqual([refused.status, refused.code], [403, code]);
        assert.equal(refused.text.includes(CODE), false);
        assert.equal(Boolean(presented) && refused.text.includes(String(presented)), false);
    }
    assert.deepEqual(registered, []);
});

test('an invitation server without a code is closed to everyone but an administrator', async () => {
    const closed = createRegistrationApp({ mode: 'invitation', code: null, sessionClientId: 'admin' });
    const refused = await closed.register({ ...ACCOUNT, invitationCode: 'any-code-at-all' });
    assert.deepEqual([refused.status, refused.code], [403, 'registration-closed']);
    assert.equal((await closed.register(ACCOUNT, { authorization: 'Bearer admin-token' })).status, 201);
});

test('a page that still holds a session of a player needs the code and can use it', async () => {
    const headers = { authorization: 'Bearer player-token' };
    const { register, registered } = createRegistrationApp({ mode: 'invitation', code: CODE, sessionClientId: 'player' });
    assert.equal((await register(ACCOUNT, headers)).code, 'invitation-code-required');
    assert.deepEqual(registered, []);
    assert.equal((await register({ ...ACCOUNT, invitationCode: CODE }, headers)).status, 201);
});
