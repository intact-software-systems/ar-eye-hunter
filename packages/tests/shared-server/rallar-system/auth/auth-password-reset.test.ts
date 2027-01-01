import { describe, expect, it } from 'vitest';

import { createAuthPasswordVerifier, createRandomAuthPasswordSalt } from '@shared-server/rallar-system/auth/credentials/auth-password-verifier.ts';
import { hashPasswordResetCode, PASSWORD_RESET_CODE_TTL_MS } from '@shared-server/rallar-system/auth/credentials/password-reset-code.ts';
import type { AuthMutationCommand } from '@shared-server/rallar-system/auth/mutation/auth-mutation-contracts.ts';
import { PASSWORD_RESET_CODE_REFUSAL } from '@shared-server/rallar-system/auth/mutation/auth-mutation-rejected-error.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';

import {
    createAuthPasswordTestWorld,
    FIRST_PASSWORD,
    prepareRaceWrite,
    requireStored,
    type AuthPasswordTestWorld
} from './auth-password-test-world.ts';

const SECOND_PASSWORD = 'the second password';

describe('a password reset with a code from an administrator', () => {
    it('sets the player\'s own new password, and ends every session of the account', async () => {
        const { world, administrator } = await createResetWorld();
        const session = await world.login('player', 'login-1');

        const issued = requireStored((await world.run(issue(world, administrator))).right);

        expect(issued).toEqual({
            clientId: session.clientId,
            username: 'Player',
            code: expect.stringMatching(/^(?:[0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/u),
            expiresAtEpochMs: world.clock.nowEpochMs + PASSWORD_RESET_CODE_TTL_MS
        });
        expect(await world.sessions.findByAccessToken(session.accessToken)).toBeDefined();

        const reset = await world.run(redeem(world, issued.code));

        expect(reset.right).toEqual({ username: 'Player', blocked: false, endedSessionCount: 1 });
        expect(await world.accepts('player', SECOND_PASSWORD)).toBe(true);
        expect(await world.accepts('player', FIRST_PASSWORD)).toBe(false);
        expect(await world.sessions.findByAccessToken(session.accessToken)).toBeUndefined();
        expect(world.closedSessionIds()).toEqual([session.sessionId]);
    });

    it('takes the code as a person types it', async () => {
        const { world, administrator } = await createResetWorld();
        const { code } = requireStored((await world.run(issue(world, administrator))).right);

        const typed = ` ${code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l')} `;

        expect((await world.run(redeem(world, typed))).right).toBeDefined();
    });

    it('gives a repeated command the same code, and stores the plain code nowhere', async () => {
        const { world, administrator } = await createResetWorld();
        const first = await world.run(issue(world, administrator));
        const { code } = requireStored(first.right);

        expect((await issue(world, administrator)).right).toEqual(first.right);

        const stored = await world.storedText();
        expect(stored.split('codeDigest')).toHaveLength(3);
        expect(stored).not.toContain(code);
        expect(stored).not.toContain(code.replaceAll('-', ''));
    });

    it('answers a repeated reset with its first result, and takes a code only once', async () => {
        const { world, administrator } = await createResetWorld();
        const { code } = requireStored((await world.run(issue(world, administrator))).right);
        const first = await world.run(redeem(world, code));

        expect((await redeem(world, code)).right).toEqual(first.right);
        expect((await redeem(world, code, { requestId: 'reset-2' })).left?.status).toBe(403);
        expect((await redeem(world, code, { newPassword: 'a third password' })).left?.status).toBe(409);
        expect(await world.accepts('player', SECOND_PASSWORD)).toBe(true);
    });

    it('takes a code once when two requests use it at the same time', async () => {
        const { world, administrator } = await createResetWorld();
        const { code } = requireStored((await world.run(issue(world, administrator))).right);
        const first = await prepareRaceWrite(world, await resetCommand(world, code, 'the first new password'));
        const second = await prepareRaceWrite(world, await resetCommand(world, code, 'the second new password'));

        await first.commit();

        await expect(second.commit()).rejects.toThrow();
        expect(await world.accepts('player', 'the first new password')).toBe(true);
        await expect(prepareRaceWrite(world, await resetCommand(world, code, 'the second new password')))
            .rejects.toThrow(PASSWORD_RESET_CODE_REFUSAL);
    });

    it('refuses a wrong code, another account and an unknown name alike, before anything is queued', async () => {
        const { world, administrator } = await createResetWorld();
        const { code } = requireStored((await world.run(issue(world, administrator))).right);
        const queued = (await world.queuedCommands()).length;

        const refusals = [
            await redeem(world, 'AAAA-AAAA-AAAA-AAAA'),
            await redeem(world, ''),
            await redeem(world, code, { username: 'neighbour' }),
            await redeem(world, code, { username: 'nobody' })
        ].map(({ left }) => [left?.status, left?.message]);

        expect(new Set(refusals.map((refusal) => JSON.stringify(refusal))).size).toBe(1);
        expect(refusals[0]?.[0]).toBe(403);
        expect(await world.queuedCommands()).toHaveLength(queued);
        expect(await world.accepts('neighbour', FIRST_PASSWORD)).toBe(true);
    });

    it('refuses a code after its hour, one that a newer code replaced, and one from before a password change', async () => {
        const { world, administrator } = await createResetWorld();
        const older = requireStored((await world.run(issue(world, administrator))).right);
        const newer = requireStored((await world.run(issue(world, administrator, { requestId: 'issue-2' }))).right);
        expect(newer.code).not.toBe(older.code);
        expect((await redeem(world, older.code)).left?.status).toBe(403);

        world.clock.nowEpochMs = newer.expiresAtEpochMs;
        expect((await redeem(world, newer.code)).left?.status).toBe(403);
        world.clock.nowEpochMs -= 1;

        const player = await world.login('player', 'login-1');
        await world.run(world.runtime.service.changePassword({
            requestId: 'change-1',
            traceId: 'trace',
            session: player,
            currentPassword: FIRST_PASSWORD,
            newPassword: 'changed by the player'
        }));
        expect((await redeem(world, newer.code)).left?.status).toBe(403);
        expect(await world.accepts('player', 'changed by the player')).toBe(true);
    });

    it('leaves a blocked account blocked, and says so to the holder of the code', async () => {
        const { world, administrator } = await createResetWorld();
        await world.run(world.runtime.service.setAccountAccess({
            requestId: 'block-1',
            traceId: 'trace',
            administrator,
            target: { kind: 'username', normalizedUsername: 'player' },
            status: 'disabled'
        }));
        const { code } = requireStored((await world.run(issue(world, administrator))).right);

        expect((await world.run(redeem(world, code))).right).toEqual({ username: 'Player', blocked: true, endedSessionCount: 0 });

        expect((await world.users.findByUsername('player'))?.status).toBe('disabled');
        expect(await world.accepts('player', SECOND_PASSWORD)).toBe(true);
    });

    it('gives no code for an administrator or an unknown account, or to a caller who is no administrator', async () => {
        const { world, administrator } = await createResetWorld();
        const player = await world.login('player', 'login-1');

        const refused = async (caller: IssuedAuthSession, normalizedUsername: string) =>
            (await world.run(issue(world, caller, { requestId: `for-${normalizedUsername}`, normalizedUsername }))).left?.status;

        expect(await refused(administrator, 'operator')).toBe(409);
        expect(await refused(administrator, 'nobody')).toBe(404);
        expect(await refused(player, 'neighbour')).toBe(403);
    });

    it('helps an administrator who forgot their password while another account is the only administrator', async () => {
        const world = await createAuthPasswordTestWorld();
        const [forgetful] = world.adminClientIds.splice(0);
        const helper = await world.login('neighbour', 'login-helper');
        world.adminClientIds.push(helper.clientId);

        const issued = await world.run(issue(world, helper, { normalizedUsername: 'operator' }));
        const { code, clientId } = requireStored(issued.right);
        const reset = await world.run(redeem(world, code, { username: 'operator' }));

        expect(reset.right?.username).toBe('Operator');
        expect(await world.accepts('operator', SECOND_PASSWORD)).toBe(true);
        expect(clientId, 'the id that names the administrator again').toBe(forgetful);
    });

    it('refuses the code of an account that has become an administrator', async () => {
        const { world, administrator } = await createResetWorld();
        const { code, clientId } = requireStored((await world.run(issue(world, administrator))).right);
        world.adminClientIds.push(clientId);

        expect((await world.run(redeem(world, code))).left?.status).toBe(403);
        expect(await world.accepts('player', FIRST_PASSWORD)).toBe(true);
    });

    it('holds the new password to the rules of a registration', async () => {
        const { world } = await createResetWorld();

        await expect(redeem(world, 'AAAA-AAAA-AAAA-AAAA', { newPassword: '' })).rejects.toThrow(/Password/u);
    });
});

async function createResetWorld() {
    const world = await createAuthPasswordTestWorld();
    return { world, administrator: await world.login('operator', 'login-operator') };
}

function issue(
    world: AuthPasswordTestWorld,
    administrator: IssuedAuthSession,
    input: Readonly<{ requestId?: string; normalizedUsername?: string; }> = {}
) {
    return world.runtime.service.issuePasswordReset({
        requestId: input.requestId ?? 'issue-1',
        traceId: 'trace',
        administrator,
        target: { kind: 'username', normalizedUsername: input.normalizedUsername ?? 'player' }
    });
}

function redeem(
    world: AuthPasswordTestWorld,
    code: string,
    input: Readonly<{ requestId?: string; username?: string; newPassword?: string; }> = {}
) {
    return world.runtime.service.resetPassword({
        requestId: 'reset-1',
        traceId: 'trace',
        username: 'PLAYER',
        code,
        newPassword: SECOND_PASSWORD,
        ...input
    });
}

async function resetCommand(world: AuthPasswordTestWorld, code: string, newPassword: string): Promise<AuthMutationCommand> {
    return {
        version: 1,
        kind: 'reset-password',
        requestId: `race-${newPassword}`,
        capturedAtEpochMs: world.clock.nowEpochMs,
        normalizedUsername: 'player',
        codeDigest: await hashPasswordResetCode(code),
        verifier: await createAuthPasswordVerifier(newPassword, createRandomAuthPasswordSalt())
    };
}
