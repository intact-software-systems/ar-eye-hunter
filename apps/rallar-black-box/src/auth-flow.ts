import type { RallarBlackBoxBootstrapConfig } from '@shared-test/rallar-bb-test/browser-control-agent-config.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { AuthSession, LoginRequest, LoginResponse, RegisterRequest } from '@shared/api/api-config.ts';

export type RallarBlackBoxAuthFacade = Readonly<{
    configure(config: { apiBaseUrl?: string; }): void;
    auth: Readonly<{
        login(request: LoginRequest): Promise<LoginResponse>;
        registerAndLogin(request: RegisterRequest): Promise<LoginResponse>;
    }>;
}>;

/** The facade operations an agent ticket's session enters the tab through. */
export type RallarBlackBoxSessionFacade = Readonly<{
    auth: Readonly<{
        endLocalSession(): Promise<void>;
        activateSession(session: AuthSession): Promise<void>;
    }>;
}>;

export interface RallarBlackBoxAgentSessionInput {
    readonly consume: () => Promise<AuthSession>;
    /** True once the screen that started the consume gave it up; its session then enters nothing. */
    readonly isCancelled: () => boolean;
}

/**
 * Ends the tab's own session, then runs the tab as the session an agent ticket consumes. Both go through the facade,
 * which pins the tab's session; a bare write of the stored key would read as another tab's and stop the tab (D1135).
 */
export async function activateRallarBlackBoxAgentSession(
    facade: RallarBlackBoxSessionFacade,
    input: RallarBlackBoxAgentSessionInput
): Promise<AuthSession | undefined> {
    await facade.auth.endLocalSession();
    const session = await input.consume();
    if (input.isCancelled()) {
        return undefined;
    }
    await facade.auth.activateSession(session);
    return session;
}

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
    if (!input.register) {
        return await facade.auth.login({
            username: input.username,
            password: input.password
        });
    }

    try {
        return await facade.auth.registerAndLogin({
            username: input.username,
            password: input.password
        });
    }
    catch (error) {
        if (!isExistingUserRegistrationError(error)) {
            throw error;
        }
        return await facade.auth.login({
            username: input.username,
            password: input.password
        });
    }
}

function isExistingUserRegistrationError(error: unknown): boolean {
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

export function authErrorMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    if (
        message.includes('Failed to fetch') ||
        message.includes('NetworkError') ||
        message.includes('Load failed')
    ) {
        return 'Rallar Server is unreachable or blocked by CORS.';
    }
    if (error instanceof ApiHttpError && error.mutationFailure?.status === 401) {
        return 'Invalid username or password.';
    }
    if (error instanceof ApiHttpError && error.mutationFailure?.status === 403) {
        return 'Login is forbidden for this user.';
    }
    return message;
}
