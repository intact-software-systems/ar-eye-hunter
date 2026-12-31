import { AdminAccountAccess } from '@shared-web/browser/admin-accounts/admin-account-access.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { RemoveAccount } from './remove-account.tsx';
import { RoomOperatorContext } from './room-operations-provider.tsx';
import styles from './room-operations.module.css';

export function AccountAccessPanel() {
    const context = useContext(RoomOperatorContext);
    const [open, setOpen] = useState(false);
    return (
        <details className={styles.panel} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary>Block or unblock an account</summary>
            {open && (context !== null && context.issue === null
                ? <AccountAccess key={JSON.stringify([context.apiBaseUrl, context.sessionKey])} context={context} />
                : <p>{context?.issue ?? 'Sign in with an API administrator account to block an account.'}</p>)}
        </details>
    );
}

function AccountAccess({ context }: { readonly context: RoomOperatorContext; }) {
    const [username, setUsername] = useState('');
    const [confirmed, setConfirmed] = useState(false);
    const owner = useMemo(() =>
        new AdminAccountAccess({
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
    const submit = (kind: AdminAccountAccess.Action['kind']) => {
        setConfirmed(false);
        void owner.act({ kind, username: username.trim() });
    };
    return (
        <div className={styles.stack}>
            <div className={styles.search}>
                <label>
                    Account username<input
                        value={username}
                        autoCapitalize="none"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        onChange={(event) => {
                            setUsername(event.target.value);
                            setConfirmed(false);
                        }}
                    />
                </label>
            </div>
            <label className={styles.check}>
                <input
                    type="checkbox"
                    disabled={disabled}
                    checked={confirmed}
                    onChange={(event) => setConfirmed(event.target.checked)}
                />Signed out everywhere, and no sign-in until unblocked.
            </label>
            <div className={styles.actions}>
                <button type="button" disabled={disabled || !confirmed} onClick={() => submit('block')}>
                    Block account
                </button>
                <button type="button" disabled={disabled} onClick={() => submit('unblock')}>
                    Unblock account
                </button>
            </div>
            <AccountAccessResult state={state} onRetry={() => void owner.retry()} />
            <RemoveAccount context={context} username={username.trim()} />
        </div>
    );
}

interface AccountAccessResultProps {
    readonly state: ReturnType<AdminAccountAccess['getState']>;
    readonly onRetry: () => void;
}

function AccountAccessResult({ state, onRetry }: AccountAccessResultProps) {
    return (
        <>
            {state.busy && <p role="status">Sending the request…</p>}
            {state.error !== null && <p role="alert">The request failed: {state.error}</p>}
            {state.retryPending && (
                <button type="button" disabled={state.busy} onClick={onRetry}>
                    Retry same request
                </button>
            )}
            {state.view?.outcome && (
                <p role="status">
                    {state.view.outcome.blocked
                        ? `${state.view.outcome.username} is blocked. Sessions ended: ${state.view.outcome.endedSessionCount}.`
                        : `${state.view.outcome.username} can sign in again.`}
                </p>
            )}
        </>
    );
}
