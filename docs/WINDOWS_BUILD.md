# Building the Windows release

Source lives in `asteragent1011-cyber/ASTER-DEV`. Installers are published on
`asteragent1011-cyber/ASTER-Main`, which is public and holds no source. You add
the Windows files to the release the Mac build already created there.

You need Windows x64, Node.js 24+, Git, the
[GitHub CLI](https://cli.github.com), and write access to both repositories.
[SETUP.md](SETUP.md#windows) covers installing the tools. All commands are for
PowerShell.

## 1. Get the release commit

Ask whoever published the Mac build for the commit. Both platforms must come
from the same one.

```powershell
gh auth login
git clone https://github.com/asteragent1011-cyber/ASTER-DEV.git
cd ASTER-DEV
git checkout <commit>
git status --short   # must print nothing
```

## 2. Build

```powershell
Remove-Item -Recurse -Force release, dist, dist-server -ErrorAction SilentlyContinue
pnpm install --frozen-lockfile
$env:ASTER_RELEASE_BUILD = "1"
if ($?) { pnpm package:win }
```

Without `ASTER_RELEASE_BUILD=1` the build is ASTER Dev in `release-dev\`, which
must never be uploaded to a release.

`release\` now holds:

| File | Purpose |
|---|---|
| `ASTER-Setup-<version>.exe` | The installer |
| `ASTER-Setup-<version>.exe.blockmap` | Lets updates download only what changed |
| `latest.yml` | What installed apps read to find the update |

## 3. Check it

```powershell
$version = node -p "require('./package.json').version"
Get-Content release\latest.yml                                  # version and file name match
Get-Content release\win-unpacked\resources\app-update.yml       # repo: ASTER-Main
node scripts/smoke-ide-natives.mjs --resources release\win-unpacked\resources
```

Install `ASTER-Setup-<version>.exe` and open the app once. It is not
code-signed, so SmartScreen asks for **More info → Run anyway**.

## 4. Upload

```powershell
$repo = "asteragent1011-cyber/ASTER-Main"
gh release view "v$version" --repo $repo      # must already exist
gh release upload "v$version" --repo $repo `
  "release\ASTER-Setup-$version.exe" `
  "release\ASTER-Setup-$version.exe.blockmap" `
  "release\latest.yml"
```

Upload all three from the same build: `latest.yml` carries the installer's
hash, and the app rejects an update that does not match. Do not upload anything
else, and never push a branch to ASTER-Main.

If the release is a draft, publish it once the files are attached:

```powershell
gh release edit "v$version" --repo $repo --draft=false --latest
```

No Windows PC? Run **Actions → Package Windows** on ASTER-DEV for the same
commit, download the `windows-installer` artifact, and upload its files the
same way.
