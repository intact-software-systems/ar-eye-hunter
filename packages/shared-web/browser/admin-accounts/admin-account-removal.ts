import {
    decodeAdminAccountRemovalResponse,
    type AdminAccountRemovalRequest,
    type AdminAccountRemovalResponse
} from '@shared/api/admin-moderation/admin-account-removal.ts';

import { normalizeApiBaseUrl } from '../api-client-config.ts';
import { AuthenticatedResource } from '../api/authenticated-resource.ts';
import { sendApiHttpRequest } from '../api/send-api-http-request.ts';

export namespace AdminAccountRemoval {
    export interface View {
        /** The last answer in this sign-in; null before the first. */
        readonly outcome: AdminAccountRemovalResponse | null;
    }
    export interface Config {
        readonly apiBaseUrl: string;
    }
    export interface Accepted {
        readonly signal: AbortSignal;
        readonly outcome: AdminAccountRemovalResponse;
    }
}

/** Accounts belong to no application, so this resource names none. */
const NO_SCOPE = { applicationId: '', workspaceId: '' };

/** Removes accounts for good; the authenticated resource repeats a lost request under the same id, which resumes it. */
export class AdminAccountRemoval extends AuthenticatedResource<AdminAccountRemoval.View, AdminAccountRemovalRequest> {
    private readonly apiBaseUrl: string;
    private accepted: AdminAccountRemoval.Accepted | null = null;

    constructor(dependencies: AuthenticatedResource.Dependencies, config: AdminAccountRemoval.Config) {
        super(dependencies, { scope: NO_SCOPE, changeResult: 'read', subscribeRefresh: () => () => {} }, {
            read: async ({ signal }) => ({ outcome: this.accepted?.signal === signal ? this.accepted.outcome : null }),
            change: (input) => this.change(input)
        });
        this.apiBaseUrl = config.apiBaseUrl;
    }

    private async change(input: AuthenticatedResource.ChangeInput<AdminAccountRemovalRequest>): Promise<string | null> {
        const { username, confirmUsername } = input.request;
        const outcome = decodeAdminAccountRemovalResponse(
            await sendApiHttpRequest({
                baseUrl: normalizeApiBaseUrl(this.apiBaseUrl),
                path: `/api/admin/operations/accounts/remove/requests/${encodeURIComponent(input.requestId)}`,
                method: 'POST',
                body: { username, confirmUsername },
                options: { authSession: input.session, signal: input.signal }
            })
        );
        if (this.current(input)) {
            this.accepted = { signal: input.signal, outcome };
        }
        return null;
    }
}
