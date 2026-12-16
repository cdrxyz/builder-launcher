package xyz.cdr.builderlauncher.backup

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import xyz.cdr.builderlauncher.net.HttpClients

class AccountClient(
    private val http: OkHttpClient = HttpClients.derived(connectSec = 20, readSec = 60, writeSec = 60),
    private val speech: OkHttpClient = HttpClients.derived(connectSec = 20, readSec = 360, writeSec = 60),
    private val origin: String = ORIGIN,
    private val json: Json = Json { ignoreUnknownKeys = true; encodeDefaults = false },
) {
    fun joinWaitlist(email: String) {
        val body = json.encodeToString(WaitlistBody.serializer(), WaitlistBody(email.trim()))
        post("/api/waitlist", body, token = "")
    }

    fun authParams(email: String): AuthParamsResponse {
        val body = json.encodeToString(EmailBody.serializer(), EmailBody(email.trim()))
        val raw = post("/api/auth/params", body, token = "")
        return json.decodeFromString(AuthParamsResponse.serializer(), raw)
    }

    fun signup(email: String, password: String, code: String): AccountSession {
        val body = json.encodeToString(SignupBody.serializer(), SignupBody(email.trim(), password, code.trim()))
        val raw = post("/api/auth/signup", body, token = "")
        return json.decodeFromString(AccountSession.serializer(), raw)
    }

    fun signupV2(
        email: String,
        code: String,
        authKey: String,
        kdfSalt: String,
        kdfIterations: Int,
        wrappedVaultKey: String,
    ): AccountSession {
        val body = json.encodeToString(
            SignupV2Body.serializer(),
            SignupV2Body(
                email = email.trim(),
                code = code.trim(),
                authVersion = 2,
                authKey = authKey,
                kdfSalt = kdfSalt,
                kdfIterations = kdfIterations,
                wrappedVaultKey = wrappedVaultKey,
            ),
        )
        val raw = post("/api/auth/signup", body, token = "")
        return json.decodeFromString(AccountSession.serializer(), raw)
    }

    fun login(email: String, password: String): AccountSession = auth("/api/auth/login", email, password)

    fun loginV2(email: String, authKey: String): AccountSession {
        val body = json.encodeToString(LoginV2Body.serializer(), LoginV2Body(email.trim(), authKey))
        val raw = post("/api/auth/login", body, token = "")
        return json.decodeFromString(AccountSession.serializer(), raw)
    }

    fun upgradeAccount(
        token: String,
        currentPassword: String,
        authKey: String,
        kdfSalt: String,
        kdfIterations: Int,
        wrappedVaultKey: String,
        recoveryAuthKey: String = "",
        recoveryWrappedKey: String = "",
    ): AccountSession {
        val body = json.encodeToString(
            UpgradeBody.serializer(),
            UpgradeBody(
                currentPassword = currentPassword,
                authKey = authKey,
                kdfSalt = kdfSalt,
                kdfIterations = kdfIterations,
                wrappedVaultKey = wrappedVaultKey,
                recoveryAuthKey = recoveryAuthKey,
                recoveryWrappedKey = recoveryWrappedKey,
            ),
        )
        val raw = post("/api/auth/upgrade", body, token)
        return json.decodeFromString(AccountSession.serializer(), raw)
    }

    fun saveRecoveryKey(token: String, recoveryAuthKey: String, recoveryWrappedKey: String) {
        val body = json.encodeToString(
            RecoveryKeyBody.serializer(),
            RecoveryKeyBody(recoveryAuthKey = recoveryAuthKey, recoveryWrappedKey = recoveryWrappedKey),
        )
        post("/api/auth/recovery-key", body, token)
    }

    fun recoveryParams(email: String, recoveryAuthKey: String): RecoveryParamsResponse {
        val body = json.encodeToString(
            RecoveryParamsBody.serializer(),
            RecoveryParamsBody(email = email.trim(), recoveryAuthKey = recoveryAuthKey),
        )
        val raw = post("/api/auth/recover/params", body, token = "")
        return json.decodeFromString(RecoveryParamsResponse.serializer(), raw)
    }

    fun recoverAccount(
        email: String,
        recoveryAuthKey: String,
        authKey: String,
        kdfSalt: String,
        kdfIterations: Int,
        wrappedVaultKey: String,
    ): AccountSession {
        val body = json.encodeToString(
            RecoverBody.serializer(),
            RecoverBody(
                email = email.trim(),
                recoveryAuthKey = recoveryAuthKey,
                authKey = authKey,
                kdfSalt = kdfSalt,
                kdfIterations = kdfIterations,
                wrappedVaultKey = wrappedVaultKey,
            ),
        )
        val raw = post("/api/auth/recover", body, token = "")
        return json.decodeFromString(AccountSession.serializer(), raw)
    }

    fun logout(token: String, refreshToken: String = "") {
        val body = json.encodeToString(RefreshBody.serializer(), RefreshBody(refreshToken))
        runCatching { post("/api/auth/logout", body, token) }
    }

    fun refresh(refreshToken: String): AccountSession {
        val body = json.encodeToString(RefreshBody.serializer(), RefreshBody(refreshToken))
        val raw = post("/api/auth/refresh", body, token = "")
        return json.decodeFromString(AccountSession.serializer(), raw)
    }

    fun me(token: String): AccountSession {
        val raw = get("/api/auth/me", token)
        return json.decodeFromString(AccountSession.serializer(), raw)
    }

    fun getVault(token: String): VaultEnvelope {
        val raw = get("/api/vault", token)
        return decodeVaultEnvelope(raw)
    }

    fun putVault(token: String, document: BackupDocument): VaultEnvelope {
        val body = json.encodeToString(VaultPut.serializer(), VaultPut(document.slimForAccount()))
        val raw = put("/api/vault", body, token)
        return decodeVaultEnvelope(raw)
    }

    fun putEncryptedVault(token: String, ciphertext: String, expectedRevision: Int): VaultEnvelope {
        val body = json.encodeToString(
            EncryptedVaultPut.serializer(),
            EncryptedVaultPut(ciphertext = ciphertext, format = VaultCrypto.VAULT_MAGIC, expectedRevision = expectedRevision),
        )
        val req = Request.Builder()
            .url("$origin/api/vault")
            .put(body.toRequestBody(JSON))
            .apply { if (token.isNotBlank()) header("Authorization", "Bearer $token") }
            .build()
        http.newCall(req).execute().use { resp ->
            val text = resp.body?.string().orEmpty()
            if (resp.code == 409) {
                val env = runCatching { decodeVaultEnvelope(text) }.getOrNull()
                if (env != null && env.conflict) return env
            }
            if (!resp.isSuccessful) {
                val err = runCatching { json.decodeFromString(ErrorBody.serializer(), text).error }.getOrNull()
                throw IllegalStateException(err ?: "HTTP ${resp.code}")
            }
            return decodeVaultEnvelope(text)
        }
    }

    fun getShares(token: String): SharesResponse {
        val raw = get("/api/shares", token)
        return json.decodeFromJsonElement(
            SharesResponse.serializer(),
            BackupStamps.roundStamps(json.parseToJsonElement(raw)),
        )
    }

    fun inviteShare(
        token: String,
        kind: String,
        resourceId: String,
        email: String,
        document: SharedDocument,
    ): SharedResource {
        val body = json.encodeToString(
            ShareInviteBody.serializer(),
            ShareInviteBody(kind = kind, resourceId = resourceId, email = email.trim(), document = document),
        )
        val raw = post("/api/shares/invite", body, token)
        return decodeShareResource(raw)
    }

    fun acceptShareInvite(token: String, shareId: String): SharedResource {
        val raw = post("/api/shares/invites/${encodeSegment(shareId)}/accept", "{}", token)
        return decodeShareResource(raw)
    }

    fun declineShareInvite(token: String, shareId: String) {
        post("/api/shares/invites/${encodeSegment(shareId)}/decline", "{}", token)
    }

    fun putSharedResource(token: String, resourceId: String, document: SharedDocument): SharedResource {
        val body = json.encodeToString(SharePutBody.serializer(), SharePutBody(document = document))
        val raw = put("/api/shares/${encodeSegment(resourceId)}", body, token)
        return decodeShareResource(raw)
    }

    fun revokeShareMember(token: String, resourceId: String, email: String): SharedResource {
        val body = json.encodeToString(ShareRevokeBody.serializer(), ShareRevokeBody(email = email.trim()))
        val raw = post("/api/shares/${encodeSegment(resourceId)}/revoke", body, token)
        return decodeShareResource(raw)
    }

    fun leaveSharedResource(token: String, resourceId: String) {
        post("/api/shares/${encodeSegment(resourceId)}/leave", "{}", token)
    }

    fun deleteSharedResource(token: String, resourceId: String) {
        delete("/api/shares/${encodeSegment(resourceId)}", token)
    }

    private fun decodeShareResource(raw: String): SharedResource =
        json.decodeFromJsonElement(
            ShareResourceEnvelope.serializer(),
            BackupStamps.roundStamps(json.parseToJsonElement(raw)),
        ).resource

    private fun encodeSegment(value: String): String =
        java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    private fun decodeVaultEnvelope(raw: String): VaultEnvelope =
        json.decodeFromJsonElement(VaultEnvelope.serializer(), BackupStamps.roundStamps(json.parseToJsonElement(raw)))

    fun prepareArticleAudio(token: String, articleId: String, text: String, voice: String, bearer: String): ArticleAudioStatus {
        val body = json.encodeToString(
            ArticleAudioBody.serializer(),
            ArticleAudioBody(articleId, text, voice, bearer),
        )
        val raw = post("/api/articles/audio", body, token, speech)
        return json.decodeFromString(ArticleAudioStatus.serializer(), raw)
    }

    fun fetchXaiSpeech(bearer: String, text: String, voice: String): ByteArray {
        val body = Json { encodeDefaults = true }.encodeToString(
            XaiSpeechRequest.serializer(),
            XaiSpeechRequest(text, voice),
        )
        val req = Request.Builder()
            .url("https://api.x.ai/v1/tts")
            .header("Authorization", "Bearer $bearer")
            .header("Accept", "audio/mpeg")
            .post(body.toRequestBody(JSON))
            .build()
        speech.newCall(req).execute().use { resp ->
            val bytes = resp.body?.bytes() ?: ByteArray(0)
            if (!resp.isSuccessful || bytes.size < 64) throw IllegalStateException("Speech HTTP ${resp.code}")
            return bytes
        }
    }

    fun storeArticleAudio(token: String, articleId: String, voice: String, hash: String, index: Int, audio: ByteArray) {
        val url = storeArticleAudioUrl(origin, articleId, voice, hash, index)
        val req = Request.Builder()
            .url(url)
            .header("Authorization", "Bearer $token")
            .header("Accept", "application/json")
            .post(audio.toRequestBody("audio/mpeg".toMediaType()))
            .build()
        speech.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw IllegalStateException("Could not save audio.")
        }
    }

    fun storedArticleIndexes(token: String, articleId: String, voice: String, hash: String): List<Int> {
        if (token.isBlank()) return emptyList()
        val raw = get(xyz.cdr.builderlauncher.read.Reads.storedAudioQuery(articleId, voice, hash), token)
        return json.decodeFromString(StoredAudioStatus.serializer(), raw).ready
    }

    private fun auth(path: String, email: String, password: String): AccountSession {
        val body = json.encodeToString(AuthBody.serializer(), AuthBody(email.trim(), password))
        val raw = post(path, body, token = "")
        return json.decodeFromString(AccountSession.serializer(), raw)
    }

    private fun get(path: String, token: String): String {
        val req = Request.Builder().url("$origin$path").get()
        if (token.isNotBlank()) req.header("Authorization", "Bearer $token")
        return execute(req.build())
    }

    private fun post(path: String, body: String, token: String, client: OkHttpClient = http): String {
        val req = Request.Builder().url("$origin$path").post(body.toRequestBody(JSON))
        if (token.isNotBlank()) req.header("Authorization", "Bearer $token")
        return execute(req.build(), client)
    }

    private fun put(path: String, body: String, token: String): String {
        val req = Request.Builder().url("$origin$path").put(body.toRequestBody(JSON))
        if (token.isNotBlank()) req.header("Authorization", "Bearer $token")
        return execute(req.build())
    }

    private fun delete(path: String, token: String): String {
        val req = Request.Builder().url("$origin$path").delete()
        if (token.isNotBlank()) req.header("Authorization", "Bearer $token")
        return execute(req.build())
    }

    private fun execute(req: Request, client: OkHttpClient = http): String {
        client.newCall(req).execute().use { resp ->
            val text = resp.body?.string().orEmpty()
            if (!resp.isSuccessful) {
                val err = runCatching { json.decodeFromString(ErrorBody.serializer(), text).error }.getOrNull()
                throw IllegalStateException(err ?: "HTTP ${resp.code}")
            }
            return text
        }
    }

    companion object {
        const val ORIGIN = "https://builder.cdr.xyz"
        private val JSON = "application/json; charset=utf-8".toMediaType()

        internal fun storeArticleAudioUrl(
            origin: String,
            articleId: String,
            voice: String,
            hash: String,
            index: Int,
        ): String = origin.trimEnd('/')
            .toHttpUrl()
            .newBuilder()
            .addPathSegments("api/articles/audio")
            .addQueryParameter("id", articleId)
            .addQueryParameter("voice", voice)
            .addQueryParameter("hash", hash)
            .addQueryParameter("index", index.toString())
            .build()
            .toString()
    }
}

