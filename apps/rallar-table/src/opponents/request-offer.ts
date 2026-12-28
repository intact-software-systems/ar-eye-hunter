import { requestTable } from '../party/request-table.ts';
import type { OfferRequest, OfferResponse } from './offer.ts';

export function requestOffer(
    request: Omit<OfferRequest, 'principalId' | 'authorization' | 'sessionId'> & {
        readonly groupId?: string;
        readonly recipient?: string;
    },
    signal?: AbortSignal
): Promise<OfferResponse> {
    return requestTable('/table-offers', request, signal);
}
