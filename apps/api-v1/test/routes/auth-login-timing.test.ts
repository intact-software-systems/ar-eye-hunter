import { test } from 'bun:test';
import { Hono } from 'hono';
import assert from 'node:assert/strict';

import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { AuthLoginTiming } from '@shared-server/rallar-system/auth/login/auth-login-timing.ts';
import { authenticateAuthUser } from '@shared-server/rallar-system/auth/login/authenticate-auth-user.ts';
import { prepareAuthUserRegistration } from '@shared-server/rallar-system/auth/login/prepare-auth-user-registration.ts';
import type { RallarTimingEvent, RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { Either } from '@shared/resilience/Either.ts';

import { registerConfigRoutes } from '../../src/routes/config-route.ts';
import { createHttpTimingMiddleware } from '../../src/services/http-timing-middleware.ts';
import { createConfigRouteTestDependencies } from './config-route-test-runtime.ts';

const credentials = { username: 'private-user', password: 'secret-pass' };

async function createRegisteredUser() {
    const value = await prepareAuthUserRegistration(credentials, { clientId: 'private-client', capturedAtEpochMs: 1 });
    return {
        value,
        entry: { key: 'user', value: JSON.stringify(value), revision: 1, expireAtTimestamp: 0, updatedTimestamp: '1' }
    };
}

async function createLoginApp(timing: RallarTimingSink | undefined) {
    const app = new Hono();
    app.use('/api/*', createHttpTimingMiddleware({ timing }));
    const user = await createRegisteredUser();
    const dependencies = createConfigRouteTestDependencies();
    dependencies.authUserRepository.findByNormalizedUsernameEntry = async () => user;
    dependencies.appAuthInbox.issueSession = async () =>
        Either.ofRight({
            username: user.value.username,
            clientId: user.value.clientId,
            accessToken: 'private-token',
            sessionId: 'private-session',
            expiresAtEpochMs: 1_000
        });
    registerConfigRoutes(app, dependencies);
    return app;
}

function postLogin(app: Hono, password: string, traceId = 'login-success') {
    return app.request('/api/auth/login/requests/private-request-id-1234', {
        method: 'POST',
        headers: { 'x-request-id': traceId },
        body: JSON.stringify({ ...credentials, password })
    });
}

test('login splits authentication phases and session work with the HTTP trace and no credentials', async () => {
    const events: RallarTimingEvent[] = [];
    const app = await createLoginApp((event) => events.push(event));
    assert.equal((await postLogin(app, credentials.password)).status, 200);
    assert.equal((await postLogin(app, 'wrong-secret', 'login-denied')).status, 401);
    const logins = events.filter((event) => event.component === 'auth' && event.operation === 'login');
    assert.deepEqual(logins.map((event) => [event.status, event.httpStatus]), [['ok', 200], ['error', 401]]);
    const traces = logins.map((event) => event.traceId);
    assert.deepEqual(traces, ['login-success', 'login-denied']);
    assert.deepEqual(events.filter((event) => event.component === 'http').map((event) => event.traceId), traces);
    assert.doesNotMatch(JSON.stringify(logins), /private-|secret/);
    for (const event of logins) {
        const phases = event.details;
        assert.ok(phases);
        for (const key of ['ingressMs', 'lookupMs', 'admissionMs', 'verificationMs', 'responseMs']) {
            assert.equal(typeof phases[key], 'number');
        }
        assert.equal(typeof phases.sessionIssueMs, event.status === 'ok' ? 'number' : 'undefined');
        const elapsed = Object.values(phases).reduce<number>((sum, duration) => sum + Number(duration), 0);
        assert.ok(Math.abs(elapsed - event.durationMs) < 0.1);
    }
});

test('a disabled or failed timing sink leaves login behavior intact', async () => {
    const disabled = await createLoginApp(undefined);
    assert.equal((await postLogin(disabled, credentials.password)).status, 200);
    const unavailable = await createLoginApp(() => {
        throw new Error('timing unavailable');
    });
    assert.equal((await postLogin(unavailable, credentials.password)).status, 200);
});

test('waiting for password capacity does not inflate the lookup or proof duration', async () => {
    let now = 3;
    const timing = new AuthLoginTiming(0, () => now);
    const user = await createRegisteredUser();
    class DelayedAdmission extends AuthPasswordDerivationAdmission {
        override async admit<T>(derive: () => Promise<T>): Promise<T> {
            now += 80;
            const verified = await derive();
            now += 7;
            return verified;
        }
    }
    const identity = await authenticateAuthUser(credentials, {
        timing,
        userRepository: {
            findByNormalizedUsernameEntry: async () => {
                now += 11;
                return user;
            }
        },
        passwordDerivationAdmission: new DelayedAdmission({ maxConcurrentDerivations: 1 })
    });
    assert.ok(identity);
    assert.deepEqual(timing.finish(now), {
        ingressMs: 3,
        lookupMs: 11,
        admissionMs: 80,
        verificationMs: 7,
        otherMs: 0
    });
});
