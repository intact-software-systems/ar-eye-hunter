import {
    decodeAdminAccountAccessResponse,
    type AdminAccountAccessResponse
} from '@shared/api/admin-moderation/admin-account-access.ts';

import { normalizeApiBaseUrl } from '../api-client-config.ts';
import { AuthenticatedResource } from '../api/authenticated-resource.ts';
import { sendApiHttpRequest } from '../api/send-api-http-request.ts';

export namespace AdminAccountAccess {
    export interface Action {
        readonly kind: 'block' | 'unblock';
        readonly username: string;
    }
    export interface View {
        /** The last answer in this sign-in; null before the first. */
        readonly outcome: AdminAccountAccessResponse | null;
    }
    export interface Config {
        readonly apiBaseUrl: string;
    }
    export interface Accepted {
        readonly signal: AbortSignal;
        readonly outcome: AdminAccountAccessResponse;
    }
}

/** Accounts belong to no application, so this resource names none. */
const NO_SCOPE = { applicationId: '', workspaceId: '' };

/** Blocks and unblocks accounts; the authenticated resource owns request retry and account fencing. */
export class AdminAccountAccess extends AuthenticatedResource<AdminAccountAccess.View, AdminAccountAccess.Action> {
    private readonly apiBaseUrl: string;
    private accepted: AdminAccountAccess.Accepted | null = null;

    constructor(dependencies: AuthenticatedResource.Dependencies, config: AdminAccountAccess.Config) {
        super(dependencies, { scope: NO_SCOPE, changeResult: 'read', subscribeRefresh: () => () => {} }, {
            read: async ({ signal }) => ({ outcome: this.accepted?.signal === signal ? this.accepted.outcome : null }),
            change: (input) => this.change(input)
        });
        this.apiBaseUrl = config.apiBaseUrl;
    }

    private async change(input: AuthenticatedResource.ChangeInput<AdminAccountAccess.Action>): Promise<string | null> {
        const { kind, username } = input.request;
        const response = await sendApiHttpRequest({
            baseUrl: normalizeApiBaseUrl(this.apiBaseUrl),
            path: `/api/admin/operations/accounts/${kind}/requests/${encodeURIComponent(input.requestId)}`,
            method: 'POST',
            body: { username },
            options: { authSession: input.session, signal: input.signal }
        });
        const outcome = decodeAdminAccountAccessResponse(response);
        if (outcome.blocked !== (kind === 'block')) {
            throw new TypeError('Account access result answers another command');
        }
        if (this.current(input)) {
            this.accepted = { signal: input.signal, outcome };
        }
        return null;
    }
}
