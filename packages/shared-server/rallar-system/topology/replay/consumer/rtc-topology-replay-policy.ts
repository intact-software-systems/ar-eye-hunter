export const RTC_TOPOLOGY_REPLAY_HEARTBEAT_INTERVAL_MS = 10_000;
export const RTC_TOPOLOGY_REPLAY_LEASE_DURATION_MS = 30_000;
export const RTC_TOPOLOGY_REPLAY_ANTI_ENTROPY_INTERVAL_MS = 1_000;
export const RTC_TOPOLOGY_REPLAY_PAGE_SIZE = 100;
export const RTC_TOPOLOGY_REPLAY_MAX_PAGES_PER_TURN = 10;
export const RTC_TOPOLOGY_REPLAY_MAX_ENTRIES_PER_TURN = 1_000;
export const RTC_TOPOLOGY_REPLAY_COMPACTION_INTERVAL_MS = 60_000;
export const RTC_TOPOLOGY_REPLAY_COMPACTION_PAGE_SIZE = 1_000;
export const RTC_TOPOLOGY_RECONNECT_BATCH_WINDOW_MS = 25;
export const RTC_TOPOLOGY_REPLAY_RETENTION_MS = 24 * 60 * 60 * 1_000;
/**
 * Above the 60 s reservation lease of a connect the lapsed process accepted, so the holder record that connect writes,
 * at most 55 s after the lapse, lands before the stream can go.
 */
export const RTC_TOPOLOGY_REPLAY_RETIRE_AFTER_LAPSE_MS = 120_000;
export const RTC_TOPOLOGY_REPLAY_HOLDER_RETENTION_CAP_MS = 24 * 60 * 60 * 1_000;
