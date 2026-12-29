import {
    LAUNCH_ENVIRONMENT_KEYS,
    type RallarBlackBoxBootstrapEnvironment
} from '../browser-control-agent/resolve-launch-value.ts';
import { RALLAR_BLACK_BOX_CLIENT_DEFAULTS } from '../client-defaults.ts';

/** Every address the page is built with; a link can name one of them. */
export const LAUNCH_ADDRESSES = ['controlUrl', 'apiBaseUrl', 'reportUploadUrl'] as const;

type LaunchAddress = (typeof LAUNCH_ADDRESSES)[number];

export type OwnAddressCheck = (address: string) => boolean;

export interface PageOrigin {
    readonly env: RallarBlackBoxBootstrapEnvironment;
    readonly hostname: string;
}

interface ViteImportMeta {
    /** Absent outside a Vite build. */
    readonly env?: RallarBlackBoxBootstrapEnvironment;
}

const SECURE_PROTOCOLS: Readonly<Record<string, boolean>> = {
    'http:': false,
    'ws:': false,
    'https:': true,
    'wss:': true
};

const WEB_SOCKET_ADDRESS = /^\s*wss?:/i;

/** An own address has an origin the page was built with, or is a loopback one on a page served from a loopback one. */
export function createOwnAddressCheck(
    { env, hostname }: PageOrigin,
    settings: readonly LaunchAddress[] = LAUNCH_ADDRESSES
): OwnAddressCheck {
    const ownOrigins = readOwnOrigins(env, settings);
    const onLoopbackPage = isLoopbackHostname(hostname);
    return (address) => {
        const origin = toOrigin(address);
        return origin !== undefined &&
            (ownOrigins.has(origin) || onLoopbackPage && isLoopbackHostname(new URL(address).hostname));
    };
}

/** What a command of the control server may use: the page's API, and for a WebSocket the control server as well. */
export function createCommandAddressCheck(page: PageOrigin): OwnAddressCheck {
    const isApi = createOwnAddressCheck(page, ['apiBaseUrl']);
    const isApiOrControl = createOwnAddressCheck(page, ['apiBaseUrl', 'controlUrl']);
    return (address) => WEB_SOCKET_ADDRESS.test(address) ? isApiOrControl(address) : isApi(address);
}

export function readPageOrigin(): PageOrigin {
    return {
        env: (import.meta as ViteImportMeta).env ?? {},
        hostname: globalThis.window?.location?.hostname ?? ''
    };
}

function readOwnOrigins(
    env: RallarBlackBoxBootstrapEnvironment,
    settings: readonly LaunchAddress[]
): ReadonlySet<string> {
    const defaults: Partial<Record<LaunchAddress, string>> = RALLAR_BLACK_BOX_CLIENT_DEFAULTS;
    const addresses = settings.flatMap((setting) => [
        env[LAUNCH_ENVIRONMENT_KEYS[setting]],
        // A loopback default is no address of a page that is served from elsewhere.
        ...[defaults[setting]].filter((address) => address && !isLoopbackHostname(new URL(address).hostname))
    ]);
    return new Set(addresses.map(toOrigin).filter((origin) => origin !== undefined));
}

/** WebSocket and HTTP addresses of one server have one origin. Undefined for a relative address and one with a user name. */
function toOrigin(text: string | undefined): string | undefined {
    if (text === undefined || !URL.canParse(text)) {
        return undefined;
    }
    const { protocol, hostname, port, username, password } = new URL(text);
    const secure = SECURE_PROTOCOLS[protocol];
    return secure === undefined || username !== '' || password !== ''
        ? undefined
        : `${secure ? 'https' : 'http'}://${hostname}:${port}`;
}

function isLoopbackHostname(hostname: string): boolean {
    return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' ||
        /^127(\.\d{1,3}){3}$/.test(hostname);
}
