# Local development

Prerequisites: Node 26 (version in `.nvmrc`; with [fnm](https://github.com/Schniz/fnm) just `fnm use`), pnpm 12.14.0 (`packageManager` field) and Docker Desktop running.

```sh
pnpm install
pnpm local:up
```

| Command            | What it does                                                    |
| ------------------ | --------------------------------------------------------------- |
| `pnpm local:up`    | builds and starts the stack in Docker (web, api, Mailpit)       |
| `pnpm local:down`  | stops it, keeping the data                                      |
| `pnpm local:reset` | stops it and deletes the local volumes                          |
| `pnpm dev`         | api (tsx watch) and Vite outside Docker, only Mailpit in Docker |

Addresses:

- Docker stack: http://localhost:8080 (app), http://localhost:8080/api/health, http://localhost:8025 (Mailpit).
- `pnpm dev`: http://localhost:5173 (Vite with hot reload and a proxy to the api on port 3000). Data goes to `.local-data/`.

Mailpit catches every email, whatever the recipient. If other projects use the same ports, change them in `.env.local` (created from `.env.local.example`): `LOCAL_WEB_PORT`, `MAILPIT_UI_PORT`, `MAILPIT_SMTP_PORT`, `DEV_API_PORT`, `DEV_WEB_PORT`.

To skip the wizard, create an admin from the command line (local mode only; it asks for the password twice, and 2FA is configured at the first login):

```sh
pnpm user:create-admin -- --email you@example.com
# in the Docker stack: docker compose -p easysend-local exec api node dist/cli/create-admin.js --email you@example.com
```

## Notes

- **Browsers**: session cookies are `Secure`. Chrome, Firefox and Edge accept them on http://localhost, Safari does not. Open the app only from `localhost`, not from the LAN IP.
- **Windows**: using WSL2 and keeping the project in the Linux filesystem (for example `~/projects`) is recommended, for volume performance and correct permissions.
- **Docker Desktop disk**: locally the free space the app sees is that of the Docker Desktop virtual disk, not of your PC. To enlarge it: Docker Desktop, Settings, Resources, Disk image size. The virtual disk file (VHDX) does not shrink automatically when you free space.

## Documentation site

This site is built with [VitePress](https://vitepress.dev) from the `docs/` folder (English in `docs/`, Italian in `docs/it/`, same file names). `pnpm docs:dev` serves it with hot reload and `pnpm docs:build` builds it into `docs/.vitepress/dist`, failing on dead links. It is published to GitHub Pages by `.github/workflows/docs.yml` on every push to `main` that touches `docs/`.

## Android app

The app is a Gradle project in `apps/android`, outside the pnpm workspace. It needs JDK 21 and the Android SDK with platform 37.

```powershell
$env:JAVA_HOME = "C:\path\to\jdk-21"
$env:ANDROID_HOME = "C:\path\to\android-sdk"
cd apps\android
./gradlew :app:assembleDebug
```

The APK is `app/build/outputs/apk/debug/app-debug.apk`. A debug build may use the local stack over HTTP: run `adb reverse tcp:8080 tcp:8080` and type `http://localhost:8080` as the address. Debug and release builds have the same application id but different signatures: uninstall one before installing the other.

### Signing key for releases

The release workflow attaches a signed APK to each release when three repository secrets are set; without them it only prints a notice. Create the key once, **outside the repository**. `keytool` asks for the password:

```powershell
& "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -keystore "$HOME\easysend-release.keystore" -storetype PKCS12 -alias easysend -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=EasySend"
```

Store the file and its password safely, with a copy somewhere else. **Without them, new versions cannot be installed over the existing app**: everyone would have to uninstall it first.

Then set the secrets. The second command asks for the password, the same you gave to `keytool`:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\easysend-release.keystore")) | gh secret set ANDROID_KEYSTORE_BASE64 --repo ivanerricis/easysend
gh secret set ANDROID_KEYSTORE_PASSWORD --repo ivanerricis/easysend
gh secret set ANDROID_KEY_ALIAS --repo ivanerricis/easysend --body easysend
```
