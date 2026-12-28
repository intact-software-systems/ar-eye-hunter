import { RALLAR_BLACK_BOX_CLIENT_DEFAULTS } from '../client-defaults.ts';
import type { RallarBlackBoxBootstrapIssue } from './compute-rallar-black-box-bootstrap-launch.ts';
import { LAUNCH_ENVIRONMENT_KEYS, type BootstrapLaunchSources } from './resolve-launch-value.ts';

export interface PageLaunchSources {
    readonly sources: BootstrapLaunchSources;
    /** One for each address the link names and the page does not use. */
    readonly issues: readonly RallarBlackBoxBootstrapIssue[];
}

/** Every address a link can name. */
const LAUNCH_ADDRESSES = ['controlUrl', 'apiBaseUrl', 'reportUploadUrl'] as const;

const SECURE_PROTOCOLS: Readonly<Record<string, boolean>> = {
    'http:': false,
    'ws:': false,
    'https:': true,
    'wss:': true
};

/**
 * A link decides an address only where the address is one of the page's own: an origin the page was built with, or a
 * loopback address on a page that is itself served from one.
 */
export function dropForeignLaunchAddresses(sources: BootstrapLaunchSources, pageHostname: string): PageLaunchSources {
    const params = new URLSearchParams(sources.params);
    const ownOrigins = readOwnOrigins(sources);
    const issues: RallarBlackBoxBootstrapIssue[] = [];
    for (const setting of LAUNCH_ADDRESSES) {
        const texts = params.getAll(setting).filter((text) => text.trim() !== '');
        if (texts.every((text) => isOwnAddress(text, ownOrigins, pageHostname))) {
            continue;
        }
        params.delete(setting);
        issues.push({
            launchKey: setting,
            message:
                `This page does not use the ${setting} of its link, because it is not an address this page was built with. ` +
                'Open the page without it.'
        });
    }
    return { sources: { ...sources, params }, issues };
}

function readOwnOrigins({ env }: BootstrapLaunchSources): ReadonlySet<string> {
    const configured = LAUNCH_ADDRESSES.map((setting) => env[LAUNCH_ENVIRONMENT_KEYS[setting]]);
    const defaults = [RALLAR_BLACK_BOX_CLIENT_DEFAULTS.controlUrl, RALLAR_BLACK_BOX_CLIENT_DEFAULTS.apiBaseUrl]
        .filter((address) => !isLoopbackHostname(new URL(address).hostname));
    return new Set([...configured, ...defaults].map(toOrigin).filter((origin) => origin !== undefined));
}

function isOwnAddress(text: string, ownOrigins: ReadonlySet<string>, pageHostname: string): boolean {
    const origin = toOrigin(text);
    return origin !== undefined &&
        (ownOrigins.has(origin) || isLoopbackHostname(pageHostname) && isLoopbackHostname(new URL(text).hostname));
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
