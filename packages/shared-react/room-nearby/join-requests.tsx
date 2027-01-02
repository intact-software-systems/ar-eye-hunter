import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import { NearbyApplicants } from '@shared-web/browser/rooms/nearby/nearby-applicants.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { NearbyApplicant } from '@shared/api/nearby/nearby-admission.ts';

const decisions = { approve: 'Approve', decline: 'Decline' } as const;
type Decision = keyof typeof decisions;

export function JoinRequests({ roomRef }: { readonly roomRef: GroupRef; }) {
    const [resource] = useState(() => new NearbyApplicants(rallar, roomRef));
    const [{ view, busy, retryPending, error }, setState] = useState(() => resource.getState());
    const [decided, setDecided] = useState('');
    useEffect(() => {
        const unsubscribe = resource.onChange(setState);
        void resource.start();
        return () => {
            unsubscribe();
            resource.stop();
        };
    }, [resource]);

    async function decide(action: Decision, { application, displayName }: NearbyApplicant) {
        setDecided('');
        await resource.act({ action, application });
        const result = resource.getState();
        if (!result.error && !result.retryPending) {
            setDecided(displayName + (action === 'approve' ? ' can come in now.' : ' was declined.'));
        }
    }
    const waiting = view?.length
        ? 'Check that each player shows the same code before you approve.'
        : view && 'Nobody is asking to join.';
    return (
        <>
            <div className="nearby-row">
                <h3>Join requests</h3>
                <button type="button" disabled={busy || retryPending} onClick={() => void resource.refresh()}>
                    Refresh
                </button>
            </div>
            {error && <p role="alert">{error}</p>}
            {retryPending && (
                <button type="button" disabled={busy} onClick={() => void resource.retry()}>Retry decision</button>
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
