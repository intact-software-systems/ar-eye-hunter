import type { BrowserCommandEnvironment } from '../browser/browser-command-environment.ts';
import { decodeBrowserCommandRecord } from '../browser/browser-command-values.ts';
import type { RallarBlackBoxTestConfig, RallarBlackBoxTestRecord } from '../rallar-black-box-test-contracts.ts';
import type { OwnAddressCheck } from './create-own-address-check.ts';

const HTTP_ADDRESS = /^\s*https?:/i;

const ADDRESS_DELIMITER = /[:/\\]/;

const SERVER_ADDRESS_FIELDS = ['apiBaseUrl', 'wsBaseUrl'] as const;

/**
 * The environment of a command the control server sent: each way out of the page takes the page's own addresses only.
 * A command reaches the network through its environment alone, so a new kind of command is held to the same rule.
 */
export function toOwnAddressEnvironment<Environment extends BrowserCommandEnvironment>(
    environment: Environment,
    isOwnAddress: OwnAddressCheck
): Environment {
    const { fetch, rallarRuntime, webSocketFactory } = environment;
    return {
        ...environment,
        fetch: fetch && Object.assign(
            async (request: RequestInfo | URL, init?: RequestInit) => {
                assertOwnAddress(request instanceof Request ? request.url : String(request), isOwnAddress);
                // A redirect would name an address nobody checked.
                return await fetch(request, { ...init, redirect: 'error' });
            },
            fetch
        ),
        webSocketFactory: webSocketFactory && ((url, protocols) => {
            assertOwnAddress(url, isOwnAddress);
            return webSocketFactory(url, protocols);
        }),
        rallarRuntime: rallarRuntime && toOwnAddressRuntime(rallarRuntime, isOwnAddress)
    };
}

/** One text for each server address the record sets, at its top or for the Rallar connection, that is not the page's own. */
function validateServerAddresses(
    value: RallarBlackBoxTestRecord[string],
    isOwnAddress: OwnAddressCheck
): readonly string[] {
    const record = decodeBrowserCommandRecord(value);
    return [record, decodeBrowserCommandRecord(record?.rallar)]
        .flatMap((fields) => SERVER_ADDRESS_FIELDS.map((field) => ({ field, address: toAddressText(fields?.[field]) })))
        .filter(({ field, address }) =>
            address.trim() !== '' && !(isOwnAddress(address) && (field === 'wsBaseUrl' || HTTP_ADDRESS.test(address)))
        )
        .map(({ address }) => toForeignAddressMessage(address));
}

/** An empty text sets no address. A value of another type is none the page can use, whatever it would print. */
function toAddressText(value: RallarBlackBoxTestRecord[string]): string {
    return typeof value === 'string' ? value : value === undefined || value === null ? '' : typeof value;
}

/** The server addresses a configuration sets, and its ids, which a later address can contain. */
export function validateControlServerConfig(
    config: RallarBlackBoxTestConfig,
    isOwnAddress: OwnAddressCheck
): readonly string[] {
    const ids = [config.runId, config.agentId].filter((id) => id !== undefined && ADDRESS_DELIMITER.test(id));
    return [
        ...validateServerAddresses(config, isOwnAddress),
        ...ids.map(() => 'The page takes no run or agent id with a colon or a slash from the control server.')
    ];
}

/** Every method of the page's Rallar runtime, and of the features below it, refuses an input that names another server. */
function toOwnAddressRuntime<Runtime extends object>(runtime: Runtime, isOwnAddress: OwnAddressCheck): Runtime {
    return new Proxy({} as Runtime, {
        has: (_target, key) => Reflect.has(runtime, key),
        get: (_target, key) => {
            const member = Reflect.get(runtime, key) as RallarBlackBoxTestRecord[string];
            if (typeof member === 'function') {
                return (...inputs: readonly RallarBlackBoxTestRecord[string][]) => {
                    const [issue] = inputs.flatMap((input) => validateServerAddresses(input, isOwnAddress));
                    if (issue !== undefined) {
                        throw new Error(issue);
                    }
                    return Reflect.apply(member, runtime, inputs);
                };
            }
            return typeof member === 'object' && member !== null ? toOwnAddressRuntime(member, isOwnAddress) : member;
        }
    });
}

function assertOwnAddress(address: string, isOwnAddress: OwnAddressCheck): void {
    if (!isOwnAddress(address)) {
        throw new Error(toForeignAddressMessage(address));
    }
}

/** Only the host: the rest of an address can carry a ticket. */
function toForeignAddressMessage(address: string): string {
    const host = URL.parse(address)?.host || 'an address without a known host';
    return `The page does not use ${host} for a command of the control server, because it was not built to.`;
}
