export const mixedRtcRoster = { github: ['github-01'], cloudflare: ['cloudflare-02'] } as const;
export const mixedRtcRoomScope = { applicationId: 'rallar-server', workspaceId: 'default' } as const;

export function validateMixedRtcRunId(runId: string): readonly string[] {
    return /^[a-z0-9][a-z0-9-]{0,63}$/.test(runId) && runId !== 'hetzner-headless-room'
        ? []
        : ['Invalid mixed RTC run ID'];
}
