# Migrating the old Ministry Map

One-time move of the current map from the old app (Fly app `ministry-map`, SQLite at `/data/ministry.db`)
into the new app (Fly app `house-church-tools`). Nothing is written to the old app: step 1 only adds a
snapshot file next to its database.

## What comes over

| Old                                                      | New                                                                                                                                                              |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `people.name`                                            | Directory person, split on the last space. Exact single name match links to the existing person; none creates one; several or a fuzzy hit goes to the review CSV |
| `people.gender` guys / ladies                            | `person.gender` male / female (only filled in if the Directory has none)                                                                                         |
| `people.tier` dgroup, invest, involve, invite, intercede | Tier D-Group, Invest, Involve, Invite, Intercede. New people from Invite and Intercede get status Not attending, the rest Member                                 |
| `people.group_id`, `groups`                              | D-Groups (name, gender split) and placement                                                                                                                      |
| `people.display_order`                                   | placement order                                                                                                                                                  |
| `people.description`                                     | one leaders-only note on the person                                                                                                                              |
| current session (the open one, else the latest)          | one session, same open/closed state                                                                                                                              |
| its `connections` established / planned, with `note`     | connection / planned, with note                                                                                                                                  |

Not migrated by default: past sessions, tier history, session edit log, action items.
`--all-sessions` brings every session; `--action-items` turns open action items into person notes.

## Steps (from the old app's URL: no file copying)

The old app's read API is public, so the new machine can read it directly. You need `flyctl` signed in, and
the old app running (any request wakes it).

1. **Dry run** (rolls everything back; with one house church `--community` can be left out):

   ```sh
   fly ssh console -a house-church-tools -C "sh -c 'cd /app && gosu postgres env HOME=/tmp DATABASE_URL=postgres://postgres@%2Ftmp/hct bun modules/ministry-map/scripts/import-sqlite.ts --from-url https://ministry-map.fly.dev --out /tmp/mm-import'"
   ```

   It prints the session it picked, who it matched to existing people, who it would create (Member, or Not
   attending for Invite and Intercede), and `REVIEW` lines for unclear names with candidate ids.
   `/tmp` is cleared when the machine restarts; that's fine, since `--resolve` flags carry the choices.

2. For each person to link by hand, add `--resolve <old id>=<Directory person id>` (repeatable) and dry run
   again until the lists look right.

3. **Apply**: the same command with `--apply`. Re-running is safe: it updates by old id, keeps connections
   and descriptions in step with the old app, and replaces the imported session if the current one changed.

4. Open Ministry Map and check it. The old app can be destroyed whenever you're happy
   (`fly apps destroy ministry-map`).

## Steps (from a SQLite copy)

You need `flyctl` signed in to the account that owns both apps, and the new app deployed once
(so its database and your house church exist).

1. **Snapshot the old database** (WAL mode, so don't copy the bare file):

   ```sh
   fly machine start -a ministry-map            # if it is stopped
   fly ssh console -a ministry-map
   # inside the machine:
   rm -f /data/export.db
   node -e "new (require('node:sqlite').DatabaseSync)('/data/ministry.db').exec(\"VACUUM INTO '/data/export.db'\")"
   exit
   fly ssh sftp get -a ministry-map /data/export.db ./ministry-map.sqlite
   ```

   Both apps stop themselves when idle, so if a command says the machine isn't running, run
   `fly machine start -a <app>` and repeat it.

2. **Copy it to the new machine** and find your house church id:

   ```sh
   fly machine start -a house-church-tools      # if it is stopped
   fly ssh sftp shell -a house-church-tools
   put ./ministry-map.sqlite /data/ministry-map.sqlite
   # Ctrl+D
   fly ssh console -a house-church-tools
   # inside:
   chown postgres /data/ministry-map.sqlite
   gosu postgres psql -h /tmp -U postgres hct -c "select id, name from core.community"
   ```

3. **Dry run** (still inside the new machine; rolls everything back):

   ```sh
   cd /app
   gosu postgres env HOME=/tmp DATABASE_URL=postgres://postgres@%2Ftmp/hct \
     bun modules/ministry-map/scripts/import-sqlite.ts --db /data/ministry-map.sqlite \
     --community <id> --out /data/mm-import
   cat /data/mm-import/mm-import-review.csv
   ```

   It prints counts and the session it picked. For each review row, either put a Directory person id in
   `resolved_person_id` (edit with `sed`, or `fly ssh sftp get`, edit, `put` back) or leave it. Edits made
   as root leave the file owned by root, so afterwards run `chown -R postgres /data/mm-import`.
   Filled-in rows survive further dry runs.

4. **Apply**: the same command with `--apply`. Re-running is safe: it updates by old id, keeps the
   connections and descriptions in step with the old file, and if the old app's current session has changed
   it replaces the one imported before. Any session open in the new app is closed so the imported one can be open.

5. Open Ministry Map and check it. Then delete `/data/ministry-map.sqlite` and `/data/mm-import` on the new
   machine and `/data/export.db` on the old one. The old app can be destroyed whenever you are happy
   (`fly apps destroy ministry-map`), which ends its volume bill.
