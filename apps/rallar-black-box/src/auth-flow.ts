import type { RallarBlackBoxBootstrapConfig } from '@shared-test/rallar-bb-test/browser-control-agent-config.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { AuthSession, LoginRequest, LoginResponse, RegisterRequest } from '@shared/api/api-config.ts';
import { toError } from '@shared/resilience/to-error.ts';

export type RallarBlackBoxAuthFacade = Readonly<{
    configure(config: { apiBaseUrl?: string; }): void;
    auth: Readonly<{
        login(request: LoginRequest): Promise<LoginResponse>;
        registerAndLogin(request: RegisterRequest): Promise<LoginResponse>;
    }>;
}>;

export type RallarBlackBoxLoginInput = Readonly<{
    apiBaseUrl: string;
    username: string;
    password: string;
    register?: boolean;
}>;

export async function authenticateRallarBlackBox(
    facade: RallarBlackBoxAuthFacade,
    input: RallarBlackBoxLoginInput
): Promise<AuthSession> {
    facade.configure({ apiBaseUrl: input.apiBaseUrl });
    const credentials = { username: input.username, password: input.password };
    if (!input.register) {
        return await facade.auth.login(credentials);
    }
    try {
        return await facade.auth.registerAndLogin(credentials);
    }
    catch (caught) {
        const error = toError(caught);
        const refused = isRefusedRegistration(error);
        if (!refused && !isExistingUserRegistrationError(error)) {
            throw error;
        }
        return await facade.auth.login(credentials).catch((loginError) => {
            throw refused && isUnknownCredentialError(toError(loginError)) ? error : loginError;
        });
    }
}

/** The server takes no new account from this page; it may know the user all the same. */
function isRefusedRegistration(error: Error): error is ApiHttpError {
    return error instanceof ApiHttpError && error.path.startsWith('/api/auth/register') &&
        (error.mutationFailure?.status === 401 || error.mutationFailure?.status === 403);
}

function needsInvitationCode(error: ApiHttpError): boolean {
    return error.mutationFailure?.code === 'invitation-code-required';
}

function isUnknownCredentialError(error: Error): boolean {
    return error instanceof ApiHttpError && error.mutationFailure?.status === 401;
}

function isExistingUserRegistrationError(error: Error): boolean {
    return error instanceof ApiHttpError &&
        error.status === 409 &&
        error.mutationFailure?.code === 'auth-user-exists';
}

export function bootstrapPatchFromAuthSession(
    session: AuthSession,
    apiBaseUrl: string
): Partial<RallarBlackBoxBootstrapConfig> {
    return {
        apiBaseUrl,
        actor: session.username,
        sessionId: session.sessionId,
        rallarUsername: session.username,
        rallarPassword: undefined,
        rallarRegister: false,
        rallarRestoreSession: true
    };
}

export function bootstrapMatchesAuthSession(
    bootstrap: RallarBlackBoxBootstrapConfig,
    session: AuthSession
): boolean {
    return bootstrap.actor === session.username &&
        bootstrap.sessionId === session.sessionId &&
        bootstrap.rallarUsername === session.username &&
        bootstrap.rallarPassword === undefined &&
        bootstrap.rallarRegister === false &&
        bootstrap.rallarRestoreSession === true;
}

export function authErrorMessage(error: Error): string {
    const { message } = error;
    if (
        message.includes('Failed to fetch') ||
        message.includes('NetworkError') ||
        message.includes('Load failed')
    ) {
        return 'Rallar Server is unreachable or blocked by CORS.';
    }
    if (isRefusedRegistration(error)) {
        return needsInvitationCode(error)
            ? 'No account has this name and password. New accounts are not made on this page: make one with the ' +
                'invitation code in a game that uses this server.'
            : 'No account has this name and password, and new accounts are not made on this page.';
    }
    if (isUnknownCredentialError(error)) {
        return 'Invalid username or password.';
    }
    if (error instanceof ApiHttpError && error.mutationFailure?.status === 403) {
        return 'Login is forbidden for this user.';
    }
    return message;
}
