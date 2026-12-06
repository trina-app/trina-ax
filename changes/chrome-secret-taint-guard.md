- **Trina AX in Chrome** (extension 0.12.13): **keys stay on their own site.** When the AI sees a secret on a page (an API key, a token), the
  extension remembers which site showed it. If the AI, a script it runs or the page itself then tries to send that
  secret to a different site (in an address, a script, typed text, a form or a request of the page or its frames), it is
  stopped without a question, also with "Allow all sites". The AI is told why, and the extension's popup shows a notice
  afterwards with **Allow these two sites** for a real "copy this key from one service into another" task. Sending it
  within the same site still works.
