// share-in-v1 (src/share-in-io.ts): what the app may know about a shared file before it reads a byte of it, and its
// copy into the app's cache. Only a content:// address of another app's provider is a shared file: a file:// address,
// or a provider of this app, would let a sharing app hand this app its own private files (its cookies) to send on
// ("Dirty Stream"). The display name is only a name: the app makes it safe itself (src/share-in.ts sharedName) before
// it names any file with it.
package app.trina.sharename

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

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

    /**
     * The text or link that came with shared files (EXTRA_TEXT), or null. expo-sharing reads EXTRA_TEXT only for a
     * SEND of text/plain; for a picture or a file it reads EXTRA_STREAM alone, and SEND_MULTIPLE never reads the text,
     * so a picture shared with its link or caption (Chrome's Web Share, an image with its page link, a messenger)
     * arrived without it. Read from the intent expo-sharing holds, so it goes when that is cleared.
     */
    Function("sharedText") {
      val intent = heldShare() ?: return@Function null
      if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return@Function null
      // expo-sharing already gives this one's text
      if (intent.action == Intent.ACTION_SEND && intent.type == "text/plain") return@Function null
      sharedText(intent)
    }

    /** null: not a file this app may read as shared; else its display name and size as the provider tells them (null
     * when it has none). Only the provider's columns: never a read of the file (a pipe would be downloaded whole). */
    AsyncFunction("look") Coroutine { uri: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      withContext(Dispatchers.IO) {
        val u = shared(context, uri) ?: return@withContext null
        var name: String? = null
        var size: Double? = null
        try {
          context.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) {
              val n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
              if (n >= 0 && !c.isNull(n)) name = c.getString(n)?.take(255)
              val z = c.getColumnIndex(OpenableColumns.SIZE)
              if (z >= 0 && !c.isNull(z)) size = c.getLong(z).toDouble()
            }
          }
        } catch (e: Exception) {
          // no name or size: the copy still counts every byte
        }
        mapOf("name" to name, "size" to size)
      }
    }

    /**
     * Copies a shared file to `dest` (a file:// address under the app's cache/share-in, made by the app) as a stream,
     * at most `max` bytes, and returns the bytes written. A stream, not a file handle: many providers hand over a pipe
     * (Google Photos for a picture kept in the cloud, chat apps), whose size reads as 0, so a handle read nothing and
     * the picture was left out. More than `max` stops the copy and deletes it (a provider may say no size, or a wrong
     * one, and send on).
     */
    AsyncFunction("copy") Coroutine { uri: String, dest: String, max: Double ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      // off the modules' shared queue: a slow provider (a picture downloaded from the cloud) holds only this copy
      withContext(Dispatchers.IO) { copyShared(context, uri, dest, max) }
    }
  }

  /**
   * The share intent expo-sharing keeps (expo.modules.sharing.SharingSingleton.intent; cleared by its
   * clearSharedPayloads). By name: expo-sharing comes prebuilt (an AAR, not a Gradle project this module can depend on).
   * Null when it is not there.
   */
  private fun heldShare(): Intent? = try {
    val singleton = Class.forName("expo.modules.sharing.SharingSingleton")
    singleton.getMethod("getIntent").invoke(singleton.getField("INSTANCE").get(null)) as? Intent
  } catch (e: Exception) { null }

  /** EXTRA_TEXT as a String, a CharSequence (a styled text) or a list of them (some apps send one per file). */
  private fun sharedText(intent: Intent): String? {
    val text = try {
      intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
        ?: intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT)?.mapNotNull { it?.toString()?.trim() }?.filter { it.isNotEmpty() }?.distinct()?.joinToString("\n")
    } catch (e: Exception) { null }
    // the app cuts it to its own limit (MAX_SHARE_TEXT); this only keeps a huge extra off the bridge
    return text?.trim()?.take(16_000)?.ifEmpty { null }
  }

  private fun copyShared(context: Context, uri: String, dest: String, max: Double): Double {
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
    return total.toDouble()
  }
}
