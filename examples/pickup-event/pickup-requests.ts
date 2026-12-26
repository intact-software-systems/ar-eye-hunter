import { rallar } from '@shared-web/browser/rallar.ts';
import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import { NearbyApplicants } from '@shared-web/browser/rooms/nearby/nearby-applicants.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { NearbyAdmissionStatus } from '@shared/api/nearby/nearby-admission.ts';
import { bind } from './pickup-action.ts';
import { pickupInvitationLink } from './pickup-invitation.ts';

const outcomes = {
    cancelled: 'Your request was cancelled.',
    declined: 'Your request was declined.',
    unavailable: 'The request is no longer available. Try a private link.',
    admitted: 'Approved. Opening your room…'
};

export function waitForApproval(visit: NearbyAdmission.Visit, signal: AbortSignal): void {
    const admission = new NearbyAdmission(visit);
    const search = document.querySelector<HTMLButtonElement>('#find-nearby')!;
    const hosting = document.querySelector<HTMLElement>('#hosting')!;
    const waiting = document.querySelector<HTMLElement>('#waiting')!;
    const cancel = document.querySelector<HTMLButtonElement>('#withdraw')!;
    const notice = document.querySelector<HTMLElement>('#request-status')!;
    document.querySelector<HTMLElement>('#matching-code')!.textContent = visit.application.slice(0, 6);
    search.hidden = hosting.hidden = true;
    waiting.hidden = false;
    notice.textContent = '';
    let decided = false;
    const update = (state: NearbyAdmissionStatus | null) => {
        if (decided || signal.aborted) {
            return;
        }
        if (!state || state.status === 'pending') {
            notice.textContent = state ? '' : 'Connection interrupted. Checking again…';
            return;
        }
        decided = true;
        stop();
        waiting.hidden = true;
        notice.textContent = outcomes[state.status];
        void admission.clear().then(() => {
            if (signal.aborted) {
                return;
            }
            if (state.status === 'admitted') {
                const kind = visit.kind === 'event' ? 'event' : 'gathering';
                location.assign(pickupInvitationLink(visit.roomRef, null, kind));
            }
            else {
                search.hidden = hosting.hidden = false;
            }
        }).catch(() => {
            notice.textContent = 'Could not finish this request. Reload to recover it.';
        });
    };
    const stop = admission.watch(update, signal);
    bind(cancel, async () => update(await admission.cancel(signal)));
}

export function pickupApplicants(roomRef: GroupRef, signal: AbortSignal): (active: boolean) => void {
    const resource = new NearbyApplicants(rallar, roomRef);
    const section = document.querySelector<HTMLElement>('#admissions')!;
    const list = document.querySelector<HTMLElement>('#applicants')!;
    const notice = document.querySelector<HTMLElement>('#applicant-status')!;
    const retry = document.querySelector<HTMLButtonElement>('#retry-decision')!;
    const refresh = document.querySelector<HTMLButtonElement>('#refresh-applicants')!;
    bind(retry, () => resource.retry());
    bind(refresh, () => resource.refresh());
    const unsubscribe = resource.onChange(({ view, error, busy, retryPending }) => {
        notice.textContent = error ?? (view?.length === 0 ? 'No pending requests.' : '');
        retry.hidden = !retryPending;
        retry.disabled = busy;
        refresh.disabled = busy || retryPending;
        list.replaceChildren();
        for (const { displayName, application } of view ?? []) {
            const row = document.createElement('div');
            const label = displayName + ' ' + application.slice(0, 6);
            for (const action of ['approve', 'decline'] as const) {
                const button = document.createElement('button');
                button.textContent = (action === 'approve' ? 'Approve ' : 'Decline ') + label;
                button.disabled = busy || retryPending;
                bind(button, () => resource.act({ action, application }));
                row.append(button);
            }
            list.append(row);
        }
    });
    signal.addEventListener('abort', () => {
        unsubscribe();
        resource.stop();
    }, { once: true });
    return (active) => {
        if (active === section.hidden && !signal.aborted) {
            section.hidden = !active;
            if (active) {
                void resource.start();
            }
            else {
                resource.stop();
            }
        }
    };
}
