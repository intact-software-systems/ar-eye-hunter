import { createOwnAddressCheck, LAUNCH_ADDRESSES } from '../own-addresses/create-own-address-check.ts';
import type { RallarBlackBoxBootstrapIssue } from './compute-rallar-black-box-bootstrap-launch.ts';
import type { BootstrapLaunchSources } from './resolve-launch-value.ts';

export interface PageLaunchSources {
    readonly sources: BootstrapLaunchSources;
    /** One for each address the link names and the page does not use. */
    readonly issues: readonly RallarBlackBoxBootstrapIssue[];
}

/** A link decides an address only where the address is one of the page's own. */
export function dropForeignLaunchAddresses(sources: BootstrapLaunchSources, pageHostname: string): PageLaunchSources {
    const params = new URLSearchParams(sources.params);
    const isOwnAddress = createOwnAddressCheck({ env: sources.env, hostname: pageHostname });
    const issues: RallarBlackBoxBootstrapIssue[] = [];
    for (const setting of LAUNCH_ADDRESSES) {
        const texts = params.getAll(setting).filter((text) => text.trim() !== '');
        if (texts.every(isOwnAddress)) {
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
