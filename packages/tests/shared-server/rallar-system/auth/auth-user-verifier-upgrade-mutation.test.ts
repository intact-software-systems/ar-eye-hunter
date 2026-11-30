import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import {
    toAuthAppInboxType,
    toAuthCommandContextId,
    toAuthCommandSenderId,
    toAuthIntentContextId,
    toAuthIntentSenderId
} from '@shared-server/rallar-system/auth/inbox/auth-app-inbox-routing.ts';
import type {
    AuthMutationRead,
    UpgradeAuthUserVerifierCommand,
    UpgradeAuthUserVerifierIntent
} from '@shared-server/rallar-system/auth/mutation/auth-mutation-contracts.ts';
import { computeAuthMutation } from '@shared-server/rallar-system/auth/mutation/compute/compute-auth-mutation.ts';
import { decodeAuthMutationCommand } from '@shared-server/rallar-system/auth/mutation/decode-auth-mutation-command.ts';
import { decodeAuthMutationIntent } from '@shared-server/rallar-system/auth/mutation/decode-auth-mutation-intent.ts';
import { decodeAuthMutationResult } from '@shared-server/rallar-system/auth/mutation/decode-auth-mutation-result.ts';
import { validateAuthMutation } from '@shared-server/rallar-system/auth/mutation/validate/validate-auth-mutation.ts';
import type { PersistedAuthUser } from '@shared-server/rallar-system/auth/persistence/persisted-auth-user.ts';
import type { RuntimeStateEntryValue } from '@shared-server/runtime-state/runtime-state-json-store.ts';

type UpgradeRead = Extract<AuthMutationRead, { kind: 'upgrade-user-verifier'; }>;

const legacyUser: PersistedAuthUser = {
    clientId: 'client-1',
    username: 'Alice',
    normalizedUsername: 'alice',
    displayName: null,
    passwordHash: 'legacy-password-hash',
    passwordSalt: 'legacy-password-salt',
    passwordAlgorithm: 'pbkdf2-sha256',
    passwordIterations: 120_000,
    roles: ['member'],
    status: 'active',
    createdAtEpochMs: 1_000,
    updatedAtEpochMs: 1_000
};
const verifier = {
    passwordHash: 'upgraded-password-hash',
    passwordSalt: 'upgraded-password-salt',
    passwordAlgorithm: 'pbkdf2-sha256',
    passwordIterations: 600_000
} as const;
const expected = {
    clientId: 'client-1',
    normalizedUsername: 'alice',
    userRevision: 4,
    passwordHash: 'legacy-password-hash'
} as const;
const intent: UpgradeAuthUserVerifierIntent = {
    version: 1,
    kind: 'upgrade-user-verifier',
    requestId: 'upgrade-request-0123456789',
    expected,
    verifier
};
const command: UpgradeAuthUserVerifierCommand = {
    version: 1,
    kind: 'upgrade-user-verifier',
    requestId: 'upgrade-request-0123456789',
    capturedAtEpochMs: 9_000,
    expected,
    verifier
};

describe('auth user verifier upgrade compute', () => {
    it('rewrites both user index rows to the new verifier behind their read revisions', () => {
        const read = upgradeRead(legacyUser, 4);

        const computed = computeUpgrade(read);

        const upgradedUser = { ...legacyUser, ...verifier, updatedAtEpochMs: 9_000 };
        expect(computed.outcome).toBe('write');
        expect(computed.result).toEqual({
            requestId: 'upgrade-request-0123456789',
            kind: 'user-verifier-upgrade',
            outcome: 'upgraded'
        });
        expect(computed.persistence.operations).toEqual([
            {
                kind: 'update',
                namespace: 'auth-users:by-username',
                key: 'username=alice',
                value: JSON.stringify(upgradedUser),
                expireAtIsoTimestamp: expect.any(String),
                expectedRevision: 4
            },
            {
                kind: 'update',
                namespace: 'auth-users:by-client-id',
                key: 'client=client-1',
                value: JSON.stringify(upgradedUser),
                expireAtIsoTimestamp: expect.any(String),
                expectedRevision: 4
            }
        ]);
        expect(validateUpgrade(read, computed)).toEqual([]);
    });

    it('replays without writes when both rows already carry this request\'s verifier', () => {
        const read = upgradeRead({ ...legacyUser, ...verifier, updatedAtEpochMs: 9_000 }, 5);

        const computed = computeUpgrade(read);

        expect(computed.outcome).toBe('replay');
        expect(computed.result).toMatchObject({ outcome: 'upgraded' });
        expect(computed.persistence.operations).toEqual([]);
        expect(validateUpgrade(read, computed)).toEqual([]);
    });

    it.each([
        ['a concurrent upgrade changed the verifier', { ...legacyUser, passwordHash: 'other-hash', passwordIterations: 600_000 }, 5],
        ['the row moved past the verified revision', legacyUser, 5]
    ])('is superseded without writes when %s', (_label, user, revision) => {
        const read = upgradeRead(user, revision);

        const computed = computeUpgrade(read);

        expect(computed.outcome).toBe('no-op');
        expect(computed.result).toEqual({
            requestId: 'upgrade-request-0123456789',
            kind: 'user-verifier-upgrade',
            outcome: 'superseded'
        });
        expect(computed.persistence.operations).toEqual([]);
        expect(validateUpgrade(read, computed)).toEqual([]);
    });
});

