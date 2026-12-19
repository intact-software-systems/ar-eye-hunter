# Weight and balance

[The motion study](movement.md) showed the pilot and drawing moving as a
single rigid unit. To compare different feelings of weight without changing
braking distance, open **Bring to life → Drive → Physics → Ride feel**.
Walk and Crawl have the same choice.

Steady keeps the previous behaviour. Light tilts farther on launch and
settles sooner. Heavy follows the same route with a smaller, slower lean.
Weight in kilograms still changes acceleration separately. The renderer
compares the accepted movement with a trailing velocity, so a stopped
or reversing drawing tips the other way. Reduced motion, returning to
the workshop and taking flight clear that history.

The first [presentation test](../../../../packages/tests/fjordfall/scene/travel/ride-feel.test.ts)
observed zero launch tilt. The repeat measured the direction of lean
through acceleration, repeated ticks and an abrupt stop on identical
positions. The fitted undercarriage stayed level. The [phone journey](../../../../tests/playwright/fjordfall/ride-feel.spec.ts)
kept Heavy, reopened the workshop, chose Light and drove a copy without
altering its physical settings.

Review flagged painted wheels tilting with the body. Recheck them against the ground in the contact pass.
