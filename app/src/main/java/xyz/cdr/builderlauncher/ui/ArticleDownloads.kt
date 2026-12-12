package xyz.cdr.builderlauncher.ui

import android.content.Context
import android.widget.Toast
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import xyz.cdr.builderlauncher.backup.AccountClient
import xyz.cdr.builderlauncher.backup.AccountSync
import xyz.cdr.builderlauncher.backup.BackupService
import xyz.cdr.builderlauncher.data.BuilderSettings
import xyz.cdr.builderlauncher.read.ArticleDownload
import xyz.cdr.builderlauncher.read.ReadArticle
import xyz.cdr.builderlauncher.read.Reads

internal class ArticleDownloads(
    private val context: Context,
    private val scope: CoroutineScope,
    private val settings: () -> BuilderSettings,
    private val audio: () -> Map<String, String>,
    private val setAudio: (Map<String, String>) -> Unit,
    private val transfers: () -> Map<String, Pair<Long, Long>>,
    private val setTransfers: (Map<String, Pair<Long, Long>>) -> Unit,
    private val downloaded: () -> Set<String>,
    private val setDownloaded: (Set<String>) -> Unit,
    private val prepare: (ReadArticle, Boolean) -> Unit,
    private val voice: () -> String = { Reads.GROK_VOICE },
    private val backup: BackupService? = null,
) {
    private val accountClient = AccountClient()

    private fun <T> withAccountToken(block: (String) -> T): T {
        val svc = backup
        return if (svc != null) svc.withAccount(block) else block(settings().accountToken)
    }

    fun label(id: String): String {
        val transfer = transfers()[id]
        return Reads.articleDownloadLabel(audio()[id].orEmpty(), transfer?.first ?: -1L, transfer?.second ?: 0L)
    }

    fun isDownloaded(id: String): Boolean = id in downloaded()

    fun retry(article: ReadArticle, force: Boolean = false) {
        setTransfers(transfers() - article.id)
        setAudio(audio() - article.id)
        prepare(article, force)
    }

    fun probe(article: ReadArticle) {
        scope.launch(Dispatchers.IO) {
            val hash = Reads.speechHash(article.text)
            val spoken = Reads.voiceId(voice())
            val saver = ArticleDownload(context)
            val kept = saver.onDevice(article.id, spoken, hash, article.title)
            val current = audio()[article.id].orEmpty()
            val stored = if (kept) false else runCatching {
                if (settings().accountToken.isBlank()) return@runCatching false
                Reads.storedAudioReady(
                    withAccountToken { token ->
                        accountClient.storedArticleIndexes(token, article.id, spoken, hash)
                    },
                )
            }.getOrDefault(false)
            val ready = Reads.deviceFileCountsAsReady(kept, current) ||
                (Reads.shouldProbeStoredAudio(current) && stored)
            if (!kept && !ready) return@launch
            withContext(Dispatchers.Main) {
                if (kept) setDownloaded(downloaded() + article.id)
                if (!Reads.shouldProbeStoredAudio(audio()[article.id].orEmpty())) return@withContext
                if (ready) setAudio(audio() + (article.id to Reads.audioProgressLabel("ready", 1, 1)))
            }
        }
    }

    fun queue(article: ReadArticle) {
        if (article.id in transfers() || article.id in downloaded()) return
        setTransfers(transfers() + (article.id to (0L to 0L)))
        scope.launch(Dispatchers.IO) {
            val hash = Reads.speechHash(article.text)
            val spoken = Reads.voiceId(voice())
            val saver = ArticleDownload(context)
            val local = saver.localFile(article.id, hash, spoken)
            val stored = runCatching {
                if (settings().accountToken.isBlank()) return@runCatching false
                Reads.storedAudioReady(
                    withAccountToken { token ->
                        accountClient.storedArticleIndexes(token, article.id, spoken, hash)
                    },
                )
            }.getOrDefault(false)
            if (local.length() < 64L && saver.playableFile(article.id, spoken, hash) == null && !stored) {
                withContext(Dispatchers.Main) {
                    setTransfers(transfers() - article.id)
                    prepare(article, false)
                }
                return@launch
            }
            val playable = saver.playableFile(article.id, spoken, hash)
            val bytes = if (playable != null) {
                playable.readBytes()
            } else {
                runCatching {
                    withAccountToken { token ->
                        saver.fetch(token, article.id, hash, spoken) { received, total ->
                            scope.launch(Dispatchers.Main) {
                                setTransfers(transfers() + (article.id to (received to total)))
                            }
                        }
                    }
                }.getOrNull()
            }
            val saved = bytes != null && saver.keepPlayable(local, bytes) && saver.save(Reads.mediaStoreName(article.title, spoken), bytes)
            withContext(Dispatchers.Main) {
                setTransfers(transfers() - article.id)
                if (saved) {
                    setAudio(audio() + (article.id to Reads.audioProgressLabel("ready", 1, 1)))
                    setDownloaded(downloaded() + article.id)
                    Toast.makeText(context, "Downloaded", Toast.LENGTH_SHORT).show()
                } else {
                    Toast.makeText(context, "Download failed", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }
}

@Composable
internal fun rememberArticleDownloads(
    articles: List<ReadArticle>,
    audio: Map<String, String>,
    setAudio: (Map<String, String>) -> Unit,
    prepare: (ReadArticle, Boolean) -> Unit,
    context: Context,
    scope: CoroutineScope,
    settings: () -> BuilderSettings,
    voice: () -> String = { Reads.GROK_VOICE },
    backup: BackupService? = null,
): ArticleDownloads {
    var transfers by remember { mutableStateOf<Map<String, Pair<Long, Long>>>(emptyMap()) }
    var saved by remember { mutableStateOf<Set<String>>(emptySet()) }
    val audioNow = remember { mutableStateOf(audio) }
    audioNow.value = audio
    val resolvedBackup = remember(context, backup) {
        backup ?: runCatching { AccountSync.stores(context).backup }.getOrNull()
    }
    val downloads = remember(context, scope, resolvedBackup) {
        ArticleDownloads(
            context = context,
            scope = scope,
            settings = settings,
            audio = { audioNow.value },
            setAudio = setAudio,
            transfers = { transfers },
            setTransfers = { transfers = it },
            downloaded = { saved },
            setDownloaded = { saved = it },
            prepare = prepare,
            voice = voice,
            backup = resolvedBackup,
        )
    }
    val currentVoice = Reads.voiceId(voice())
    LaunchedEffect(articles, currentVoice) {
        articles.forEach { downloads.probe(it) }
    }
    return downloads
}
