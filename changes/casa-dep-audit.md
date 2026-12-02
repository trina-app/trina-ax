- Security updates in the libraries the app is built on: the desktop app moves to Electron 44.11.6 (it no longer trusts
  a compromised certificate authority), and the relay, the server and the web page take the fixed versions of `ws`,
  `hono`, `yaml`, KaTeX, `uuid` and `postcss-selector-parser`. Nothing changes in how the app works.
