package xyz.cdr.builderlauncher.ui

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.provider.MediaStore
import android.os.Looper
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.withContext
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import okhttp3.WebSocket
import xyz.cdr.builderlauncher.ai.oauth.CredentialResolver
import xyz.cdr.builderlauncher.backup.AccountClient
import xyz.cdr.builderlauncher.data.BuilderSettings
import xyz.cdr.builderlauncher.data.LlmProvider
import xyz.cdr.builderlauncher.read.ArticleDownload
import xyz.cdr.builderlauncher.read.PreparedGrok
import xyz.cdr.builderlauncher.read.ReadArticle
import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.read.SpeechStream

internal object ArticleSpeechProgress {
    var bytes by mutableStateOf<Map<String, Long>>(emptyMap())

    fun note(id: String, received: Int) {
        val next = received.toLong()
        Handler(Looper.getMainLooper()).post {
            bytes = bytes + (id to next)
        }
    }
}

internal class ArticleSpeech(
    private val scope: CoroutineScope,
    private val context: Context,
    private val settings: () -> BuilderSettings,
    private val voice: () -> String = { Reads.GROK_VOICE },
) {
    private val ready = mutableMapOf<String, PreparedGrok>()
    private val loads = mutableMapOf<String, Deferred<PreparedGrok>>()
    private val sockets = mutableMapOf<String, WebSocket>()
    private val writing = mutableMapOf<String, Boolean>()

    fun stillWriting(id: String): Boolean = writing[id] == true

    fun cancel() {
        sockets.values.forEach { runCatching { it.cancel() } }
        sockets.clear()
    }

    fun load(article: ReadArticle, onFirst: ((PreparedGrok) -> Unit)? = null): Deferred<PreparedGrok> {
        ready[article.id]?.let { stored ->
            onFirst?.invoke(stored)
            return scope.async { stored }
        }
        loads[article.id]?.takeIf { it.isActive }?.let { return it }
        val job = scope.async(Dispatchers.IO) {
            val current = settings()
            val spoken = Reads.voiceId(voice())
            val hash = Reads.speechHash(article.text)
            val saver = ArticleDownload(context)
            val cached = saver.playableFile(article.id, spoken, hash)
            val local = cached ?: saver.localFile(article.id, hash, spoken)
            val downloaded = findDownloaded(Reads.mediaStoreName(article.title, spoken))
            if (cached == null && downloaded != null) {
                val copied = runCatching {
                    context.contentResolver.openInputStream(downloaded)?.use { local.writeBytes(it.readBytes()) }
                    Reads.localAudioPlayable(local.length())
                }.getOrDefault(false)
                if (!copied) {
                    return@async PreparedGrok(downloaded, emptyMap(), complete = true).also {
                        ready[article.id] = it
                        onFirst?.invoke(it)
                    }
                }
            }
            if (Reads.localAudioPlayable(local.length())) {
                return@async PreparedGrok(Uri.fromFile(local), emptyMap(), complete = true).also {
                    ready[article.id] = it
                    onFirst?.invoke(it)
                }
            }
            val account = current.accountToken
            if (account.isBlank()) error("Sign in to play saved audio.")
            val client = AccountClient()
            val stored = runCatching { client.storedArticleIndexes(account, article.id, spoken, hash) }.getOrDefault(emptyList())
            if (!Reads.storedAudioReady(stored)) {
                client.prepareArticleAudio(account, article.id, article.text, spoken, "")
            }
            val bytes = saver.fetch(account, article.id, hash, spoken) { _, _ -> }
            if (bytes == null || !saver.keepPlayable(local, bytes)) error("Could not load saved audio.")
            return@async PreparedGrok(Uri.fromFile(local), emptyMap(), complete = true).also {
                ready[article.id] = it
                onFirst?.invoke(it)
            }
        }
        loads[article.id] = job
        return job
    }

    private fun findDownloaded(name: String): Uri? {
        if (name.isBlank() || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        val uri = MediaStore.Downloads.EXTERNAL_CONTENT_URI
        val projection = arrayOf(MediaStore.Downloads._ID, MediaStore.Downloads.SIZE)
        context.contentResolver.query(
            uri,
            projection,
            "${MediaStore.Downloads.DISPLAY_NAME} = ?",
            arrayOf(name),
            "${MediaStore.Downloads.DATE_ADDED} DESC",
        )?.use { cursor ->
            val id = cursor.getColumnIndex(MediaStore.Downloads._ID)
            val size = cursor.getColumnIndex(MediaStore.Downloads.SIZE)
            while (cursor.moveToNext()) {
                if (cursor.getLong(size) < 64L) continue
                return Uri.withAppendedPath(uri, cursor.getLong(id).toString())
            }
        }
        return null
    }

    suspend fun prepare(article: ReadArticle, onLabel: (String) -> Unit) {
        val current = settings()
        if (current.accountToken.isBlank()) return
        withContext(Dispatchers.Main) { onLabel(Reads.audioProgressLabel("preparing", 0, 1)) }
        runCatching { load(article).await() }.onSuccess {
            withContext(Dispatchers.Main) { onLabel(Reads.audioProgressLabel("ready", 1, 1)) }
        }.onFailure { err ->
            if (err is kotlinx.coroutines.CancellationException) throw err
            val label = Reads.audioProgressLabel("failed", error = err.message ?: "Could not prepare audio.")
            withContext(Dispatchers.Main) { onLabel(label) }
        }
    }
}
