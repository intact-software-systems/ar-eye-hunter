import {
    decodeAdminAccountAccessResponse,
    type AdminAccountAccessResponse
} from '@shared/api/admin-moderation/admin-account-access.ts';
import {
    decodeAdminPasswordResetResponse,
    type AdminPasswordResetResponse
} from '@shared/api/admin-moderation/admin-password-reset.ts';

import { normalizeApiBaseUrl } from '../api-client-config.ts';
import { AuthenticatedResource } from '../api/authenticated-resource.ts';
import { sendApiHttpRequest } from '../api/send-api-http-request.ts';

export namespace AdminAccounts {
    export interface Action {
        /** `password-reset` asks for the code with which the player sets a new password. */
        readonly kind: 'block' | 'unblock' | 'password-reset';
        readonly username: string;
    }
    export type Answer =
        | Readonly<{ kind: 'access'; }> & AdminAccountAccessResponse
        | Readonly<{ kind: 'code'; }> & AdminPasswordResetResponse;
    export interface View {
        /** The last answer in this sign-in; null before the first. */
        readonly answer: Answer | null;
    }
    export interface Config {
        readonly apiBaseUrl: string;
    }
    export interface Accepted {
        readonly signal: AbortSignal;
        readonly answer: Answer;
    }
}

/** Accounts belong to no application, so this resource names none. */
const NO_SCOPE = { applicationId: '', workspaceId: '' };

/** What an administrator does to an account; the authenticated resource owns request retry and account fencing. */
export class AdminAccounts extends AuthenticatedResource<AdminAccounts.View, AdminAccounts.Action> {
    private readonly apiBaseUrl: string;
    private accepted: AdminAccounts.Accepted | null = null;

    constructor(dependencies: AuthenticatedResource.Dependencies, config: AdminAccounts.Config) {
        super(dependencies, { scope: NO_SCOPE, changeResult: 'read', subscribeRefresh: () => () => {} }, {
            read: async ({ signal }) => ({ answer: this.accepted?.signal === signal ? this.accepted.answer : null }),
            change: (input) => this.change(input)
        });
        this.apiBaseUrl = config.apiBaseUrl;
    }

    private async change(input: AuthenticatedResource.ChangeInput<AdminAccounts.Action>): Promise<string | null> {
        const { kind, username } = input.request;
        const response = await sendApiHttpRequest({
            baseUrl: normalizeApiBaseUrl(this.apiBaseUrl),
            path: `/api/admin/operations/accounts/${kind}/requests/${encodeURIComponent(input.requestId)}`,
            method: 'POST',
            body: { username },
            options: { authSession: input.session, signal: input.signal }
        });
        const answer: AdminAccounts.Answer = kind === 'password-reset'
            ? { kind: 'code', ...decodeAdminPasswordResetResponse(response) }
            : toAccessAnswer(kind, decodeAdminAccountAccessResponse(response));
        if (this.current(input)) {
            this.accepted = { signal: input.signal, answer };
        }
        return null;
    }
}

function toAccessAnswer(kind: 'block' | 'unblock', access: AdminAccountAccessResponse): AdminAccounts.Answer {
    if (access.blocked !== (kind === 'block')) {
        throw new TypeError('Account access result answers another command');
    }
    return { kind: 'access', ...access };
}
