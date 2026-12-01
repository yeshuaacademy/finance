# Historical categorization holdout

This is a read-only evaluation of complete Klant, Type and Categorie
suggestions, not an automatic booking rule or a probability estimate.

- Chronological replay excludes all same-day peers. The current database
  booking is usable as evidence only once that exact version was known
  (no earlier than both confirmation and its latest update).
- `GET /api/categorization/suggestions/evaluation?holdoutStart=2025-01-01`
  freezes the training set before the UTC bank-date cutoff and evaluates
  only subsequent transactions. No later result becomes training input.
- Historical workbooks do not preserve version-availability times. Their
  offline replay uses earlier bank dates as a proxy and counts those rows.
  It is not proof of what was known at an earlier date.
- Confidence classes and the separation between the top two scores are
  heuristic evidence bands. Measured full-triple success, dimension
  success, and sample counts should be read together.

## Offline 2024 to 2025 baseline

268 approved 2024 bookings were available for the frozen history test, and
413 approved 2025 bookings were held out. The full triple was correct first
for 180/413 (43.58%) and within the first three for 213/413 (51.57%).
192/413 test rows had an exact triple absent from the entire frozen history.
Project alone was correct 76.03% of the time, type 49.39%, category 49.64%.

The fuzzy confidence class was correct 146/184 (79.35%); the default class
was correct 33/228 (14.47%), including 0/99 for direction-only retrieval.
Even the largest rank gap (at least 1,500 score basis points) was correct
only 23/70 (32.86%) in this holdout. Similarity and confidence class do not
override the existing approved-rule and exact-replay safeguards.

The regular rolling date replay, which accumulates earlier transactions
throughout both years, reached 481/679 (70.84%) for the full top-ranked
triple. It answers a different question from the frozen baseline.
