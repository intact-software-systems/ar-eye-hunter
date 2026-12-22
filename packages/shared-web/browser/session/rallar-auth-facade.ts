import type { RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type {
    RallarOnChangeOptions,
    RallarStateListener,
    RallarUnsubscribe
} from '@shared-web/browser/rallar-shared-contracts.ts';
import type {
    AuthSession,
    LoginRequest,
    LoginResponse,
    RegisterRequest,
    RegisterResponse
} from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

export interface RallarGuestSessionInput {
    readonly room: GroupRef;
    readonly access: Pick<AuthSession, 'clientId' | 'accessToken' | 'sessionId' | 'expiresAtEpochMs'>;
    readonly username: string;
}

/** `replaced`: another tab of the origin stored another session, or none, so this tab stopped as its own (D1135). */
export type RallarAuthChangeReason =
    | 'current'
    | 'login'
    | 'logout'
    | 'expired'
    | 'unauthorized'
    | 'replaced';

export interface RallarAuthState {
    readonly authenticated: boolean;
    readonly reason: RallarAuthChangeReason;
    readonly session?: AuthSession;
}

export type RallarAuthChangeListener = RallarStateListener<RallarAuthState>;

export interface RallarRegisterOptions extends RallarOperationOptions {
    readonly adminSession?: AuthSession | null;
}

export interface RallarAuthFacade {
    /**
     * Runs this tab as the room guest, as the tab's own login does. A stored account session stays stored, but its
     * unsent local messages are deleted unless another open tab still runs as it (D1135).
     */
    activateGuest(input: RallarGuestSessionInput): Promise<void>;
    login(
        request: LoginRequest,
        options?: RallarOperationOptions
    ): Promise<LoginResponse>;
    register(
        request: RegisterRequest,
        options?: RallarRegisterOptions
    ): Promise<RegisterResponse>;
    registerAndLogin(
        request: RegisterRequest,
        options?: RallarRegisterOptions
    ): Promise<LoginResponse>;
    logout(options?: RallarOperationOptions): Promise<void>;
    /**
     * Runs this tab as a session the app obtained elsewhere, such as from an agent ticket, as the tab's own login does.
     * Use it instead of writing the stored session: another tab's write stops this tab (D1135).
     */
    activateSession(session: AuthSession): Promise<void>;
    /** Ends this tab's own session here, as logout does, but without revoking it at the server (D1135). */
    endLocalSession(): Promise<void>;
    restore(): AuthSession | undefined;
    isLoggedIn(): boolean;
    onChange(
        listener: RallarAuthChangeListener,
        options?: RallarOnChangeOptions
    ): RallarUnsubscribe;
}
