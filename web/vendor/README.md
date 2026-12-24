# Packages that come with the repository

`letmein-stellar` is the unpacked, unchanged output of `npm pack -w client` in
[LetMeIn](https://github.com/astrorehan/letmein), licence included. It is here
because it is not on npm yet. Don't edit it. To take a newer one, or to check
this one, pack it there and compare:

```sh
tar xzf letmein-stellar-0.1.0.tgz && diff -r package path/to/orrery/web/vendor/letmein-stellar
```

Once it is on npm, `web/package.json` can name its version instead of this folder.
