import { describe, expect, it } from 'vitest';

import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import { createAuthPasswordVerifier, createRandomAuthPasswordSalt } from '@shared-server/rallar-system/auth/credentials/auth-password-verifier.ts';
import type { AuthMutationCommand } from '@shared-server/rallar-system/auth/mutation/auth-mutation-contracts.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';

import {
    createAuthPasswordTestWorld,
    FIRST_PASSWORD,
    requireStored,
    type AuthPasswordTestWorld
} from './auth-password-test-world.ts';

const SECOND_PASSWORD = 'the second password';

describe('changing the password of the signed-in account', () => {
    it('writes the new password, ends every other session of the account and keeps the caller signed in', async () => {
        const world = await createAuthPasswordTestWorld();
        const caller = await world.login('player', 'login-1');
        const phone = await world.login('player', 'login-2');
        const neighbour = await world.login('neighbour', 'login-3');

        const changed = await world.run(change(world, caller));

        expect(changed.right).toEqual({ username: 'Player', endedSessionCount: 1 });
        expect(await world.accepts('player', SECOND_PASSWORD)).toBe(true);
        expect(await world.accepts('player', FIRST_PASSWORD)).toBe(false);
        expect(await world.users.findByClientId(caller.clientId)).toEqual(await world.users.findByUsername('player'));
        expect(await world.sessions.findByAccessToken(caller.accessToken)).toBeDefined();
        expect(await world.sessions.findByAccessToken(phone.accessToken)).toBeUndefined();
        expect(await world.sessions.findByAccessToken(neighbour.accessToken)).toBeDefined();
        expect(world.closedSessionIds()).toEqual([phone.sessionId]);
    });

    it('answers a repeated request with its first result, and refuses it for another new password', async () => {
        const world = await createAuthPasswordTestWorld();
        const caller = await world.login('player', 'login-1');
        const first = await world.run(change(world, caller));

        expect((await change(world, caller)).right).toEqual(first.right);
        expect((await change(world, caller, { newPassword: 'a third password' })).left?.status).toBe(409);
        expect(await world.accepts('player', SECOND_PASSWORD)).toBe(true);
    });

    it('refuses a wrong current password with 403 before anything is queued, and takes the same request again', async () => {
        const world = await createAuthPasswordTestWorld();
        const caller = await world.login('player', 'login-1');
        const queued = (await world.queuedCommands()).length;

        expect((await change(world, caller, { currentPassword: 'a guess' })).left?.status).toBe(403);

        expect(await world.queuedCommands()).toHaveLength(queued);
        expect(await world.accepts('player', FIRST_PASSWORD)).toBe(true);
        expect((await world.run(change(world, caller))).right).toBeDefined();
    });

    it('holds a new password to the rules of a registration', async () => {
        const world = await createAuthPasswordTestWorld();
        const caller = await world.login('player', 'login-1');

        for (const newPassword of ['', 'x'.repeat(1_025)]) {
            await expect(change(world, caller, { newPassword })).rejects.toThrow(/Password/u);
        }
    });

    it('lets an administrator change their own password', async () => {
        const world = await createAuthPasswordTestWorld();

        const changed = await world.run(change(world, await world.login('operator', 'login-1')));

        expect(changed.right?.username).toBe('Operator');
        expect(await world.accepts('operator', SECOND_PASSWORD)).toBe(true);
    });

    it('refuses a client that has no registered account', async () => {
        const world = await createAuthPasswordTestWorld();
        const caller = { ...await world.login('player', 'login-1'), clientId: 'bundled-client' };

        expect((await change(world, caller)).left?.status).toBe(409);
    });

    it('refuses a password that another request replaced in the meantime', async () => {
        const world = await createAuthPasswordTestWorld();
        const caller = await world.login('player', 'login-1');
        const service = createRaceService(world);
        const late = await changeCommand(world, caller);
        await world.run(change(world, caller));

        const read = await service.read(late);
        const facts = { kind: late.kind, serviceId: 'race', traceId: 'race' };
        const computed = service.compute(late, read, facts);

        expect(service.validate({ command: late, read, facts, computed }).map(({ cause }) => 'status' in cause && cause.status))
            .toEqual([409]);
    });

    it.each(['change', 'login'] as const)('conflicts with a login that runs at the same time when the %s commits first', async (firstToCommit) => {
        const world = await createAuthPasswordTestWorld();
        const caller = await world.login('player', 'login-1');
        const service = createRaceService(world);
        const prepare = async (command: AuthMutationCommand) => {
            const facts = { kind: command.kind, serviceId: 'race', traceId: 'race' };
            const computed = service.compute(command, await service.read(command), facts);
            expect(service.validate({ command, read: computed.read, facts, computed })).toEqual([]);
            return computed;
        };
        const pair = [await prepare(await changeCommand(world, caller)), await prepare(await loginCommand(world))];
        const [first, second] = firstToCommit === 'change' ? pair : pair.toReversed();

        await world.runtime.database.begin(async (transaction) => await service.write(transaction, first));

        await expect(world.runtime.database.begin(async (transaction) => await service.write(transaction, second)))
            .rejects.toThrow();
    });
});

function change(
    world: AuthPasswordTestWorld,
    session: IssuedAuthSession,
    passwords: Readonly<{ currentPassword?: string; newPassword?: string; }> = {}
) {
    return world.runtime.service.changePassword({
        requestId: 'change-1',
        traceId: 'trace',
        session,
        currentPassword: FIRST_PASSWORD,
        newPassword: SECOND_PASSWORD,
        ...passwords
    });
}

function createRaceService(world: AuthPasswordTestWorld) {
    return createAuthMutationService({ runtimeRepository: world.repository, serviceId: 'race' });
}

async function changeCommand(world: AuthPasswordTestWorld, caller: IssuedAuthSession): Promise<AuthMutationCommand> {
    return {
        version: 1,
        kind: 'change-password',
        requestId: 'race-change',
        capturedAtEpochMs: world.clock.nowEpochMs,
        session: requireStored(await world.sessions.findBySessionId(caller.sessionId)),
        provedPasswordHash: requireStored(await world.users.findByUsername('player')).passwordHash,
        verifier: await createAuthPasswordVerifier(SECOND_PASSWORD, createRandomAuthPasswordSalt())
    };
}

async function loginCommand(world: AuthPasswordTestWorld): Promise<AuthMutationCommand> {
    const { entry, value } = requireStored(await world.users.findByNormalizedUsernameEntry('player'));
    const capturedAtEpochMs = world.clock.nowEpochMs;
    const { clientId, username, normalizedUsername } = value;
    return {
        version: 1,
        kind: 'issue-session',
        requestId: 'race-login',
        capturedAtEpochMs,
        authority: { kind: 'registered-user', clientId, normalizedUsername, userRevision: entry.revision },
        session: {
            clientId,
            username,
            sessionId: 'race-session',
            accessTokenDigest: 'race-token-digest',
            issuedAtEpochMs: capturedAtEpochMs,
            expiresAtEpochMs: capturedAtEpochMs + 1_000
        }
    };
}
