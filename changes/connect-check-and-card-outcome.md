- Connecting a service from a chat no longer says "the address does not seem right" when the service's answer only
  named a path under the address (for example "this key is for /api/*" at the site's address). The key is saved as
  "not checked yet" and the AI confirms it with a real call. "Wrong address" now means calls through that address can
  never reach the path the service named.
- When an answer is stopped or ends while a card is open (a connect card, a delete card, any other), the AI now learns
  with your next message what each card came to, for example that the key was saved and the service refused it,
  instead of seeing the call as "interrupted". Its connect results also state exactly what happened (saved and
  verified, saved but not verified, refused, dismissed).
