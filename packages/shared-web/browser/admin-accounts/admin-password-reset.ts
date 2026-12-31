import {
    decodeAdminPasswordResetResponse,
    type AdminPasswordResetResponse
} from '@shared/api/admin-moderation/admin-password-reset.ts';

import { normalizeApiBaseUrl } from '../api-client-config.ts';
import { AuthenticatedResource } from '../api/authenticated-resource.ts';
import { sendApiHttpRequest } from '../api/send-api-http-request.ts';

export namespace AdminPasswordReset {
    export interface Action {
        readonly username: string;
    }
    export interface View {
        /** The last code in this sign-in; null before the first. */
        readonly issued: AdminPasswordResetResponse | null;
    }
    export interface Config {
        readonly apiBaseUrl: string;
    }
    export interface Accepted {
        readonly signal: AbortSignal;
        readonly issued: AdminPasswordResetResponse;
    }
}

/** Accounts belong to no application, so this resource names none. */
const NO_SCOPE = { applicationId: '', workspaceId: '' };

/** Asks for the code with which a player sets a new password; a retry of a lost request brings the same code. */
export class AdminPasswordReset extends AuthenticatedResource<AdminPasswordReset.View, AdminPasswordReset.Action> {
    private readonly apiBaseUrl: string;
    private accepted: AdminPasswordReset.Accepted | null = null;

    constructor(dependencies: AuthenticatedResource.Dependencies, config: AdminPasswordReset.Config) {
        super(dependencies, { scope: NO_SCOPE, changeResult: 'read', subscribeRefresh: () => () => {} }, {
            read: async ({ signal }) => ({ issued: this.accepted?.signal === signal ? this.accepted.issued : null }),
            change: (input) => this.change(input)
        });
        this.apiBaseUrl = config.apiBaseUrl;
    }

    private async change(input: AuthenticatedResource.ChangeInput<AdminPasswordReset.Action>): Promise<string | null> {
        const issued = decodeAdminPasswordResetResponse(
            await sendApiHttpRequest({
                baseUrl: normalizeApiBaseUrl(this.apiBaseUrl),
                path: `/api/admin/operations/accounts/password-reset/requests/${encodeURIComponent(input.requestId)}`,
                method: 'POST',
                body: { username: input.request.username },
                options: { authSession: input.session, signal: input.signal }
            })
        );
        if (this.current(input)) {
            this.accepted = { signal: input.signal, issued };
        }
        return null;
    }
}
