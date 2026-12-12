package xyz.cdr.builderlauncher.backup

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.clock.ClockAlarm
import xyz.cdr.builderlauncher.clock.WorldClock
import xyz.cdr.builderlauncher.data.ChatMessage
import xyz.cdr.builderlauncher.data.ChatThread
import xyz.cdr.builderlauncher.data.LlmProvider
import xyz.cdr.builderlauncher.data.LocalItem
import xyz.cdr.builderlauncher.data.PinChange
import xyz.cdr.builderlauncher.podcasts.EpisodeProgress
import xyz.cdr.builderlauncher.podcasts.PodcastEpisode
import xyz.cdr.builderlauncher.podcasts.PodcastHomeRow
import xyz.cdr.builderlauncher.podcasts.PodcastShow
import xyz.cdr.builderlauncher.podcasts.Podcasts
import xyz.cdr.builderlauncher.read.ReadArticle
import xyz.cdr.builderlauncher.read.ReadBackup
import xyz.cdr.builderlauncher.read.ReadProgress
import xyz.cdr.builderlauncher.stocks.WatchItem
import xyz.cdr.builderlauncher.videos.SavedVideo
import xyz.cdr.builderlauncher.videos.VideoBackup
import xyz.cdr.builderlauncher.videos.VideoProgress
import java.security.SecureRandom

