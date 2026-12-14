// share-in-v1 (src/share-in-io.ts): what the app may know about a shared file before it reads a byte of it, and its
// copy into the app's cache. Only a content:// address of another app's provider is a shared file: a file:// address,
// or a provider of this app, would let a sharing app hand this app its own private files (its cookies) to send on
// ("Dirty Stream"). The display name is only a name: the app makes it safe itself (src/share-in.ts sharedName) before
// it names any file with it.
package app.trina.sharename

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class ShareTooBigException : CodedException("share_too_big")
class ShareNotSharedException : CodedException("share_not_shared")
class ShareBadTargetException : CodedException("share_bad_target")

class ShareNameModule : Module() {
  /** Another app's content:// file (the Dirty Stream rule above), or null. */
  private fun shared(context: Context, uri: String): Uri? {
    val u = Uri.parse(uri)
    val authority = u.authority
    if (u.scheme != "content" || authority.isNullOrEmpty()) return null
    val owner = try { context.packageManager.resolveContentProvider(authority, 0)?.packageName } catch (e: Exception) { null }
    if (owner == null || owner == context.packageName) return null
    return u
  }

  override fun definition() = ModuleDefinition {
    Name("ShareName")

    /** null: not a file this app may read as shared; else its display name (or null when the provider has none). */
    AsyncFunction("look") { uri: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val u = shared(context, uri) ?: return@AsyncFunction null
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

    /**
     * Copies a shared file to `dest` (a file:// address under the app's cache/share-in, made by the app) as a stream,
     * at most `max` bytes, and returns the bytes written. A stream, not a file handle: many providers hand over a pipe
     * (Google Photos for a picture kept in the cloud, chat apps), whose size reads as 0, so a handle read nothing and
     * the picture was left out. More than `max` stops the copy and deletes it (a provider may say no size, or a wrong
     * one, and send on).
     */
    AsyncFunction("copy") { uri: String, dest: String, max: Double ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val u = shared(context, uri) ?: throw ShareNotSharedException()
      val root = File(context.cacheDir, "share-in").canonicalFile
      val target = Uri.parse(dest).path?.let { File(it).canonicalFile } ?: throw ShareBadTargetException()
      if (Uri.parse(dest).scheme != "file" || !target.path.startsWith(root.path + File.separator)) throw ShareBadTargetException()
      val limit = max.toLong()
      var total = 0L
      try {
        val input = context.contentResolver.openInputStream(u) ?: throw ShareNotSharedException()
        input.use { from ->
          target.outputStream().use { to ->
            val buffer = ByteArray(256 * 1024)
            while (true) {
              val n = from.read(buffer)
              if (n < 0) break
              total += n
              if (total > limit) throw ShareTooBigException()
              to.write(buffer, 0, n)
            }
          }
        }
      } catch (e: Exception) {
        target.delete()
        throw e
      }
      total.toDouble()
    }
  }
}
