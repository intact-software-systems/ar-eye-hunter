import type { AuthSession } from '@shared/api/api-config.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { lazy, Suspense, useEffect, useState } from 'react';
import { activateRallarBlackBoxAgentSession } from './app/activate-rallar-black-box-agent-session.ts';
import { isOperatorReloadSafePoint } from './app/is-operator-reload-safe-point.ts';
import { LinkAddressNotice } from './app/link-address-notice.tsx';
import { logoutRallarBlackBoxSession } from './app/logout-rallar-black-box-session.ts';
import {
    captureInitialRecipeConsoleControlCredentialPolicy,
    scrubCurrentRecipeConsoleUrlBeforeLoad
} from './app/recipe-console-url-guard.ts';
import { useExperienceRoute } from './app/use-experience-route.ts';
import { useOperatorPageReload } from './app/use-operator-page-reload.ts';
import { authErrorMessage, bootstrapPatchFromAuthSession } from './auth-flow.ts';
import { readAuthSessionFromRallarAuthState } from './auth-lifecycle.ts';
import {
    consumeBootstrapAgentSessionTicket,
    scrubBrowserAgentBootstrapSecretsFromUrl
} from './bootstrap-agent-session.ts';
import { loadBrowserRallarFacade } from './legacy/rallar/load-browser-rallar-facade.ts';
import { LoginScreen } from './legacy/shell/LoginScreen.tsx';
import { readCurrentAuthSession } from './legacy/shell/read-current-auth-session.ts';
import { rallarBlackBoxRuntimeStore, useRallarBlackBoxRuntimeStore } from './runtime-store.ts';

// Recipe Console work belongs under `src/recipe-console/**`; legacy extraction belongs under `src/legacy/**`; no new feature panel belongs in `app.tsx`.

const initialRecipeConsoleControlCredentialPolicy = (() => {
    const credentialPolicy = captureInitialRecipeConsoleControlCredentialPolicy();
    scrubBrowserAgentBootstrapSecretsFromUrl();
    return credentialPolicy;
})();

const RecipeConsoleApp = lazy(() => {
    scrubCurrentRecipeConsoleUrlBeforeLoad();
    return import('./recipe-console/app/recipe-console-app.tsx');
});
const LegacyExperience = lazy(() => import('./legacy/shell/legacy-experience.tsx'));

export default function App() {
    return (
        <>
            <LinkAddressNotice />
            <AppExperience />
        </>
    );
}

