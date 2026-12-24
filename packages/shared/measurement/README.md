# Measurement

Import the owning module directly. This folder has no local barrel; it holds the seven measurement primitives that
runtime code, the harness and the reports share, so that no feature carries its own copy (D642, D650).

| Owner                                                                    | What it answers                                                                                                                              |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [computeNearestRank](compute-nearest-rank.ts)                            | The nearest-rank percentile of a list of values.                                                                                             |
| [computeNumberExtrema](compute-number-extrema.ts)                        | The smallest and the largest of a list of values, absent for no values.                                                                      |
| [BoundedHistogram](bounded-histogram.ts)                                 | A fixed-bound histogram of non-negative numbers: its creation, one more sample or a list of them, and the decoding of one read from outside. |
| [computeBoundedHistogramQuantile](compute-bounded-histogram-quantile.ts) | The bucket that holds the nearest-rank sample of a bounded histogram, narrowed by its smallest and largest sample.                           |
| [computeBoundedHistogramMerged](compute-bounded-histogram-merged.ts)     | Two bounded histograms on the same bounds as one: the histogram of both sample lists.                                                        |
| [computeSameRegimeComparison](compute-same-regime-comparison.ts)         | Whether two sides of runs measured under the same regime differ in a figure by more than a declared band, or cannot be compared at all.      |
| [SmoothedEstimate](smoothed-estimate.ts)                                 | A smoothed mean of a run of non-negative samples and their smoothed mean deviation from it, one sample at a time.                            |

## Nearest rank

`computeNearestRank(values, fraction)` returns the value at rank `ceil(fraction * n)` of the ascending values. A
fraction at or below 0 reads the smallest value and a fraction at or above 1 the largest. It has two edge answers:
no values, and a fraction that is not finite, both return `undefined`. Each caller states its own answer for no
samples (a zero, an omitted figure, a refusal); the primitive does not choose one (D650).
`computeNearestRankIndex(count, fraction)` is the place of that rank among `count` ascending values, counted from 0,
with the same two edge answers, a count below 1 or not a number being no values: the one rank rule for a reader that
holds a count and no list of values.

## Bounded histogram

A `BoundedHistogram` holds `upperBounds` (1 to `MAX_BOUNDED_HISTOGRAM_BOUNDS`, 32, finite, at least 0, strictly
ascending), one more `bucketCounts` entry than bounds, `count`, `sum`, and `min` and `max` (`null` while the count is 0).
A sample lands in the first bucket whose bound it does not exceed; a sample above the last bound lands in the final
overflow bucket. `createBoundedHistogram` and `computeBoundedHistogramAfter` return an `Either`: a sample that is not a
finite number of at least 0 is refused as a value, never clamped and never thrown, and the caller counts the refusal.
`computeBoundedHistogramRecorded(histogram, values)` is that count for a list: it records each value in order and
returns the histogram beside `unrecordedSamples`, the number of values it refused. The publication figures, the
harness's `messages.received` sample age and the room-send cell's delay summary record through it.
`decodeBoundedHistogram` reads a histogram from `unknown` and names every field that is wrong, including a bucket total
that differs from `count`, a negative `min` or `max`, a `min` outside the first bucket that counts a sample and a `max`
outside the last: a bucket holds the samples above the bound before it, from 0 for the first, up to its own bound, and
the overflow bucket every sample above the last bound. `decodeBoundedHistogramOnBounds` also refuses a histogram on
other bounds than the ones its owner declares, so two reads stay comparable bucket by bucket.
[assertBoundedHistogram](assert-bounded-histogram.ts) creates the empty histogram of a declared set of bounds and throws
on a set that is not valid, a programmer's error.
The decoder's rules for `sum`, `min` and `max` are
[validateBoundedHistogramExtremes](validate-bounded-histogram-extremes.ts), and the two number tests every rule of the
histogram shares are in [bounded-histogram-number-guards.ts](bounded-histogram-number-guards.ts); both belong to this
primitive and are not primitives of their own.

## Bounded histogram merge

`computeBoundedHistogramMerged(left, right)` returns an `Either`: the histogram that recording every sample of both
would give, or a refusal, as a value, of two histograms that are not on the same bounds (as many bounds, each equal),
since a bucket of one is then no bucket of the other. Bucket counts are added bucket by bucket, `count` and `sum` are
added, `min` is the smaller and `max` the larger of the ones that are not `null`, and the bounds are the left's. A
histogram that holds no sample therefore merges into the other unchanged, which makes the empty histogram of a set of
bounds the start of a fold over any number of histograms, none included. For whole-number samples the result equals
the one histogram exactly; for others `sum` can differ in its last digits, as any sum added in another order does. It
does not validate either histogram again, as `computeBoundedHistogramAfter` does not: each is one this package
created, recorded into or decoded.

