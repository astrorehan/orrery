# LetMeIn in Orrery

Orrery installs `letmein-stellar` from this folder. It contains the unpacked
package built from [LetMeIn](https://github.com/astrorehan/letmein) before
[version 0.1.0 was published on npm](https://www.npmjs.com/package/letmein-stellar/v/0.1.0).
Only the package README changed before publication. The code, types,
licence and package metadata match.

To check the copy, run these commands from `web/vendor`. The first comparison
should print nothing. The second shows the README changes.

```sh
tmp=$(mktemp -d)
npm pack letmein-stellar@0.1.0 --pack-destination "$tmp"
tar -xzf "$tmp/letmein-stellar-0.1.0.tgz" -C "$tmp"
diff -r -x README.md letmein-stellar "$tmp/package"
diff -u letmein-stellar/README.md "$tmp/package/README.md"
```

Keep this copy intact. To upgrade, replace the whole package and check the
site against the new version.
