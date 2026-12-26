import { useEffect, useEffectEvent, useState } from 'react';

import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import type { NearbyAdmissionStatus } from '@shared/api/nearby/nearby-admission.ts';

import { scope } from '../../table-participants.ts';
import { NearbyRooms } from './nearby-rooms.tsx';
import './nearby.css';

interface SearchProps {
    onAdmitted(visit: NearbyAdmission.Visit, displayName: string, signal: AbortSignal): Promise<void>;
    onClose(): void;
}

type SearchState =
    | { readonly step: 'resume'; }
    | { readonly step: 'search'; readonly notice: string; }
    | { readonly step: 'request'; readonly handle: string; readonly displayName: string; }
    | { readonly step: 'waiting'; readonly visit: NearbyAdmission.Visit; }
    | { readonly step: 'retry'; };

export function NearbySearch({ onAdmitted, onClose }: SearchProps) {
    const [state, setState] = useState<SearchState>({ step: 'resume' });
    useEffect(() => {
        if (state.step !== 'request' && state.step !== 'resume') {
            return;
        }
        const controller = new AbortController();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
        const request = state.step === 'request'
            ? NearbyAdmission.request({ scope, handle: state.handle, displayName: state.displayName, signal })
            : NearbyAdmission.resume(scope, signal);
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
    }, [state]);

    return (
        <section className="nearby-search">
            <button type="button" className="back" onClick={onClose}>Back</button>
            <h1>Find nearby</h1>
            {state.step === 'resume' && <p role="status">Checking for a saved request…</p>}
            {state.step === 'request' && <p role="status">Sending your request…</p>}
            {state.step === 'search' && (
                <>
                    {state.notice && <p role="status">{state.notice}</p>}
                    <NearbyRooms
                        onRequest={(handle, displayName) => setState({ step: 'request', handle, displayName })}
                    />
                </>
            )}
            {state.step === 'waiting' && <Waiting visit={state.visit} onAdmitted={onAdmitted} update={setState} />}
            {state.step === 'retry' && (
                <>
                    <p role="alert">Couldn’t confirm your request. Check again before choosing another room.</p>
                    <button type="button" onClick={() => setState({ step: 'resume' })}>Check request</button>
                </>
            )}
        </section>
    );
}

interface WaitingProps {
    readonly visit: NearbyAdmission.Visit;
    readonly onAdmitted: SearchProps['onAdmitted'];
    update(state: SearchState): void;
}

const outcomes = {
    admitted: 'Approved. Opening the room…',
    declined: 'The host declined your request.',
    cancelled: 'Request cancelled.',
    unavailable: 'This request is no longer available. Ask the host for a private link.'
};

function Waiting({ visit, onAdmitted, update }: WaitingProps) {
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
            setNotice(outcomes[result.status]);
            if (result.status === 'admitted') {
                await enter(visit, visit.displayName, signal);
            }
            await admission.clear();
            if (!signal.aborted && result.status !== 'admitted') {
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
    }, [cancel, update, visit]);

    return (
        <>
            <p role="status">{notice}</p>
            <p>Show your host this code to confirm your name.</p>
            <p>
                <bdi>{visit.displayName}</bdi> <code>{visit.application.slice(0, 6)}</code>
            </p>
            <button type="button" disabled={cancel || decided} onClick={() => setCancel(true)}>Cancel request</button>
        </>
    );
}
