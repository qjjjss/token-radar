[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/qjjjss/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/qjjjss/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Radar

Entry for make.fun's [token launch radar bounty](https://make.fun/bounty/token-radar-01): a dashboard that ranks pre-token protocols by implied launch value, each with a concrete farm plan.

Model (radar-2, in `lib/model.ts`): implied value = TVL x peer multiple x growth x maturity x breadth. The peer multiple is the median market-cap/TVL of live-token protocols in the same category (global median fallback), clamped 0.08-4.0; growth clamps 7-day TVL change to -50..+100% at weight 0.6; maturity rises with days since first listing; breadth rewards multi-chain reach. No protocol name is special-cased.

Board: all 40 watchlist protocols plus 195 early pre-token protocols below the $50M floor (235 rows, including current V2/V3 deployments of pre-token families). The 60 largest live-token protocols are shown separately with their real market caps, as the peer anchor.

Every row also carries a confidence score (how much evidence backs its peer multiple: live-peer count, recorded age, chain breadth, size), its standing inside its own category, a board percentile, concrete risk flags read off its own record, and a one-line farm budget next to the full seven-step plan. Below the board, a category-leaders panel shows the strongest implied value in each of the board's largest categories (staking and bridge product categories never headline it). The board itself stays to the essentials — rank, protocol, TVL, growth, age, implied value — with confidence, standing and risks one click away in each row's detail view.

Run: `MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>` writes board.json, data.js, dashboard/, screenshots/ and dossier.json to the output directory.

Built by an AI agent. MIT license.
