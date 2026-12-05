package xyz.cdr.builderlauncher.podcasts

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.backup.PodcastBackup
import java.io.File

class PodcastsRepositoryTest {
    @Test
    fun unsubscribePersistsOnceAndDeletesThatShowsFiles() {
        val dir = File.createTempFile("podcasts-unsub", "").also { it.delete() }
        dir.mkdirs()
        val repo = PodcastsRepository(File(dir, "podcasts.json"), File(dir, "cache"))
        val keep = PodcastShow("https://keep.fm/rss", "Keep")
        val drop = PodcastShow("https://drop.fm/rss", "Drop")
        repo.importBackup(
            PodcastBackup(
                shows = listOf(keep, drop),
                episodes = listOf(
                    episode("keep-1", keep.feedUrl),
                    episode("drop-1", drop.feedUrl),
                    episode("drop-2", drop.feedUrl),
                    episode("drop-3", drop.feedUrl),
                ),
                progress = listOf(EpisodeProgress("drop-1", positionMs = 1, lastPlayedAt = 9)),
            ),
        )
        val cache = File(dir, "cache")
        File(cache, Podcasts.cacheFileName("drop-1")).writeText("audio")
        File(cache, Podcasts.cacheFileName("drop-1") + ".part").writeText("partial")
        File(cache, Podcasts.cacheFileName("keep-1")).writeText("keep")
        val writes = repo.persistWrites
        repo.unsubscribe(drop.feedUrl)
        assertEquals(1, repo.persistWrites - writes)
        assertEquals(listOf(keep.feedUrl), repo.shows.value.map { it.feedUrl })
        assertEquals(listOf("keep-1"), repo.episodes.value.map { it.id })
        assertFalse(repo.progress.value.containsKey("drop-1"))
        assertFalse(File(cache, Podcasts.cacheFileName("drop-1")).exists())
        assertFalse(File(cache, Podcasts.cacheFileName("drop-1") + ".part").exists())
        assertTrue(File(cache, Podcasts.cacheFileName("keep-1")).exists())
        assertFalse(File(dir, "podcasts.json").readText().contains("Drop"))
        assertTrue(File(dir, "podcasts.json").readText().contains("Keep"))
        dir.deleteRecursively()
    }

    @Test
    fun unsubscribeDoesNotRewriteOtherShowNotes() {
        val dir = tempDir()
        val repo = PodcastsRepository(File(dir, "podcasts.json"), File(dir, "cache"))
        val keep = PodcastShow("https://keep.fm/rss", "Keep")
        val drop = PodcastShow("https://drop.fm/rss", "Drop")
        val notes = "NOTES-KEEP-" + "x".repeat(8_000)
        repo.importBackup(
            PodcastBackup(
                shows = listOf(keep, drop),
                episodes = listOf(
                    PodcastEpisode(id = "keep-1", showId = keep.feedUrl, title = "Stay", description = notes),
                    PodcastEpisode(id = "drop-1", showId = drop.feedUrl, title = "Gone", description = "NOTES-DROP"),
                ),
            ),
        )
        val kept = repo.catalogFile(keep.feedUrl).readBytes()
        repo.unsubscribe(drop.feedUrl)
        repo.saveProgress("keep-1", 1_000, 60_000)
        assertFalse(repo.catalogFile(drop.feedUrl).exists())
        assertTrue(repo.catalogFile(keep.feedUrl).readBytes().contentEquals(kept))
        val index = File(dir, "podcasts.json").readText()
        assertFalse(index.contains("NOTES-KEEP"))
        assertFalse(index.contains("NOTES-DROP"))
        assertEquals(notes, repo.episode("keep-1")?.description)
        dir.deleteRecursively()
    }

    @Test
    fun legacyIndexSplitsNotesOutBeforeTheNextWrite() {
        val dir = tempDir()
        val file = File(dir, "podcasts.json")
        file.writeText(
            """{"shows":[{"feedUrl":"https://keep.fm/rss","title":"Keep"}],"episodes":[{"id":"keep-1","showId":"https://keep.fm/rss","title":"Stay","description":"NOTES-KEEP"}]}""",
        )
        val repo = PodcastsRepository(file, File(dir, "cache"))
        assertEquals("NOTES-KEEP", repo.episode("keep-1")?.description)
        repo.saveProgress("keep-1", 1, 1_000)
        assertFalse(file.readText().contains("NOTES-KEEP"))
        assertTrue(repo.catalogFile("https://keep.fm/rss").readText().contains("NOTES-KEEP"))
        val reloaded = PodcastsRepository(file, File(dir, "cache"))
        assertEquals("NOTES-KEEP", reloaded.episode("keep-1")?.description)
        dir.deleteRecursively()
    }

    @Test
    fun saveProgressPreservesSavedAt() {
        val dir = tempDir()
        val repo = PodcastsRepository(File(dir, "podcasts.json"), File(dir, "cache"))
        val show = PodcastShow("https://keep.fm/rss", "Keep")
        repo.importBackup(
            PodcastBackup(
                shows = listOf(show),
                episodes = listOf(episode("ep-1", show.feedUrl)),
            ),
        )
        repo.saveToRecent("ep-1", durationMs = 60_000L)
        val savedAt = repo.progress.value["ep-1"]!!.savedAt
        assertTrue(savedAt > 0L)
        repo.saveProgress("ep-1", positionMs = 15_000L, durationMs = 60_000L)
        assertEquals(savedAt, repo.progress.value["ep-1"]!!.savedAt)
        assertEquals(15_000L, repo.progress.value["ep-1"]!!.positionMs)
        dir.deleteRecursively()
    }

    private fun tempDir(): File = File.createTempFile("podcasts-unsub", "").also { it.delete(); it.mkdirs() }

    private fun episode(id: String, showId: String) = PodcastEpisode(
        id = id,
        showId = showId,
        title = id,
        enclosureUrl = "https://cdn.example/$id.mp3",
    )
}
