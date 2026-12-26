import { useEffect, useRef, useState, type SubmitEvent } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { NearbyAdvertisement } from '@shared-web/browser/rooms/nearby/nearby-advertisement.ts';
import { NearbyApplicants } from '@shared-web/browser/rooms/nearby/nearby-applicants.ts';
import { toScopedRoomKey } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { tableRollout } from '../table-rollout.ts';
import './nearby.css';

interface HostProps {
    readonly roomRef: GroupRef;
}

const messages = {
    starting: 'Sharing nearby…',
    invalid: 'Choose a short public label of up to 32 characters.',
    active: 'Visible nearby.',
    paused: 'Sharing pauses while this page is hidden or offline.',
    stopped: 'Nearby sharing stopped.',
    uncertain: 'Your listing may still be visible until it expires.',
    limit: 'Nearby is busy. Try again in a moment.',
    unavailable: 'Nearby is unavailable.',
    error: 'Could not share nearby.'
};

export function NearbyHost({ roomRef }: HostProps) {
    return tableRollout.nearby ? <Sharing key={toScopedRoomKey(roomRef)} roomRef={roomRef} /> : null;
}

function useSharing(roomRef: HostProps['roomRef']) {
    const stop = useRef<ReturnType<typeof NearbyAdvertisement.start> | undefined>(undefined);
    const [state, setState] = useState<NearbyAdvertisement.State | { status: 'invalid' | 'starting'; }>();
    useEffect(() => () => {
        const withdraw = stop.current;
        stop.current = undefined;
        void withdraw?.();
    }, []);

    function toggle(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        if (sharing) {
            void stop.current?.();
            return;
        }
        const session = rallar.session();
        if (!session) {
            setState({ status: 'unavailable' });
            return;
        }
        const label = String(new FormData(event.currentTarget).get('label')).trim();
        try {
            setState({ status: 'starting' });
            stop.current = NearbyAdvertisement.start({
                roomRef,
                session,
                auth: rallar.auth,
                label,
                onChange: (next) => {
                    if (!stop.current) {
                        return;
                    }
                    setState(next);
                }
            });
        }
        catch {
            setState({ status: 'invalid' });
        }
    }

    const withdrawing = state?.status === 'uncertain' && !state.error;
    const sharing = state?.status === 'starting' || state?.status === 'active' || state?.status === 'paused' ||
        withdrawing;
    return { state, sharing, withdrawing, toggle };
}

function Sharing({ roomRef }: HostProps) {
    const { state, sharing, withdrawing, toggle } = useSharing(roomRef);
    return (
        <section className="nearby-panel" aria-label="Nearby sharing">
            <h2>Nearby sharing</h2>
            <p>People on the same public network can see your label and ask to join. You choose who gets in.</p>
            <form onSubmit={toggle}>
                <label>
                    Public label<input name="label" required maxLength={32} autoComplete="off" disabled={sharing} />
                </label>
                <button disabled={withdrawing}>{sharing ? 'Stop sharing' : 'Show nearby'}</button>
            </form>
            <p role="status">{state && messages[state.status]}</p>
            {state?.status === 'active' && (
                <>
                    <p>
                        Room code <code>{state.handle.slice(0, 6)}</code>
                    </p>
                    <Applicants roomRef={roomRef} />
                </>
            )}
        </section>
    );
}

function Applicants({ roomRef }: HostProps) {
    const [resource] = useState(() => new NearbyApplicants(rallar, roomRef));
    const [{ view, busy, retryPending, error }, setState] = useState(() => resource.getState());
    useEffect(() => {
        const unsubscribe = resource.onChange(setState);
        void resource.start();
        return () => {
            unsubscribe();
            resource.stop();
        };
    }, [resource]);
    return (
        <>
            <div className="nearby-row">
                <h3>Join requests</h3>
                <button type="button" disabled={busy || retryPending} onClick={() => void resource.refresh()}>
                    Refresh requests
                </button>
            </div>
            {error && <p role="alert">{error}</p>}
            {retryPending && (
                <button type="button" disabled={busy} onClick={() => void resource.retry()}>Retry decision</button>
            )}
            <p role="status">
                {view?.length ? 'Check each code with the player before approving.' : view && 'No pending requests.'}
            </p>
            <ul>
                {view?.map(({ application, displayName }) => {
                    const code = application.slice(0, 6);
                    return (
                        <li key={application} className="nearby-row">
                            <span>
                                <bdi>{displayName}</bdi> <code>{code}</code>
                            </span>
                            <div className="nearby-actions">
                                {(['approve', 'decline'] as const).map((action) => {
                                    const title = action === 'approve' ? 'Approve' : 'Decline';
                                    return (
                                        <button
                                            type="button"
                                            key={action}
                                            aria-label={title + ' ' + displayName + ' ' + code}
                                            disabled={busy || retryPending}
                                            onClick={() => void resource.act({ action, application })}
                                        >
                                            {title}
                                        </button>
                                    );
                                })}
                            </div>
                        </li>
                    );
                })}
            </ul>
        </>
    );
}
