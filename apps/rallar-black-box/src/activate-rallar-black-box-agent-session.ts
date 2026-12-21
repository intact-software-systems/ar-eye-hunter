import type { AuthSession } from '@shared/api/api-config.ts';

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
