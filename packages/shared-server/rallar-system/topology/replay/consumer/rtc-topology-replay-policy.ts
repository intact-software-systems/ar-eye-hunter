export const RTC_TOPOLOGY_REPLAY_HEARTBEAT_INTERVAL_MS = 10_000;
export const RTC_TOPOLOGY_REPLAY_LEASE_DURATION_MS = 30_000;
export const RTC_TOPOLOGY_REPLAY_ANTI_ENTROPY_INTERVAL_MS = 1_000;
export const RTC_TOPOLOGY_REPLAY_PAGE_SIZE = 100;
export const RTC_TOPOLOGY_REPLAY_MAX_PAGES_PER_TURN = 10;
export const RTC_TOPOLOGY_REPLAY_MAX_ENTRIES_PER_TURN = 1_000;
/** A publisher stream that keeps failing logs its first failure at once, then at most one line per interval. */
export const RTC_TOPOLOGY_REPLAY_FAILURE_LOG_INTERVAL_MS = 60_000;
/** Past this many failing publisher streams the oldest note goes, so that publisher may log again sooner. */
export const RTC_TOPOLOGY_REPLAY_FAILURE_LOG_MAX_PUBLISHERS = 1_000;
export const RTC_TOPOLOGY_REPLAY_COMPACTION_INTERVAL_MS = 60_000;
export const RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE = 1_000;
export const RTC_TOPOLOGY_RECONNECT_BATCH_WINDOW_MS = 25;
export const RTC_TOPOLOGY_REPLAY_RETENTION_MS = 24 * 60 * 60 * 1_000;
/** Each rerun needs another stream retirement inside the insert's window; a violation that outlasts three is corruption. */
export const RTC_TOPOLOGY_REPLAY_CURSOR_INSERT_ATTEMPTS = 3;
