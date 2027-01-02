import { useEffect, useRef, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { NearbyApplicants } from '@shared-web/browser/rooms/nearby/nearby-applicants.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { NearbyApplicant } from '@shared/api/nearby/nearby-admission.ts';

const decisions = { approve: 'Approve', decline: 'Decline' } as const;
type Decision = keyof typeof decisions;

interface Attempt {
    readonly action: Decision;
    readonly displayName: string;
}

export function JoinRequests({ roomRef }: { readonly roomRef: GroupRef; }) {
    const heading = useRef<HTMLHeadingElement>(null);
    const requests = useJoinRequests(roomRef, () => heading.current?.focus());
    const { view, busy, retryPending, error, decided, decide } = requests;
    const waiting = view?.length
        ? 'Check that each player shows the same code before you approve.'
        : view && 'Nobody is asking to join.';
    return (
        <>
            <div className="nearby-row">
                <h3 ref={heading} tabIndex={-1}>Join requests</h3>
                <button type="button" disabled={busy || retryPending} onClick={() => void requests.refresh()}>
                    Refresh
                </button>
            </div>
            {error && <p role="alert">{error}</p>}
            {retryPending && (
                <button type="button" disabled={busy} onClick={() => void requests.retry()}>
                    Retry decision
                </button>
            )}
            <p role="status">{[decided, waiting].filter(Boolean).join(' ')}</p>
            <ul>
                {view?.map((applicant) => (
                    <JoinRequest
                        key={applicant.application}
                        applicant={applicant}
                        disabled={busy || retryPending}
                        decide={(action) => void decide(action, applicant)}
                    />
                ))}
            </ul>
        </>
    );
}

/** The requests of one room, and the words for the host's last decision once the server has confirmed it. */
function useJoinRequests(roomRef: GroupRef, moveOn: () => void) {
    const [resource] = useState(() => new NearbyApplicants(rallar, roomRef));
    const [state, setState] = useState(() => resource.getState());
    const [decided, setDecided] = useState('');
    const attempt = useRef<Attempt>(undefined);
    useEffect(() => {
        const unsubscribe = resource.onChange(setState);
        void resource.start();
        return () => {
            unsubscribe();
            resource.stop();
        };
    }, [resource]);

    async function decide(action: Decision, { application, displayName }: NearbyApplicant) {
        attempt.current = { action, displayName };
        await settle(() => resource.act({ action, application }));
    }
    /** The pressed button leaves the screen, so the keyboard and the screen reader go on from the requests' start. */
    async function settle(send: () => Promise<void>) {
        moveOn();
        setDecided('');
        await send();
        const result = resource.getState();
        if (attempt.current && !result.error && !result.retryPending) {
            const { action, displayName } = attempt.current;
            setDecided(displayName + (action === 'approve' ? ' can come in now.' : ' was declined.'));
        }
    }
    return {
        ...state,
        decided,
        decide,
        refresh: () => resource.refresh(),
        retry: () => settle(() => resource.retry())
    };
}

interface JoinRequestProps {
    readonly applicant: NearbyApplicant;
    readonly disabled: boolean;
    decide(action: Decision): void;
}

function JoinRequest({ applicant, disabled, decide }: JoinRequestProps) {
    const code = applicant.application.slice(0, 6);
    return (
        <li className="nearby-row">
            <span>
                <bdi>{applicant.displayName}</bdi> <code>{code}</code>
            </span>
            <div className="nearby-choices">
                {(['approve', 'decline'] as const).map((action) => (
                    <button
                        type="button"
                        key={action}
                        aria-label={[decisions[action], applicant.displayName, code].join(' ')}
                        disabled={disabled}
                        onClick={() => decide(action)}
                    >
                        {decisions[action]}
                    </button>
                ))}
            </div>
        </li>
    );
}