## Bounded histogram quantile

A histogram keeps no sample, so it cannot state a percentile as one value.
`computeBoundedHistogramQuantile(histogram, fraction)` returns `{ atLeast, atMost }`: the bucket that holds the sample
at the rank `computeNearestRankIndex` reads, narrowed by the histogram's `min` and `max`. The nearest-rank value of the
samples the histogram recorded is at least `atLeast` and at most `atMost`; where `atLeast` is a bucket's lower bound it
is above it. `atLeast` is the bound under the bucket, which the sample itself exceeds, or `min` where that is higher, so
the first bucket starts at `min`; `atMost` is the bucket's own bound, or `max` where that is lower, so the overflow
bucket ends at `max` and a histogram of one sample reads as that sample. A sample exactly on a bound is read in the
bucket that bound closes, as it was recorded. The fraction has the edge answers of `computeNearestRank`: at or below 0
it reads the bucket of the smallest sample, at or above 1 that of the largest, and a fraction that is not finite returns
`undefined`, as does a histogram with no sample; neither is an error. A histogram whose buckets count fewer samples than
its `count`, which neither creation nor decoding produces, throws: a programmer's error.

## Same-regime comparison

`computeSameRegimeComparison({ baseline, candidate, band, minimumRunsPerSide })` compares two sides, each a list of
runs, a run being the instant it was taken (`takenAtEpochMs`), a `regime` record and a set of named `figures`, under a
`band` of a relative and an absolute allowance. A side's figure is the median of its runs' values by
`computeNearestRank`, the lower middle run of an even number, never an interpolated value; every run's value is reported
beside it (`baselineRuns`, `candidateRuns`, in the order each side lists them). The runs are taken baseline first, then
alternating between the sides, so a baseline side may hold one run more; only `takenAtEpochMs` decides the order, not a
run's place in its side's list. It refuses with one of six kinds, checked in this order: `too-few-runs` (the keys name
each side with no run or fewer than `minimumRunsPerSide`), `unordered-runs` (a run taken at no finite instant, or at
the same instant as another run of either side; the keys name each side that holds one), `sides-not-alternating` (the
runs in the order taken do not alternate baseline first; the keys name the side of every run in that order),
`different-regime` (the keys name every regime field that any run differs in or lacks), `different-figures` (a figure
not every run reports) and `non-finite-figures`. Otherwise every figure reads `noise`,
`regression` or `improvement`; every figure is lower-is-better. A difference is noise when it is at most the larger of
the absolute allowance and the relative allowance of the baseline value, so a difference exactly at the band's edge is
noise. The caller declares the band and the number of runs before it runs; a result outside the band is investigated,
not answered by widening it (D652, D664).

## Smoothed estimate

A `SmoothedEstimate` holds `mean`, `variation` and `sampleCount`, and keeps no sample. No sample yet is no estimate:
`computeSmoothedEstimateAfter(estimate, sample, gains)` takes `undefined` for it, as `computeNearestRank` and
`computeNumberExtrema` answer `undefined` for no values, so an estimate that exists always states a mean that a sample
gave it. The update is the one RFC 6298 gives for a round-trip time. The first sample `R` gives the mean `R` and the
variation `R / 2`. A later one moves the variation first, by its distance from the mean before it,
`variation = (1 - gains.variation) * variation + gains.variation * |mean - R|`, and then the mean,
`mean = (1 - gains.mean) * mean + gains.mean * R`. The caller declares the gains, each above 0 and at most 1, which
the primitive does not check; `RFC_6298_SMOOTHED_ESTIMATE_GAINS` is 1/8 for the mean and 1/4 for the variation. The
result is an `Either`: a sample that is not a finite number of at least 0 is refused as a value, never clamped and
never thrown, and the caller counts the refusal. It reads no clock, so the age of an estimate is its caller's to keep.
A share is the mean of samples that are each 0 or 1.

## Not here

The nearest-rank copies in the four `.mjs` scripts and the interpolating medians (two middle values averaged) in five
TypeScript files are not folded; both are listed in `plans/backlog.md`.
