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

    private fun episode(id: String, showId: String) = PodcastEpisode(
        id = id,
        showId = showId,
        title = id,
        enclosureUrl = "https://cdn.example/$id.mp3",
    )
}
