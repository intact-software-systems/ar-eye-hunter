import type { AuthSession } from '@shared/api/api-config.ts';

/** The facade operations a logout runs, and the read of the session the tab still runs as. */
export interface RallarBlackBoxLogoutFacade {
    configure(config: { readonly apiBaseUrl: string; }): void;
    disconnect(): Promise<void>;
    session(): AuthSession | undefined;
    readonly auth: {
        logout(): Promise<void>;
    };
}

export interface RallarBlackBoxLogoutInput {
    readonly loadFacade: () => Promise<RallarBlackBoxLogoutFacade>;
    readonly apiBaseUrl: string;
    /** The origin's stored session: what a tab whose facade never loaded, and so pinned none, would run as. */
    readonly readStoredSession: () => AuthSession | undefined;
    readonly onSessionRead: (session: AuthSession | undefined) => void;
}

/**
 * Disconnects and logs the tab out, then reports the session the tab runs as, whether or not a step failed. The read
 * goes through the facade: in a tab another tab's login stopped, the stored key is the other tab's session (D1135).
 */
export async function logoutRallarBlackBoxSession(input: RallarBlackBoxLogoutInput): Promise<void> {
    let facade: RallarBlackBoxLogoutFacade | undefined;
    try {
        facade = await input.loadFacade();
        facade.configure({ apiBaseUrl: input.apiBaseUrl });
        try {
            await facade.disconnect();
        }
        finally {
            await facade.auth.logout();
        }
    }
    finally {
        input.onSessionRead(facade ? facade.session() : input.readStoredSession());
    }
}
