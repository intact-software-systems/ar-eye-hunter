/**
 * A family test's own time limit, covering its conformance recipes, connection readiness and the wait after a failed
 * cell. Its worst cases are computed, not measured: a cell at its worst takes its longest role's run budget, the
 * lane's 30 s result grace and the 30 s grace of the cancel that follows, and then, when it failed, the lifetime of its
 * longest-lived send, which the lane waits out before it starts the next cell. On a GitHub runner against PostgreSQL
 * (run 45009025510) the two-agent family over rtc took 846 s, of which an estimated 150 s was `churn-bounded-tracks`
 * and 90 s `buffered-track-drains`. At their worst those two take 980 s (890 s of budget, 60 s of grace, 30 s of send
 * lifetime) and 622 s (370 + 60 + 192), so the family's worst case was 2,208 s over rtc
 * (`alm-conformance-fairness.test.ts`). Since a browser session gives a gap up after 7 to 10.5 s, `buffered-track-drains`
 * buffers three sends over rtc rather than 64, which lowers its worst case by its loop's 122 s and the matching share
 * of its sends' lifetime, and `ordering-skips-told`, run after that measurement, adds at most 270 s (180 s of budget,
 * 60 s of grace, 30 s of send lifetime), so the family stays inside this limit without raising it. Over ws it was 976 s before the wait and the cancel's grace were counted, and is
 * about 1,198 s with them. The three-agent family over rtc is 2,129 s at worst (`alm-relayed-gap-renewal.test.ts`). The
 * limit clears the largest, 2,208 s, by 192 s. The rtc leg that runs the two-agent family runs `addressed` and
 * `same-context` after it, which took 1.1 and 1.4 minutes in that run, so this limit plus those and their own waits fits
 * the full scope's 55-minute global timeout, which sits under the job's 60 minutes, and this limit ends a hung family
 * before the global timeout can.
 */
export const ALM_LANE_FAMILY_TIMEOUT_MS = 2_400_000;
