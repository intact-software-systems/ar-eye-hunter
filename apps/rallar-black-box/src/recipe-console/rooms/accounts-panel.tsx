import { AdminAccounts } from '@shared-web/browser/admin-accounts/admin-accounts.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import type { AdminPasswordResetResponse } from '@shared/api/admin-moderation/admin-password-reset.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { toPasswordLink, toPasswordPageAddress } from '../../password-page/password-link.ts';
import { CopyButton } from './copy-button.tsx';
import { RemoveAccount, useAccountRemoval } from './remove-account.tsx';
import { RoomOperatorContext } from './room-operations-provider.tsx';
import styles from './room-operations.module.css';

export function AccountsPanel() {
    const context = useContext(RoomOperatorContext);
    const [open, setOpen] = useState(false);
    return (
        <details className={styles.panel} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
            <summary>Player accounts</summary>
            {open && (context !== null && context.issue === null
                ? <Accounts key={JSON.stringify([context.apiBaseUrl, context.sessionKey])} context={context} />
                : <p>{context?.issue ?? 'Sign in with an API administrator account to help or block a player.'}</p>)}
        </details>
    );
}

function Accounts({ context }: { readonly context: RoomOperatorContext; }) {
    const [username, setUsername] = useState('');
    const [confirmed, setConfirmed] = useState(false);
    const { owner, state } = useAdminAccounts(context);
    const removal = useAccountRemoval(context);
    // A removal that runs or waits to be continued holds the panel, so the name in it is the one being removed.
    const isRemoving = removal.state.busy || removal.state.retryPending;
    const disabled = isRemoving || state.busy || state.retryPending || state.view === null || username.trim() === '';
    const submit = (kind: AdminAccounts.Action['kind']) => {
        setConfirmed(false);
        void owner.act({ kind, username: username.trim() });
    };
    return (
        <div className={styles.stack}>
            <div className={styles.search}>
                <label>
                    Account username<input
                        value={username}
                        disabled={isRemoving}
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
            <p>
                For a player who forgot the password: make sure that it is the player who asks. The code takes over the
                account.
            </p>
            <div className={styles.actions}>
                <button type="button" disabled={disabled} onClick={() => submit('password-reset')}>Make a code</button>
            </div>
            <label className={styles.check}>
                <input
                    type="checkbox"
                    disabled={disabled}
                    checked={confirmed}
                    onChange={(event) => setConfirmed(event.target.checked)}
                />To block: signed out everywhere, and no sign-in until unblocked.
            </label>
            <div className={styles.actions}>
                <button type="button" disabled={disabled || !confirmed} onClick={() => submit('block')}>
                    Block account
                </button>
                <button type="button" disabled={disabled} onClick={() => submit('unblock')}>
                    Unblock account
                </button>
            </div>
            <AccountsResult state={state} onRetry={() => void owner.retry()} />
            <RemoveAccount removal={removal} username={username.trim()} disabled={disabled} />
        </div>
    );
}

function useAdminAccounts(context: RoomOperatorContext) {
    const owner = useMemo(() =>
        new AdminAccounts({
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
    return { owner, state };
}

interface AccountsResultProps {
    readonly state: ReturnType<AdminAccounts['getState']>;
    readonly onRetry: () => void;
}

function AccountsResult({ state, onRetry }: AccountsResultProps) {
    const answer = state.view?.answer ?? null;
    return (
        <>
            {state.busy && <p role="status">Sending the request…</p>}
            {state.error !== null && <p role="alert">The request failed: {state.error}</p>}
            {state.retryPending && (
                <button type="button" disabled={state.busy} onClick={onRetry}>
                    Retry same request
                </button>
            )}
            {answer?.kind === 'access' && (
                <p role="status">
                    {answer.blocked
                        ? `${answer.username} is blocked. Sessions ended: ${answer.endedSessionCount}.`
                        : `${answer.username} can sign in again.`}
                </p>
            )}
            {answer?.kind === 'code' && <IssuedCode key={answer.code} issued={answer} />}
        </>
    );
}

function IssuedCode({ issued }: { readonly issued: AdminPasswordResetResponse; }) {
    const until = new Date(issued.expiresAtEpochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return (
        <>
            <p role="status">
                Code for {issued.username}: <code>{issued.code}</code>. It works once, until{' '}
                {until}. Send the player the link.
            </p>
            <div className={styles.actions}>
                <CopyButton
                    label="Copy link"
                    value={toPasswordLink(location.origin, issued)}
                    copied="Link copied."
                    refused={`This browser did not copy the link. Send the code and this address: ${
                        toPasswordPageAddress(location.origin)
                    }`}
                />
                <CopyButton
                    label="Copy code"
                    value={issued.code}
                    copied="Code copied."
                    refused="This browser did not copy the code. Select it and copy it by hand."
                />
            </div>
        </>
    );
}
