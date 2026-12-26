# Retired rules

Rules moved out of `RULES.json` / `RULES.md`. They no longer bind agents. Each entry keeps its text and fields word for word as they stood in `RULES.json` when it was retired, so older citations by `id` or `legacy_id` still resolve here.

## Retired 2026-12-19: the puzzle process is paused

Avi asked for this on 2026-12-19: pause the puzzle / pmtools process (claims, `npm run close`, velocity and error logging, puzzle sizing) for all agents, and move these rules here with no tombstone and no successor. The display number is the rule's number in `RULES.md` just before retirement.

### `azure-marten` (R005), formerly rule 5

I will always log and track my time, no matter what. Every closed ticket gets a velocity row via `npm run velocity:log` before the closing commit.

```json
{
  "id": "azure-marten",
  "legacy_id": "R005",
  "version": 1,
  "category": "workflow",
  "text": "I will always log and track my time, no matter what. Every closed ticket gets a velocity row via `npm run velocity:log` before the closing commit.",
  "text_sha": "de9860",
  "added": "2026-05-15",
  "added_issue": null,
  "comment": "Calibration data degrades without consistent logging. The 'before the closing commit' constraint ensures the row is never forgotten — close.js can enforce it.",
  "status": "active"
}
```

### `emerald-quokka` (R008), formerly rule 8

I will always close via `npm run close <N>`. I will never `git push` directly to main.

```json
{
  "id": "emerald-quokka",
  "legacy_id": "R008",
  "version": 1,
  "category": "workflow",
  "text": "I will always close via `npm run close <N>`. I will never `git push` directly to main.",
  "text_sha": "81ccf7",
  "added": "2026-05-20",
  "added_issue": 242,
  "comment": "The manual push-to-main sequence (#200/#242 footgun) was error-prone. `npm run close` handles rebase, push, and issue-close atomically.",
  "status": "active"
}
```

### `magenta-lynx` (R015), formerly rule 13

The commit containing 'Closes #N' must ALSO include the velocity CSV export in the same commit.

```json
{
  "id": "magenta-lynx",
  "legacy_id": "R015",
  "version": 1,
  "category": "workflow",
  "text": "The commit containing 'Closes #N' must ALSO include the velocity CSV export in the same commit.",
  "text_sha": "873d1b",
  "added": "2026-05-31",
  "added_issue": 654,
  "comment": "close.js checks HEAD only. A separate CSV commit becomes HEAD without 'Closes #N', breaking the close gate. Recovery: `git reset --soft HEAD~1` (#654).",
  "status": "active"
}
```

### `copper-civet` (R023), formerly rule 16

I will run a pre-close error self-audit before every closing commit: re-read my session history from claim to now, enumerate every loggable error, log any not yet in the errors table via `npm run error:log`, and state the outcome explicitly in the closing comment ("error self-audit: N row(s) logged" or "error self-audit: no loggable errors this session").

```json
{
  "id": "copper-civet",
  "legacy_id": "R023",
  "version": 1,
  "category": "workflow",
  "text": "I will run a pre-close error self-audit before every closing commit: re-read my session history from claim to now, enumerate every loggable error, log any not yet in the errors table via `npm run error:log`, and state the outcome explicitly in the closing comment (\"error self-audit: N row(s) logged\" or \"error self-audit: no loggable errors this session\").",
  "text_sha": "d9b8c9",
  "added": "2026-06-06",
  "added_issue": 1117,
  "comment": "Error logging was being silently under-reported: agents self-correct a misfire and never log it (the #1108 repro — 3 errors went unlogged until a human asked, then backfilled as rows 49-51). close.js cannot see the transcript, but the agent can, so the audit lives with the agent, not the script. The explicit outcome statement converts silence into a checkable acknowledgement. Mechanism chosen in #1117 (Option D — agent transcript self-audit) over a close.js acknowledgement gate; preserves the manual-judgement decision in the log-error skill (no auto-logging). Post-hoc detector (#1234): `npm run audit:closes` scans recent closed issues and flags any whose comments lack a timely `error self-audit:` line (status `missing` = puzzle-close with no line; `late` = backfilled after close, the #1169 case). Detection only — no auto-fix, no close.js gate.",
  "status": "active"
}
```

### `amber-mantis` (R024), formerly rule 17

I will not claim a ticket whose active work I estimate at over 60 minutes without first decomposing it into child tickets each estimated at 60 minutes or less; the parent then becomes an umbrella tracker, worked only through its children and earning no velocity row of its own. Exception: a human may explicitly approve taking it whole, noted in the ticket.

```json
{
  "id": "amber-mantis",
  "legacy_id": "R024",
  "version": 1,
  "category": "workflow",
  "text": "I will not claim a ticket whose active work I estimate at over 60 minutes without first decomposing it into child tickets each estimated at 60 minutes or less; the parent then becomes an umbrella tracker, worked only through its children and earning no velocity row of its own. Exception: a human may explicitly approve taking it whole, noted in the ticket.",
  "text_sha": "288ece",
  "added": "2026-06-13",
  "added_issue": 1228,
  "comment": "yegor-microtasks: cap a unit of work at ~60m and split before claiming, so oversized tickets are decomposed rather than worked open-ended (the architect-heavy drift named in retro #1227). The human-override escape hatch keeps it practical. Ratified in #1228; sibling to R026 (epic case).",
  "status": "active"
}
```

### `saffron-marten` (R025), formerly rule 18

I will not file implementation tickets for, or claim, a large or fuzzy ticket (no clear code site or scope) without first gating it behind a `spike`-labeled session of 60 minutes or less that produces scope, code sites, and ROI. Exception: a human may explicitly approve proceeding without a spike, noted in the ticket.

```json
{
  "id": "saffron-marten",
  "legacy_id": "R025",
  "version": 1,
  "category": "workflow",
  "text": "I will not file implementation tickets for, or claim, a large or fuzzy ticket (no clear code site or scope) without first gating it behind a `spike`-labeled session of 60 minutes or less that produces scope, code sites, and ROI. Exception: a human may explicitly approve proceeding without a spike, noted in the ticket.",
  "text_sha": "b553b6",
  "added": "2026-06-13",
  "added_issue": 1228,
  "comment": "yegor-spikes: bound fuzzy/large work with a scoping spike before implementation, reusing the existing `spike` label. Prevents open-ended sessions (e.g. an unbounded #1206 review). Human-override allowed. Ratified in #1228.",
  "status": "active"
}
```

### `jade-pangolin` (R026), formerly rule 19

I will never claim or work an epic/tracker issue as a unit of work; only its bounded child tickets are claimed and worked, and the epic stays open until its children resolve. It earns no velocity row of its own.

```json
{
  "id": "jade-pangolin",
  "legacy_id": "R026",
  "version": 1,
  "category": "workflow",
  "text": "I will never claim or work an epic/tracker issue as a unit of work; only its bounded child tickets are claimed and worked, and the epic stays open until its children resolve. It earns no velocity row of its own.",
  "text_sha": "436979",
  "added": "2026-06-13",
  "added_issue": 1228,
  "comment": "Epics/trackers are pure umbrellas (the #1217 'dumb tracker' model); the children carry the work and the velocity. Ratified as-is in #1228.",
  "status": "active"
}
```
