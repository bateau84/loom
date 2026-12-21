---
type: Playbook
title: "Manual stopped-writers backup and restore"
description: "Describes manual stopped-writer backup and restore of Loom state."
tags: [loom, backup, recovery]
timestamp: 2026-12-21T00:00:00Z
---

# Manual stopped-writers backup and restore

This is an offline, operator-initiated procedure for the Action Store, not the
legacy configuration exporter.

**Scope:** The original `copy-ledger.py` / `verify-ledger.py` blocks below
remain the ledger-only recovery procedure. For complete Action **and** learning
history use the manifest-bound [two-database companion](#complete-action-and-learning-backup-set)
added below. Do not mistake a ledger-only copy for a complete learning-state
backup. Neither procedure writes over the original state, installs a restore
into a running host, migrates schemas or repairs damaged data.

This is the manual procedure referenced by the [alpha operating policy](operating-policy.md)
and the repository `README.md`. Keep it separate from the configuration exporter and
the narrow empty-sender-table startup compatibility upgrade described in
[migration guide](migration.md) (section **State and rollback**). A successful restore
comparison is not authorization to start a sender or evidence of general legacy
schema compatibility.

## Prerequisites and boundaries

The dormant semantic-reader release does not write enriched records. The
raw-row verifier is legacy-only; the paired backup tool accepts protected v3
copies for opaque preservation, not semantic disclosure. Legacy-version sets
with required extensions or duplicate enclosing data are refused. Never
downgrade v3. A v3 version check does not fence already-open connections or
arbitrary SQL readers. Use an independently verified legacy recovery set for
old-runtime rollback. No enriched-store deployment is authorized.

- Stop **every writer and SQLite connection** to this project Store, including
  other OpenCode hosts, plugins and inspection tools. Prevent automatic restart
  until copying finishes. A quiet UI or `ledger.capture: off` is not enough.
  Use your host's normal shutdown procedure; these commands do not stop anything.
  If you cannot establish this prerequisite, do not copy.
- Identify the exact source from your deployment, not a filename search or the
  first hash directory found. Current `src/plugin.ts` uses
  `${XDG_STATE_HOME}/loom/actions-v1/<projectScope>/ledger.sqlite` when the state
  home is absolute, otherwise `~/.local/state/loom/actions-v1/...`.
  `projectScope` hashes the native project ID and canonical project path.
- Use Python 3.11+ with stdlib SQLite/JSON support, trusted local directories, and
  enough free space for a backup, restore and inspection copies. Keep all output
  private: ledger text and Session IDs may be sensitive. No new dependency is
  needed. Do not use this procedure against untrusted files or concurrent actors.
- Record the installed Loom commit/package version, Bun version, native host
  version, project identity/canonical path and source path alongside the backup.
  This procedure accepts historical `PRAGMA user_version=1` and current
  `user_version=2` Stores, with or without the historical sender table
  `primary_deliveries` (see **Sender tables are optional**). Version 2 adds immutable review requests, source-store
  identity, qualified relationships and consumed issue claims in the same Store.
  The version number
  alone is not complete version provenance: use the same Loom revision for
  application verification. Do not point a newer build at the originals.
- This backs up Loom state only: not native OpenCode Sessions, configuration,
  credentials, repository files or external `artifact_refs` contents.

## 1. Copy the stopped file set

Save the following block as `copy-ledger.py` in your private operator scratch
directory. It never opens the source with SQLite. It copies the main database and
every applicable `-wal`, `-shm` and `-journal` sidecar under unchanged basenames.
Do not delete, checkpoint, rename or mix sidecars from different snapshots.
WAL can contain committed records absent from the main file.

<!-- backup-copy: executed verbatim by the native regression -->
```python
import hashlib
import os
from pathlib import Path
import shutil
import stat
import sys

def require(condition, message):
    if not condition:
        raise SystemExit(message)

def checksum(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()

require(os.environ.get("LOOM_WRITERS_STOPPED") == "yes",
        "Confirm all writers/connections stopped: LOOM_WRITERS_STOPPED=yes")
require(len(sys.argv) == 3, "usage: copy-ledger.py SOURCE_DB NEW_DIRECTORY")
source, destination = map(Path, sys.argv[1:])
require(source.is_absolute() and destination.is_absolute(), "Use absolute paths")
require(source.name == "ledger.sqlite", "Expected explicit ledger.sqlite source")
require(source.parent.resolve() == source.parent, "Source parent must be canonical")
require(destination.parent.resolve() == destination.parent, "Destination parent must be canonical")
require(not destination.is_relative_to(source.parent), "Destination must be outside source directory")
paths = [source] + sorted(source.parent.glob(source.name + "-*"))
allowed = {source.name + suffix for suffix in ("", "-wal", "-shm", "-journal")}
for path in paths:
    require(path.name in allowed, "Unknown sidecar: " + path.name)
    require(stat.S_ISREG(path.lstat().st_mode), "Not a regular file: " + str(path))
before = {path.name: checksum(path) for path in paths}
# Atomic reservation refuses files, directories and dangling symlinks alike.
destination.mkdir(mode=0o700)
for path in paths:
    with path.open("rb") as reader, (destination / path.name).open("xb") as writer:
        shutil.copyfileobj(reader, writer)
    (destination / path.name).chmod(0o600)
require(before == {path.name: checksum(path) for path in paths}, "Source changed; reject copy")
require(before == {path.name: checksum(destination / path.name) for path in paths}, "Copy mismatch")
require(set(paths) == {source, *source.parent.glob(source.name + "-*")}, "File set changed; reject copy")
print("Copied stopped file set:", before)
```

In a shell, substitute **absolute, canonical paths** with existing trusted parent
directories. The four data directories below must be distinct; none may exist
yet except the source directory. Use a new name on failure; partial output is not
a verified backup and is deliberately left for diagnosis, never overwritten.

```sh
export LOOM_WRITERS_STOPPED=yes  # operator assertion, NOT automatic detection
SOURCE=/absolute/source/projectScope/ledger.sqlite
BACKUP=/absolute/private/backup-2026-10-16
RESTORED=/absolute/private/restored-2026-10-16
REFERENCE=/absolute/private/reference-2026-10-16
CHECK=/absolute/private/check-2026-10-16
python3 copy-ledger.py "$SOURCE" "$BACKUP"
```

Only continue after exit status 0. Preserve `SOURCE` and `BACKUP` untouched. The
checksum list proves file identity, **not** database health or meaningful state.
The stopped-writers prerequisite, not a checksum race detector, establishes a
consistent snapshot. Filesystem/device failure and power-loss durability are not
certified by this procedure.

## 2. Restore and verify on separate copies

While connections remain stopped, use the same block to restore the backup and
make two expendable inspection copies. SQLite may recover/checkpoint or rebuild
shared memory on these copies; never perform verification on the originals or
the preserved backup. `RESTORED` is also left unopened during this comparison.

```sh
python3 copy-ledger.py "$BACKUP/ledger.sqlite" "$RESTORED"
python3 copy-ledger.py "$BACKUP/ledger.sqlite" "$REFERENCE"
python3 copy-ledger.py "$RESTORED/ledger.sqlite" "$CHECK"
```

Save this second block as `verify-ledger.py`. It opens only existing inspection
files, checks integrity and foreign keys, and compares the schema and **every SQL
row**, including record qualifications, fingerprints, sequence order, selections,
historical Action definitions and delivery bookkeeping. It emits a full audit
for human inspection, not an empty-database boot check.

**Private tables.** The tables `session_fingerprint_key` and
`session_lifetime_mark` hold private Session-attribution material.
`timeline_subagent_request` holds a requested subagent name beside its exact
start; current Store initialization creates it, and it is not a recipient or
delivery receipt. Older supported backups may omit it; reopening such a Store
installs an empty table without historical backfill. The verifier handles all
three by table name so that
privacy never depends on a table happening to be empty. When a private table is
present, the verifier still checks its schema and integrity and compares every
row between the two copies by SQLite storage type and exact bytes, so text that
is not valid UTF-8 is compared exactly, not decoded. It prints only
`TABLE <name> <count> private`, never a row, key, fingerprint or Session value.
A mismatch names the table without content, and no error or traceback quotes a
stored value. The match is by table name, not by column type, so printable
values are suppressed too. Stores without these tables verify and print exactly
as before.

**A verifier saved before this change must not be used on a Store that has
either table, whatever it prints.** The earlier block prints every row of every
table and shows nothing private only by accident, when those tables are empty.
Preserve the stopped copies and use the current block. Check counts, not
contents, for private tables; keep the backup and every audit file private.

**Sender tables are optional.** The mandatory tables are the same as the
[paired tool](#complete-action-and-learning-backup-set) requires: `actions`,
`plans`, `ledger`, `focus` and `action_versions`, plus the five review tables at
version 2. The historical sender table `primary_deliveries` is not mandatory. A
Store written before the sender was retired keeps it; a Store created by the
current build has none, and a version 1 Store from before the sender existed has
none. Either kind verifies. Nothing else is relaxed: the schema of every object,
including `primary_deliveries` when present, and every row of every table are
still compared between the two copies, so a copy that lost or gained that table,
or any of its rows, fails with `Schema differs` or `SQL content differs in
primary_deliveries`. A Store with semantic material, or a version other than 1
or 2, is still refused. Never add an empty `primary_deliveries` to a Store.

<!-- backup-verify: executed verbatim by the native regression -->
```python
from contextlib import ExitStack, closing
from itertools import zip_longest
import json
from pathlib import Path
import sqlite3
import sys

def require(condition, message):
    if not condition:
        raise SystemExit(message)

# Private tables are verified like every other table, but only their names and
# row counts are ever printed, and their values are never decoded to text.
# Matching is by table name (SQLite names are case-insensitive), never by column
# type or by a serialization failure.
PRIVATE_TABLES = frozenset({"session_fingerprint_key", "session_lifetime_mark", "timeline_subagent_request"})

require(len(sys.argv) == 3, "usage: verify-ledger.py REFERENCE_DB CHECK_DB")
paths = [Path(arg).resolve(strict=True) for arg in sys.argv[1:]]
require(paths[0] != paths[1], "Inspection copies must be separate")
with ExitStack() as stack:
    databases = [stack.enter_context(closing(sqlite3.connect(path.as_uri() + "?mode=rw", uri=True)))
                 for path in paths]
    versions = []
    for db in databases:
        db.execute("PRAGMA query_only=ON")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        require(version in (1, 2), "Unsupported Store version")
        versions.append(version)
        require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "Integrity check failed")
        require(not db.execute("PRAGMA foreign_key_check").fetchall(), "Foreign key check failed")
    require(versions[0] == versions[1], "Store versions differ")
    schema = "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name"
    require(databases[0].execute(schema).fetchall() == databases[1].execute(schema).fetchall(), "Schema differs")
    tables = [row[0] for row in databases[0].execute("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")]
    require("ledger" in tables, "Missing Store ledger")
    # This raw-row report is not a qualified semantic reader. Check both
    # copies before emitting any row, including unrelated legacy rows.
    for db in databases:
        require(not db.execute("""SELECT 1 FROM ledger WHERE CASE WHEN json_valid(data) THEN
            (SELECT count(*) FROM json_each(data) AS enclosing WHERE enclosing.key='data')>1
            OR EXISTS (SELECT 1 FROM json_each(data) AS enclosing
                JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member
                WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*')
            ELSE 0 END LIMIT 1""").fetchone(),
            "Semantic material unavailable for this backup verifier; preserve stopped originals")
    # The same mandatory subset as tools/learning-state-backup.py. The historical
    # sender tables (primary_deliveries) are optional: a Store without them is
    # supported, but when either copy has one, the schema check above and the row
    # comparison below still cover it exactly, so losing it from one copy fails.
    require({"actions", "plans", "ledger", "focus", "action_versions"}.issubset(tables), "Missing Store tables")
    if versions[0] == 2:
        require({"review_store_identity", "review_requests", "review_relationships", "review_issue_intents", "review_issue_outcomes"}.issubset(tables), "Missing review state tables")
    for table in tables:
        # Quote identifiers discovered from sqlite_schema, never interpolate raw input.
        quoted = '"' + table.replace('"', '""') + '"'
        columns = [column[0] for column in databases[0].execute("SELECT * FROM " + quoted + " LIMIT 0").description]
        private = table.casefold() in PRIVATE_TABLES
        if private:
            # Compare storage type and raw bytes as ASCII hex. A value is never
            # decoded to text, so malformed UTF-8 can neither fail the read with
            # the value in Python's error nor compare equal after a lossy decode.
            names = ['"' + column.replace('"', '""') + '"' for column in columns]
            projection = ", ".join("typeof(" + name + "), hex(" + name + ")" for name in names)
        else:
            projection = "*"
        cursors = [db.execute("SELECT " + projection + " FROM " + quoted + " ORDER BY rowid") for db in databases]
        count = 0
        for original, restored in zip_longest(*cursors):
            # The message names the table only, never a row, key or value.
            require(original == restored, "SQL content differs in " + table)
            count += 1
            if not private:
                print("ROW", table, json.dumps(dict(zip(columns, restored)), ensure_ascii=False))
        if private:
            print("TABLE", table, count, "private")
        else:
            print("TABLE", table, count)
    print("PASS: identical SQL state and intact SQLite; inspect meaningful records below the file-copy level")
```

```sh
# Refuse an existing report too; use a new private report path for each run.
(set -C; python3 verify-ledger.py "$REFERENCE/ledger.sqlite" "$CHECK/ledger.sqlite" > /absolute/private/restore-audit.txt)
```

Require exit status 0 **and** check the audit against known work, not just counts:

- Match actual Action IDs, titles/goals and Action revisions. Check each saved Plan
  revision, including removed Tasks, `parent` and `depends_on` relationships.
- Locate known result, claim, assessment and QA IDs: full `statement`, `verdict`,
  `artifact_refs`, `verification`, Action/Task IDs and `fingerprint` must retain
  qualifications. `evidence_ids` must still name the original observations.
- Match a uniquely paired finish's `start_id` and original scope. An interrupted
  `started` record still has no inferred finish. Ambiguous finishes retain their
  diagnostic attribution and lack `start_id`, Action/Task and fingerprint; inspect
  Session-wide rows too, since Action-only queries omit unassigned finishes.
- Where present, check completion `work_ref` revisions/hash and original
  `work_goal`, reopen history, question/answer `question_id` links, assignment
  identities and delivery intents/events/fences. Answers are responses, not
  approval; completion reports are not acceptance. Saved selection is historical
  context, not native Session restoration.

For application-level verification use the **same Loom revision** on `CHECK`,
never the preserved copies. The automated regression below demonstrates this
with the real Store, including historical contracts and qualification-sensitive
context. If records are unreadable, missing or different, stop and diagnose;
do not create a replacement empty Store or call the restore successful.

## 3. Keep the boundary honest

Keep `SOURCE`, `BACKUP`, provenance and successful audit. Treat `REFERENCE` and
`CHECK` as disposable, not as backup originals. Choosing a deployment location
and re-enabling writers is a separate operator decision; this procedure does not
overwrite an existing live location or change project identity/routing. Restored
delivery state can include pending or uncertain sends: **do not start a native
sender during inspection**. A restored local fence cannot establish what a native
host admitted after the snapshot. Do not retry native work based on this copy.

Restoration does **not** replay missing events, infer interrupted invocation
success, restore in-memory capture-gap flags/observer epochs, certify unfinished
work, or guarantee native Session continuity. See [evidence pairing and capture
recovery](../architecture/design/ard-005-evidence-reliability.md).

## Repeatable isolated proof

From a checkout with its frozen-lock dependencies and required Bun runtime:

```sh
bun test tests/manual-backup-restore.test.ts
```

The test executes both Python blocks above against its own real Store fixtures
under the host temporary directory (`TMPDIR` if set), with `ALP02-*` names. It
checks a clean close and stopped-process residual WAL, preserved originals,
meaningful restored records/relationships, and refusal to overwrite existing
destinations. It also adds **synthetic** private tables to disposable copies
(absent, empty, non-empty with binary, printable or malformed non-UTF-8 text
values, upper-case names, and several mismatches) and checks that the audit and every error contain
counts only. The production Store does not create those tables. The test is not
evidence from a production Store, an online-backup claim, native-host continuity
proof or overall alpha acceptance.

`tests/session-lifetime-marks-backup-native.test.ts` repeats the private-table
checks with the actual, still unconnected mark DDL, key and writer, and also runs
the paired tool's backup, manifest and restore with and without those objects.
It also verifies identical copies of genuine version 1 and 2 Stores with and
without the historical sender table, and checks that losing or gaining that table
or its rows, a missing mandatory table, semantic material or version 3 still
fails. It uses disposable stopped Stores and synthetic marks only, so it carries
the same limits.

Observed qualification from base `a5e27a13f93947891ceeba15dd75e58c7ab2ee7c`
(`loom-plugin` `2.0.0-alpha.1`): Bun 1.4.3 / SQLite 3.53.4 and Python 3.12.3 /
SQLite 3.45.1, Store schema 1. The three focused tests passed with 177 assertions.
Both round trips retained 20 ledger rows, two Plan revisions, one historical
Action version and one delivery fence. The clean fixture retained two Actions;
the residual-WAL fixture retained a third, WAL-only Action. Omitting WAL,
removing a result's qualification, or substituting an empty Store failed
verification. The repository's `.bun-version` pin is 1.4.2; this run used 1.4.3.


## Complete Action and learning backup set

Use the repository's `tools/learning-state-backup.py` for **one identified offline
set** containing `ledger.sqlite`, `learning.sqlite`, all present applicable
`-wal` / `-shm` / `-journal` sidecars, and
`loom-state-manifest.json`. It is a separate companion to the historical
ledger-only procedure above, not a replacement for it.

**Required stop boundary:** Stop *all* SQLite writers and connections for **both**
databases, including other OpenCode hosts, inspection tools and plugin instances,
and prevent automatic restart for the entire snapshot. Do not infer this from
quiet activity or `ledger.capture: off`. This command does not stop any process:
`LOOM_WRITERS_STOPPED=yes` is only an operator assertion. If the stop boundary is
not established, **do not proceed**. Never remove or checkpoint an active WAL.

Identify the exact project ID, native canonical project path, project scope
directory and installed Loom revision **from the target host**, rather than
guessing a directory by name. The scope is the SHA-256 of Loom's canonical
serialization of `{ project: id, canonical: path }`. Both database files must
be in that same project-scope directory. Use Python 3.11+ with SQLite support,
enough private disk space for inspection copies, and existing trusted canonical
parent directories. This is for local trusted state, not hostile archive parsing.

From the matching Loom checkout:

```sh
# Replace placeholders with the values observed from the stopped host.
export LOOM_WRITERS_STOPPED=yes
PROJECT_ID="actual-native-project-id"
PROJECT_CANONICAL="/absolute/native/project/canonical/path"
REVISION="$(git rev-parse HEAD)"           # exact installed Loom source revision
PACKAGE_VERSION="2.0.0-alpha.1"            # installed package.json version
SOURCE_DIR="/absolute/state/loom/actions-v1/actual-project-scope"
BACKUP_DIR="/absolute/private/backup-set-001"  # must NOT already exist
RESTORE_HOME="/absolute/private/isolated-home"
SCOPE="$(basename "$SOURCE_DIR")"

python3 tools/learning-state-backup.py backup \
  --source-dir "$SOURCE_DIR" --backup-dir "$BACKUP_DIR" \
  --project-id "$PROJECT_ID" --project-canonical "$PROJECT_CANONICAL" \
  --loom-revision "$REVISION" --package-version "$PACKAGE_VERSION"

# Only after a successful, intact backup. Prepare the parent, NOT the target.
mkdir -p "$RESTORE_HOME/loom/actions-v1"
python3 tools/learning-state-backup.py restore \
  --backup-dir "$BACKUP_DIR" \
  --destination-dir "$RESTORE_HOME/loom/actions-v1/$SCOPE" \
  --project-id "$PROJECT_ID" --project-canonical "$PROJECT_CANONICAL" \
  --loom-revision "$REVISION" --package-version "$PACKAGE_VERSION"
```

`backup` reserves a **new** private directory and copies the stopped file set
without opening originals with SQLite. It checks source and copied bytes, then
opens *disposable copies* for `integrity_check`, `foreign_key_check`, required
tables/columns, Store `user_version=1` or `2` and learning `user_version=0`.
Version 2 must include the review source identity, frozen requests,
relationships, canonical issue intents and outcomes. A missing v2 review table
or required column rejects the set; recovery does not create replacement claims.
The learning database currently has no explicit migration version: its full
SQLite schema SHA-256 is also recorded. The manifest is written last, with a
unique set ID, project identity/scope, exact operator-supplied Loom revision and
package version, database membership/formats, SQLite checker version, each file
name/size/SHA-256 and the stopped-writers boundary. It does not represent an
attestation of the supplied revision or an independently signed archive.

`restore` requires the original manifest and exact project/revision/package
values; validates every member, checksum and SQL structure *before creating the
destination*; then copies the set into a previously nonexistent isolated scope
directory, verifies bytes and SQL again on disposable copies and reports the
matching set ID. An existing directory, dangling symlink, unexpected file or
SQLite sidecar, missing manifest/member, corrupt database, unknown schema or
version, or a file from another snapshot is rejected rather than repaired.
A failed operation can leave a **partial new destination** for diagnosis;
never re-use it or interpret it as verified. Source and preserved backup remain
unchanged, including residual WAL bytes.

**Pre-learning installations:** if the source genuinely predates learning state
and neither `learning.sqlite` nor its sidecars exists, and the operator has
independently established that this absence is legitimate, pass
`--legacy-no-learning` on the **backup** command only. That explicit assertion
records `learning: absent-pre-learning` in the manifest and preserves the
ledger-only restore path. An unmarked missing learning database is an error, not
an automatic legacy inference. Never use the legacy flag to explain a database
lost from an otherwise complete backup. Opening such a restored ledger with
current Loom may subsequently create **new empty** learning state; that is not
restored learning history.

### Qualification and limits

From a separate checkout with the pinned Bun and dependencies:

```sh
bun test tests/learning-backup-restore-native.test.ts
bun test tests/review-recovery-native.test.ts
bun test tests/manual-backup-restore.test.ts
```

The new regression creates meaningful candidates, a revised and retired
candidate chain, over one page of mixed trial reports and Action evidence IDs.
It backs up stopped real SQLite files, including a killed disposable writer's
committed residual WAL, restores under a different state home, and recovers
the same IDs, statuses, content hashes and oldest negative reports through
the registered **public** `loom_tweak`, `loom_insights`, `loom_action` and
`loom_record` readers. It also tests explicit legacy absence and refusal of
partial/mixed/corrupt/incompatible copies. This is isolated recovery evidence,
**not** qualification of power-loss durability, multi-host backup, online copy,
native Session history or production disaster recovery.

Review recovery additionally preserves each frozen mandate/member, source-store
identity, relationship qualification and consumed initial issue intent. Replaying
a consumed canonical intent after restore does not issue another permit. The
registered review reader rechecks the source-file permission and the original
requester Session on every read; restore does not grant another Session access.
Opening a v1 Store with current Loom adds empty review tables transactionally and
preserves existing records without inventing historical review mandates or native
execution receipts. These tests qualify local reconstruction only. They cannot
recover native Session history or establish missing host admission, execution or
recipient-transfer authority.

Restore does not open the destination with the plugin, dispatch a model,
resume a Session, retry an uncertain delivery, change permissions or routing
guards, or authorize new work. The test's separate public reader explicitly
checks for no native Session creation or prompt submission. Before considering
a restored state for operation, independently inspect real Action evidence,
external artifacts and native Session history under existing permissions.
The manifest fingerprints bytes, not the content of external references, and
cannot establish whether an agent actually consumed an instruction.

### Dormant version-3 staging (A02.7)

Protected v3 inspection copies are created privately within the existing
protected parent, not the ambient temporary-file location. The verifier checks
known v3 source/manifest file protection before copying. A main-file version
hint cannot exclude a committed WAL version change: uncertain versions are
probed within the source filesystem boundary, and the actual recovered version
is checked before backup publication. Interrupted inspection may leave a
private scratch directory; retain it inside that boundary until the deployment
owner safely cleans it up. These checks supplement, never replace, enforced
process and executable admission.

Only the deployment owner may perform promotion, under an enforced stopped
connection and executable-admission boundary. A dedicated OS identity or
existing filesystem/process sandbox must exclude incompatible runtimes,
raw SQL tools, unqualified observers, alternate paths/mounts and inherited
descriptors from all protected state, inspection and backup copies. No
automatic restarts or other writers. A directory mode, environment variable
or SQLite lock alone does not prove this. The tool does not establish these
external controls or launch a host.

After stopping the existing installation and verifying a separate paired
version-2 recovery backup, prepare a **new** private canonical destination
parent owned by the admitted identity (0700); the destination is the project
scope and must not exist. No symlink or hardlink aliases. Then use the
matching reviewed checkout and existing offline arguments:

```sh
python3 tools/learning-state-backup.py promote-v3 \
  --source-dir "$SOURCE_DIR" \
  --backup-dir "$BACKUP_DIR" \
  --destination-dir "$RESTORE_HOME/loom/actions-v1/$SCOPE" \
  --project-id "$PROJECT_ID" --project-canonical "$PROJECT_CANONICAL" \
  --loom-revision "$REVISION" --package-version "$PACKAGE_VERSION"
```

The command checks the existing manifest and file hashes against the stopped
source. It rejects visible open descriptors by inode in the Linux process
namespace; the operator must enforce connection prevention and complete
process visibility/exclusion independently. It copies only to
the new protected working location, commits application version 3 in a
transaction, then compares complete SQL state on private copies. The
independent legacy backup remains untouched. A failed or interrupted staging
destination is not an active continuation; keep it isolated for diagnosis.
No automatic downgrade or publication. Reopen under the compatible runtime
and verify before any separately authorized deployment. Version 3 is
preserved even with the writer disabled. Paired v3 backups use the unchanged
manifest format and a protected source and destination; raw row reports
remain legacy-only.
