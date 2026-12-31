const hostNotices = {
    returning: 'Connection lost. Returning to your room. You can open Worlds to Save local copy or Export.',
    lost: 'Connection lost. Open Worlds to Save local copy or Export before leaving.'
};
const guestNotices = {
    returning:
        'Connection lost. Returning when the room answers. You can open Worlds to Save local copy or Export, or leave and rejoin with the same account and code.',
    lost: 'Connection lost. Open Worlds to Save local copy or Export. Leave and rejoin with the same account and code.'
};

export type Interruption = keyof typeof hostNotices;

export function connectionNotice(host: boolean, interruption: Interruption): string {
    return (host ? hostNotices : guestNotices)[interruption];
}
