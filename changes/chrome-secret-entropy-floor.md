- **Chrome extension: keys are always caught.** The extension's guard against sending a secret it saw on one site to
  another now recognizes every key with a known prefix (such as `sk-…` or `…_live_…`), including the rare random ones
  it missed before (about 3 in a million). Extension 0.16.31.
