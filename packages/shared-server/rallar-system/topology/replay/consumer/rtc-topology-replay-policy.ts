export const RTC_TOPOLOGY_REPLAY_ANTI_ENTROPY_INTERVAL_MS = 1_000;
export const RTC_TOPOLOGY_REPLAY_PAGE_SIZE = 100;
export const RTC_TOPOLOGY_REPLAY_MAX_PAGES_PER_TURN = 10;
export const RTC_TOPOLOGY_REPLAY_MAX_ENTRIES_PER_TURN = 1_000;
export const RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE = 1_000;
export const RTC_TOPOLOGY_RECONNECT_BATCH_WINDOW_MS = 25;
export const RTC_TOPOLOGY_REPLAY_RETENTION_MS = 24 * 60 * 60 * 1_000;
/** Each rerun needs another stream retirement inside the insert's window; a violation that outlasts three is corruption. */
export const RTC_TOPOLOGY_REPLAY_CURSOR_INSERT_ATTEMPTS = 3;
