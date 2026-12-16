# Licensing

ASTER is a fork of OpenMausBot and is open source under the
[Apache License 2.0](LICENSE). The upstream copyright and attribution notices
are preserved in [NOTICE](NOTICE).

## No enterprise layer

Upstream OpenMausBot also carries an `enterprise/` folder under a separate,
source-available OpenMausBot Enterprise License. ASTER does not include it:
the folder was removed from this repository and from its history. ASTER is the
open-source edition — the server reports `{"edition":"oss"}`, and an
`OMB_LICENSE_KEY` is ignored with a notice that no enterprise layer exists.

`server/edition.ts` reports that edition and loads nothing from disk. A
workspace explicitly configured for hosted sign-in refuses remote access rather
than falling back to another sign-in. The `open-source edition has no
enterprise/` CI job checks that the folder stays gone and what a server reports
at boot.

## Contributions

- Contribute under Apache 2.0. No DCO sign-off or CLA is required. Submit only
  code you wrote or have the right to contribute.
- The edition module, the cloud seam and this file are covered by
  [`CODEOWNERS`](.github/CODEOWNERS): a maintainer reviews changes there.

## Third-party components and trademarks

Bundled third-party software keeps its own licenses; notices, license texts,
source locations and the SBOM are listed in [NOTICE](NOTICE) and
[`third_party/`](third_party/). The OpenMausBot name and mascot are trademarks
of Milind Soni; the Apache License does not grant trademark rights (section 6),
so a product built on OpenMausBot needs its own name unless a partner agreement
says otherwise.