class BackupCryptoTest {
    @Test
    fun roundTrip() {
        val plain = "hello builder".toByteArray()
        val blob = BackupCrypto.encrypt(plain, "passphrase", SecureRandom())
        assertArrayEquals(plain, BackupCrypto.decrypt(blob, "passphrase"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun wrongKeyFails() {
        val blob = BackupCrypto.encrypt("secret".toByteArray(), "one", SecureRandom())
        BackupCrypto.decrypt(blob, "two")
    }
}

class BackupFrequencyTest {
    @Test
    fun offNeverDue() {
        assertFalse(BackupFrequency.OFF.due(1_000, 0))
        assertFalse(BackupFrequency.OFF.due(1_000, 10))
    }

    @Test
    fun autoIsNotAScheduledDump() {
        assertFalse(BackupFrequency.AUTO.due(1_000, 0))
        assertFalse(BackupFrequency.AUTO.due(1_000, 10))
    }

    @Test
    fun parseFallsBackToAuto() {
        assertEquals(BackupFrequency.AUTO, BackupFrequency.parse(null))
        assertEquals(BackupFrequency.AUTO, BackupFrequency.parse("nope"))
        assertEquals(BackupFrequency.OFF, BackupFrequency.parse("off"))
    }

    @Test
    fun dailyDueWhenNeverBackedUp() {
        assertTrue(BackupFrequency.DAILY.due(nowMs = 10, lastBackupAtEpochMs = 0))
    }

    @Test
    fun dailyNotDueInsideWindow() {
        val last = 1_000L
        assertFalse(BackupFrequency.DAILY.due(last + 60_000, last))
        assertTrue(BackupFrequency.DAILY.due(last + 24L * 60 * 60 * 1000, last))
    }

    @Test
    fun weeklyDueAfterSevenDays() {
        val last = 1_000L
        assertFalse(BackupFrequency.WEEKLY.due(last + 6L * 24 * 60 * 60 * 1000, last))
        assertTrue(BackupFrequency.WEEKLY.due(last + 7L * 24 * 60 * 60 * 1000, last))
    }
}

class BackupAutoTest {
    @Test
    fun idleWhenNotReadyOrNotAuto() {
        assertEquals(
            BackupAuto.Action.NONE,
            BackupAuto.action(
                BackupFrequency.AUTO,
                dirty = true,
                lastBackupAtEpochMs = 0,
                lastPullAtEpochMs = 0,
                nowMs = 10,
                ready = false,
            ),
        )
        assertEquals(
            BackupAuto.Action.NONE,
            BackupAuto.action(
                BackupFrequency.DAILY,
                dirty = true,
                lastBackupAtEpochMs = 0,
                lastPullAtEpochMs = 0,
                nowMs = 10,
                ready = true,
            ),
        )
    }

    @Test
    fun writePushesAfterTheFirstPull() {
        assertEquals(
            BackupAuto.Action.PULL,
            BackupAuto.action(
                BackupFrequency.AUTO,
                dirty = true,
                lastBackupAtEpochMs = 5,
                lastPullAtEpochMs = 0,
                nowMs = 10,
                ready = true,
            ),
        )
        assertEquals(
            BackupAuto.Action.PUSH,
            BackupAuto.action(
                BackupFrequency.AUTO,
                dirty = true,
                lastBackupAtEpochMs = 5,
                lastPullAtEpochMs = 5,
                nowMs = 10,
                ready = true,
            ),
        )
    }

    @Test
    fun pullWhenIntervalElapsed() {
        val last = 1_000L
        assertEquals(
            BackupAuto.Action.NONE,
            BackupAuto.action(
                BackupFrequency.AUTO,
                dirty = false,
                lastBackupAtEpochMs = last,
                lastPullAtEpochMs = last,
                nowMs = last + 60_000,
                ready = true,
            ),
        )
        assertEquals(
            BackupAuto.Action.PULL,
            BackupAuto.action(
                BackupFrequency.AUTO,
                dirty = false,
                lastBackupAtEpochMs = last,
                lastPullAtEpochMs = last,
                nowMs = last + BackupFrequency.PULL_INTERVAL_MS,
                ready = true,
            ),
        )
    }

    @Test
    fun firstOpenPulls() {
        assertEquals(
            BackupAuto.Action.PULL,
            BackupAuto.action(
                BackupFrequency.AUTO,
                dirty = false,
                lastBackupAtEpochMs = 0,
                lastPullAtEpochMs = 0,
                nowMs = 10,
                ready = true,
            ),
        )
    }

    @Test
    fun pullPushesLocalChangesTheCloudIsMissing() {
        // A listen or a new show that never rode a push still uploads on the next pull.
        assertEquals(
            BackupAuto.Outcome.PUSH_LOCAL,
            BackupAuto.pullOutcome(localKey = "a", remoteKey = "b", mergedKey = "a"),
        )
    }

    @Test
    fun pullAppliesWhenTheRemoteContributed() {
        assertEquals(
            BackupAuto.Outcome.APPLY,
            BackupAuto.pullOutcome(localKey = "a", remoteKey = "b", mergedKey = "ab"),
        )
    }

    @Test
    fun pullIsQuietWhenBothSidesMatch() {
        assertEquals(
            BackupAuto.Outcome.MATCHED,
            BackupAuto.pullOutcome(localKey = "a", remoteKey = "a", mergedKey = "a"),
        )
    }
}

class BackupDocumentTest {
    @Test
    fun includeOffOmitsApiKey() {
        val settings = BackupSettings.from(
            xyz.cdr.builderlauncher.data.BuilderSettings(
                provider = LlmProvider.XAI,
                apiKey = "sk-secret",
            ),
            includeApiKey = false,
        )
        assertEquals(null, settings.apiKey)
        val encoded = kotlinx.serialization.json.Json.encodeToString(
            BackupDocument.serializer(),
            BackupDocument(
                exportedAt = 1,
                items = listOf(LocalItem("1", "todo", "buy milk", 1)),
                settings = settings,
            ),
        )
        assertFalse(encoded.contains("sk-secret"))
        assertTrue(encoded.contains("buy milk"))
    }

    @Test
    fun includeOnCarriesApiKey() {
        val settings = BackupSettings.from(
            xyz.cdr.builderlauncher.data.BuilderSettings(apiKey = "sk-secret"),
            includeApiKey = true,
        )
        assertEquals("sk-secret", settings.apiKey)
    }

    @Test
    fun includeOffOmitsOAuth() {
        val settings = BackupSettings.from(
            xyz.cdr.builderlauncher.data.BuilderSettings(
                provider = LlmProvider.XAI,
                oauthAccess = "access-secret",
                oauthRefresh = "refresh-secret",
                oauthAccount = "me@example.com",
            ),
            includeApiKey = false,
        )
        assertEquals(null, settings.oauthAccess)
        assertEquals(null, settings.oauthRefresh)
        val encoded = kotlinx.serialization.json.Json { encodeDefaults = true }.encodeToString(
            BackupDocument.serializer(),
            BackupDocument(exportedAt = 1, settings = settings),
        )
        assertFalse(encoded.contains("access-secret"))
        assertFalse(encoded.contains("refresh-secret"))
    }

    @Test
    fun includeOnCarriesOAuth() {
        val settings = BackupSettings.from(
            xyz.cdr.builderlauncher.data.BuilderSettings(
                provider = LlmProvider.XAI,
                oauthAccess = "access-secret",
                oauthRefresh = "refresh-secret",
                oauthExpiresAtEpochMs = 50L,
                oauthAccount = "me@example.com",
            ),
            includeApiKey = true,
        )
        assertEquals("access-secret", settings.oauthAccess)
        assertEquals("refresh-secret", settings.oauthRefresh)
        assertEquals(50L, settings.oauthExpiresAtEpochMs)
        assertEquals("me@example.com", settings.oauthAccount)
    }

    @Test
    fun backupCarriesHomeTodoCount() {
        val settings = BackupSettings.from(
            xyz.cdr.builderlauncher.data.BuilderSettings(homeTodoCount = 5),
            includeApiKey = false,
        )
        assertEquals(5, settings.homeTodoCount)
    }

    @Test
    fun slimForAccountKeepsSubscriptionsAndPlayedProgressOnly() {
        val html = "d".repeat(100_000)
        val fat = BackupDocument(
            exportedAt = 1,
            watchlist = listOf(
                WatchItem("AAPL", "Apple", addedAt = 1, price = 190.0, changePercent = 1.2, previousClose = 188.0),
            ),
            podcasts = PodcastBackup(
                shows = listOf(PodcastShow("https://feeds.example/show", "Show")),
                episodes = (1..50).map { i ->
                    PodcastEpisode(
                        id = "ep-$i",
                        showId = "https://feeds.example/show",
                        title = "Ep $i",
                        enclosureUrl = "https://cdn.example/$i.mp3",
                        description = html,
                    )
                },
                progress = listOf(
                    EpisodeProgress("ep-1", positionMs = 12_000, lastPlayedAt = 9),
                    EpisodeProgress("ep-2", positionMs = 0, lastPlayedAt = 0),
                ),
                cacheBytes = 99,
            ),
        )
        val json = kotlinx.serialization.json.Json { encodeDefaults = true }
        val full = json.encodeToString(BackupDocument.serializer(), fat)
        val slimDoc = fat.slimForAccount()
        val slim = json.encodeToString(BackupDocument.serializer(), slimDoc)
        assertTrue(full.length > 4_000_000)
        assertTrue(slim.length < 2_000)
        assertTrue(slimDoc.podcasts.episodes.isEmpty())
        assertEquals(listOf("ep-1"), slimDoc.podcasts.progress.map { it.episodeId })
        assertEquals("Show", slimDoc.podcasts.shows.single().title)
        assertEquals("AAPL", slimDoc.watchlist.single().symbol)
        assertEquals(null, slimDoc.watchlist.single().price)
        assertEquals(0L, slimDoc.podcasts.cacheBytes)
    }

    @Test
    fun accountSnapshotKeepsArticleTextAndPosition() {
        val body = "The full article body that must survive sync. ".repeat(8)
        val doc = BackupDocument(
            exportedAt = 20,
            reads = ReadBackup(
                articles = listOf(
                    ReadArticle(
                        id = "r1",
                        url = "https://example.com/a",
                        title = "Title",
                        publication = "Example",
                        text = body,
                        addedAt = 9,
                    ),
                ),
                progress = listOf(ReadProgress("r1", 90_000, 12)),
            ),
        )
        val slim = doc.slimForAccount()
        assertEquals(body, slim.reads.articles.single().text)
        assertEquals(90_000L, slim.reads.progress.single().positionMs)
        val encoded = kotlinx.serialization.json.Json { encodeDefaults = false }
            .encodeToString(BackupDocument.serializer(), slim)
        assertTrue(encoded.contains("\"reads\""))
        assertTrue(encoded.contains(body.take(24)))
        assertTrue(encoded.contains("90000"))
    }

    @Test
    fun slimForAccountKeepsSavedAndDismissedEpisodesThatWereNeverPlayed() {
        val doc = BackupDocument(
            exportedAt = 1,
            podcasts = PodcastBackup(
                progress = listOf(
                    EpisodeProgress("played", lastPlayedAt = 9),
                    EpisodeProgress("fresh", lastPlayedAt = 0),
                    EpisodeProgress("saved", lastPlayedAt = 0, savedAt = 40),
                    EpisodeProgress("gone", lastPlayedAt = 0, skipped = true),
                ),
            ),
        )
        val ids = doc.slimForAccount().podcasts.progress.map { it.episodeId }
        assertTrue(ids.contains("played"))
        assertFalse(ids.contains("fresh"))
        assertTrue(ids.contains("saved"))
        assertTrue(ids.contains("gone"))
    }
}

class S3SignerTest {
    @Test
    fun r2RegionIsAuto() {
        assertEquals("auto", S3Signer.regionFor("https://abc.r2.cloudflarestorage.com"))
    }

    @Test
    fun awsRegionalEndpoint() {
        assertEquals("us-west-2", S3Signer.regionFor("https://s3.us-west-2.amazonaws.com"))
    }

    @Test
    fun objectUrlIsPathStyle() {
        assertEquals(
            "https://abc.r2.cloudflarestorage.com/my-bucket/builder-launcher/backup.enc",
            S3Signer.objectUrl("https://abc.r2.cloudflarestorage.com/", "my-bucket"),
        )
    }

    @Test
    fun credentialsReadyDoesNotNeedEncryptionKey() {
        assertTrue(S3Signer.credentialsReady("https://x", "b", "a", "s"))
        assertFalse(S3Signer.credentialsReady("https://x", "b", "a", ""))
        assertFalse(S3Signer.ready("https://x", "b", "a", "s", ""))
    }

    @Test
    fun signIsStableForFixedInputs() {
        val headers = S3Signer.sign(
            method = "PUT",
            url = "https://s3.us-east-1.amazonaws.com/bucket/builder-launcher/backup.enc",
            accessKey = "AKIAIOSFODNN7EXAMPLE",
            secretKey = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            region = "us-east-1",
            payload = "hello".toByteArray(),
            amzDate = "20130524T000000Z",
            extraHeaders = mapOf("content-type" to "application/octet-stream"),
        )
        val auth = headers.getValue("authorization")
        assertTrue(auth.startsWith("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request"))
        assertTrue(auth.contains("Signature="))
        assertEquals(64, auth.substringAfter("Signature=").length)
        val again = S3Signer.sign(
            method = "PUT",
            url = "https://s3.us-east-1.amazonaws.com/bucket/builder-launcher/backup.enc",
            accessKey = "AKIAIOSFODNN7EXAMPLE",
            secretKey = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            region = "us-east-1",
            payload = "hello".toByteArray(),
            amzDate = "20130524T000000Z",
            extraHeaders = mapOf("content-type" to "application/octet-stream"),
        )
        assertEquals(auth, again.getValue("authorization"))
    }
}

class S3ClientTest {
    @Test
    fun putSignsAndHitsPathStyleUrl() {
        var captured: okhttp3.Request? = null
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            captured = chain.request()
            Response.Builder()
                .request(chain.request())
                .protocol(Protocol.HTTP_1_1)
                .code(200)
                .message("OK")
                .body(ByteArray(0).toResponseBody())
                .build()
        }.build()
        S3Client(http).put(
            endpoint = "https://abc.r2.cloudflarestorage.com",
            bucket = "my-bucket",
            accessKey = "AKI",
            secretKey = "SECRET",
            body = "payload".toByteArray(),
            nowMs = 1_368_953_040_000L,
        )
        val req = captured!!
        assertEquals("PUT", req.method)
        assertEquals(
            "https://abc.r2.cloudflarestorage.com/my-bucket/builder-launcher/backup.enc",
            req.url.toString(),
        )
        val auth = req.header("Authorization")!!
        assertTrue(auth.startsWith("AWS4-HMAC-SHA256 Credential=AKI/"))
        assertTrue(auth.contains("/auto/s3/aws4_request"))
    }

    @Test
    fun get404IsReadable() {
        val http = OkHttpClient.Builder().addInterceptor {
            Response.Builder()
                .request(it.request())
                .protocol(Protocol.HTTP_1_1)
                .code(404)
                .message("Not Found")
                .body("missing".toResponseBody())
                .build()
        }.build()
        try {
            S3Client(http).get("https://abc.r2.cloudflarestorage.com", "b", "a", "s")
            throw AssertionError("expected 404")
        } catch (e: IllegalStateException) {
            assertEquals("No backup in that bucket", e.message)
        }
    }

    @Test
    fun probeTreats404AsReachable() {
        val http = OkHttpClient.Builder().addInterceptor {
            Response.Builder()
                .request(it.request())
                .protocol(Protocol.HTTP_1_1)
                .code(404)
                .message("Not Found")
                .body(ByteArray(0).toResponseBody())
                .build()
        }.build()
        val result = S3Client(http).probe("https://abc.r2.cloudflarestorage.com", "b", "a", "s")
        assertTrue(result.ok)
        assertEquals("S3 access good — no backup yet", result.line)
    }

    @Test
    fun probeTreats403AsDenied() {
        val http = OkHttpClient.Builder().addInterceptor {
            Response.Builder()
                .request(it.request())
                .protocol(Protocol.HTTP_1_1)
                .code(403)
                .message("Forbidden")
                .body(ByteArray(0).toResponseBody())
                .build()
        }.build()
        val result = S3Client(http).probe("https://abc.r2.cloudflarestorage.com", "b", "a", "s")
        assertFalse(result.ok)
        assertEquals("S3 access denied", result.line)
    }

    @Test
    fun probeDecryptsPresentBackup() {
        val blob = BackupCrypto.encrypt("payload".toByteArray(), "pass", java.security.SecureRandom())
        val http = OkHttpClient.Builder().addInterceptor {
            Response.Builder()
                .request(it.request())
                .protocol(Protocol.HTTP_1_1)
                .code(200)
                .message("OK")
                .body(blob.toResponseBody())
                .build()
        }.build()
        val ok = S3Client(http).probe("https://abc.r2.cloudflarestorage.com", "b", "a", "s", "pass")
        assertTrue(ok.ok)
        assertEquals("S3 access good — backup decrypts", ok.line)
        val bad = S3Client(http).probe("https://abc.r2.cloudflarestorage.com", "b", "a", "s", "nope")
        assertFalse(bad.ok)
        assertEquals("Wrong encryption key", bad.line)
    }

    @Test
    fun probeAsksForEncryptionKeyWhenBackupPresent() {
        val http = OkHttpClient.Builder().addInterceptor {
            Response.Builder()
                .request(it.request())
                .protocol(Protocol.HTTP_1_1)
                .code(200)
                .message("OK")
                .body("x".toByteArray().toResponseBody())
                .build()
        }.build()
        val result = S3Client(http).probe("https://abc.r2.cloudflarestorage.com", "b", "a", "s", "")
        assertTrue(result.ok)
        assertEquals("S3 access good — backup present. Set encryption key to verify.", result.line)
    }
}

class BackupStampsTest {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    @Test
    fun aFractionalStampDecodesRounded() {
        val poisoned = """
            {
              "exportedAt": 1794951762423,
              "items": [{
                "id": "t19", "kind": "todo", "text": "Amazon USB wifi",
                "createdAt": 1794951760000, "updatedAt": 1794951762423.9924,
                "order": 179500, "orderedAt": 1795000000000
              }],
              "deletedIds": []
            }
        """.trimIndent()
        val doc = BackupStamps.decodeDocument(poisoned, json)
        assertEquals(1794951762424L, doc.items.single().updatedAt)
        assertEquals(1794951760000L, doc.items.single().createdAt)
    }

    @Test
    fun integralDocumentsComeBackUnchanged() {
        val element = json.parseToJsonElement(
            """{"exportedAt":5,"items":[{"id":"a","updatedAt":10,"weatherLat":43.46}],"chats":[]}""",
        )
        assertTrue(BackupStamps.roundStamps(element) === element)
    }

    @Test
    fun legitimateFractionalNumbersSurvive() {
        val element = json.parseToJsonElement(
            """{"items":[{"id":"a","price":190.125,"speed":1.4,"weatherLat":43.4610,"updatedAt":1794951762423.9924}]}""",
        )
        val item = BackupStamps.roundStamps(element).let { it as JsonObject }["items"]!!
            .let { it as JsonArray }.single().let { it as JsonObject }
        assertEquals(190.125, item["price"]!!.let { it as JsonPrimitive }.doubleOrNull!!, 0.0)
        assertEquals(1.4, item["speed"]!!.let { it as JsonPrimitive }.doubleOrNull!!, 0.0)
        assertEquals(43.4610, item["weatherLat"]!!.let { it as JsonPrimitive }.doubleOrNull!!, 0.0)
        assertEquals(1794951762424L, item["updatedAt"]!!.let { it as JsonPrimitive }.longOrNull)
    }

    @Test
    fun positionMsAndPinChangeAtAreStamps() {
        val element = json.parseToJsonElement(
            """{"pinChanges":[{"packageName":"x","pinned":false,"at":1000.5}],"podcasts":{"progress":[{"episodeId":"e","positionMs":1234.6,"lastPlayedAt":9}]}}""",
        )
        val text = BackupStamps.roundStamps(element).toString()
        assertTrue(text.contains("\"at\":1001"))
        assertTrue(text.contains("\"positionMs\":1235"))
    }
}

class BackupMergeTest {
    @Test
    fun unionsItemsAndDropsDeleted() {
        val a = BackupDocument(
            exportedAt = 2,
            items = listOf(LocalItem("1", "todo", "new", createdAt = 1, updatedAt = 5)),
            deletedIds = listOf("9"),
        )
        val b = BackupDocument(
            exportedAt = 1,
            items = listOf(
                LocalItem("1", "todo", "old", createdAt = 1, updatedAt = 1),
                LocalItem("2", "todo", "keep", createdAt = 1),
                LocalItem("9", "todo", "gone", createdAt = 1),
            ),
        )
        val merged = BackupMerge.merge(a, b)
        assertEquals("new", merged.items.find { it.id == "1" }?.text)
        assertTrue(merged.items.any { it.id == "2" })
        assertFalse(merged.items.any { it.id == "9" })
    }

    @Test
    fun firstJoinKeepsLocalWhenRemoteIsEmpty() {
        val local = BackupDocument(
            exportedAt = 10,
            items = listOf(
                LocalItem("todo-1", "todo", "buy milk", createdAt = 1, updatedAt = 1),
                LocalItem("note-1", "note", "secret", createdAt = 2, updatedAt = 2),
            ),
            pins = listOf("xyz.cdr.builderlauncher"),
            watchlist = listOf(WatchItem("AAPL", "Apple", addedAt = 1)),
            podcasts = PodcastBackup(
                shows = listOf(PodcastShow("https://feeds.example/show", "Show")),
                episodes = listOf(PodcastEpisode("ep-1", "https://feeds.example/show", "Ep")),
            ),
        )
        val emptyRemote = BackupDocument(exportedAt = 1)
        val fromNull = BackupMerge.join(local, null)
        val fromEmpty = BackupMerge.join(local, emptyRemote)
        for (joined in listOf(fromNull, fromEmpty)) {
            assertEquals("buy milk", joined.items.find { it.id == "todo-1" }?.text)
            assertEquals("secret", joined.items.find { it.id == "note-1" }?.text)
            assertTrue(joined.pins.contains("xyz.cdr.builderlauncher"))
            assertEquals("AAPL", joined.watchlist.single().symbol)
            assertEquals("Show", joined.podcasts.shows.single().title)
            assertEquals("ep-1", joined.podcasts.episodes.single().id)
        }
    }

    @Test
    fun firstJoinUnionsLocalWithExistingAccountOrS3() {
        val local = BackupDocument(
            exportedAt = 5,
            items = listOf(LocalItem("phone", "todo", "on phone", createdAt = 1, updatedAt = 1)),
            watchlist = listOf(WatchItem("TSLA", "Tesla", addedAt = 1)),
        )
        val remote = BackupDocument(
            exportedAt = 8,
            items = listOf(LocalItem("cloud", "note", "in cloud", createdAt = 2, updatedAt = 2)),
            watchlist = listOf(WatchItem("AAPL", "Apple", addedAt = 2)),
        )
        val joined = BackupMerge.join(local, remote)
        assertTrue(joined.items.any { it.id == "phone" && it.text == "on phone" })
        assertTrue(joined.items.any { it.id == "cloud" && it.text == "in cloud" })
        assertEquals(setOf("AAPL", "TSLA"), joined.watchlist.map { it.symbol }.toSet())
    }

    @Test
    fun mergePutsUnseenTasksOnTopAndKeepsANewerTextEdit() {
        val phone = BackupDocument(
            exportedAt = 20,
            items = listOf(
                LocalItem("a", "todo", "alpha", createdAt = 100, order = 599, orderedAt = 600),
                LocalItem("b", "todo", "beta", createdAt = 200, order = 598, orderedAt = 600),
                LocalItem("note", "note", "keep", createdAt = 5),
            ),
        )
        val web = BackupDocument(
            exportedAt = 10,
            items = listOf(
                LocalItem("a", "todo", "alpha edited", createdAt = 100, updatedAt = 700),
                LocalItem("b", "todo", "beta", createdAt = 200),
                LocalItem("c", "todo", "from web", createdAt = 400),
                LocalItem("note", "note", "keep", createdAt = 5),
            ),
        )
        val merged = BackupMerge.merge(phone, web)
        assertEquals(
            listOf("from web", "alpha edited", "beta", "keep"),
            merged.items.map { it.text },
        )
        assertEquals(700L, merged.items.first { it.id == "a" }.updatedAt)
        assertEquals(599L, merged.items.first { it.id == "a" }.order)
        assertEquals(600L, merged.items.first { it.id == "a" }.orderedAt)
    }

    @Test
    fun mergeKeepsLocalShowNotesWhenCloudOmitsThem() {
        val html = "<p>show notes</p>"
        val local = BackupDocument(
            exportedAt = 10,
            podcasts = PodcastBackup(
                episodes = listOf(
                    PodcastEpisode("ep-1", "https://feeds.example/show", "Ep", pubDate = 5, description = html),
                ),
            ),
        )
        val remote = BackupDocument(
            exportedAt = 11,
            podcasts = PodcastBackup(
                episodes = listOf(
                    PodcastEpisode("ep-1", "https://feeds.example/show", "Ep", pubDate = 5, description = ""),
                ),
            ),
        )
        val joined = BackupMerge.join(local, remote)
        assertEquals(html, joined.podcasts.episodes.single().description)
    }

    @Test
    fun mergeDropsAnAlarmDeletedOnEitherSide() {
        val gone = ClockAlarm(id = "a-gone", hour = 7, minute = 30, label = "up")
        val keep = ClockAlarm(id = "a-keep", hour = 8, minute = 0, label = "keep")
        val phone = BackupDocument(
            exportedAt = 20,
            alarms = listOf(keep),
            deletedAlarmIds = listOf(gone.id),
        )
        val cloud = BackupDocument(
            exportedAt = 10,
            alarms = listOf(gone, keep),
        )
        val merged = BackupMerge.merge(phone, cloud)
        assertEquals(listOf(keep.id), merged.alarms.map { it.id })
        assertTrue(merged.deletedAlarmIds.contains(gone.id))

        val otherWay = BackupMerge.merge(cloud, phone)
        assertEquals(listOf(keep.id), otherWay.alarms.map { it.id })
        assertTrue(otherWay.deletedAlarmIds.contains(gone.id))
    }

    @Test
    fun mergeKeepsADismissedAlarmFromRingingAgain() {
        val fired = ClockAlarm(id = "a1", hour = 7, minute = 30, lastFiredAt = 2_000L)
        val stale = ClockAlarm(id = "a1", hour = 7, minute = 30, lastFiredAt = null, snoozeUntil = 500L)
        val phone = BackupDocument(exportedAt = 20, alarms = listOf(fired))
        val cloud = BackupDocument(exportedAt = 30, alarms = listOf(stale))
        val merged = BackupMerge.merge(phone, cloud)
        assertEquals(2_000L, merged.alarms.single().lastFiredAt)
        assertNull(merged.alarms.single().snoozeUntil)

        val otherWay = BackupMerge.merge(cloud, phone)
        assertEquals(2_000L, otherWay.alarms.single().lastFiredAt)
        assertNull(otherWay.alarms.single().snoozeUntil)
    }

    @Test
    fun mergeKeepsADisabledAlarmOffWhenTheOtherCopyIsStillOn() {
        val off = ClockAlarm(id = "a1", hour = 7, minute = 30, enabled = false, label = "up", lastFiredAt = 2_000L)
        val on = ClockAlarm(id = "a1", hour = 7, minute = 30, enabled = true, label = "up", snoozeUntil = 9_000L)
        val phone = BackupDocument(exportedAt = 20, alarms = listOf(off))
        val cloud = BackupDocument(exportedAt = 40, alarms = listOf(on))
        for (merged in listOf(BackupMerge.merge(phone, cloud), BackupMerge.merge(cloud, phone))) {
            val alarm = merged.alarms.single()
            assertFalse(alarm.enabled)
            assertEquals(2_000L, alarm.lastFiredAt)
            assertNull(alarm.snoozeUntil)
        }
    }

    @Test
    fun mergeTurnsAnAlarmBackOnWhenThatEditIsNewer() {
        val off = ClockAlarm(id = "a1", hour = 7, minute = 30, enabled = false, updatedAt = 100)
        val on = ClockAlarm(id = "a1", hour = 7, minute = 30, enabled = true, updatedAt = 200, snoozeUntil = 9_000L)
        val phone = BackupDocument(exportedAt = 20, alarms = listOf(off))
        val cloud = BackupDocument(exportedAt = 10, alarms = listOf(on))
        for (merged in listOf(BackupMerge.merge(phone, cloud), BackupMerge.merge(cloud, phone))) {
            val alarm = merged.alarms.single()
            assertTrue(alarm.enabled)
            assertEquals(200L, alarm.updatedAt)
            assertEquals(9_000L, alarm.snoozeUntil)
        }
    }

    @Test
    fun mergeKeepsANewerDisableOverAnOlderEnable() {
        val off = ClockAlarm(id = "a1", hour = 7, minute = 30, enabled = false, updatedAt = 500)
        val on = ClockAlarm(id = "a1", hour = 7, minute = 30, enabled = true, updatedAt = 100)
        val phone = BackupDocument(exportedAt = 10, alarms = listOf(off))
        val cloud = BackupDocument(exportedAt = 90, alarms = listOf(on))
        for (merged in listOf(BackupMerge.merge(phone, cloud), BackupMerge.merge(cloud, phone))) {
            val alarm = merged.alarms.single()
            assertFalse(alarm.enabled)
            assertEquals(500L, alarm.updatedAt)
        }
    }

    @Test
    fun mergeDropsANoteDeletedOnEitherSideEvenIfTheCopyIsNewer() {
        val gone = LocalItem("n-gone", "note", "secret", createdAt = 1, updatedAt = 50)
        val keep = LocalItem("n-keep", "note", "keep", createdAt = 1, updatedAt = 2)
        val phone = BackupDocument(
            exportedAt = 20,
            items = listOf(keep),
            deletedIds = listOf(gone.id),
        )
        val cloud = BackupDocument(
            exportedAt = 30,
            items = listOf(gone, keep),
        )
        val merged = BackupMerge.merge(phone, cloud)
        assertEquals(listOf(keep.id), merged.items.map { it.id })
        assertTrue(merged.deletedIds.contains(gone.id))

        val otherWay = BackupMerge.merge(cloud, phone)
        assertEquals(listOf(keep.id), otherWay.items.map { it.id })
        assertTrue(otherWay.deletedIds.contains(gone.id))
    }

    @Test
    fun reopeningATaskBeatsTheSyncedCompletedCopy() {
        val reopened = LocalItem("t1", "todo", "buy screws", createdAt = 100, updatedAt = 3_000)
        val completed = LocalItem("t1", "todo", "buy screws", createdAt = 100, completedAt = 2_000)
        val phone = BackupDocument(exportedAt = 30, items = listOf(reopened))
        val cloud = BackupDocument(exportedAt = 20, items = listOf(completed))
        // Last-write-wins must follow the edit time of the toggle, not the
        // stale completedAt of the snapshot the reopen is undoing.
        assertNull(BackupMerge.merge(phone, cloud).items.single().completedAt)
        assertNull(BackupMerge.merge(cloud, phone).items.single().completedAt)
    }

    @Test
    fun aFreshCompletionBeatsAnUnsyncedOpenCopy() {
        val open = LocalItem("t1", "todo", "x", createdAt = 100)
        val completed = LocalItem("t1", "todo", "x", createdAt = 100, completedAt = 2_000)
        val phone = BackupDocument(exportedAt = 30, items = listOf(open))
        val cloud = BackupDocument(exportedAt = 20, items = listOf(completed))
        for (merged in listOf(BackupMerge.merge(phone, cloud), BackupMerge.merge(cloud, phone))) {
            assertEquals(2_000L, merged.items.single().completedAt)
        }
    }

    @Test
    fun aDismissedEpisodeStaysDismissedAgainstTheSyncedPlay() {
        val show = PodcastShow("https://feeds.example/show", "Show")
        val episode = PodcastEpisode("ep", show.feedUrl, "Nope", pubDate = 9)
        val dismissed = EpisodeProgress("ep", positionMs = 12_000, lastPlayedAt = 40, skipped = true)
        val played = EpisodeProgress("ep", positionMs = 12_000, lastPlayedAt = 40)
        val phone = BackupDocument(
            exportedAt = 50,
            podcasts = PodcastBackup(shows = listOf(show), episodes = listOf(episode), progress = listOf(dismissed)),
        )
        val cloud = BackupDocument(
            exportedAt = 40,
            podcasts = PodcastBackup(shows = listOf(show), episodes = listOf(episode), progress = listOf(played)),
        )
        for (merged in listOf(BackupMerge.merge(phone, cloud), BackupMerge.merge(cloud, phone))) {
            val row = merged.podcasts.progress.single { it.episodeId == "ep" }
            assertTrue(row.skipped)
            val progress = merged.podcasts.progress.associateBy { it.episodeId }
            assertFalse(
                Podcasts.homeRows(listOf(show), listOf(episode), progress)
                    .filterIsInstance<PodcastHomeRow.Fresh>()
                    .any { it.episode.id == "ep" },
            )
            assertEquals(
                null,
                Podcasts.nextEpisode(
                    listOf(PodcastEpisode("older", show.feedUrl, "Older", pubDate = 1), episode),
                    "older",
                    progress,
                ),
            )
        }
    }

    @Test
    fun aLaterListenBeatsAnOlderDismiss() {
        val dismissed = EpisodeProgress("ep", lastPlayedAt = 40, skipped = true)
        val played = EpisodeProgress("ep", positionMs = 1_000, lastPlayedAt = 80)
        val phone = BackupDocument(exportedAt = 40, podcasts = PodcastBackup(progress = listOf(dismissed)))
        val cloud = BackupDocument(exportedAt = 80, podcasts = PodcastBackup(progress = listOf(played)))
        for (merged in listOf(BackupMerge.merge(phone, cloud), BackupMerge.merge(cloud, phone))) {
            assertFalse(merged.podcasts.progress.single().skipped)
            assertEquals(80L, merged.podcasts.progress.single().lastPlayedAt)
        }
    }

    @Test
    fun mergeDropsAPinUnpinnedOnEitherSide() {
        val phone = BackupDocument(
            exportedAt = 20,
            pins = listOf("keep"),
            pinChanges = listOf(PinChange("gone", pinned = false, at = 20)),
        )
        val cloud = BackupDocument(
            exportedAt = 10,
            pins = listOf("keep", "gone"),
        )
        for (merged in listOf(BackupMerge.merge(phone, cloud), BackupMerge.merge(cloud, phone))) {
            assertEquals(listOf("keep"), merged.pins)
            val change = merged.pinChanges.single { it.packageName == "gone" }
            assertFalse(change.pinned)
            assertEquals(20L, change.at)
        }
    }

    @Test
    fun mergeKeepsAPinWhenThatPinIsNewerThanTheUnpin() {
        val phone = BackupDocument(
            exportedAt = 30,
            pins = listOf("keep", "back"),
            pinChanges = listOf(PinChange("back", pinned = true, at = 30)),
        )
        val cloud = BackupDocument(
            exportedAt = 20,
            pins = listOf("keep"),
            pinChanges = listOf(PinChange("back", pinned = false, at = 10)),
        )
        for (merged in listOf(BackupMerge.merge(phone, cloud), BackupMerge.merge(cloud, phone))) {
            assertEquals(listOf("keep", "back"), merged.pins)
            val change = merged.pinChanges.single { it.packageName == "back" }
            assertTrue(change.pinned)
            assertEquals(30L, change.at)
        }
    }

    @Test
    fun mergeDropsAPinWhenTheUnpinStampMatchesThePin() {
        val pinned = BackupDocument(
            exportedAt = 10,
            pins = listOf("app"),
            pinChanges = listOf(PinChange("app", pinned = true, at = 5)),
        )
        val unpinned = BackupDocument(
            exportedAt = 10,
            pins = emptyList(),
            pinChanges = listOf(PinChange("app", pinned = false, at = 5)),
        )
        for (merged in listOf(BackupMerge.merge(pinned, unpinned), BackupMerge.merge(unpinned, pinned))) {
            assertFalse(merged.pins.contains("app"))
            assertFalse(merged.pinChanges.single { it.packageName == "app" }.pinned)
        }
    }

    @Test
    fun mergeStillUnionsPinsThatHaveNoRecordedChange() {
        val phone = BackupDocument(exportedAt = 2, pins = listOf("a", "b"))
        val cloud = BackupDocument(exportedAt = 1, pins = listOf("b", "c"))
        assertEquals(listOf("a", "b", "c"), BackupMerge.merge(phone, cloud).pins)
        assertEquals(listOf("b", "c", "a"), BackupMerge.merge(cloud, phone).pins)
    }

    @Test
    fun mergeKeepsAReAddedArticleAndStillHonorsANewerDelete() {
        val article = ReadArticle(
            id = "r1",
            url = "https://example.com/a",
            title = "Title",
            publication = "Example",
            text = "The article body.",
            addedAt = 50,
        )
        val restored = BackupDocument(exportedAt = 50, reads = ReadBackup(articles = listOf(article)))
        val deleted = BackupDocument(exportedAt = 10, reads = ReadBackup(deletedIds = listOf("r1")))
        for (merged in listOf(BackupMerge.merge(restored, deleted), BackupMerge.merge(deleted, restored))) {
            assertEquals(listOf("r1"), merged.reads.articles.map { it.id })
            assertFalse(merged.reads.deletedIds.contains("r1"))
        }
        val newerDelete = BackupDocument(exportedAt = 60, reads = ReadBackup(deletedIds = listOf("r1")))
        val stale = BackupDocument(exportedAt = 40, reads = ReadBackup(articles = listOf(article)))
        for (merged in listOf(BackupMerge.merge(newerDelete, stale), BackupMerge.merge(stale, newerDelete))) {
            assertTrue(merged.reads.articles.isEmpty())
            assertTrue(merged.reads.deletedIds.contains("r1"))
        }
    }

    @Test
    fun overwriteWarningNamesLocalData() {
        assertTrue(BackupService.OVERWRITE_WARNING.contains("overwrite any local data"))
        assertTrue(BackupService.OVERWRITE_WARNING.contains("unless the snapshot includes them"))
    }

    @Test
    fun mergeHonorsWatchlistPodcastChatAndZoneTombstones() {
        val deleted = BackupDocument(
            exportedAt = 200,
            deletedWatchAt = mapOf("AAPL" to 200L),
            deletedChatIds = listOf("c1"),
            deletedZoneIds = listOf("z1"),
            podcasts = PodcastBackup(deletedShowAt = mapOf("https://ex.ample/feed" to 200L)),
        )
        val stale = BackupDocument(
            exportedAt = 150,
            watchlist = listOf(
                WatchItem("AAPL", "Apple", addedAt = 100L),
                WatchItem("MSFT", "Microsoft", addedAt = 100L),
            ),
            chats = listOf(ChatThread("c1", 100L, 100L), ChatThread("c2", 100L, 100L)),
            zones = listOf(WorldClock("z1", "NYC", "America/New_York"), WorldClock("z2", "UTC", "UTC")),
            podcasts = PodcastBackup(
                shows = listOf(PodcastShow("https://EX.ample/feed", "Show", subscribedAt = 100L)),
                episodes = listOf(PodcastEpisode(id = "ep1", showId = "https://EX.ample/feed", title = "Ep", enclosureUrl = "https://ex.ample/ep.mp3")),
            ),
        )
        for (merged in listOf(BackupMerge.merge(deleted, stale), BackupMerge.merge(stale, deleted))) {
            assertEquals(listOf("MSFT"), merged.watchlist.map { it.symbol })
            assertEquals(200L, merged.deletedWatchAt["AAPL"])
            assertEquals(listOf("c2"), merged.chats.map { it.id })
            assertEquals(listOf("c1"), merged.deletedChatIds)
            assertEquals(listOf("z2"), merged.zones.map { it.id })
            assertEquals(listOf("z1"), merged.deletedZoneIds)
            assertTrue(merged.podcasts.shows.isEmpty())
            assertTrue(merged.podcasts.episodes.isEmpty())
            assertEquals(200L, merged.podcasts.deletedShowAt["https://ex.ample/feed"])
        }
        val reAdded = BackupDocument(
            exportedAt = 300,
            watchlist = listOf(WatchItem("AAPL", "Apple", addedAt = 300L)),
            podcasts = PodcastBackup(shows = listOf(PodcastShow("https://ex.ample/feed", "Show", subscribedAt = 300L))),
        )
        for (merged in listOf(BackupMerge.merge(reAdded, deleted), BackupMerge.merge(deleted, reAdded))) {
            assertEquals(listOf("AAPL"), merged.watchlist.map { it.symbol })
            assertFalse(merged.deletedWatchAt.containsKey("AAPL"))
            assertEquals(1, merged.podcasts.shows.size)
            assertFalse(merged.podcasts.deletedShowAt.containsKey("https://ex.ample/feed"))
        }
    }

    @Test
    fun mergeKeepsTimestampedArticleAndVideoDeletesAgainstNewerExportedAt() {
        val deleted = BackupDocument(
            exportedAt = 100,
            reads = ReadBackup(deletedIds = listOf("r1"), deletedAt = mapOf("r1" to 100L)),
            videos = VideoBackup(deletedIds = listOf("v1"), deletedAt = mapOf("v1" to 100L)),
        )
        val staleNewerExport = BackupDocument(
            exportedAt = 500,
            reads = ReadBackup(
                articles = listOf(ReadArticle("r1", "https://ex.ample/a", "Old", "Ex", "body", addedAt = 50L)),
            ),
            videos = VideoBackup(
                videos = listOf(SavedVideo("v1", "https://youtube.com/watch?v=1", "Old", addedAt = 50L)),
            ),
        )
        for (merged in listOf(BackupMerge.merge(deleted, staleNewerExport), BackupMerge.merge(staleNewerExport, deleted))) {
            assertTrue(merged.reads.articles.isEmpty())
            assertEquals(100L, merged.reads.deletedAt["r1"])
            assertTrue(merged.videos.videos.isEmpty())
            assertEquals(100L, merged.videos.deletedAt["v1"])
        }
    }

    @Test
    fun accountClientGetVaultRoundsFractionalStamps() {
        val body = """{"ok":true,"revision":2,"document":{"exportedAt":1794951762423.9,"items":[{"id":"t1","kind":"todo","text":"hi","createdAt":10,"updatedAt":1794951762423.4}],"deletedWatchAt":{"AAPL":200.6}}}"""
        val http = OkHttpClient.Builder().addInterceptor {
            Response.Builder()
                .request(it.request())
                .protocol(Protocol.HTTP_1_1)
                .code(200)
                .message("OK")
                .body(body.toResponseBody())
                .build()
        }.build()
        val env = AccountClient(http = http).getVault("tok")
        val doc = env.document!!
        assertEquals(1794951762424L, doc.exportedAt)
        assertEquals(1794951762423L, doc.items.single().updatedAt)
        assertEquals(201L, doc.deletedWatchAt["AAPL"])
    }

    @Test
    fun mergeSettingsNeverCopiesCredentialsAcrossDifferentProviders() {
        val olderXai = BackupDocument(
            exportedAt = 10,
            settings = BackupSettings(
                provider = LlmProvider.XAI,
                apiKey = "xai-secret",
                oauthAccess = "xai-access",
                oauthRefresh = "xai-refresh",
                oauthExpiresAtEpochMs = 99_000L,
                oauthAccount = "xai@example.com",
            ),
        )
        val newerOpenAi = BackupDocument(
            exportedAt = 20,
            settings = BackupSettings(provider = LlmProvider.OPENAI),
        )
        for (merged in listOf(BackupMerge.merge(newerOpenAi, olderXai), BackupMerge.merge(olderXai, newerOpenAi))) {
            assertEquals(LlmProvider.OPENAI, merged.settings.provider)
            assertNull(merged.settings.apiKey)
            assertNull(merged.settings.oauthAccess)
            assertNull(merged.settings.oauthRefresh)
            assertNull(merged.settings.oauthExpiresAtEpochMs)
            assertNull(merged.settings.oauthAccount)
        }
    }

    @Test
    fun mergeSettingsStillPreservesCredentialsForSameProvider() {
        val older = BackupDocument(
            exportedAt = 10,
            settings = BackupSettings(
                provider = LlmProvider.XAI,
                apiKey = "xai-secret",
                oauthAccess = "xai-access",
                oauthRefresh = "xai-refresh",
                oauthExpiresAtEpochMs = 99_000L,
                oauthAccount = "xai@example.com",
            ),
        )
        val newerWithoutCreds = BackupDocument(
            exportedAt = 20,
            settings = BackupSettings(provider = LlmProvider.XAI),
        )
        for (merged in listOf(BackupMerge.merge(newerWithoutCreds, older), BackupMerge.merge(older, newerWithoutCreds))) {
            assertEquals(LlmProvider.XAI, merged.settings.provider)
            assertEquals("xai-secret", merged.settings.apiKey)
            assertEquals("xai-access", merged.settings.oauthAccess)
            assertEquals("xai-refresh", merged.settings.oauthRefresh)
            assertEquals(99_000L, merged.settings.oauthExpiresAtEpochMs)
            assertEquals("xai@example.com", merged.settings.oauthAccount)
        }
    }

    @Test
    fun applyBackupSettingsSwitchesProviderBeforeApplyingCredentials() {
        val current = xyz.cdr.builderlauncher.data.BuilderSettings(
            provider = LlmProvider.XAI,
            apiKey = "xai-secret",
            oauthAccess = "xai-access",
            oauthRefresh = "xai-refresh",
            oauthExpiresAtEpochMs = 99_000L,
            oauthAccount = "xai@example.com",
        )
        val accounts = mapOf(
            LlmProvider.XAI.name to xyz.cdr.builderlauncher.data.ProviderAccount.of(current),
            LlmProvider.ANTHROPIC.name to xyz.cdr.builderlauncher.data.ProviderAccount(apiKey = "anth-local"),
        )

        val restoredOpenAi = xyz.cdr.builderlauncher.data.SettingsRepository.applyBackupSettings(
            accounts = accounts,
            current = current,
            restored = BackupSettings(provider = LlmProvider.OPENAI),
        )
        assertEquals(LlmProvider.OPENAI, restoredOpenAi.provider)
        assertEquals("", restoredOpenAi.apiKey)
        assertEquals("", restoredOpenAi.oauthAccess)
        assertEquals("", restoredOpenAi.oauthRefresh)
        assertEquals(0L, restoredOpenAi.oauthExpiresAtEpochMs)
        assertEquals("", restoredOpenAi.oauthAccount)

        val restoredAnthropic = xyz.cdr.builderlauncher.data.SettingsRepository.applyBackupSettings(
            accounts = accounts,
            current = current,
            restored = BackupSettings(provider = LlmProvider.ANTHROPIC),
        )
        assertEquals(LlmProvider.ANTHROPIC, restoredAnthropic.provider)
        assertEquals("anth-local", restoredAnthropic.apiKey)
        assertEquals("", restoredAnthropic.oauthAccess)

        val restoredAnthropicWithKey = xyz.cdr.builderlauncher.data.SettingsRepository.applyBackupSettings(
            accounts = accounts,
            current = current,
            restored = BackupSettings(provider = LlmProvider.ANTHROPIC, apiKey = "anth-cloud"),
        )
        assertEquals("anth-cloud", restoredAnthropicWithKey.apiKey)
    }

    @Test
    fun backupSettingsAndVideoProgressRoundTripAndMerge() {
        val local = BackupDocument(
            exportedAt = 300L,
            videos = VideoBackup(
                videos = listOf(SavedVideo("vKeep", "https://www.youtube.com/watch?v=aaaaaaaaaaa", "Keep", addedAt = 50L)),
                progress = listOf(VideoProgress("vKeep", positionMs = 45_000L, durationMs = 120_000L, lastPlayedAt = 280L)),
                deletedIds = listOf("vDrop"),
                deletedAt = mapOf("vDrop" to 200L),
            ),
            settings = BackupSettings.from(
                xyz.cdr.builderlauncher.data.BuilderSettings(videoResolverUrl = "https://piped.example.com"),
                includeApiKey = false,
            ),
        )
        val remote = BackupDocument(
            exportedAt = 100L,
            videos = VideoBackup(
                videos = listOf(
                    SavedVideo("vKeep", "https://www.youtube.com/watch?v=aaaaaaaaaaa", "Keep", addedAt = 50L),
                    SavedVideo("vDrop", "https://www.youtube.com/watch?v=bbbbbbbbbbb", "Drop", addedAt = 50L),
                ),
                progress = listOf(
                    VideoProgress("vKeep", positionMs = 12_000L, durationMs = 120_000L, lastPlayedAt = 150L),
                    VideoProgress("vDrop", positionMs = 20_000L, durationMs = 60_000L, lastPlayedAt = 90L),
                ),
            ),
            settings = BackupSettings(videoResolverUrl = "https://old.example.com"),
        )
        for (merged in listOf(BackupMerge.merge(local, remote), BackupMerge.merge(remote, local))) {
            assertEquals("https://piped.example.com", merged.settings.videoResolverUrl)
            assertEquals(1, merged.videos.progress.size)
            assertEquals("vKeep", merged.videos.progress.single().videoId)
            assertEquals(45_000L, merged.videos.progress.single().positionMs)
            assertEquals(120_000L, merged.videos.progress.single().durationMs)
            assertEquals(280L, merged.videos.progress.single().lastPlayedAt)
        }
        val applied = xyz.cdr.builderlauncher.data.SettingsRepository.applyBackupSettings(
            accounts = emptyMap(),
            current = xyz.cdr.builderlauncher.data.BuilderSettings(),
            restored = local.settings,
        )
        assertEquals("https://piped.example.com", applied.videoResolverUrl)
    }

    @Test
    fun mergeTieBreakersPreferFirstDocumentForItemsChatsAlarmsAndZones() {
        val a = BackupDocument(
            exportedAt = 500L,
            items = listOf(LocalItem(id = "i1", kind = "todo", text = "from A", createdAt = 100L, updatedAt = 200L)),
            chats = listOf(ChatThread(id = "c1", createdAt = 100L, updatedAt = 200L, messages = listOf(ChatMessage("user", "A")))),
            alarms = listOf(ClockAlarm(id = "a1", hour = 7, minute = 0, label = "from A", enabled = true, updatedAt = 200L)),
            zones = listOf(WorldClock(id = "z1", label = "NYC A", zoneId = "America/New_York")),
        )
        val b = BackupDocument(
            exportedAt = 500L,
            items = listOf(LocalItem(id = "i1", kind = "todo", text = "from B", createdAt = 100L, updatedAt = 200L)),
            chats = listOf(ChatThread(id = "c1", createdAt = 100L, updatedAt = 200L, messages = listOf(ChatMessage("user", "B")))),
            alarms = listOf(ClockAlarm(id = "a1", hour = 8, minute = 30, label = "from B", enabled = true, updatedAt = 200L)),
            zones = listOf(WorldClock(id = "z1", label = "NYC B", zoneId = "America/New_York")),
        )
        val mergedTie = BackupMerge.merge(a, b)
        assertEquals("from A", mergedTie.items.single().text)
        assertEquals("A", mergedTie.chats.single().messages.single().content)
        assertEquals("from A", mergedTie.alarms.single().label)
        assertEquals("NYC A", mergedTie.zones.single().label)

        val newerB = b.copy(exportedAt = 900L)
        val mergedNewerB = BackupMerge.merge(a, newerB)
        assertEquals("NYC B", mergedNewerB.zones.single().label)
    }

    @Test
    fun newerLocalChatAppendSurvivesJoinAgainstOlderRemote() {
        // pullFrom re-joins live state at apply time (mirroring syncUp). A chat
        // reply appended locally after the pull snapshot — newer updatedAt — must
        // survive the join against the older remote thread, so a follow-up answer
        // is never wiped by a stale pull. Order-independent.
        val remote = BackupDocument(
            exportedAt = 500L,
            chats = listOf(ChatThread(id = "c1", createdAt = 100L, updatedAt = 200L, messages = listOf(ChatMessage("user", "Q")))),
        )
        val live = BackupDocument(
            exportedAt = 500L,
            chats = listOf(
                ChatThread(
                    id = "c1", createdAt = 100L, updatedAt = 900L,
                    messages = listOf(ChatMessage("user", "Q"), ChatMessage("assistant", "A")),
                ),
            ),
        )
        val merged = BackupMerge.join(live, remote)
        val thread = merged.chats.single()
        assertEquals(900L, thread.updatedAt)
        assertEquals(2, thread.messages.size)
        assertEquals("A", thread.messages.last().content)
        val mergedReversed = BackupMerge.join(remote, live)
        assertEquals(2, mergedReversed.chats.single().messages.size)
        assertEquals("A", mergedReversed.chats.single().messages.last().content)
    }

    @Test
    fun accountClientStoreArticleAudioEncodesQueryParams() {
        val url = AccountClient.storeArticleAudioUrl(
            origin = "https://builder.cdr.xyz",
            articleId = "r1&admin=true",
            voice = "leo/v2?x=1",
            hash = "abc#def 123",
            index = 3,
        )
        val parsed = url.toHttpUrl()
        assertEquals("https", parsed.scheme)
        assertEquals("builder.cdr.xyz", parsed.host)
        assertEquals("/api/articles/audio", parsed.encodedPath)
        assertEquals("r1&admin=true", parsed.queryParameter("id"))
        assertEquals("leo/v2?x=1", parsed.queryParameter("voice"))
        assertEquals("abc#def 123", parsed.queryParameter("hash"))
        assertEquals("3", parsed.queryParameter("index"))
        assertNull(parsed.queryParameter("admin"))
    }
}
