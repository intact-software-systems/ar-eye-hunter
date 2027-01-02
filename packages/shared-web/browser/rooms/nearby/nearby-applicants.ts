import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeNearbyAdmissionResult,
    decodeNearbyApplicants,
    type NearbyAdmissionRequest,
    type NearbyApplicant
} from '@shared/api/nearby/nearby-admission.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { AuthenticatedResource } from '../../api/authenticated-resource.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { toStateGroupHttpPath } from '../../api/state-http-path.ts';
import { subscribeViewInvalidations } from '../../api/subscribe-view-invalidations.ts';
import type { SubscribeViewRecovery } from '../../api/subscribe-view-recovery.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import { readNearbyApiBaseUrl } from './nearby-api-address.ts';

interface HostBrowser extends SubscribeViewRecovery.RoomBrowser {
    readonly auth: Pick<RallarAuthFacade, 'onChange'>;
}

type HostDecision = Extract<NearbyAdmissionRequest, { action: 'approve' | 'decline'; }>;

export class NearbyApplicants extends AuthenticatedResource<readonly NearbyApplicant[], HostDecision> {
    constructor(browser: HostBrowser, roomRef: GroupRef) {
        super({
            auth: {
                session: () => browser.session(),
                onChange: (listener, options) => browser.auth.onChange(listener, options)
            },
            timers: createDefaultTimers(),
            activity: new BrowserActivity(),
            createId: () => crypto.randomUUID()
        }, {
            scope: roomRef,
            changeResult: 'read',
            subscribeRefresh: (refresh) =>
                subscribeViewInvalidations({
                    browser,
                    rooms: browser.rooms,
                    scope: roomRef,
                    resource: 'room-access',
                    changed: (notice) => {
                        if (!notice || ('groupId' in notice && notice.groupId === roomRef.groupId)) {
                            void refresh();
                        }
                    }
                })
        }, applicantsApi(roomRef));
    }
}

function applicantsApi(roomRef: GroupRef): AuthenticatedResource.Api<readonly NearbyApplicant[], HostDecision> {
    const baseUrl = readNearbyApiBaseUrl();
    const path = toStateGroupHttpPath(roomRef, roomRef.groupId) + '/nearby';
    return {
        async read({ session, signal }) {
            const applicants = await sendApiHttpRequest({
                baseUrl,
                path: path + '/applicants',
                method: 'GET',
                body: undefined,
                options: { authSession: session, signal }
            });
            return decodeNearbyApplicants(applicants);
        },
        async change({ session, signal, requestId, request }) {
            const response = await sendApiHttpRequest({
                baseUrl,
                path: toApiMutationRequestPath(path + '/admissions', requestId),
                method: 'POST',
                body: request,
                options: { authSession: session, signal }
            });
            const result = decodeNearbyAdmissionResult(response);
            if (result.status === 'full') {
                return 'No seats remain. Try again if a seat opens.';
            }
            if (result.status === 'unavailable') {
                return 'This request is no longer available.';
            }
            if (result.status !== (request.action === 'approve' ? 'approved' : 'declined')) {
                throw new TypeError('Unexpected admission result');
            }
            return null;
        }
    };
}
