# Cloudflare relays the traffic, and Metered is given out only when Cloudflare gives no credentials

### RTC4

- Date: 2027-01-01
- Status: In force
- Question: "Approve two new Cloudflare settings, and choose how to use free Metered?"
- Options:
  - "Cloudflare first, Metered in reserve": "Adds CLOUDFLARE_TURN_KEY_ID, CLOUDFLARE_TURN_API_TOKEN and the ICE mode
    "cloudflare". Metered is given out only if Cloudflare's login request fails." It was recommended.
  - "Cloudflare only": "Adds the same settings and removes Metered's settings and code once Cloudflare has proved itself."
  - "Give players both": "Adds the same settings. Each browser picks a relay itself, so Metered's 500 MB can run out in
    normal play."
- Decision: "Cloudflare first, Metered in reserve".
- Reason, as the question gives it: "It costs nothing, saves Metered's 500 MB for real trouble, and needs little code."
- The rule: in the ICE mode `cloudflare` the API asks Cloudflare for credentials at every refresh of its cache. A refused,
  failed, hanging or unusable answer, or a token that cannot be sent, is reported in the log by provider and kind, and the Metered account is asked instead
  when one is set. What it gives is kept for the same window, and the next refresh asks Cloudflare again. When neither
  answers, the route answers 502.
- Measured on 2027-01-01 in headless Chromium, both ends in one browser, relay forced, with two local coturn servers as
  stand-ins. Neither Cloudflare nor Metered was measured.

  | Both servers in the list                 | Seen                                                | Runs |
  | ---------------------------------------- | --------------------------------------------------- | ---- |
  | Equally fast                             | the first in the list carried the traffic           | 16   |
  | The first slower (60 ms against 5 ms)    | the second carried the traffic                      | 7    |
  | The first silent from the start          | connected through the second; alone, no link        | 1    |
  | The one in use goes silent during a link | no message arrived in 30 s, though both were listed | 1    |

- Limits:
  - The reserve does not help when Cloudflare gives credentials and its relay is down.
  - Cloudflare's credentials last 24 hours, and a relayed connection that is still open then loses its relay.
  - The committed profiles keep their modes. The live API uses Metered until both Cloudflare GitHub secrets exist and
    `Deploy Hetzner Controller` has run with them; the automatic rollout after a push does not copy them.
  - An API release from before this decision refuses the mode `cloudflare` and does not start. So the code is rolled out
    before the values are added, and the values are removed before going back to such a release
    (`scripts/hosted-rallar/controller/README.md`, "Switching to Cloudflare TURN").
  - What Metered does after its free amount is not known.
- Code and tests: `apps/api-v1/src/ice/read-turn-ice-servers.ts`, `apps/api-v1/src/routes/ice-route.ts`,
  `scripts/hosted-rallar/controller/13-configure-turn.sh`; `apps/api-v1/test/ice-route.test.ts`,
  `packages/tests/hetzner/configure-turn-script.test.ts`
- Database writes outside AppInbox: none.
- Source: the maintainer's answer on a decision card, 2027-01-01, 11:36 UTC.
