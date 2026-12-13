// passkey-v1 (src/protocol.ts): the team page's own navigator.credentials in the app's WebView, for the admin step-up
// (docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 5). Android's WebView answers WebAuthn only when the
// app turns it on (androidx.webkit). WEB_AUTHENTICATION_SUPPORT_FOR_APP: the WebView asks Credential Manager as this
// app, which checks the relying party's host (the team's) lists this app with get_login_creds in its assetlinks.json;
// the answer's origin is then the app's (android:apk-key-hash:...), which the team server accepts for our own
// certificates only (server/src/auth/passkeys.ts). The app shows one WebView, the team's page (src/protocol.ts lets no
// other origin be the top-level page), so every WebView of the activity is turned on.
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

    /** Turn WebAuthn on for the app's WebViews; how many now have it (0: none, or not supported). */
    AsyncFunction("enable") {
      if (!supported()) return@AsyncFunction 0
      val root = appContext.currentActivity?.window?.decorView ?: return@AsyncFunction 0
      val found = mutableListOf<WebView>()
      webViews(root, found)
      var on = 0
      for (w in found) {
        try {
          if (WebSettingsCompat.getWebAuthenticationSupport(w.settings) != WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP)
            WebSettingsCompat.setWebAuthenticationSupport(w.settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP)
          if (WebSettingsCompat.getWebAuthenticationSupport(w.settings) == WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP) on++
        } catch (e: Throwable) { /* this WebView keeps no passkeys */ }
      }
      on
    }.runOnQueue(Queues.MAIN)
  }
}
