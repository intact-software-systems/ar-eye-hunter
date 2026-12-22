import type { AuthSession } from '@shared/api/api-config.ts';

/** The facade operations a logout runs, and the read of the session the tab still runs as. */
export type RallarBlackBoxLogoutFacade = Readonly<{
    disconnect(): Promise<void>;
    session(): AuthSession | undefined;
    auth: Readonly<{
        logout(): Promise<void>;
    }>;
}>;

/**
 * Disconnects and logs the tab out, then reports the session the tab runs as, whether or not either failed. The read
 * goes through the facade: in a tab another tab's login stopped, the stored key is the other tab's session (D1135).
 */
export async function logoutRallarBlackBoxSession(
    facade: RallarBlackBoxLogoutFacade,
    onSessionRead: (session: AuthSession | undefined) => void
): Promise<void> {
    try {
        try {
            await facade.disconnect();
        }
        finally {
            await facade.auth.logout();
        }
    }
    finally {
        onSessionRead(facade.session());
    }
}
