import { AdminPasswordReset } from '@shared-web/browser/admin-accounts/admin-password-reset.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import type { AdminPasswordResetResponse } from '@shared/api/admin-moderation/admin-password-reset.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { RoomOperatorContext } from './room-operations-provider.tsx';
import styles from './room-operations.module.css';

export function PasswordResetPanel() {
    const context = useContext(RoomOperatorContext);
    const [open, setOpen] = useState(false);
    return (
        <details className={styles.panel} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary>Help a player who forgot their password</summary>
            {open && (context !== null && context.issue === null
                ? <PasswordReset key={JSON.stringify([context.apiBaseUrl, context.sessionKey])} context={context} />
                : <p>{context?.issue ?? 'Sign in with an API administrator account to help a player.'}</p>)}
        </details>
    );
}

function PasswordReset({ context }: { readonly context: RoomOperatorContext; }) {
    const [username, setUsername] = useState('');
    const owner = useMemo(() =>
        new AdminPasswordReset({
            auth: context.auth,
            activity: new BrowserActivity(),
            timers: createDefaultTimers(),
            createId: () => crypto.randomUUID()
        }, { apiBaseUrl: context.apiBaseUrl }), [context.auth, context.apiBaseUrl]);
    const subscribe = useCallback((notify: () => void) => owner.onChange(notify), [owner]);
    const getSnapshot = useCallback(() => owner.getState(), [owner]);
    const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
    useEffect(() => {
        void owner.start();
        return () => owner.stop();
    }, [owner]);
    const disabled = state.busy || state.retryPending || state.view === null || username.trim() === '';
    return (
        <div className={styles.stack}>
            <div className={styles.search}>
                <label>
                    Username of the player<input
                        value={username}
                        autoCapitalize="none"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        onChange={(event) => setUsername(event.target.value)}
                    />
                </label>
            </div>
            <p>First make sure that it is the player who asks. The code takes over the account.</p>
            <div className={styles.actions}>
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void owner.act({ username: username.trim() })}
                >
                    Make a code
                </button>
            </div>
            {state.busy && <p role="status">Sending the request…</p>}
            {state.error !== null && <p role="alert">The request failed: {state.error}</p>}
            {state.retryPending && (
                <button type="button" disabled={state.busy} onClick={() => void owner.retry()}>
                    Retry same request
                </button>
            )}
            {state.view?.issued && <IssuedCode key={state.view.issued.code} issued={state.view.issued} />}
        </div>
    );
}

function IssuedCode({ issued }: { readonly issued: AdminPasswordResetResponse; }) {
    const [copyResult, setCopyResult] = useState<string | null>(null);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(issued.code);
            setCopyResult('Code copied.');
        }
        catch {
            setCopyResult('This browser did not copy the code. Select it and copy it by hand.');
        }
    };
    const until = new Date(issued.expiresAtEpochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return (
        <>
            <p role="status">
                Code for {issued.username}: <code>{issued.code}</code>. It works once, until {until}.
            </p>
            <div className={styles.actions}>
                <button type="button" onClick={() => void copy()}>Copy code</button>
            </div>
            {copyResult !== null && <p role="status">{copyResult}</p>}
        </>
    );
}
