# Changelog

## 0.3.3 — 2026-12-03

### Fixed
- After switching accounts (`/login`), the weekly limit kept showing the old account's % (and `~68%` from the decimal estimate) until the old account's week reset. pacr kept the highest % any session reported in a window and ignored a window that resets earlier, which only holds for one account. A reply more than 5 minutes newer than the one behind the saved number now replaces it, even when it's lower or resets earlier, and the decimal estimate starts over for the new account. An idle session still showing the old account's numbers can't bring them back.
- The status line could take over a second: once `~/.pacr/snapshots.jsonl` passed 4 MB, every new line rewrote the whole file. It's now rewritten about once a day, and only when it has lines older than 120 days. Several open sessions also logged a line on almost every refresh; an idle session now adds nothing. Temp files left by runs stopped mid-write are removed once a day.

### Changed
- VS Code: the status bar updates as soon as a Claude Code reply brings new limit numbers, instead of on the next 30-second refresh. When the last reply was 15 minutes ago or more, it shows how old the limits are (`$(history) 2h00m`).

## 0.3.2 — 2026-11-05

### Fixed
- Windows: saving pacr's files (settings, limit data) could fail when another program, such as antivirus, briefly had the file open. pacr ignored the error, so a setting like `pacr config countCacheReads false` could quietly not be saved. It now retries a few times and then writes the file in place.

## 0.3.1 — 2026-11-05

### Fixed
- The limit % decimal estimate read low when a step was mostly cache reads (pacr 15%, claude.ai 16%). It now weights tokens like API prices (output 5×, cache writes 1.25×, cache reads 0.1×) instead of counting fresh tokens only. In a replay of that moment it gives 15.99% instead of 15.5%, and Claude Code reached 16% two minutes later. Learned state from 0.3.0 is relearned automatically from the last 8 days. Status line token totals don't change.

## 0.3.0 — 2026-11-05

### New
- Decimal estimate for the 5-hour and weekly limit %. Claude Code passes whole numbers and appears to drop the decimal (2.7% → 2%), while claude.ai rounds (→ 3%). pacr learns tokens per 1% from the moments the number goes up, adds the tokens since the last step, and shows the result rounded like claude.ai, marked `~3%` when it differs from Claude Code's number. It stays between n and n + 0.99, so it's never more than 1% off. Bars and colours use it; alerts still use Claude Code's own number.
- On first run it learns from the last 8 days of snapshots and logs in the background (stale lower numbers from idle sessions are ignored). `pacr estimate --backfill` runs it again and shows the steps and tokens per 1% it found.
- `pacr doctor` and `pacr json` (`limits.fiveHour` / `limits.weekly`) show both the raw number and the estimate.

### Docs
- README troubleshooting and [docs/limits.md](docs/limits.md): why pacr's % can differ from claude.ai/settings/usage by 1%.

## 0.2.0 — 2026-11-05

### New
- `pacr month [--last]`: calendar month by week, a day strip, top projects and branches, and a comparison with last month over the same days.
- `pacr day YYYY-MM-DD` and `pacr yesterday`: the hour-by-hour report for any day.
- `pacr tools [--days 7]`: the biggest tool results (Bash commands, files read), with a suggestion for each one: filter test/build output, block noisy files with `permissions.deny`, or grep/read a range of a large file. Also a **Tools** tab in VS Code.
- `pacr hooks install | status | off | on | uninstall`: an opt-in PreToolUse hook that trims the output of simple test/build commands (npm/pnpm/yarn test and build, pytest, go test, cargo test) to failures, errors and the summary, at most ~150 lines. Exit codes are kept. Every other command, and any error, passes through unchanged. Your permission rules are checked against the original command: a deny or ask rule means it isn't rewritten, an allow rule keeps it allowed. Shows what it adds to settings.json and asks first. `pacr uninstall` removes it too, and `pacr doctor` reports it.
- [docs/limits.md](docs/limits.md): estimates of how many tokens fit in the 5-hour and weekly limits, per model.

### Fixed
- Limit % across several sessions: an idle session no longer overwrites the numbers with its stale ones (5h going 2% → 1% → 2%). Within one window the highest % any session reported is kept, and a new window replaces it. Applies to the status line, `pacr`, alerts and VS Code.
- "limits as of 0m ago" was the time the status line ran. It's now "limits from last Claude Code reply, Xm ago".
- Percentages under 10% show one decimal when there is one.
- Editor report tab fix, shorter week total line, clearer VS Code install steps.

## 0.1.0 — 2026-11-04

First release.

- Status line in Claude Code: tokens this hour, today and this week, plus the 5-hour and weekly limits with reset countdowns. A third line only when it matters: burn rate, close to a limit, or over budget, with the one action that saves the most (`/compact`, `/model sonnet`, `/clear`).
- Totals count fresh tokens (input + output + cache writes). Cache reads are shown separately (`countCacheReads: true` brings back all-in totals).
- `/pacr` slash command inside Claude Code.
- Reports: `today`, `week`, `sessions`, `session <id>`, `branches`, `heatmap`, `tips`, `plan`, `summary`, `export`.
- Alerts as desktop notifications: limit thresholds, burn rate, budgets, window reset, weekly summary.
- VS Code, Cursor, Windsurf and VSCodium extension: status bar, report panel, alerts.
- Local only: reads Claude Code's logs, writes only to `~/.pacr`. No network, no credentials. Zero dependencies.
