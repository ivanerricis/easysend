# Master key rotation

Rotate the master key if you suspect it leaked. The command re-encrypts the per-file keys, TOTP secrets and encrypted settings, after saving a database backup. The api must be stopped.

```sh
cd /opt/easysend
./scripts/backup.sh        # first, always
docker compose stop api && docker compose run --rm --no-deps api node dist/cli/rotate-key.js && docker compose up -d api
```

- **Key in a file** (the default, `/data/secrets/app.key`): the new key replaces it and the old one is kept as `app.key.previous`.
- **Key in `APP_SECRET_KEY`**: the new key is written to `/data/secrets/app.key.new`. Copy it into `APP_SECRET_KEY` in `.env` before starting the api again.

The command is idempotent. If it was interrupted, rerun it with `--new-key-file <file>` pointing at the same new key. The key is never printed. Recovery codes do not depend on the master key and stay valid.

## The api does not start: "The master key does not match the database"

At every start the api checks that the key opens the data in the database, and it stops if it does not: running with another key would make files unreadable and encrypt new ones with the wrong key. A missing key is never replaced with a new one when the database already has encrypted data. Put the right key back:

- after a rotation with `APP_SECRET_KEY`, copy the content of `/data/secrets/app.key.new` into `.env`;
- after restoring a database saved **before** a rotation, use the old key (`/data/secrets/app.key.previous`). The rotation saves such a copy as `pre-key-rotation-<timestamp>.sqlite`: `restore-db.js` accepts it once the old key is back in place;
- otherwise take the key from the [backup archive](./backup.md).
