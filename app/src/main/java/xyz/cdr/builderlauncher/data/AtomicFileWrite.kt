package xyz.cdr.builderlauncher.data

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID

object AtomicFileWrite {
    fun writeText(dest: File, text: String) {
        dest.parentFile?.mkdirs()
        val tmp = File(dest.parentFile, "${dest.name}.${UUID.randomUUID().toString().take(8)}.tmp")
        try {
            tmp.writeText(text)
            runCatching {
                Files.move(
                    tmp.toPath(),
                    dest.toPath(),
                    StandardCopyOption.ATOMIC_MOVE,
                    StandardCopyOption.REPLACE_EXISTING,
                )
            }.onFailure {
                if (!tmp.renameTo(dest)) {
                    tmp.copyTo(dest, overwrite = true)
                    tmp.delete()
                }
            }
        } catch (err: Throwable) {
            tmp.delete()
            throw err
        }
    }

    fun newId(now: Long = System.currentTimeMillis()): String =
        "${now.toString(36)}-${UUID.randomUUID().toString().take(8)}"

    fun isMainThread(): Boolean = try {
        android.os.Looper.getMainLooper()?.thread == Thread.currentThread()
    } catch (_: Throwable) {
        false
    }
}