function AppExperience() {
    const runtime = useRallarBlackBoxRuntimeStore();
    const { bootstrap } = runtime;
    const canConsumeBootstrapAgentTicket = initialRecipeConsoleControlCredentialPolicy.allowBootstrapAgentTicket;
    const [authSession, setAuthSession] = useState<AuthSession | undefined>(
        () => bootstrap.rallarAgentSessionTicket ? undefined : readCurrentAuthSession()
    );
    const [authBusy, setAuthBusy] = useState(false);
    const [authError, setAuthError] = useState<string | undefined>();
    const experience = useExperienceRoute();
    const requiresLogin = bootstrap.providerMode === 'browser-rallar';
    useOperatorPageReload({
        enabled: requiresLogin,
        safe: isOperatorReloadSafePoint({
            authBusy,
            runtimeBusy: runtime.busy,
            runState: runtime.runState,
            connected: runtime.state.connection.connected,
            controlState: runtime.control.state
        })
    });

    useEffect(() => {
        if (!requiresLogin) {
            return;
        }

        let cancelled = false;
        let unsubscribe: (() => void) | undefined;
        void loadBrowserRallarFacade()
            .then((facade) => {
                if (cancelled) {
                    return;
                }

                facade.configure({ apiBaseUrl: bootstrap.apiBaseUrl });
                unsubscribe = facade.auth.onChange((state) => {
                    if (
                        bootstrap.rallarAgentSessionTicket &&
                        canConsumeBootstrapAgentTicket
                    ) {
                        return;
                    }
                    const nextSession = readAuthSessionFromRallarAuthState(state);
                    setAuthSession(nextSession);
                    if (!nextSession) {
                        setAuthBusy(false);
                    }
                }, { emitCurrent: true });
            })
            .catch(() => {
                // Connect-time diagnostics will surface configuration conflicts.
            });

        return () => {
            cancelled = true;
            unsubscribe?.();
        };
    }, [
        bootstrap.apiBaseUrl,
        bootstrap.rallarAgentSessionTicket,
        canConsumeBootstrapAgentTicket,
        requiresLogin
    ]);

    useEffect(() => {
        if (requiresLogin && authSession) {
            rallarBlackBoxRuntimeStore.updateBootstrapConfig(
                bootstrapPatchFromAuthSession(
                    authSession,
                    bootstrap.apiBaseUrl
                )
            );
        }
    }, [authSession, bootstrap.apiBaseUrl, requiresLogin]);

    useEffect(() => {
        if (
            !requiresLogin ||
            !bootstrap.rallarAgentSessionTicket ||
            !canConsumeBootstrapAgentTicket
        ) {
            return;
        }

        let cancelled = false;
        setAuthBusy(true);
        setAuthError(undefined);

        void (async () => {
            const facade = await loadBrowserRallarFacade();
            facade.configure({ apiBaseUrl: bootstrap.apiBaseUrl });
            const session = await activateRallarBlackBoxAgentSession(facade, {
                consume: () =>
                    consumeBootstrapAgentSessionTicket(
                        bootstrap.rallarAgentSessionTicket ?? '',
                        bootstrap.apiBaseUrl
                    ),
                isCancelled: () => cancelled
            });
            if (!session) {
                return;
            }

            setAuthSession(session);
            setAuthBusy(false);
            rallarBlackBoxRuntimeStore.updateBootstrapConfig(
                {
                    ...bootstrapPatchFromAuthSession(
                        session,
                        bootstrap.apiBaseUrl
                    ),
                    rallarAgentSessionTicket: undefined
                }
            );
        })()
            .catch((error) => {
                if (!cancelled) {
                    setAuthError(authErrorMessage(toError(error)));
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setAuthBusy(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [
        bootstrap.apiBaseUrl,
        bootstrap.rallarAgentSessionTicket,
        canConsumeBootstrapAgentTicket,
        requiresLogin
    ]);

    const logout = async (): Promise<void> => {
        setAuthBusy(true);
        setAuthError(undefined);
        try {
            await logoutRallarBlackBoxSession({
                loadFacade: loadBrowserRallarFacade,
                apiBaseUrl: bootstrap.apiBaseUrl,
                readStoredSession: readCurrentAuthSession,
                onSessionRead: setAuthSession
            });
        }
        catch (error) {
            setAuthError(authErrorMessage(toError(error)));
        }
        finally {
            setAuthBusy(false);
        }
    };

    if (
        requiresLogin &&
        bootstrap.rallarAgentSessionTicket &&
        canConsumeBootstrapAgentTicket
    ) {
        return (
            <main className="auth-shell">
                <section className="auth-panel">
                    <div className="auth-heading">
                        <p className="eyebrow">Rallar Kit</p>
                        <h1>Connecting agent session</h1>
                        <span className="pill active">one-time link</span>
                    </div>
                    <p className="auth-guidance">
                        Preparing a fresh per-tab session for this agent.
                    </p>
                    {authBusy && (
                        <div className="command-center-status" role="status">
                            Consuming one-time agent ticket...
                        </div>
                    )}
                    {authError && (
                        <div className="workbench-error" role="status">
                            {authError}
                        </div>
                    )}
                </section>
            </main>
        );
    }

    if (requiresLogin && !authSession) {
        return (
            <LoginScreen
                bootstrap={bootstrap}
                onAuthenticated={(session) => {
                    setAuthError(undefined);
                    setAuthSession(session);
                }}
            />
        );
    }

    const auth = {
        authSession,
        authBusy,
        authError,
        setAuthSession,
        logout,
        controlCredentialPolicy: initialRecipeConsoleControlCredentialPolicy
    };

    return (
        <Suspense fallback={<main className="auth-shell">Loading experience…</main>}>
            {experience === 'recipe-console'
                ? (
                    <RecipeConsoleApp
                        authSession={authSession}
                        authBusy={authBusy}
                        authError={authError}
                        controlBootstrap={{
                            controlUrl: bootstrap.controlUrl,
                            bootstrapRunId: bootstrap.runId,
                            apiBaseUrl: bootstrap.apiBaseUrl,
                            providerMode: bootstrap.providerMode,
                            manualToken: bootstrap.controlToken,
                            credentialPolicy: initialRecipeConsoleControlCredentialPolicy,
                            bootstrapGroup: {
                                applicationId: bootstrap.applicationId,
                                workspaceId: bootstrap.workspaceId,
                                groupId: bootstrap.roomId
                            }
                        }}
                        onLogout={logout}
                    />
                )
                : <LegacyExperience runtime={runtime} auth={auth} />}
        </Suspense>
    );
}
