import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

export interface AccountRemovalAdministrator {
    readonly clientId: string;
    readonly username: string;
    readonly sessionId: string;
    readonly issuedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

export interface AccountRemovalCommandBase {
    readonly administrator: AccountRemovalAdministrator;
    readonly requestId: string;
    /** Null until the reservation winner captures it. */
    readonly capturedAtEpochMs: number | null;
}

/** Ends every session and sign-in of the account; everything else of the removal follows it. */
export interface CloseAccountCommand extends AccountRemovalCommandBase {
    readonly username: string;
    readonly confirmUsername: string;
    readonly continuation: AccountRemovalContinuation | null;
}

/** Closes the account of an unfinished removal once more, under its id: the name may belong to somebody else by then. */
export interface AccountRemovalContinuation {
    readonly clientId: string;
    readonly continuedAtEpochMs: number;
}

export interface AccountClosed {
    readonly clientId: string;
    readonly username: string;
    readonly endedSessionCount: number;
    readonly closedAtEpochMs: number;
}

/** One bounded page of rows of a closed account; `page` counts from zero within the request. */
export interface EraseAccountPageCommand extends AccountRemovalCommandBase {
    readonly clientId: string;
    readonly scope: 'friend-lists' | 'documents' | 'account';
    readonly page: number;
    /** The removal's session. Like the rooms below a fact of the first delivery, no part of the command's identity. */
    readonly removalSessionId: string;
    readonly keptRooms: readonly GroupRef[];
}

export interface AccountPageErased {
    readonly finished: boolean;
    readonly keptRooms: readonly GroupRef[];
}

export function decodeCloseAccountCommand(value: unknown): CloseAccountCommand {
    const label = 'Close account command';
    const command = requireRecord(value, label);
    requireExactKeys(
        command,
        ['administrator', 'requestId', 'capturedAtEpochMs', 'username', 'confirmUsername', 'continuation'],
        label
    );
    requireString(command.username, `${label} username`);
    requireString(command.confirmUsername, `${label} confirmUsername`);
    return {
        ...decodeCommandBase(command, label),
        username: command.username,
        confirmUsername: command.confirmUsername,
        continuation: command.continuation === null ? null : decodeContinuation(command.continuation)
    };
}

function decodeContinuation(value: unknown): AccountRemovalContinuation {
    const label = 'Close account continuation';
    const continuation = requireRecord(value, label);
    requireExactKeys(continuation, ['clientId', 'continuedAtEpochMs'], label);
    requireString(continuation.clientId, `${label} clientId`);
    requireEpoch(continuation.continuedAtEpochMs, `${label} continuedAtEpochMs`);
    return { clientId: continuation.clientId, continuedAtEpochMs: continuation.continuedAtEpochMs };
}

export function decodeEraseAccountPageCommand(value: unknown): EraseAccountPageCommand {
    const label = 'Erase account page command';
    const command = requireRecord(value, label);
    requireExactKeys(
        command,
        [
            'administrator',
            'requestId',
            'capturedAtEpochMs',
            'clientId',
            'scope',
            'page',
            'removalSessionId',
            'keptRooms'
        ],
        label
    );
    requireString(command.clientId, `${label} clientId`);
    requireEpoch(command.page, `${label} page`);
    requireString(command.removalSessionId, `${label} removalSessionId`);
    return {
        ...decodeCommandBase(command, label),
        clientId: command.clientId,
        scope: requireOneOf(command.scope, ['friend-lists', 'documents', 'account'], `${label} scope`),
        page: command.page,
        removalSessionId: command.removalSessionId,
        keptRooms: decodeKeptRooms(command.keptRooms, label)
    };
}

export function decodeAccountClosed(value: unknown): AccountClosed {
    const label = 'Closed account';
    const result = requireRecord(value, label);
    requireExactKeys(result, ['clientId', 'username', 'endedSessionCount', 'closedAtEpochMs'], label);
    requireString(result.clientId, `${label} clientId`);
    requireString(result.username, `${label} username`);
    requireEpoch(result.endedSessionCount, `${label} endedSessionCount`);
    requireEpoch(result.closedAtEpochMs, `${label} closedAtEpochMs`);
    return {
        clientId: result.clientId,
        username: result.username,
        endedSessionCount: result.endedSessionCount,
        closedAtEpochMs: result.closedAtEpochMs
    };
}

export function decodeAccountPageErased(value: unknown): AccountPageErased {
    const label = 'Erased account page';
    const result = requireRecord(value, label);
    requireExactKeys(result, ['finished', 'keptRooms'], label);
    if (typeof result.finished !== 'boolean') {
        throw new TypeError(`${label} finished must be a boolean`);
    }
    return { finished: result.finished, keptRooms: decodeKeptRooms(result.keptRooms, label) };
}

function decodeKeptRooms(value: unknown, label: string): readonly GroupRef[] {
    if (!Array.isArray(value)) {
        throw new TypeError(`${label} keptRooms must be a list`);
    }
    return value.map((room) => decodeExactGroupRef(room, `${label} room`));
}

function decodeCommandBase(value: unknown, label: string): AccountRemovalCommandBase {
    const command = requireRecord(value, label);
    requireString(command.requestId, `${label} requestId`);
    if (command.capturedAtEpochMs !== null) {
        requireEpoch(command.capturedAtEpochMs, `${label} capturedAtEpochMs`);
    }
    const administrator = requireRecord(command.administrator, `${label} administrator`);
    requireExactKeys(
        administrator,
        ['clientId', 'username', 'sessionId', 'issuedAtEpochMs', 'expiresAtEpochMs'],
        `${label} administrator`
    );
    requireString(administrator.clientId, `${label} administrator clientId`);
    requireString(administrator.username, `${label} administrator username`);
    requireString(administrator.sessionId, `${label} administrator sessionId`);
    requireEpoch(administrator.issuedAtEpochMs, `${label} administrator issuedAtEpochMs`);
    requireEpoch(administrator.expiresAtEpochMs, `${label} administrator expiresAtEpochMs`);
    return {
        administrator: {
            clientId: administrator.clientId,
            username: administrator.username,
            sessionId: administrator.sessionId,
            issuedAtEpochMs: administrator.issuedAtEpochMs,
            expiresAtEpochMs: administrator.expiresAtEpochMs
        },
        requestId: command.requestId,
        capturedAtEpochMs: command.capturedAtEpochMs
    };
}
