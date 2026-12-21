# Releasing

Source lives in `asteragent1011-cyber/ASTER-DEV`. Installers are published to
`asteragent1011-cyber/ASTER-Main`, a public repository that holds no source and
is the only place installed apps look for updates.

1. Bump the version: **Actions → Prepare next release** opens the PR. Merge it.
2. Run **Actions → Full checks** on that commit; a push only tests Linux
   ([CI](ci.md)).
3. On an Apple silicon Mac, with that commit checked out:

   ```sh
   pnpm release:publish --dry-run              # build and verify only
   open release-next/mac-arm64/ASTER.app       # try it
   pnpm release:publish --skip-build --draft   # upload that same build
   ```

4. Add the Windows files to the draft: [WINDOWS_BUILD.md](WINDOWS_BUILD.md).
5. Publish it:

   ```sh
   gh release edit v<version> --repo asteragent1011-cyber/ASTER-Main --draft=false --latest
   ```

Without `--draft` the release is public at once, and Windows apps fail their
update check until `latest.yml` is attached.

The script uploads the arm64 `.dmg` and `.zip`, their blockmaps and
`latest-mac.yml`. It refuses to publish uncommitted changes, a commit that is
not on `origin/main`, a build from another commit, a feed that does not match
its files, an app that reads another update repository, an existing version, and
an app containing secrets, source maps or tests. Pass `--notes-file` for
release notes; they are public, so do not paste commit messages.

The app's JavaScript is readable inside any Electron download. What stays
private is the repository: TypeScript source, history, tests and docs.

## First release

GitHub cannot tag a release in an empty repository. Give ASTER-Main one commit,
once, through the API so no local branch is involved:

```sh
gh api --method PUT repos/asteragent1011-cyber/ASTER-Main/contents/README.md \
  -f message="Add README" \
  -f content="$(printf '# ASTER\n\nInstallers for ASTER. See Releases.\n' | base64)"
```

In a clone that has ASTER-Main as a remote, disable pushing to it:

```sh
git remote add releases https://github.com/asteragent1011-cyber/ASTER-Main.git
git remote set-url --push releases DISABLED
```

## Mac updates without a Developer ID

Squirrel.Mac only installs an update signed like the running app, which an
ad-hoc build never is. Those apps skip it: they read the latest ASTER-Main
release, download the `.dmg` and open it for the user to drag across. A signed
app uses the `.zip` in place and falls back to the `.dmg` if Squirrel refuses.

## The all-platform workflow

**Actions → Release** builds macOS (arm64 + x64), Windows and Ubuntu from one
commit and drafts them in ASTER-DEV. Installed apps do not read that
repository; use the workflow to get builds this Mac cannot make, then attach
the files to the ASTER-Main release. It waits for the commit's `CI` check,
refuses an already published version, and rejects a draft whose files, sizes or
hashes disagree. `ship_without_ci` skips the wait, for emergencies only.

## Docker image

Self-hosting (`deploy/docker-compose.yml`, `compose.yaml`) pulls the public
image `ghcr.io/kenshincommits/aster`. GHCR only lets an account publish under
its own name, so it is pushed from a Mac signed in to that account
(`gh auth refresh -s write:packages,read:packages` once), for both platforms:

```sh
gh auth token | docker login ghcr.io -u KenshinCommits --password-stdin
R=ghcr.io/kenshincommits/aster
V=$(node -p "require('./package.json').version")
for a in amd64 arm64; do
  docker buildx build --platform linux/$a --provenance=false -t $R:v$V-$a --push .
done
docker buildx imagetools create -t $R:v$V $R:v$V-amd64 $R:v$V-arm64
docker buildx imagetools create -t $R:latest $R:v$V
```

One platform at a time: building both together runs Docker Desktop's 8 GB VM
out of memory in the UI build. Check `latest` afterwards
(`docker buildx imagetools inspect $R:latest`); a single `create` with two
`-t` once left `latest` unwritten.

Push from a clean `main` that matches the published release. The
`docker.yml` publish job pushes the same image for both platforms on `main`
and release tags, once Actions has minutes and the repository secret
`GHCR_TOKEN` holds a KenshinCommits token with `write:packages`; without it
the job builds and smoke-tests, then says it skipped publishing.

