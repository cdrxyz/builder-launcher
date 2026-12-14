package xyz.cdr.builderlauncher.backup

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import xyz.cdr.builderlauncher.clock.Clock
import xyz.cdr.builderlauncher.clock.ClockScheduler
import xyz.cdr.builderlauncher.clock.ClockSnapshot
import xyz.cdr.builderlauncher.clock.ClockStore
import xyz.cdr.builderlauncher.data.BuilderSettings
import xyz.cdr.builderlauncher.data.HabitScheduler
import xyz.cdr.builderlauncher.data.HabitStore
import xyz.cdr.builderlauncher.data.ChatStore
import xyz.cdr.builderlauncher.data.LocalLists
import xyz.cdr.builderlauncher.data.PinnedApps
import xyz.cdr.builderlauncher.data.SettingsRepository
import xyz.cdr.builderlauncher.podcasts.PodcastsRepository
import xyz.cdr.builderlauncher.read.ReadsRepository
import xyz.cdr.builderlauncher.videos.VideosRepository
import xyz.cdr.builderlauncher.stocks.StocksRepository
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

class BackupService(
    private val context: Context,
    private val settings: SettingsRepository,
    private val lists: LocalLists,
    private val chats: ChatStore,
    private val pins: PinnedApps,
    private val stocks: StocksRepository,
    private val podcasts: PodcastsRepository,
    private val reads: ReadsRepository,
    private val videos: VideosRepository,
    private val clock: ClockStore,
    private val habits: HabitStore,
    private val s3: S3Client = S3Client(),
    private val account: AccountClient = AccountClient(),
    private val json: Json = Json {
        ignoreUnknownKeys = true
        prettyPrint = true
        encodeDefaults = true
    },
) {
    private val compactJson: Json = Json {
        ignoreUnknownKeys = true
        prettyPrint = false
        encodeDefaults = true
    }
    private val applyingCount = AtomicInteger(0)
    @Volatile private var dirty = false
    @Volatile private var lastPullAtEpochMs = 0L
    @Volatile private var lastStamp: String? = null
    private val syncLock = ReentrantLock()
    private val refreshLock = Any()

    init {
        cleanupShareCache()
    }

    enum class SyncOutcome {
        NONE,
        PUSHED,
        PULLED,
        PULLED_MEDIA,
    }

    private data class UploadResult(
        val message: String,
        val pulledMedia: Boolean = false,
    )

    fun document(nowMs: Long = System.currentTimeMillis()): BackupDocument {
        val snap = clock.snapshot()
        val current = settings.settings.value
        val droppedItems = lists.deletedIds.value.toHashSet()
        val droppedChats = chats.deletedIds.value.toHashSet()
        val droppedAlarms = snap.deletedAlarmIds.toHashSet()
        val droppedZones = snap.deletedZoneIds.toHashSet()
        return BackupDocument(
            exportedAt = nowMs,
            items = lists.items.value.filterNot { it.id in droppedItems },
            deletedIds = lists.deletedIds.value,
            chats = chats.threads.value.filterNot { it.id in droppedChats },
            deletedChatIds = chats.deletedIds.value,
            pins = pins.packages.value,
            pinChanges = pins.changes.value,
            watchlist = stocks.watch.value,
            deletedWatchAt = stocks.deletedWatchAt.value,
            podcasts = podcasts.exportBackup(),
            reads = reads.exportBackup(),
            videos = videos.exportBackup(),
            alarms = snap.alarms.filterNot { it.id in droppedAlarms },
            zones = snap.zones.filterNot { it.id in droppedZones },
            deletedZoneIds = snap.deletedZoneIds,
            habits = habits.state.value.habits,
            habitMarks = habits.state.value.marks,
            deletedHabitIds = habits.state.value.deletedIds,
            settings = BackupSettings.from(current, includeApiKey = current.backupIncludeAiCredentials),
            deletedAlarmIds = snap.deletedAlarmIds,
        )
    }

    fun encode(document: BackupDocument): String = json.encodeToString(document)

    fun decode(text: String): BackupDocument = BackupStamps.decodeDocument(text, json)

    fun upload(nowMs: Long = System.currentTimeMillis()): String = syncLock.withLock {
        uploadLocked(nowMs).message
    }

    private fun uploadLocked(nowMs: Long): UploadResult {
        val s = settings.settings.value
        if (s.accountToken.isNotBlank()) return syncUp(nowMs)
        requireReady(s)
        val remote = try {
            val blob = s3.get(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey, nowMs)
            decode(BackupCrypto.decrypt(blob, s.s3EncryptionKey).decodeToString())
        } catch (e: IllegalStateException) {
            if (e.message == "No backup in that bucket") null else throw e
        }
        val local = document(nowMs = nowMs)
        val merged = BackupMerge.join(local, remote).copy(exportedAt = maxOf(nowMs, local.exportedAt))
        val plain = encode(merged).toByteArray(Charsets.UTF_8)
        val blob = BackupCrypto.encrypt(plain, s.s3EncryptionKey)
        s3.put(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey, blob, nowMs)
        var pulledMedia = false
        if (remote != null && stampOf(merged) != stampOf(local)) {
            val live = document(nowMs = System.currentTimeMillis())
            val toApply = BackupMerge.join(live, merged)
            pulledMedia = mediaChanged(live, toApply)
            apply(toApply)
        }
        settings.markBackup(nowMs)
        rememberSynced()
        return UploadResult("Uploaded encrypted backup", pulledMedia)
    }

    fun restore(): String = syncLock.withLock {
        val s = settings.settings.value
        if (s.accountToken.isNotBlank()) return@withLock syncDown()
        requireReady(s)
        val blob = s3.get(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey)
        val plain = BackupCrypto.decrypt(blob, s.s3EncryptionKey)
        val remote = decode(plain.decodeToString())
        apply(remote)
        settings.markBackup(System.currentTimeMillis())
        rememberSynced()
        "Restored ${summary(remote)}"
    }

    fun joinWaitlist(email: String): String {
        account.joinWaitlist(email)
        return "You are on the waitlist."
    }

    fun signup(email: String, password: String, code: String): String {
        val session = account.signup(email, password, code)
        saveSession(session, clearError = true)
        resetSyncState()
        return "Created ${session.email}"
    }

    fun login(email: String, password: String): String {
        val session = account.login(email, password)
        saveSession(session, clearError = true)
        resetSyncState()
        return "Signed in as ${session.email}"
    }

    fun logout(): String {
        val s = settings.settings.value
        if (s.accountToken.isNotBlank() || s.accountRefresh.isNotBlank()) account.logout(s.accountToken, s.accountRefresh)
        settings.update {
            it.copy(
                accountEmail = "",
                accountToken = "",
                accountRefresh = "",
                lastSyncError = "",
                lastSyncErrorAtEpochMs = 0L,
            )
        }
        resetSyncState()
        return "Signed out"
    }

    private fun resetSyncState() {
        lastPullAtEpochMs = 0L
        lastStamp = null
        dirty = false
    }

    private fun saveSession(session: AccountSession, clearError: Boolean = false) {
        settings.update {
            it.copy(
                accountEmail = session.email.ifBlank { it.accountEmail },
                accountToken = session.token,
                accountRefresh = session.refreshToken.ifBlank { it.accountRefresh },
                lastSyncError = if (clearError) "" else it.lastSyncError,
                lastSyncErrorAtEpochMs = if (clearError) 0L else it.lastSyncErrorAtEpochMs,
            )
        }
    }

    fun <T> withAccount(block: (String) -> T): T {
        val token = settings.settings.value.accountToken
        try {
            return block(token)
        } catch (err: IllegalStateException) {
            if (!AccountRefresh.shouldRetry(err.message, settings.settings.value.accountRefresh)) throw err
            val nextToken = synchronized(refreshLock) {
                val latest = settings.settings.value
                if (latest.accountToken.isNotBlank() && latest.accountToken != token) {
                    latest.accountToken
                } else {
                    if (!AccountRefresh.shouldRetry(err.message, latest.accountRefresh)) throw err
                    val next = try {
                        account.refresh(latest.accountRefresh)
                    } catch (refreshErr: IllegalStateException) {
                        if (AccountRefresh.isExpired(refreshErr.message)) {
                            // The refresh token is dead: no auto sync can ever succeed again.
                            // Drop the tokens (keep the email for the sign-in form) so the
                            // settings screen stops claiming a live session.
                            settings.update { it.copy(accountToken = "", accountRefresh = "") }
                            throw IllegalStateException("Session expired. Sign in again to resume sync.", refreshErr)
                        }
                        throw refreshErr
                    }
                    saveSession(next)
                    next.token
                }
            }
            return block(nextToken)
        }
    }

    private fun syncUp(nowMs: Long): UploadResult {
        val remote = withAccount { account.getVault(it) }
        if (remote.revision > 0 && remote.document == null) {
            error("Could not read the account snapshot. Nothing was uploaded.")
        }
        val local = document(nowMs = System.currentTimeMillis())
        val merged = BackupMerge.join(local, remote.document).copy(exportedAt = maxOf(nowMs, local.exportedAt))
        val returned = withAccount { account.putVault(it, merged) }
        val serverDoc = returned.document ?: merged
        val contentChanged = stampOf(serverDoc) != stampOf(local)
        var pulledMedia = false
        if (contentChanged) {
            val live = document(nowMs = System.currentTimeMillis())
            val toApply = BackupMerge.join(live, serverDoc)
            pulledMedia = mediaChanged(live, toApply)
            apply(toApply)
        }
        settings.markBackup(System.currentTimeMillis())
        rememberSynced()
        return UploadResult("Synced to builder.cdr.xyz", pulledMedia)
    }

    fun mergeAccount(): String = syncLock.withLock {
        val outcome = pullAccount(System.currentTimeMillis())
        val changed = outcome == SyncOutcome.PULLED || outcome == SyncOutcome.PULLED_MEDIA
        if (changed) "Merged with builder.cdr.xyz" else "Already matched builder.cdr.xyz"
    }

    private fun syncDown(): String {
        val remote = withAccount { account.getVault(it) }
        if (remote.revision > 0 && remote.document == null) {
            error("Could not read the account snapshot. Nothing was uploaded.")
        }
        val remoteDoc = remote.document ?: return "No cloud snapshot yet. Sync now to upload this phone."
        apply(remoteDoc)
        settings.markBackup(System.currentTimeMillis())
        rememberSynced()
        return "Restored ${summary(remoteDoc)}"
    }

    fun apply(doc: BackupDocument) {
        applyingCount.incrementAndGet()
        try {
            val dropItems = doc.deletedIds.toSet()
            lists.replaceAll(doc.items.filterNot { it.id in dropItems }, doc.deletedIds)
            val dropChats = doc.deletedChatIds.toSet()
            chats.replaceAll(doc.chats.filterNot { it.id in dropChats }, doc.deletedChatIds)
            pins.replaceAll(doc.pins, doc.pinChanges)
            stocks.replaceAll(doc.watchlist, doc.deletedWatchAt)
            podcasts.importBackup(doc.podcasts)
            reads.importBackup(doc.reads)
            videos.importBackup(doc.videos)
            val drop = doc.deletedAlarmIds.toSet()
            val dropZones = doc.deletedZoneIds.toSet()
            clock.replaceFromBackup(
                Clock.keepLocalTimers(
                    clock.snapshot(),
                    ClockSnapshot(
                        alarms = doc.alarms.filterNot { it.id in drop },
                        zones = doc.zones.filterNot { it.id in dropZones },
                        deletedAlarmIds = doc.deletedAlarmIds,
                        deletedZoneIds = doc.deletedZoneIds,
                    ),
                ),
            )
            ClockScheduler.reconcile(context, clock)
            val dropHabits = doc.deletedHabitIds.toSet()
            habits.replaceAll(
                doc.habits.filterNot { it.id in dropHabits },
                doc.habitMarks.filterNot { it.habitId in dropHabits },
                doc.deletedHabitIds,
            )
            HabitScheduler.reconcile(context, habits)
            settings.applyBackup(doc.settings)
        } finally {
            applyingCount.decrementAndGet()
        }
    }

    fun localWrites(): Flow<Unit> = merge(
        lists.items.drop(1).map { },
        lists.deletedIds.drop(1).map { },
        chats.threads.drop(1).map { },
        chats.deletedIds.drop(1).map { },
        pins.packages.drop(1).map { },
        pins.changes.drop(1).map { },
        stocks.watch.drop(1).map { },
        stocks.deletedWatchAt.drop(1).map { },
        podcasts.shows.drop(1).map { },
        podcasts.deletedShowAt.drop(1).map { },
        podcasts.progress.drop(1).map { },
        podcasts.playbackSpeed.drop(1).map { },
        podcasts.skipSilence.drop(1).map { },
        reads.articles.drop(1).map { },
        reads.progress.drop(1).map { },
        reads.speed.drop(1).map { },
        reads.voice.drop(1).map { },
        videos.videos.drop(1).map { },
        videos.progress.drop(1).map { },
        videos.channels.drop(1).map { },
        clock.state.map { it.alarms to it.zones }.distinctUntilChanged().drop(1).map { },
        habits.state.drop(1).map { },
        settings.settings.drop(1).map { },
    )

    fun markLocalChange() {
        if (applyingCount.get() > 0) return
        val stamp = contentStamp()
        if (stamp == lastStamp) return
        dirty = true
    }

    fun tickAuto(nowMs: Long = System.currentTimeMillis()): SyncOutcome {
        val s = settings.settings.value
        if (!BackupAuto.ready(s.accountToken, s3Ready(s))) return SyncOutcome.NONE
        val action = BackupAuto.action(
            frequency = s.backupFrequency,
            dirty = dirty,
            lastBackupAtEpochMs = s.lastBackupAtEpochMs,
            lastPullAtEpochMs = lastPullAtEpochMs,
            nowMs = nowMs,
            ready = true,
        )
        if (action == BackupAuto.Action.NONE) return SyncOutcome.NONE
        if (!syncLock.tryLock()) return SyncOutcome.NONE
        return try {
            when (action) {
                BackupAuto.Action.PUSH -> {
                    val result = uploadLocked(nowMs)
                    lastPullAtEpochMs = nowMs
                    if (result.pulledMedia) SyncOutcome.PULLED_MEDIA else SyncOutcome.PUSHED
                }
                BackupAuto.Action.PULL -> {
                    val outcome = pullIfNewer(nowMs)
                    lastPullAtEpochMs = nowMs
                    val stillEmpty = settings.settings.value.lastBackupAtEpochMs <= 0L
                    if (outcome == SyncOutcome.NONE && stillEmpty) {
                        val result = uploadLocked(nowMs)
                        if (result.pulledMedia) SyncOutcome.PULLED_MEDIA else SyncOutcome.PUSHED
                    } else {
                        outcome
                    }
                }
                BackupAuto.Action.NONE -> SyncOutcome.NONE
            }
        } catch (err: Exception) {
            settings.markSyncError(err.message ?: "Sync failed", nowMs)
            SyncOutcome.NONE
        } finally {
            syncLock.unlock()
        }
    }

    suspend fun hydrateMedia() = coroutineScope {
        val refreshPodcasts = async { podcasts.refreshAll() }
        val refreshStocks = async { stocks.refreshQuotes() }
        refreshPodcasts.await()
        refreshStocks.await()
    }

    fun cleanupShareCache() {
        runCatching {
            val dir = File(context.cacheDir, "backups")
            if (dir.isDirectory) {
                dir.listFiles()?.forEach { child ->
                    if (child.isFile) child.delete()
                }
            }
        }
    }

    fun buildUnencryptedShareIntent(): Intent {
        cleanupShareCache()
        val text = encode(document())
        val dir = File(context.cacheDir, "backups").apply { mkdirs() }
        val file = File(dir, "builder-launcher.json")
        file.writeText(text)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        val send = Intent(Intent.ACTION_SEND)
            .setType("application/json")
            .putExtra(Intent.EXTRA_STREAM, uri)
            .putExtra(Intent.EXTRA_SUBJECT, "Builder Launcher backup")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return Intent.createChooser(send, "Share backup")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    fun shareUnencrypted() {
        context.startActivity(buildUnencryptedShareIntent())
    }

    private fun pullIfNewer(nowMs: Long): SyncOutcome {
        val s = settings.settings.value
        return if (s.accountToken.isNotBlank()) pullAccount(nowMs) else pullS3(nowMs)
    }

    private fun pullAccount(nowMs: Long): SyncOutcome = pullFrom(
        nowMs = nowMs,
        fetchRemote = { withAccount { account.getVault(it) }.document },
        pushRemote = { doc -> withAccount { account.putVault(it, doc) }.document },
    )

    private fun pullS3(nowMs: Long): SyncOutcome {
        val s = settings.settings.value
        return pullFrom(
            nowMs = nowMs,
            fetchRemote = {
                val blob = try {
                    s3.get(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey, nowMs)
                } catch (e: IllegalStateException) {
                    if (e.message == "No backup in that bucket") null else throw e
                }
                blob?.let { decode(BackupCrypto.decrypt(it, s.s3EncryptionKey).decodeToString()) }
            },
            pushRemote = { doc ->
                val plain = encode(doc).toByteArray(Charsets.UTF_8)
                val outBlob = BackupCrypto.encrypt(plain, s.s3EncryptionKey)
                s3.put(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey, outBlob, nowMs)
                null
            },
        )
    }

    private fun pullFrom(
        nowMs: Long,
        fetchRemote: () -> BackupDocument?,
        pushRemote: (BackupDocument) -> BackupDocument?,
    ): SyncOutcome {
        val s = settings.settings.value
        val remote = fetchRemote() ?: return SyncOutcome.NONE
        val local = document(nowMs)
        val localKey = stampOf(local)
        val remoteKey = stampOf(remote)
        val merged = BackupMerge.join(local, remote)
        val mergedKey = stampOf(merged)
        val outcome = BackupAuto.pullOutcome(localKey, remoteKey, mergedKey)
        if (outcome == BackupAuto.Outcome.MATCHED) {
            if (remote.exportedAt > s.lastBackupAtEpochMs) settings.markBackup(remote.exportedAt)
            rememberSynced()
            return SyncOutcome.NONE
        }
        val stamped = merged.copy(exportedAt = maxOf(nowMs, remote.exportedAt, local.exportedAt))
        if (outcome == BackupAuto.Outcome.PUSH_LOCAL) {
            // Local changes that never rode a push (dirty flag lost, process restart).
            val serverDoc = pushRemote(stamped)
            if (serverDoc != null && stampOf(serverDoc) != stampOf(stamped)) {
                val live = document(nowMs = System.currentTimeMillis())
                val toApply = BackupMerge.join(live, serverDoc)
                val pulledMedia = mediaChanged(live, toApply)
                apply(toApply)
                settings.markBackup(maxOf(stamped.exportedAt, serverDoc.exportedAt))
                rememberSynced()
                return if (pulledMedia) SyncOutcome.PULLED_MEDIA else SyncOutcome.PULLED
            }
            settings.markBackup(stamped.exportedAt)
            rememberSynced()
            return SyncOutcome.PUSHED
        }
        // Re-join live state at apply time: a chat reply (or any local write)
        // that landed after the snapshot above must not be clobbered by this
        // pull. Mirrors syncUp's apply(join(document(now), serverDoc)).
        val live = document(nowMs = System.currentTimeMillis())
        val toApply = BackupMerge.join(live, stamped)
        var pulledMedia = mediaChanged(live, toApply)
        apply(toApply)
        if (mergedKey != remoteKey) {
            val serverDoc = pushRemote(stamped)
            if (serverDoc != null && stampOf(serverDoc) != stampOf(stamped)) {
                val live2 = document(nowMs = System.currentTimeMillis())
                val toApply2 = BackupMerge.join(live2, serverDoc)
                pulledMedia = pulledMedia || mediaChanged(live2, toApply2)
                apply(toApply2)
            }
        }
        settings.markBackup(stamped.exportedAt)
        rememberSynced()
        return if (pulledMedia) SyncOutcome.PULLED_MEDIA else SyncOutcome.PULLED
    }

    private fun contentStamp(): String = stampOf(document(0L))

    private fun stampOf(document: BackupDocument): String =
        compactJson.encodeToString(document.slimForAccount().copy(exportedAt = 0L))

    private fun rememberSynced() {
        lastStamp = contentStamp()
        dirty = false
    }

    private fun s3Ready(s: BuilderSettings): Boolean =
        S3Signer.ready(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey, s.s3EncryptionKey)

    fun maybeUpload(nowMs: Long = System.currentTimeMillis()): String? {
        val s = settings.settings.value
        if (s.backupFrequency == BackupFrequency.AUTO) return null
        if (!s.backupFrequency.due(nowMs, s.lastBackupAtEpochMs)) return null
        if (s.accountToken.isBlank() && !S3Signer.ready(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey, s.s3EncryptionKey)) {
            return null
        }
        if (!syncLock.tryLock()) return null
        return try {
            runCatching { uploadLocked(nowMs).message }.getOrElse { it.message }
        } finally {
            syncLock.unlock()
        }
    }

    fun probe(): S3Access.Done {
        val s = settings.settings.value
        if (!S3Signer.credentialsReady(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey)) {
            return S3AccessReport.missingFields()
        }
        return s3.probe(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey, s.s3EncryptionKey)
    }

    companion object {
        const val OVERWRITE_WARNING =
            "This will overwrite any local data on this device (todos, notes, chats, pins, stocks, podcasts, articles, alarms, and settings). OAuth tokens on this phone stay unless the snapshot includes them. Continue?"

        internal fun mediaChanged(before: BackupDocument, after: BackupDocument): Boolean {
            if (before.podcasts.shows.size != after.podcasts.shows.size ||
                before.watchlist.size != after.watchlist.size
            ) {
                return true
            }
            val beforeShows = before.podcasts.shows.mapTo(HashSet(before.podcasts.shows.size)) { it.feedUrl.lowercase() }
            val afterShows = after.podcasts.shows.mapTo(HashSet(after.podcasts.shows.size)) { it.feedUrl.lowercase() }
            if (beforeShows != afterShows) return true
            val beforeWatch = before.watchlist.mapTo(HashSet(before.watchlist.size)) { it.symbol.uppercase() }
            val afterWatch = after.watchlist.mapTo(HashSet(after.watchlist.size)) { it.symbol.uppercase() }
            return beforeWatch != afterWatch
        }

        fun lastBackupLabel(epochMs: Long): String {
            if (epochMs <= 0L) return "never"
            val fmt = SimpleDateFormat("d MMM HH:mm", Locale.getDefault())
            return fmt.format(Date(epochMs))
        }

        fun lastSyncErrorLabel(error: String, atEpochMs: Long): String {
            if (error.isBlank()) return ""
            return "Sync failed: $error (${lastBackupLabel(atEpochMs)})"
        }

        private fun requireReady(s: BuilderSettings) {
            if (!S3Signer.ready(s.s3Endpoint, s.s3Bucket, s.s3AccessKey, s.s3SecretKey, s.s3EncryptionKey)) {
                throw IllegalStateException("S3 endpoint, bucket, keys, and encryption key are required")
            }
        }

        private fun summary(doc: BackupDocument): String {
            val parts = mutableListOf<String>()
            if (doc.items.isNotEmpty()) parts += "${doc.items.size} items"
            if (doc.chats.isNotEmpty()) parts += "${doc.chats.size} chats"
            if (doc.pins.isNotEmpty()) parts += "${doc.pins.size} pins"
            if (doc.watchlist.isNotEmpty()) parts += "${doc.watchlist.size} tickers"
            if (doc.podcasts.shows.isNotEmpty()) parts += "${doc.podcasts.shows.size} podcasts"
            if (doc.reads.articles.isNotEmpty()) parts += "${doc.reads.articles.size} articles"
            if (doc.videos.videos.isNotEmpty()) parts += "${doc.videos.videos.size} videos"
            if (doc.alarms.isNotEmpty()) parts += "${doc.alarms.size} alarms"
            if (doc.habits.isNotEmpty()) parts += "${doc.habits.size} habits"
            if (parts.isEmpty()) return "settings"
            return parts.joinToString(", ")
        }
    }
}