@Serializable
data class EmailBody(val email: String)

@Serializable
data class AuthParamsResponse(
    val ok: Boolean = true,
    val authVersion: Int = 1,
    val kdfSalt: String = "",
    val kdfIterations: Int = 0,
)

@Serializable
data class AuthBody(val email: String, val password: String)

@Serializable
data class LoginV2Body(val email: String, val authKey: String)

@Serializable
data class SignupBody(val email: String, val password: String, val code: String = "")

@Serializable
data class SignupV2Body(
    val email: String,
    val code: String = "",
    val authVersion: Int = 2,
    val authKey: String,
    val kdfSalt: String,
    val kdfIterations: Int,
    val wrappedVaultKey: String,
)

@Serializable
data class UpgradeBody(
    val currentPassword: String,
    val authKey: String,
    val kdfSalt: String,
    val kdfIterations: Int,
    val wrappedVaultKey: String,
    val recoveryAuthKey: String = "",
    val recoveryWrappedKey: String = "",
)

@Serializable
data class RecoveryKeyBody(
    val recoveryAuthKey: String,
    val recoveryWrappedKey: String,
)

@Serializable
data class RecoveryParamsBody(
    val email: String,
    val recoveryAuthKey: String,
)

@Serializable
data class RecoveryParamsResponse(
    val ok: Boolean = true,
    val recoveryWrappedKey: String = "",
)