## Artifact names and the updater feed

`electron-builder.yml` sets `productName: ASTER`, so the packaged app is
`ASTER.app` on macOS, installs to `/opt/ASTER` from the `.deb`, and every
versioned artifact is named `ASTER-<version>-…`. The Release workflow adds stable
copies for the README's `/latest/download/` links: `ASTER.dmg`,
`ASTER-intel.dmg`, `ASTER-setup.exe`, `ASTER-amd64.deb` and `ASTER.AppImage`.

`app-update.yml` is baked into every packaged desktop app and points at
`asteragent1011-cyber/ASTER-Main`. In-app updates read `latest-mac.yml`,
`latest.yml` and `latest-linux.yml` from its releases. The address comes from
`publish` in `electron-builder.yml`. Do not move it to a `build` key in
`package.json`: electron-builder would then ignore the whole yml.

ASTER does not mirror releases into the upstream OpenMausBot release
repositories. Never upload ASTER artifacts or feeds there.

## Why the gates exist

Each verification step in `release.yml` maps to a real incident from the
hand-cut releases (0.1.15–0.1.25): stale build output breaking the code
signature, a bare import killing the packaged server on launch while every
check stayed green, helper paths resolving outside the app after bundling,
stapling silently invalidating every published hash, and a finished release
sitting invisible as a draft. Don't remove a gate without reading the comment
above it.

## Bundled browser gates

Desktop builds also stage a pinned engine and Chromium Headless Shell before
packaging. Pre-signing checks validate complete resources and upstream hashes;
native browser smoke tests and macOS signature checks run on the packaged
output. See [browser packaging](browser-packaging.md) for update ownership,
license provenance and Linux sandbox constraints. Missing browser resources
must fail the build, not ship an installer that downloads them on first use.

## One-time setup: release secrets

Set these in **ASTER → Settings → Secrets and variables → Actions**.

The **Prepare next release** workflow also needs
**Settings → Actions → General → Workflow permissions → Allow GitHub Actions
to create and approve pull requests** enabled. The workflow only creates the
version PR; it never approves or merges it.

### 1. `MAC_CERT_P12_BASE64` + `MAC_CERT_PASSWORD`

The Developer ID Application certificate, exported from the Mac that
currently signs releases:

```sh
# Keychain Access → My Certificates → "Developer ID Application: Milind Soni
# (993D98NH4J)" → right-click → Export… → .p12 with a strong password, then:
base64 -i DeveloperID.p12 | pbcopy   # → MAC_CERT_P12_BASE64
# the export password             → MAC_CERT_PASSWORD
```

### 2. `APPLE_API_KEY_P8_BASE64` + `APPLE_API_KEY_ID` + `APPLE_API_ISSUER_ID`

An App Store Connect API key for notarization (better than an app-specific
password for CI — revocable, scoped, no 2FA dance):

1. [App Store Connect → Users and Access → Integrations → App Store Connect API](https://appstoreconnect.apple.com/access/integrations/api)
2. Generate a **Team Key** with the **Developer** role
3. Download the `.p8` (one chance only), note the Key ID and Issuer ID

```sh
base64 -i AuthKey_XXXXXXXX.p8 | pbcopy   # → APPLE_API_KEY_P8_BASE64
```

The release itself uses the workflow's scoped `GITHUB_TOKEN`; no personal
access token is needed.

### 3. Optional `DOCS_DEPLOY_HOOK_URL`

In Vercel, open the docs project and create a **Deploy Hook** for its production
branch. Store that private URL as the `DOCS_DEPLOY_HOOK_URL` repository secret.
Publishing a release then requests a fresh docs deployment so the generated
changelog appears immediately. Do not put the hook URL in source control.

### Local fallback

The hand-cut path still works when Actions is down or a release needs
surgery: `pnpm package:mac`, gate with `codesign --verify --deep --strict`,
notarize with the local keychain profile (`xcrun notarytool submit …
--keychain-profile AC_PASSWORD`), staple, re-zip, regenerate blockmaps and
`node scripts/regenerate-mac-feed.mjs`, upload the complete asset set, publish,
and always verify the published bytes against the published feed by
downloading them back.
