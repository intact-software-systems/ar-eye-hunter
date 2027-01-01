import { AdminAccountRemoval } from '@shared-web/browser/admin-accounts/admin-account-removal.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import type { AdminAccountRemovalResponse } from '@shared/api/admin-moderation/admin-account-removal.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { RoomOperatorContext } from './room-operations-provider.tsx';
import styles from './room-operations.module.css';

interface RemoveAccountProps {
    readonly removal: ReturnType<typeof useAccountRemoval>;
    /** The account that the panel names. */
    readonly username: string;
    /** Whether the panel takes no new request now. */
    readonly disabled: boolean;
}

/** The one action of the accounts panel that nothing brings back, so it asks for the username a second time. */
export function RemoveAccount({ removal: { owner, state }, username, disabled }: RemoveAccountProps) {
    const [confirmUsername, setConfirmUsername] = useState('');
    return (
        <>
            <p>
                To delete a player's data: the account, its friends, parties and personal documents are removed for
                good. A room it owns goes to another player in it, or closes. Nothing brings it back.
            </p>
            <div className={styles.search}>
                <label>
                    Type the username again to remove the account<input
                        value={confirmUsername}
                        autoCapitalize="none"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        onChange={(event) => setConfirmUsername(event.target.value)}
                    />
                </label>
            </div>
            <div className={styles.actions}>
                <button
                    type="button"
                    disabled={disabled || state.view === null || confirmUsername !== username}
                    onClick={() => {
                        setConfirmUsername('');
                        void owner.act({ username, confirmUsername });
                    }}
                >
                    Remove account for good
                </button>
            </div>
            <RemovalProgress state={state} username={username} onContinue={() => void owner.retry()} />
        </>
    );
}

interface RemovalProgressProps {
    readonly state: RemoveAccountProps['removal']['state'];
    readonly username: string;
    readonly onContinue: () => void;
}

function RemovalProgress({ state, username, onContinue }: RemovalProgressProps) {
    return (
        <>
            {state.busy && <p role="status">Removing the account…</p>}
            {state.error !== null && <p role="alert">The removal is not finished: {state.error}</p>}
            {state.retryPending && (
                <button type="button" disabled={state.busy} onClick={onContinue}>
                    Continue the removal of {username}
                </button>
            )}
            {state.view?.outcome && <p role="status">{toRemovalMessage(state.view.outcome)}</p>}
        </>
    );
}

export function useAccountRemoval(context: RoomOperatorContext) {
    const owner = useMemo(() =>
        new AdminAccountRemoval({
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

function toRemovalMessage({ username, historyKeptUntilEpochMs, keptRooms }: AdminAccountRemovalResponse): string {
    const history = new Date(historyKeptUntilEpochMs).toLocaleDateString();
    const rooms = keptRooms.length === 0
        ? ''
        : ` Still listed as a member in: ${keptRooms.map((room) => room.groupId).join(', ')}. Close these rooms.`;
    return `${username} is removed. The history of rooms names its account id until ${history}. ` +
        `Its edits in shared documents stay, without the username.${rooms}`;
}
