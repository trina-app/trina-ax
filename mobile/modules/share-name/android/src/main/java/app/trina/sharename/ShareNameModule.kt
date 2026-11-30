// share-in-v1 (src/share-in-io.ts): what the app may know about a shared file before it reads a byte of it. Only a
// content:// address of another app's provider is a shared file: a file:// address, or a provider of this app, would
// let a sharing app hand this app its own private files (its cookies) to send on ("Dirty Stream"). The display name is
// only a name: the app makes it safe itself (src/share-in.ts sharedName) before it names any file with it.
package app.trina.sharename

import android.net.Uri
import android.provider.OpenableColumns
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ShareNameModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ShareName")

    /** null: not a file this app may read as shared; else its display name (or null when the provider has none). */
    AsyncFunction("look") { uri: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val u = Uri.parse(uri)
      val authority = u.authority
      if (u.scheme != "content" || authority.isNullOrEmpty()) return@AsyncFunction null
      val owner = try { context.packageManager.resolveContentProvider(authority, 0)?.packageName } catch (e: Exception) { null }
      if (owner == null || owner == context.packageName) return@AsyncFunction null
      val name = try {
        context.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
          val i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (i >= 0 && c.moveToFirst()) c.getString(i)?.take(255) else null
        }
      } catch (e: Exception) {
        null
      }
      mapOf("name" to name)
    }
  }
}
