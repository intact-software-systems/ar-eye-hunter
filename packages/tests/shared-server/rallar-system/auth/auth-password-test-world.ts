import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import { verifyAuthUserPassword } from '@shared-server/rallar-system/auth/credentials/auth-password-verifier.ts';
import {
    materializeAuthUserRegistration,
    prepareAuthUserRegistrationVerifier
} from '@shared-server/rallar-system/auth/login/prepare-auth-user-registration.ts';
import type { AuthMutationCommand } from '@shared-server/rallar-system/auth/mutation/auth-mutation-contracts.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import type { Either } from '@shared/resilience/Either.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import {
    createAuthInboxTestRuntime,
    runAuthInboxCommand,
    type AuthInboxTestRuntime
} from './auth-app-inbox-test-runtime.ts';

const HOUR_MS = 3_600_000;
export const FIRST_PASSWORD = 'the first password';
/** Derived once for each test file, before its tests, because the derivation is slow on purpose. */
const registration = await prepareAuthUserRegistrationVerifier({ username: 'Operator', password: FIRST_PASSWORD }, {});

export type AuthPasswordTestWorld = Awaited<ReturnType<typeof createAuthPasswordTestWorld>>;

/** Registered accounts `Operator`, an administrator, `Player` and `Neighbour`, all with the first password. */
export async function createAuthPasswordTestWorld() {
    const repository = new FakeRuntimeStateRepository();
    const adminClientIds: string[] = [];
    const clock = { nowEpochMs: Date.now() };
    const runtime: AuthInboxTestRuntime = createAuthInboxTestRuntime({
        runtimeRepository: repository,
        serviceId: 'password-test',
        credentialSecret: 'password-test-secret-0123456789abcdef',
        nowEpochMs: () => clock.nowEpochMs,
        adminClientIds
    });
    const users = new AuthUserRepository(repository);
    const sessions = new AuthSessionRepository(repository);
    let commandCount = 0;
    const run = async <Result>(pending: Promise<Either<AppInboxFailure, Result>>) =>
        await runAuthInboxCommand({ pending, queue: runtime.queue, reader: runtime.reader, minimumEntries: ++commandCount });
    const login = async (normalizedUsername: string, requestId: string): Promise<IssuedAuthSession> => {
        const user = requireStored(await users.findByNormalizedUsernameEntry(normalizedUsername));
        const { clientId, username } = user.value;
        const issued = await run(runtime.service.issueSession({
            requestId,
            traceId: 'trace',
            clientId,
            username,
            ttlMs: HOUR_MS,
            authority: { kind: 'registered-user', clientId, normalizedUsername, userRevision: user.entry.revision }
        }));
        return requireStored(await sessions.findByAccessToken(requireStored(issued.right).accessToken));
    };
    for (const username of ['Operator', 'Player', 'Neighbour']) {
        const normalizedUsername = username.toLowerCase();
        await users.putUser(materializeAuthUserRegistration(
            { ...registration, username, normalizedUsername },
            { clientId: `client-${normalizedUsername}`, capturedAtEpochMs: clock.nowEpochMs }
        ));
    }
    adminClientIds.push('client-operator');
    return {
        adminClientIds,
        clock,
        login,
        repository,
        run,
        runtime,
        sessions,
        users,
        accepts: async (username: string, password: string) => await verifyAuthUserPassword(password, requireStored(await users.findByUsername(username))),
        closedSessionIds: () =>
            [...runtime.database.outboxEntries.values()]
                .map((entry) => JSON.parse(entry.resource))
                .filter((message) => message.route.topicId === 'auth.session.logout')
                .map((message) => message.targets.toPeerId)
                .sort(),
        queuedCommands: async () => await Promise.all((await runtime.queue.getAllKeys()).map((key) => runtime.queue.getItem(key))),
        /** Every stored text that a reset touches: commands, results, notices and the account's rows. */
        storedText: async () =>
            JSON.stringify([
                await Promise.all((await runtime.queue.getAllKeys()).map((key) => runtime.queue.getItem(key))),
                runtime.results.allEntries(),
                [...runtime.database.outboxEntries.values()],
                await repository.findEntriesByPrefixPage('auth-users:password-reset', '', { limit: 10 })
            ])
    };
}

export function createRaceService(world: AuthPasswordTestWorld) {
    return createAuthMutationService({ runtimeRepository: world.repository, serviceId: 'race' });
}

/** What a command would write, computed and accepted from the state as it is now; `commit` writes it later. */
export async function prepareRaceWrite(world: AuthPasswordTestWorld, command: AuthMutationCommand) {
    const service = createRaceService(world);
    const facts = { kind: command.kind, serviceId: 'race', traceId: 'race' };
    const computed = service.compute(command, await service.read(command), facts);
    const issues = service.validate({ command, read: computed.read, facts, computed });
    if (issues.length > 0) {
        throw new Error(`The command is refused: ${issues.map(({ message }) => message).join(', ')}`);
    }
    return {
        commit: async () => await world.runtime.database.begin(async (transaction) => await service.write(transaction, computed))
    };
}

export function requireStored<Value>(value: Value | undefined): Value {
    if (value === undefined) {
        throw new Error('Expected a value');
    }
    return value;
}