@Serializable
data class RecoverBody(
    val email: String,
    val recoveryAuthKey: String,
    val authKey: String,
    val kdfSalt: String,
    val kdfIterations: Int,
    val wrappedVaultKey: String,
)

@Serializable
data class WaitlistBody(val email: String)

@Serializable
data class AccountSession(
    val ok: Boolean = true,
    val email: String = "",
    val token: String = "",
    val refreshToken: String = "",
    val authVersion: Int = 1,
    val kdfSalt: String = "",
    val kdfIterations: Int = 0,
    val wrappedVaultKey: String = "",
    val hasRecoveryKey: Boolean = false,
)

@Serializable
data class RefreshBody(val refreshToken: String = "")

@Serializable
data class VaultPut(val document: BackupDocument)

@Serializable
data class EncryptedVaultPut(
    val ciphertext: String,
    val format: String = VaultCrypto.VAULT_MAGIC,
    val expectedRevision: Int,
)

@Serializable
data class VaultEnvelope(
    val ok: Boolean = true,
    val conflict: Boolean = false,
    val revision: Int = 0,
    val encrypted: Boolean = false,
    val format: String? = null,
    val ciphertext: String? = null,
    val document: BackupDocument? = null,
    val updatedAt: String? = null,
)

@Serializable
private data class ErrorBody(val error: String = "")