describe('auth user verifier upgrade validation', () => {
    it('returns every issue of a weak verifier on a disabled user', () => {
        const weakCommand: UpgradeAuthUserVerifierCommand = {
            ...command,
            verifier: { ...verifier, passwordIterations: 100_000 }
        };
        const read = upgradeRead({ ...legacyUser, status: 'disabled' }, 4);
        const computed = computeAuthMutation({ command: weakCommand, read, facts: upgradeFacts() });

        const issues = validateAuthMutation({ command: weakCommand, read, facts: upgradeFacts(), computed });

        expect(issues.map((issue) => issue.message)).toEqual([
            'Auth user verifier upgrade is below the current work factor',
            'Auth user verifier upgrade does not raise the stored work factor',
            'Auth user verifier upgrade requires an active user'
        ]);
    });

    it('refuses user indexes that disagree', () => {
        const read: UpgradeRead = { ...upgradeRead(legacyUser, 4), byClientId: null };
        const computed = computeUpgrade(read);

        expect(validateUpgrade(read, computed).map((issue) => issue.message)).toEqual([
            'Auth user indexes are inconsistent'
        ]);
    });
});

describe('auth user verifier upgrade codecs and routing', () => {
    it('round-trips the intent, command and both results', () => {
        expect(decodeAuthMutationIntent(intent)).toEqual(intent);
        expect(decodeAuthMutationCommand(command)).toEqual(command);
        for (const outcome of ['upgraded', 'superseded'] as const) {
            const result = { requestId: command.requestId, kind: 'user-verifier-upgrade', outcome } as const;
            expect(decodeAuthMutationResult(result)).toEqual(result);
        }
    });

    it('refuses a plaintext password or a malformed verifier', () => {
        expect(() => decodeAuthMutationIntent({ ...intent, verifier: { ...verifier, password: 'secret' } }))
            .toThrow('forbidden plaintext field: password');
        expect(() => decodeAuthMutationCommand({ ...command, password: 'secret' })).toThrow(TypeError);
        expect(() => decodeAuthMutationIntent({ ...intent, verifier: { ...verifier, passwordIterations: 0 } }))
            .toThrow(TypeError);
        expect(() => decodeAuthMutationCommand({ ...command, expected: { ...expected, passwordHash: '' } }))
            .toThrow(TypeError);
        expect(() => decodeAuthMutationResult({ requestId: 'r', kind: 'user-verifier-upgrade', outcome: 'maybe' }))
            .toThrow(TypeError);
    });

    it('queues the upgrade under its own type, keyed by username and sent by the user', () => {
        expect(toAuthAppInboxType(intent)).toBe(AppInboxType.AUTH_USER_VERIFIER_UPGRADE);
        expect(AppInboxType.AUTH_USER_VERIFIER_UPGRADE).toBe('AUTH_USER_VERIFIER_UPGRADE');
        expect(toAuthIntentContextId(intent)).toBe('operation=upgrade-user-verifier:username=alice');
        expect(toAuthCommandContextId(command)).toBe('operation=upgrade-user-verifier:username=alice');
        expect(toAuthIntentSenderId(intent)).toBe('client-1');
        expect(toAuthCommandSenderId(command)).toBe('client-1');
    });
});

function upgradeRead(user: PersistedAuthUser, revision: number): UpgradeRead {
    return {
        kind: 'upgrade-user-verifier',
        byUsername: userEntry(user, 'username=alice', revision),
        byClientId: userEntry(user, 'client=client-1', revision)
    };
}

function userEntry(user: PersistedAuthUser, key: string, revision: number): RuntimeStateEntryValue<PersistedAuthUser> {
    return {
        entry: {
            key,
            value: JSON.stringify(user),
            expireAtTimestamp: Number.MAX_SAFE_INTEGER,
            updatedTimestamp: '2026-11-30T00:00:00.000Z',
            revision
        },
        value: user
    };
}

function upgradeFacts() {
    return { kind: 'upgrade-user-verifier', serviceId: 'auth-upgrade-test', traceId: 'trace-upgrade' } as const;
}

function computeUpgrade(read: UpgradeRead) {
    return computeAuthMutation({ command, read, facts: upgradeFacts() });
}

function validateUpgrade(read: UpgradeRead, computed: ReturnType<typeof computeUpgrade>) {
    return validateAuthMutation({ command, read, facts: upgradeFacts(), computed });
}
