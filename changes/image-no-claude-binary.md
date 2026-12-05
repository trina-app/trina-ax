- Hosted team servers download their AI engines (Claude Code, Codex) at first start instead of having them in the
  server image, with the same pinned checksums as every Linux install. A server that cannot reach the download
  addresses stops its setup with that reason. Team-server images on the release feed are served only when they carry
  no engine.
