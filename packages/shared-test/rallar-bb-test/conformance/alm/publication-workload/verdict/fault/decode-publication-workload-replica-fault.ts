import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    decodeNonBlankText,
    decodeNonNegativeInteger,
    decodePositiveInteger,
    decodeRecord
} from '../../../../../runtime/decode-runtime-result-values.ts';

/** A manifest's `metadata.apiReplicaFault`: the API replica the hosted run stops while its publishers send. */
export interface PublicationWorkloadReplicaFault {
    readonly unit: string;
    readonly holdSeconds: number;
    readonly secondsAfterWindowOpens: number;
}

export function decodePublicationWorkloadReplicaFault(
    value: ApiJsonValue | undefined
): Either<string, PublicationWorkloadReplicaFault> {
    const record = decodeRecord(value);
    const unit = decodeNonBlankText(record.unit);
    const holdSeconds = decodePositiveInteger(record.holdSeconds);
    const secondsAfterWindowOpens = decodeNonNegativeInteger(record.secondsAfterWindowOpens);
    return unit === undefined || holdSeconds === undefined || secondsAfterWindowOpens === undefined
        ? Either.ofLeft('metadata.apiReplicaFault must state unit, holdSeconds and secondsAfterWindowOpens')
        : Either.ofRight({ unit, holdSeconds, secondsAfterWindowOpens });
}
