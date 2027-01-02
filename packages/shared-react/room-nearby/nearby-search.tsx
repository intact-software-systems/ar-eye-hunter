import {
    useEffect,
    useEffectEvent,
    useRef,
    useState
} from 'react';

import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import type { NearbyAdmissionStatus } from '@shared/api/nearby/nearby-admission.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { NearbyRooms } from './nearby-rooms.tsx';

export interface NearbySearchProps {
    readonly scope: StateScope;
    /** What the screen calls one room, such as “table”. */
    readonly subject: string;
    /** What it calls several, such as “tables”. */
    readonly subjects: string;
    onAdmitted(visit: NearbyAdmission.Visit, displayName: string, signal: AbortSignal): Promise<void>;
    onClose(): void;
}

type SearchState =
    | { readonly step: 'resume'; }
    | { readonly step: 'search'; readonly notice: string; }
    | { readonly step: 'request'; readonly handle: string; readonly displayName: string; }
    | { readonly step: 'waiting'; readonly visit: NearbyAdmission.Visit; }
    | { readonly step: 'retry'; };

export function NearbySearch({ scope, subject, subjects, onAdmitted, onClose }: NearbySearchProps) {
    const { applicationId, workspaceId } = scope;
    const [state, setState] = useState<SearchState>({ step: 'resume' });
    const heading = useRef<HTMLHeadingElement>(null);
    function request(handle: string, displayName: string) {
        // The form leaves the screen with its focused button.
        heading.current?.focus();
        setState({ step: 'request', handle, displayName });
    }
    useEffect(() => {
        if (state.step !== 'request' && state.step !== 'resume') {
            return;
        }
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
        const searchScope = { applicationId, workspaceId };
        const request = state.step === 'request'
            ? NearbyAdmission.request({
                scope: searchScope,
                handle: state.handle,
                displayName: state.displayName,
                signal
            })
            : NearbyAdmission.resume(searchScope, signal);
        void request.then((visit) => {
            if (!controller.signal.aborted) {
                setState(visit ? { step: 'waiting', visit } : { step: 'search', notice: '' });
            }
        }).catch(() => {
            if (!controller.signal.aborted) {
                setState({ step: 'retry' });
            }
        });
        return () => controller.abort();
    }, [state, applicationId, workspaceId]);

    return (
        <section className="nearby-search">
            <button type="button" className="nearby-back" onClick={onClose}>Back</button>
            <h1 ref={heading} tabIndex={-1}>Find nearby</h1>
            {state.step === 'resume' && <p role="status">Checking for a saved request…</p>}
            {state.step === 'request' && <p role="status">Sending your request…</p>}
            {state.step === 'search' && (
                <>
                    {state.notice && <p role="status">{state.notice}</p>}
                    <NearbyRooms scope={scope} subjects={subjects} onRequest={request} />
                </>
            )}
            {state.step === 'waiting' && (
                <Waiting visit={state.visit} subject={subject} onAdmitted={onAdmitted} update={setState} />
            )}
            {state.step === 'retry' && (
                <>
                    <p role="alert">Couldn’t confirm your request. Check again before choosing another {subject}.</p>
                    <button type="button" onClick={() => setState({ step: 'resume' })}>Check request</button>
                </>
            )}
        </section>
    );
}

interface WaitingProps {
    readonly visit: NearbyAdmission.Visit;
    readonly subject: string;
    readonly onAdmitted: NearbySearchProps['onAdmitted'];
    update(state: SearchState): void;
}

const outcomes = {
    declined: 'The host declined your request.',
    cancelled: 'Request cancelled.',
    unavailable: 'This request is no longer available. Ask the host for the link.'
};

function Waiting({ visit, subject, onAdmitted, update }: WaitingProps) {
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
            setNotice(outcomes[result.status]);
            await admission.clear();
            if (!signal.aborted) {
                update({ step: 'search', notice: outcomes[result.status] });
            }
        }
        if (cancel) {
            setNotice('Cancelling request…');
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
