import { setAcceptedClientId } from '@shared-server/http/request-auth-service.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import {
    createStateApiRequestQuota,
    MAX_KNOWN_LOGINS,
    type StateApiRequestQuota
} from '../../../src/services/state-api/state-api-request-quota.ts';

const WINDOW_MS = 60_000;

function createQuota(refusedLogin: number): StateApiRequestQuota {
    return createStateApiRequestQuota({
        namespace: crypto.randomUUID(),
        rateLimits: { windowMs: WINDOW_MS, request: 300, eventList: 60, refusedLogin }
    });
}

/** One call with this login, which the route's check accepts for the client of the same name; `false` when refused. */
function callAccepted(quota: StateApiRequestQuota, login: string): boolean {
    const request = toRequest(login);
    const admission = quota.admit(request);
    if (admission === undefined) {
        return false;
    }
    setAcceptedClientId(request, login);
    admission.settle(new Response());
    return true;
}

function useAddressAllowance(quota: StateApiRequestQuota): void {
    for (let index = 0; quota.admit(toRequest(`unknown-${index}`)) !== undefined; index += 1);
}

function toRequest(login: string) {
    const headers: Readonly<Record<string, string>> = { authorization: `Bearer ${login}`, 'x-client-id': login };
    return { method: 'GET', path: '/api/state/groups', header: (name: string) => headers[name] };
}

function runAtTime(run: (setNow: (nowEpochMs: number) => void) => void): void {
    const originalNow = Date.now;
    let now = 1_000;
    Date.now = () => now;
    try {
        run((nowEpochMs) => now = nowEpochMs);
    }
    finally {
        Date.now = originalNow;
    }
}

test('a full store keeps every login it knows, and a new login stays on the address allowance', () => {
    runAtTime(() => {
        const quota = createQuota(5);
        for (let index = 0; index < MAX_KNOWN_LOGINS; index += 1) {
            assert.equal(callAccepted(quota, `login-${index}`), true);
        }
        assert.equal(callAccepted(quota, 'late'), true);
        useAddressAllowance(quota);

        assert.equal(callAccepted(quota, 'late'), false);
        assert.equal(callAccepted(quota, 'login-0'), true);
        assert.equal(callAccepted(quota, `login-${MAX_KNOWN_LOGINS - 1}`), true);
    });
});

test('a login stays known for ten minutes after its last accepted call', () => {
    runAtTime((setNow) => {
        const quota = createQuota(5);
        assert.equal(callAccepted(quota, 'alice'), true);
        setNow(9 * WINDOW_MS);
        assert.equal(callAccepted(quota, 'alice'), true);

        setNow(18 * WINDOW_MS);
        useAddressAllowance(quota);
        assert.equal(callAccepted(quota, 'alice'), true);

        setNow(29 * WINDOW_MS);
        useAddressAllowance(quota);
        assert.equal(callAccepted(quota, 'alice'), false);
    });
});

test('a store full of logins no longer in use takes a new one', () => {
    runAtTime((setNow) => {
        const quota = createQuota(5);
        for (let index = 0; index < MAX_KNOWN_LOGINS; index += 1) {
            assert.equal(callAccepted(quota, `login-${index}`), true);
        }
        setNow(12 * WINDOW_MS);
        assert.equal(callAccepted(quota, 'late'), true);
        useAddressAllowance(quota);

        assert.equal(callAccepted(quota, 'late'), true);
    });
});

test('a call that never reached its route costs the address nothing', () => {
    runAtTime(() => {
        const quota = createQuota(1);
        for (let index = 0; index < 5; index += 1) {
            const admission = quota.admit(toRequest('alice'));
            assert.notEqual(admission, undefined);
            admission!.settle(undefined);
        }
    });
});
