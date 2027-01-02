import { useEffect, useEffectEvent, useState } from 'react';

import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import type { NearbyAdmissionStatus } from '@shared/api/nearby/nearby-admission.ts';

import type { NearbySearchProps, SearchState } from './nearby-search.tsx';

interface NearbyRequestProps {
    readonly visit: NearbyAdmission.Visit;
    readonly subject: string;
    readonly onAdmitted: NearbySearchProps['onAdmitted'];
    update(state: SearchState): void;
}

export const cancelling = 'Cancelling request…';

function toOutcome(status: 'declined' | 'cancelled' | 'unavailable', subject: string): string {
    switch (status) {
        case 'declined':
            return 'The host declined your request.';
        case 'cancelled':
            return 'Request cancelled.';
        case 'unavailable':
            return `Your request has ended. If the ${subject} is in the list, you can ask again. ` +
                'You can also use the host’s link.';
    }
}

/** The visitor's open request, until the host decides or it ends. */
export function NearbyRequest({ visit, subject, onAdmitted, update }: NearbyRequestProps) {
    const [cancel, setCancel] = useState(false);
    const [notice, setNotice] = useState('Waiting for the host…');
    const [decided, setDecided] = useState(false);
    const enter = useEffectEvent(onAdmitted);
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        const admission = new NearbyAdmission(visit);
        function failed() {
            if (!signal.aborted) {
                update({ step: 'retry' });
            }
        }
        async function receive(result: NearbyAdmissionStatus | null) {
            if (signal.aborted) {
                return;
            }
            if (!result || result.status === 'pending') {
                setNotice(result ? 'Waiting for the host…' : 'Connection interrupted. Checking again…');
                setCancel(false);
                return;
            }
            setDecided(true);
            if (result.status === 'admitted') {
                setNotice(`Approved. Opening the ${subject}…`);
                await enter(visit, visit.displayName, signal);
                await admission.clear();
                return;
            }
            const outcome = toOutcome(result.status, subject);
            setNotice(outcome);
            await admission.clear();
            if (!signal.aborted) {
                update({ step: 'search', notice: outcome });
            }
        }
        if (cancel) {
            setNotice(cancelling);
            void admission.cancel(AbortSignal.any([signal, AbortSignal.timeout(12_000)])).then(receive).catch(failed);
        }
        else {
            admission.watch((status) => void receive(status).catch(failed), signal);
        }
        return () => controller.abort();
    }, [cancel, subject, update, visit]);

    return (
        <>
            <p role="status">{notice}</p>
            <p>Show your host this name and code, so they know it is you.</p>
            <p>
                <bdi>{visit.displayName}</bdi> <code>{visit.application.slice(0, 6)}</code>
            </p>
            <button type="button" disabled={cancel || decided} onClick={() => setCancel(true)}>Cancel request</button>
        </>
    );
}
