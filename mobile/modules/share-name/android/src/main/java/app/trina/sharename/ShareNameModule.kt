// share-in-v1 (src/share-in-io.ts): the display name the sharing app gives a content:// file, or null. Only the name:
// the app makes it safe itself (src/share-in.ts sharedName) before it names any file with it.
package app.trina.sharename

import android.net.Uri
import android.provider.OpenableColumns
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ShareNameModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ShareName")

    AsyncFunction("displayName") { uri: String ->
      val u = Uri.parse(uri)
      if (u.scheme != "content") return@AsyncFunction null
      val resolver = (appContext.reactContext ?: throw Exceptions.ReactContextLost()).contentResolver
      try {
        resolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
          val i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (i >= 0 && c.moveToFirst()) c.getString(i)?.take(255) else null
        }
      } catch (e: Exception) {
        null
      }
    }
  }
}
