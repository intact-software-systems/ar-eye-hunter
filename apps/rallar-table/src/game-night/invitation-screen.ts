import type { TableSelection } from '../local/use-local-path.tsx';

export function invitationScreen(link: string): TableSelection {
    const fragment = URL.parse(link)?.hash;
    if (fragment?.startsWith('#rallar-pair?')) {
        return { mode: 'pair', link };
    }
    if (fragment?.startsWith('#rallar-party?')) {
        return { mode: 'gathering', action: 'link', value: link };
    }
    return fragment?.startsWith('#rallar-event') ? { mode: 'night', link } : { mode: 'friend', link };
}
