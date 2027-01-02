import { useEffect, useRef, useState } from 'react';

import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { cancelling, NearbyRequest, withdrawRequest } from './nearby-request.tsx';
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

export type SearchState =
    | { readonly step: 'resume'; }
    | { readonly step: 'search'; readonly notice: string; }
    | { readonly step: 'request'; readonly handle: string; readonly displayName: string; }
    | { readonly step: 'waiting'; readonly visit: NearbyAdmission.Visit; }
    | { readonly step: 'leaving'; }
    | { readonly step: 'retry'; };

export function NearbySearch({ scope, subject, subjects, onAdmitted, onClose }: NearbySearchProps) {
    const [state, setState] = useState<SearchState>({ step: 'resume' });
    const heading = useRef<HTMLHeadingElement>(null);
    function request(handle: string, displayName: string) {
        // The form leaves the screen with its focused button.
        heading.current?.focus();
        setState({ step: 'request', handle, displayName });
    }
    function goBack() {
        if (state.step !== 'waiting') {
            onClose();
            return;
        }
        setState({ step: 'leaving' });
        void withdrawRequest(state.visit).then(onClose);
    }
    useRequestStep(scope, state, setState);

    return (
        <section className="nearby-search">
            <button type="button" className="nearby-back" disabled={state.step === 'leaving'} onClick={goBack}>
                Back
            </button>
            <h1 ref={heading} tabIndex={-1}>Find nearby</h1>
            {state.step === 'resume' && <p role="status">Checking for a saved request…</p>}
            {state.step === 'leaving' && <p role="status">{cancelling}</p>}
            {state.step === 'request' && <p role="status">Sending your request…</p>}
            {state.step === 'search' && (
                <>
                    {state.notice && <p role="status">{state.notice}</p>}
                    <NearbyRooms scope={scope} subjects={subjects} onRequest={request} />
                </>
            )}
            {state.step === 'waiting' && (
                <NearbyRequest visit={state.visit} subject={subject} onAdmitted={onAdmitted} update={setState} />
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

/** Sends the chosen request, or finds the saved one, while the search is at that step. */
function useRequestStep(scope: StateScope, state: SearchState, setState: (state: SearchState) => void) {
    const { applicationId, workspaceId } = scope;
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
    }, [state, setState, applicationId, workspaceId]);
}