@Serializable
data class StoredAudioStatus(val ready: List<Int> = emptyList())

@Serializable
data class ArticleAudioBody(val id: String, val text: String, val voice: String, val bearer: String)

@Serializable
data class ArticleAudioStatus(val ready: Boolean = false, val total: Int = 0, val index: Int = 0)

@Serializable
data class XaiSpeechFormat(
    val codec: String = "mp3",
    val sample_rate: Int = 24000,
    val bit_rate: Int = 64000,
)

@Serializable
data class XaiSpeechRequest(
    val text: String,
    @SerialName("voice_id") val voiceId: String,
    val language: String = "en",
    val speed: Double = 1.0,
    val text_normalization: Boolean = true,
    val output_format: XaiSpeechFormat = XaiSpeechFormat(),
)

@Serializable
data class SharedDocument(
    val list: xyz.cdr.builderlauncher.data.TaskList? = null,
    val items: List<xyz.cdr.builderlauncher.data.LocalItem> = emptyList(),
    val deletedIds: List<String> = emptyList(),
    val note: xyz.cdr.builderlauncher.data.LocalItem? = null,
)

@Serializable
data class SharedMember(
    val email: String = "",
    val status: String = "pending",
    val createdAt: String = "",
)

@Serializable
data class PendingInvite(
    val shareId: String = "",
    val resourceId: String = "",
    val kind: String = "",
    val title: String = "",
    val ownerEmail: String = "",
    val createdAt: String = "",
)

@Serializable
data class SharedResource(
    val id: String = "",
    val kind: String = "",
    val title: String = "",
    val ownerEmail: String = "",
    val isOwner: Boolean = false,
    val revision: Int = 1,
    val updatedAt: String = "",
    val members: List<SharedMember> = emptyList(),
    val document: SharedDocument? = null,
)

@Serializable
data class SharesResponse(
    val ok: Boolean = true,
    val invites: List<PendingInvite> = emptyList(),
    val resources: List<SharedResource> = emptyList(),
)

@Serializable
private data class ShareResourceEnvelope(
    val ok: Boolean = true,
    val resource: SharedResource,
)

@Serializable
private data class ShareInviteBody(
    val kind: String,
    val resourceId: String,
    val email: String,
    val document: SharedDocument,
)

@Serializable
private data class SharePutBody(
    val document: SharedDocument,
)

@Serializable
private data class ShareRevokeBody(
    val email: String,
)
