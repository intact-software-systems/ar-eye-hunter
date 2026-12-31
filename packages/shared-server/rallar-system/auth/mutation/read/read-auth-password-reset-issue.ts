import type { AuthMutationRead, IssueAuthPasswordResetCommand } from '../auth-mutation-contracts.ts';
import { readAdministeredAccount, type ReadAdministeredAccountInput } from './read-auth-account-access.ts';

export async function readAuthPasswordResetIssue(
    input: ReadAdministeredAccountInput & Readonly<{ command: IssueAuthPasswordResetCommand; }>
): Promise<Extract<AuthMutationRead, { kind: 'issue-password-reset'; }>> {
    const account = await readAdministeredAccount(input);
    const passwordReset = account.byClientId === null
        ? undefined
        : await input.users.readPasswordResetEntry(account.byClientId.value.clientId);
    return {
        kind: 'issue-password-reset',
        ...account,
        passwordReset: passwordReset?.value ?? null,
        expiredPasswordResetEntry: passwordReset?.expiredEntry ?? null
    };
}
