import { Either } from '@shared/resilience/Either.ts';

import type {
    BlackBoxRallarMessageSendInput,
    BlackBoxRallarRecipientPeer
} from '../black-box-rallar-operation-contracts.ts';
import {
    decodeBlackBoxCommandEnumList,
    decodeBlackBoxCommandString,
    decodeBlackBoxCommandStringList,
    isBlackBoxRallarInputIssue,
    type BlackBoxRallarCommandRecord,
    type BlackBoxRallarInputIssue
} from '../decode-black-box-rallar-command-input.ts';

export type BlackBoxRallarMessageAudience = Pick<
    BlackBoxRallarMessageSendInput,
    'toPeer' | 'principalId' | 'recipientPeers' | 'exceptPeers' | 'recipientPrincipalIds'
>;

const MESSAGE_PEER_ROLES: readonly NonNullable<BlackBoxRallarMessageSendInput['toPeer']>[] = [
    'server',
    'receiver'
];
const MESSAGE_RECIPIENT_PEER_ROLES: readonly BlackBoxRallarRecipientPeer[] = [
    'receiver',
    'recipient-b'
];
const MAX_RECIPIENT_PRINCIPAL_IDS = 256;
/** The audiences a send may name, at most one of them; `scope` counts only as `principal`. */
const AUDIENCE_FIELDS = ['toPeer', 'recipientPeers', 'exceptPeers', 'recipientPrincipalIds', 'scope'] as const;

/** Who a `messages.send` addresses, by lane role or by principal; a send names at most one audience. */
export function decodeBlackBoxRallarMessageAudience(
    record: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, BlackBoxRallarMessageAudience> {
    const toPeer = MESSAGE_PEER_ROLES.find((role) => role === record.toPeer);
    if (record.toPeer !== undefined && toPeer === undefined) {
        return Either.ofLeft({ message: 'messages.send.toPeer must be server or receiver.' });
    }
    const recipientPeers = decodeMessageRecipientPeers(record, 'recipientPeers');
    const exceptPeers = decodeMessageRecipientPeers(record, 'exceptPeers');
    const recipientPrincipalIds = decodeBlackBoxCommandStringList(
        record.recipientPrincipalIds,
        MAX_RECIPIENT_PRINCIPAL_IDS,
        'messages.send.recipientPrincipalIds must list 1–256 distinct principal ids.'
    );
    if (isBlackBoxRallarInputIssue(recipientPeers)) {
        return Either.ofLeft(recipientPeers);
    }
    if (isBlackBoxRallarInputIssue(exceptPeers)) {
        return Either.ofLeft(exceptPeers);
    }
    if (isBlackBoxRallarInputIssue(recipientPrincipalIds)) {
        return Either.ofLeft(recipientPrincipalIds);
    }
    const multiple = validateSingleMessageAudience(record);
    return multiple === undefined
        ? Either.ofRight({
            toPeer,
            principalId: decodeBlackBoxCommandString(record.principalId),
            recipientPeers,
            exceptPeers,
            recipientPrincipalIds
        })
        : Either.ofLeft(multiple);
}

function decodeMessageRecipientPeers(
    record: BlackBoxRallarCommandRecord,
    field: 'recipientPeers' | 'exceptPeers'
): readonly BlackBoxRallarRecipientPeer[] | BlackBoxRallarInputIssue | undefined {
    return decodeBlackBoxCommandEnumList(
        record[field],
        MESSAGE_RECIPIENT_PEER_ROLES,
        `messages.send.${field} must list receiver or recipient-b, each once.`
    );
}

function validateSingleMessageAudience(record: BlackBoxRallarCommandRecord): BlackBoxRallarInputIssue | undefined {
    const named = AUDIENCE_FIELDS.filter((field) =>
        field === 'scope' ? record.scope === 'principal' : record[field] !== undefined
    );
    return named.length > 1
        ? {
            message:
                `messages.send names ${named.join(' and ')}; a send names at most one of toPeer, recipientPeers, ` +
                'exceptPeers, recipientPrincipalIds and scope \'principal\'.'
        }
        : undefined;
}
