package xyz.cdr.builderlauncher.backup

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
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
import xyz.cdr.builderlauncher.data.SharedStore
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
    private val shared: SharedStore? = null,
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

    fun document(nowMs: Long = System.currentTimeMillis()): BackupDocument {
        val snap = clock.snapshot()
        val current = settings.settings.value
        return BackupDocument(
            exportedAt = nowMs,
            items = lists.items.value.filterNot { it.id in lists.deletedIds.value.toSet() },
            deletedIds = lists.deletedIds.value,
            taskLists = lists.taskLists.value.filterNot { it.id in lists.deletedTaskListIds.value.toSet() },
            deletedTaskListIds = lists.deletedTaskListIds.value,
            chats = chats.threads.value.filterNot { it.id in chats.deletedIds.value.toSet() },
            deletedChatIds = chats.deletedIds.value,
            pins = pins.packages.value,
            pinChanges = pins.changes.value,
            watchlist = stocks.watch.value,
            deletedWatchAt = stocks.deletedWatchAt.value,
            podcasts = podcasts.exportBackup(),
            reads = reads.exportBackup(),
            videos = videos.exportBackup(),
            alarms = snap.alarms.filterNot { it.id in snap.deletedAlarmIds.toSet() },
            zones = snap.zones.filterNot { it.id in snap.deletedZoneIds.toSet() },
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
        uploadLocked(nowMs)
    }

    private fun uploadLocked(nowMs: Long): String {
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
        if (remote != null) {
            apply(BackupMerge.join(document(nowMs = System.currentTimeMillis()), merged))
        }
        settings.markBackup(nowMs)
        rememberSynced()
        return "Uploaded encrypted backup"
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
        require(password.length in 8..128) { "Password must be 8–128 characters" }
        val kdfSalt = VaultCrypto.randomSaltHex()
        val vaultKey = VaultCrypto.randomVaultKey()
        val derived = VaultCrypto.derivePasswordKeys(password, kdfSalt, VaultCrypto.KDF_ITERATIONS)
        val wrappedVaultKey = VaultCrypto.wrapVaultKey(vaultKey, derived.kek)
        val session = account.signupV2(
            email = email,
            code = code,
            authKey = derived.authKey,
            kdfSalt = kdfSalt,
            kdfIterations = VaultCrypto.KDF_ITERATIONS,
            wrappedVaultKey = wrappedVaultKey,
        )
        saveSession(session, vaultKeyB64 = VaultCrypto.bytesToBase64(vaultKey), clearError = true)
        resetSyncState()
        return "Created ${session.email}"
    }

    fun login(email: String, password: String): String {
        require(password.length in 8..128) { "Password must be 8–128 characters" }
        val params = account.authParams(email)
        val session: AccountSession
        val vaultKeyB64: String
        if (params.authVersion >= 2) {
            val derived = VaultCrypto.derivePasswordKeys(password, params.kdfSalt, params.kdfIterations)
            session = account.loginV2(email, derived.authKey)
            val vaultKey = VaultCrypto.unwrapVaultKey(session.wrappedVaultKey, derived.kek)
            vaultKeyB64 = VaultCrypto.bytesToBase64(vaultKey)
        } else {
            // Staged rollout: keep existing v1 accounts on v1 during login so un-updated
            // native clients aren't locked out. Users opt in via "Enable E2EE" once ready.
            session = account.login(email, password)
            vaultKeyB64 = ""
        }
        saveSession(session, vaultKeyB64 = vaultKeyB64, clearError = true)
        resetSyncState()
        return "Signed in as ${session.email}"
    }

    data class PendingE2eeUpgrade(
        val vaultKey: ByteArray,
        val recoveryKey: String,
        val recoveryAuthKey: String,
        val recoveryWrappedKey: String,
    )

    fun prepareE2eeUpgrade(): PendingE2eeUpgrade {
        val vaultKey = VaultCrypto.randomVaultKey()
        val bundle = VaultCrypto.generateRecoveryBundle(vaultKey)
        return PendingE2eeUpgrade(
            vaultKey = vaultKey,
            recoveryKey = bundle.recoveryKey,
            recoveryAuthKey = bundle.recoveryAuthKey,
            recoveryWrappedKey = bundle.recoveryWrappedKey,
        )
    }

    fun exportBackupJsonText(): String = encode(document())

    fun completeE2eeUpgrade(password: String, pending: PendingE2eeUpgrade): String {
        require(password.length in 8..128) { "Password must be 8–128 characters" }
        val kdfSalt = VaultCrypto.randomSaltHex()
        val derived = VaultCrypto.derivePasswordKeys(password, kdfSalt, VaultCrypto.KDF_ITERATIONS)
        val wrappedVaultKey = VaultCrypto.wrapVaultKey(pending.vaultKey, derived.kek)
        val upgraded = withAccount { token ->
            account.upgradeAccount(
                token = token,
                currentPassword = password,
                authKey = derived.authKey,
                kdfSalt = kdfSalt,
                kdfIterations = VaultCrypto.KDF_ITERATIONS,
                wrappedVaultKey = wrappedVaultKey,
                recoveryAuthKey = pending.recoveryAuthKey,
                recoveryWrappedKey = pending.recoveryWrappedKey,
            )
        }
        settings.update {
            it.copy(
                accountAuthVersion = 2,
                accountVaultKey = VaultCrypto.bytesToBase64(pending.vaultKey),
                accountHasRecoveryKey = upgraded.hasRecoveryKey,
                lastSyncError = "",
                lastSyncErrorAtEpochMs = 0L,
            )
        }
        return "Private vault encrypted"
    }

    fun unlockOrUpgrade(password: String): String {
        require(password.length in 8..128) { "Password must be 8–128 characters" }
        val me = withAccount { account.me(it) }
        val vaultKeyB64: String
        val hasRecovery: Boolean
        if (me.authVersion >= 2) {
            val derived = VaultCrypto.derivePasswordKeys(password, me.kdfSalt, me.kdfIterations)
            val vaultKey = VaultCrypto.unwrapVaultKey(me.wrappedVaultKey, derived.kek)
            vaultKeyB64 = VaultCrypto.bytesToBase64(vaultKey)
            hasRecovery = me.hasRecoveryKey
        } else {
            val kdfSalt = VaultCrypto.randomSaltHex()
            val vaultKey = VaultCrypto.randomVaultKey()
            val derived = VaultCrypto.derivePasswordKeys(password, kdfSalt, VaultCrypto.KDF_ITERATIONS)
            val wrappedVaultKey = VaultCrypto.wrapVaultKey(vaultKey, derived.kek)
            val upgraded = withAccount { token ->
                account.upgradeAccount(
                    token = token,
                    currentPassword = password,
                    authKey = derived.authKey,
                    kdfSalt = kdfSalt,
                    kdfIterations = VaultCrypto.KDF_ITERATIONS,
                    wrappedVaultKey = wrappedVaultKey,
                )
            }
            vaultKeyB64 = VaultCrypto.bytesToBase64(vaultKey)
            hasRecovery = upgraded.hasRecoveryKey
        }
        settings.update {
            it.copy(
                accountAuthVersion = 2,
                accountVaultKey = vaultKeyB64,
                accountHasRecoveryKey = hasRecovery,
                lastSyncError = "",
                lastSyncErrorAtEpochMs = 0L,
            )
        }
        return if (me.authVersion >= 2) "Vault unlocked" else "Private vault encrypted"
    }

    fun generateRecoveryKey(): String {
        val keyB64 = settings.settings.value.accountVaultKey
        if (keyB64.isBlank()) error("Unlock your encrypted vault first.")
        val vaultKey = VaultCrypto.base64ToBytes(keyB64)
        val bundle = VaultCrypto.generateRecoveryBundle(vaultKey)
        withAccount { token ->
            account.saveRecoveryKey(token, bundle.recoveryAuthKey, bundle.recoveryWrappedKey)
        }
        settings.update { it.copy(accountHasRecoveryKey = true) }
        return bundle.recoveryKey
    }

    fun recoverWithKey(email: String, recoveryKey: String, newPassword: String): String {
        require(newPassword.length in 8..128) { "New password must be 8–128 characters" }
        val derivedRec = VaultCrypto.deriveRecoveryKeys(recoveryKey)
        val params = account.recoveryParams(email, derivedRec.recoveryAuthKey)
        val vaultKey = VaultCrypto.unwrapVaultKey(params.recoveryWrappedKey, derivedRec.recoveryKek)
        val kdfSalt = VaultCrypto.randomSaltHex()
        val derivedPass = VaultCrypto.derivePasswordKeys(newPassword, kdfSalt, VaultCrypto.KDF_ITERATIONS)
        val wrappedVaultKey = VaultCrypto.wrapVaultKey(vaultKey, derivedPass.kek)
        val session = account.recoverAccount(
            email = email,
            recoveryAuthKey = derivedRec.recoveryAuthKey,
            authKey = derivedPass.authKey,
            kdfSalt = kdfSalt,
            kdfIterations = VaultCrypto.KDF_ITERATIONS,
            wrappedVaultKey = wrappedVaultKey,
        )
        saveSession(session, vaultKeyB64 = VaultCrypto.bytesToBase64(vaultKey), clearError = true)
        resetSyncState()
        return "Recovered ${session.email}"
    }

    fun logout(): String {
        val s = settings.settings.value
        if (s.accountToken.isNotBlank() || s.accountRefresh.isNotBlank()) account.logout(s.accountToken, s.accountRefresh)
        settings.update {
            it.copy(
                accountEmail = "",
                accountToken = "",
                accountRefresh = "",
                accountAuthVersion = 1,
                accountVaultKey = "",
                accountHasRecoveryKey = false,
                lastSyncError = "",
                lastSyncErrorAtEpochMs = 0L,
            )
        }
        resetSyncState()
        shared?.clear()
        return "Signed out"
    }

    private fun resetSyncState() {
        lastPullAtEpochMs = 0L
        lastStamp = null
        dirty = false
    }

    private fun saveSession(
        session: AccountSession,
        vaultKeyB64: String? = null,
        clearError: Boolean = false,
    ) {
        settings.update {
            it.copy(
                accountEmail = session.email.ifBlank { it.accountEmail },
                accountToken = session.token.ifBlank { it.accountToken },
                accountRefresh = session.refreshToken.ifBlank { it.accountRefresh },
                accountAuthVersion = if (session.authVersion > 0) session.authVersion else it.accountAuthVersion,
                accountVaultKey = vaultKeyB64 ?: it.accountVaultKey,
                accountHasRecoveryKey = session.hasRecoveryKey || (vaultKeyB64 == null && it.accountHasRecoveryKey),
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

    private fun decodeEnvelope(env: VaultEnvelope): BackupDocument? {
        if (env.encrypted) {
            val keyB64 = settings.settings.value.accountVaultKey
            if (keyB64.isBlank()) {
                error("Vault is end-to-end encrypted. Enter your password in Backup settings to unlock.")
            }
            val ct = env.ciphertext ?: return null
            val plain = VaultCrypto.decryptVaultText(ct, VaultCrypto.base64ToBytes(keyB64))
            return decode(plain)
        }
        return env.document
    }

    private fun pushVaultDocument(initialDoc: BackupDocument, initialRevision: Int): BackupDocument {
        val keyB64 = settings.settings.value.accountVaultKey
        if (keyB64.isBlank()) {
            val returned = withAccount { account.putVault(it, initialDoc) }
            return returned.document ?: initialDoc
        }
        val vaultKey = VaultCrypto.base64ToBytes(keyB64)
        var working = initialDoc
        var expectedRev = initialRevision
        for (attempt in 0 until 3) {
            val slim = working.slimForAccount()
            val ct = VaultCrypto.encryptVaultText(compactJson.encodeToString(slim), vaultKey)
            val resp = withAccount { account.putEncryptedVault(it, ct, expectedRev) }
            if (resp.conflict) {
                expectedRev = resp.revision
                val conflictDoc = decodeEnvelope(resp)
                if (conflictDoc != null) {
                    working = BackupMerge.join(working, conflictDoc)
                }
                continue
            }
            return slim
        }
        error("Vault changed during sync. Retry to merge.")
    }

    private fun syncUp(nowMs: Long): String {
        val remote = withAccount { account.getVault(it) }
        val remoteDoc = decodeEnvelope(remote)
        if (remote.revision > 0 && remoteDoc == null) {
            error("Could not read the account snapshot. Nothing was uploaded.")
        }
        val local = document(nowMs = System.currentTimeMillis())
        val merged = BackupMerge.join(local, remoteDoc).copy(exportedAt = maxOf(nowMs, local.exportedAt))
        val serverDoc = pushVaultDocument(merged, remote.revision)
        apply(BackupMerge.join(document(nowMs = System.currentTimeMillis()), serverDoc))
        settings.markBackup(System.currentTimeMillis())
        syncSharesBestEffort()
        rememberSynced()
        return "Synced to builder.cdr.xyz"
    }

    fun mergeAccount(): String = syncLock.withLock {
        val changed = pullAccount(System.currentTimeMillis())
        if (changed) "Merged with builder.cdr.xyz" else "Already matched builder.cdr.xyz"
    }

    private fun syncDown(): String {
        val remote = withAccount { account.getVault(it) }
        val remoteDoc = decodeEnvelope(remote)
        if (remote.revision > 0 && remoteDoc == null) {
            error("Could not read the account snapshot. Nothing was uploaded.")
        }
        if (remoteDoc == null) return "No cloud snapshot yet. Sync now to upload this phone."
        apply(remoteDoc)
        settings.markBackup(System.currentTimeMillis())
        syncSharesBestEffort()
        rememberSynced()
        return "Restored ${summary(remoteDoc)}"
    }

    fun apply(doc: BackupDocument) {
        applyingCount.incrementAndGet()
        try {
            val dropItems = doc.deletedIds.toSet()
            lists.replaceAll(
                doc.items.filterNot { it.id in dropItems },
                doc.deletedIds,
                doc.taskLists,
                doc.deletedTaskListIds,
            )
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
        lists.taskLists.drop(1).map { },
        lists.deletedTaskListIds.drop(1).map { },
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

    fun tickAuto(nowMs: Long = System.currentTimeMillis()): Boolean {
        val s = settings.settings.value
        if (!BackupAuto.ready(s.accountToken, s3Ready(s))) return false
        val action = BackupAuto.action(
            frequency = s.backupFrequency,
            dirty = dirty,
            lastBackupAtEpochMs = s.lastBackupAtEpochMs,
            lastPullAtEpochMs = lastPullAtEpochMs,
            nowMs = nowMs,
            ready = true,
        )
        if (action == BackupAuto.Action.NONE) return false
        if (!syncLock.tryLock()) return false
        return try {
            when (action) {
                BackupAuto.Action.PUSH -> {
                    uploadLocked(nowMs)
                    lastPullAtEpochMs = nowMs
                    true
                }
                BackupAuto.Action.PULL -> {
                    val applied = pullIfNewer(nowMs)
                    lastPullAtEpochMs = nowMs
                    val stillEmpty = settings.settings.value.lastBackupAtEpochMs <= 0L
                    if (!applied && stillEmpty) {
                        uploadLocked(nowMs)
                        true
                    } else {
                        applied
                    }
                }
                BackupAuto.Action.NONE -> false
            }
        } catch (err: Exception) {
            settings.markSyncError(err.message ?: "Sync failed", nowMs)
            false
        } finally {
            syncLock.unlock()
        }
    }

    suspend fun hydrateMedia() {
        podcasts.refreshAll()
        stocks.refreshQuotes()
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

    private fun pullIfNewer(nowMs: Long): Boolean {
        val s = settings.settings.value
        return if (s.accountToken.isNotBlank()) pullAccount(nowMs) else pullS3(nowMs)
    }

    private fun pullAccount(nowMs: Long): Boolean {
        var remoteRevision = 0
        var needsEncryptUpgrade = false
        val changed = pullFrom(
            nowMs = nowMs,
            fetchRemote = {
                val env = withAccount { account.getVault(it) }
                remoteRevision = env.revision
                needsEncryptUpgrade = !env.encrypted && settings.settings.value.accountVaultKey.isNotBlank()
                decodeEnvelope(env)
            },
            pushRemote = { doc -> pushVaultDocument(doc, remoteRevision) },
            forcePush = { needsEncryptUpgrade },
        )
        syncSharesBestEffort()
        return changed
    }

    fun syncSharesBestEffort() {
        val store = shared ?: return
        if (settings.settings.value.accountToken.isBlank()) return
        runCatching {
            store.sync(account, { block -> withAccount { token -> block(token) } }, lists)
        }
    }

    fun pushDirtySharesBestEffort() {
        val store = shared ?: return
        if (settings.settings.value.accountToken.isBlank()) return
        runCatching {
            store.flushDirty(account, { block -> withAccount { token -> block(token) } }, lists)
        }
    }

    fun inviteShare(kind: String, resourceId: String, email: String): SharedResource {
        val store = shared ?: error("Sharing unavailable")
        val doc = store.buildOwnedDocument(kind, resourceId, lists) ?: error("Item not found")
        val updated = withAccount { token -> account.inviteShare(token, kind, resourceId, email, doc) }
        store.upsertResource(updated)
        return updated
    }

    fun acceptShareInvite(invite: PendingInvite): SharedResource {
        val store = shared ?: error("Sharing unavailable")
        val resource = withAccount { token -> account.acceptShareInvite(token, invite.shareId) }
        store.removeInvite(invite.shareId)
        store.upsertResource(resource)
        return resource
    }

    fun declineShareInvite(invite: PendingInvite) {
        val store = shared ?: error("Sharing unavailable")
        withAccount { token -> account.declineShareInvite(token, invite.shareId) }
        store.removeInvite(invite.shareId)
    }

    fun revokeShareMember(resourceId: String, email: String): SharedResource {
        val store = shared ?: error("Sharing unavailable")
        val updated = withAccount { token -> account.revokeShareMember(token, resourceId, email) }
        store.upsertResource(updated)
        return updated
    }

    fun leaveSharedResource(resourceId: String) {
        val store = shared ?: error("Sharing unavailable")
        withAccount { token -> account.leaveSharedResource(token, resourceId) }
        store.removeResource(resourceId)
    }

    fun deleteSharedResourceBestEffort(resourceId: String) {
        val store = shared ?: return
        store.removeResource(resourceId)
        if (settings.settings.value.accountToken.isBlank()) return
        runCatching { withAccount { token -> account.deleteSharedResource(token, resourceId) } }
    }

    private fun pullS3(nowMs: Long): Boolean {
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
        forcePush: () -> Boolean = { false },
    ): Boolean {
        val s = settings.settings.value
        val remote = fetchRemote()
        if (remote == null) {
            if (forcePush()) {
                val local = document(nowMs)
                pushRemote(local)
                settings.markBackup(nowMs)
                rememberSynced()
            }
            return false
        }
        val local = document(nowMs)
        val localKey = stampOf(local)
        val remoteKey = stampOf(remote)
        val merged = BackupMerge.join(local, remote)
        val mergedKey = stampOf(merged)
        val outcome = BackupAuto.pullOutcome(localKey, remoteKey, mergedKey)
        if (outcome == BackupAuto.Outcome.MATCHED && !forcePush()) {
            if (remote.exportedAt > s.lastBackupAtEpochMs) settings.markBackup(remote.exportedAt)
            rememberSynced()
            return false
        }
        val stamped = merged.copy(exportedAt = maxOf(nowMs, remote.exportedAt, local.exportedAt))
        if (outcome == BackupAuto.Outcome.PUSH_LOCAL || (outcome == BackupAuto.Outcome.MATCHED && forcePush())) {
            // Local changes that never rode a push (dirty flag lost, process restart) or initial E2EE upgrade.
            val serverDoc = pushRemote(stamped)
            if (serverDoc != null && stampOf(serverDoc) != stampOf(stamped)) {
                apply(BackupMerge.join(document(nowMs = System.currentTimeMillis()), serverDoc))
                settings.markBackup(maxOf(stamped.exportedAt, serverDoc.exportedAt))
                rememberSynced()
                return true
            }
            settings.markBackup(stamped.exportedAt)
            rememberSynced()
            return false
        }
        apply(stamped)
        if (mergedKey != remoteKey || forcePush()) {
            val serverDoc = pushRemote(stamped)
            if (serverDoc != null && stampOf(serverDoc) != stampOf(stamped)) {
                apply(BackupMerge.join(document(nowMs = System.currentTimeMillis()), serverDoc))
            }
        }
        settings.markBackup(stamped.exportedAt)
        rememberSynced()
        return true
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
            runCatching { uploadLocked(nowMs) }.getOrElse { it.message }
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

