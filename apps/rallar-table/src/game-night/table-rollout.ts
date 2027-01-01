export const tableRollout = {
    matchmaking: import.meta.env.VITE_TABLE_MATCHMAKING === 'true',
    nearby: import.meta.env.VITE_TABLE_NEARBY === 'true',
    parties: import.meta.env.VITE_TABLE_PARTIES === 'true'
} as const;
