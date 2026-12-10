// What kind of device a browser window runs on, from its User-Agent (docs/decisions/20261130-browser-qa-run2.md): a
// phone or a tablet never drives the person's linked browser profiles (docs/decisions/20261128-trina-in-chrome.md "A
// phone, a guest and a restricted chat never use one"). The device type decides, never the window's width: a computer's
// narrow window is still the computer the person watches, a phone's browser is not (QA run 2, A-76).

/** A phone or tablet browser: iPhone, iPad, iPod, Android (phones and tablets), Windows Phone, other "Mobile" browsers.
 * An iPad in desktop mode says "Macintosh" and counts as a computer (it cannot be told apart, as for Apple's banner). */
export function mobileUserAgent(ua: string | null | undefined, chMobile?: string | null): boolean {
  // Chromium's own client hint, where it is sent: "?1" on a phone (also one whose User-Agent says nothing)
  if (chMobile?.trim() === '?1') return true
  if (!ua) return false
  return /\b(iPhone|iPad|iPod|Android|Windows Phone|webOS|BlackBerry|Opera Mini|IEMobile)\b/i.test(ua) || /\bMobile\b/.test(ua)
}
