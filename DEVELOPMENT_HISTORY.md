# CantoHub development-history reconstruction

This repository originally received its source files in one GitHub upload on 9 May 2026. The project continued to be developed locally, but Git commits were not created for each later working state.

On 22 June 2026, the later history was reconstructed from preserved source directories. No source code, feature state, or historical date was invented. Each reconstructed commit copies the corresponding preserved website snapshot and uses the latest recorded modification time of a website file in that snapshot.

The commit subjects begin with `Reconstructed from dated backup:` so the reconstructed history cannot be confused with commits made contemporaneously during development.

## Evidence used

- Existing GitHub commits from 9 May 2026 establish the original repository baseline.
- Preserved local source directories provide the exact file contents for each later state.
- Filesystem modification times provide the snapshot dates used for the reconstructed commits.
- The project conversation and dated screenshots corroborate the sequence of requested features and problems, but were not used to invent intermediate source states.

## Reconstructed states

| Snapshot date (AEST) | Preserved source | Represented work |
| --- | --- | --- |
| 13 May 2026, 12:06:50 | `backups/0.2 backup` | Donation-page interactions, animation work, navigation changes, and responsive interface development. |
| 15 June 2026, 12:20:16 | `backups/0.2 backup 2` | Expanded discovery experience with Blocks, Stream, and Watchlist views. |
| 19 June 2026, 09:34:01 | `0.2` working directory | Map rendering optimisation, adaptive layouts, favicon support, WebP hero asset, and wider interface polish. |
| 19 June 2026, 11:39:06 | `0.3` working directory | Expanded release candidate covering discovery, list, map, donation, navigation, and responsive behaviour. |
| 19 June 2026, 14:06:57 | `submission/cantohub` | Final graph refinements and cleanup of the submitted release file set. |

## Interpretation

These commits document genuine preserved milestones rather than every individual chat request. Requests without a corresponding source snapshot remain documented in the project conversation and folio, but were not converted into separate commits.
