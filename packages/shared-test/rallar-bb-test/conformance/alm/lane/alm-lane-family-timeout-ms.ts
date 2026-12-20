/**
 * A family test's own time limit, covering its conformance recipes, connection readiness and the wait after a failed
 * cell. Its worst cases are computed, not measured: a cell at its worst takes its longest role's run budget, the lane's
 * 30 s result grace and the 30 s grace of the cancel that follows, and then, when it failed, the lifetime of its
 * longest-lived send, which the lane waits out before it starts the next cell. On a GitHub runner against PostgreSQL
 * (run 45009025510) the two-agent family over rtc took 846 s, of which an estimated 150 s was `churn-bounded-tracks`
 * and 90 s `buffered-track-drains`. At their worst those two take 980 s (890 s of budget, 60 s of grace, 30 s of send
 * lifetime) and 622 s (370 + 60 + 192), so the family's worst case was 2,208 s over rtc
 * (`alm-conformance-fairness.test.ts`), and the limit cleared it by 192 s. `ordering-skips-told`, run after that
 * measurement, adds at most 270 s (180 s of budget, 60 s of grace, 30 s of send lifetime), and `buffered-track-drains`
 * keeps 64 sends over rtc (ruled 2026-12-19, "Keep the test as strong as today, so 64 is it?"), so the family's worst
 * case over rtc is now 2,490 s. The limit is that worst case plus the same 192 s it cleared before, 2,682 s, raised for
 * those two by the ruling. Over ws it was 976 s before the wait and the cancel's grace were counted, and is about
 * 1,198 s with them. The three-agent family over rtc is 2,129 s at worst (`alm-relayed-gap-renewal.test.ts`). The rtc
 * leg that runs the two-agent family runs `addressed` and `same-context` after it, which took 1.1 and 1.4 minutes in
 * that run, so this limit plus those and their own waits, about 2,830 s, fits the full scope's 55-minute (3,300 s)
 * global timeout, which sits under the job's 60 minutes, and this limit ends a hung family before the global timeout
 * can.
 */
export const ALM_LANE_FAMILY_TIMEOUT_MS = 2_682_000;
