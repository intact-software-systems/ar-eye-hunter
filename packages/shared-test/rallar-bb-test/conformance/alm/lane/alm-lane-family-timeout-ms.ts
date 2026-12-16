/**
 * A family test's own time limit, covering its conformance recipes, connection readiness and the wait after a failed
 * cell. Its worst cases are computed, not measured: a cell at its worst takes its longest role's run budget, the lane's
 * 30 s result grace and the 30 s grace of the cancel that follows, and then, when it failed, the lifetime of its
 * longest-lived send, which the lane waits out before it starts the next cell. On a GitHub runner against PostgreSQL
 * (run 45009025510) the two-agent family over rtc took 846 s, of which an estimated 150 s was `churn-bounded-tracks`
 * and 90 s `buffered-track-drains`. At their worst those two take 980 s (890 s of budget, 60 s of grace, 30 s of send
 * lifetime) and 622 s (370 + 60 + 192), so the family's worst case is 2,208 s over rtc
 * (`alm-conformance-fairness.test.ts`). Over ws it was 976 s before the wait and the cancel's grace were counted, and
 * is about 1,198 s with them. The three-agent family over rtc is 3,007 s at worst: 711 s measured in front of its two
 * relayed gap renewal cells in run 46060486161, then those two at 783 s each and `relayed-loss-repair` at 730 s, each
 * failed and waited out (`alm-relayed-gap-renewal.test.ts`). Over rtc-with-ws-fallback the family runs
 * `relayed-loss-repair` alone of the three. The limit clears the largest, 3,007 s, by 93 s: `relayed-loss-repair`, at
 * its shortest (one send past each loss), fits beside the two gap cells in no less. The rtc leg that runs the two-agent
 * family runs `addressed` and `same-context` after it, which took 1.1 and 1.4 minutes in that run, so this limit plus
 * those, 3,250 s, fits the full scope's 55-minute global timeout, which sits under the job's 60 minutes, and this limit
 * ends a hung family before the global timeout can.
 */
export const ALM_LANE_FAMILY_TIMEOUT_MS = 3_100_000;
