// These build settings limit new choices. Existing invitations, rounds and recovery stay available.
export const tableRollout = {
    nearby: import.meta.env.VITE_TABLE_NEARBY === 'true',
    parties: import.meta.env.VITE_TABLE_PARTIES === 'true',
    enrollAlerts: import.meta.env.VITE_TABLE_ALERTS !== 'false',
    issueTransferCodes: import.meta.env.VITE_TABLE_TRANSFER !== 'false',
    hostExtraGames: import.meta.env.VITE_TABLE_EXTRA_GAMES !== 'false',
    hostMixedTables: import.meta.env.VITE_TABLE_MIXED !== 'false',
    showStandings: import.meta.env.VITE_TABLE_STANDINGS !== 'false',
    hostTimedGames: import.meta.env.VITE_TABLE_CLOCK !== 'false'
} as const;
