// passkey-v1 (src/protocol.ts): the team page's own navigator.credentials in the app's WebView, for the admin step-up
// (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 5). Android's WebView answers WebAuthn only when the
// app turns it on (androidx.webkit). WEB_AUTHENTICATION_SUPPORT_FOR_APP: the WebView asks Credential Manager as this
// app, which checks the relying party's host (the team's) lists this app with get_login_creds in its assetlinks.json;
// the answer's origin is then the app's (android:apk-key-hash:...), which the team server accepts for our own
// certificates only (server/src/auth/passkeys.ts). The app shows one WebView, the team's page (src/protocol.ts lets no
// other origin be the top-level page), so every WebView of the activity is turned on.
// NOTE: enable() applies to EVERY WebView in the activity, not only the team page's. That is right only while the app
// has no other WebView: a future WebView (a help page, an embedded site) must not live in this activity, or must be
// excluded here. The rp id check is the WebView's own: a page can ask only for its own host's passkeys (SecurityError
// otherwise, before any sheet; walked on the Android test phone, server/src/auth/passkeys.ts).
package app.trina.webpasskey

import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WebPasskeyModule : Module() {
  private fun supported(): Boolean = try { WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION) } catch (e: Throwable) { false }

  private fun webViews(v: View?, out: MutableList<WebView>) {
    when (v) {
      is WebView -> out.add(v)
      is ViewGroup -> for (i in 0 until v.childCount) webViews(v.getChildAt(i), out)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("WebPasskey")

    /** This phone's WebView can answer WebAuthn for the app (a WebView too old for it: no passkey in the app). */
    Function("supported") { supported() }

    /** Turn WebAuthn on for the app's WebViews. `on`: how many have it now (0: none, or not supported); `turnedOn`: how
     * many had it off until now. The WebView reads the setting when it makes a document, so a document already there
     * (the first page, which started loading before this ran) has no navigator.credentials: the app loads it again. */
    AsyncFunction("enable") {
      val none = mapOf("on" to 0, "turnedOn" to 0)
      if (!supported()) return@AsyncFunction none
      val root = appContext.currentActivity?.window?.decorView ?: return@AsyncFunction none
      val found = mutableListOf<WebView>()
      webViews(root, found)
      var on = 0
      var turnedOn = 0
      for (w in found) {
        try {
          if (WebSettingsCompat.getWebAuthenticationSupport(w.settings) != WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP) {
            WebSettingsCompat.setWebAuthenticationSupport(w.settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP)
            if (WebSettingsCompat.getWebAuthenticationSupport(w.settings) == WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP) turnedOn++
          }
          if (WebSettingsCompat.getWebAuthenticationSupport(w.settings) == WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP) on++
        } catch (e: Throwable) { /* this WebView keeps no passkeys */ }
      }
      mapOf("on" to on, "turnedOn" to turnedOn)
    }.runOnQueue(Queues.MAIN)
  }
}
