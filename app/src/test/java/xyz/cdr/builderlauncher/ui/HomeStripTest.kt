package xyz.cdr.builderlauncher.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import xyz.cdr.builderlauncher.media.MediaKind

class HomeStripTest {
    @Test
    fun podcastsHomeHubOrderMatchesSwipe() {
        assertEquals(listOf(Page.Podcasts, Page.Home, Page.Hub), HomeStrip.pages)
        assertEquals(0, HomeStrip.indexOf(Page.Podcasts))
        assertEquals(1, HomeStrip.indexOf(Page.Home))
        assertEquals(2, HomeStrip.indexOf(Page.Hub))
        assertEquals(null, HomeStrip.indexOf(Page.Todos))
        assertTrue(HomeStrip.contains(Page.Home))
        assertFalse(HomeStrip.contains(Page.Settings))
        assertFalse(HomeStrip.contains(Page.Usage))
        assertEquals(Page.Hub, HomeStrip.pageAt(2))
        assertEquals(Page.Home, HomeStrip.pageAt(9))
    }

    @Test
    fun leavingTodosDoesNotLandOnPodcasts() {
        assertTrue(HomeStrip.coversPager(Page.Todos))
        assertTrue(HomeStrip.coversPager(Page.Usage))
        assertFalse(HomeStrip.contains(Page.Todos))
        assertEquals(Page.Home, HomeStrip.homeAfterOverlay())
        assertEquals(Page.Podcasts, HomeStrip.pageAt(HomeStrip.PODCASTS))
        assertEquals(Page.Home, HomeStrip.pageAt(HomeStrip.HOME))
    }

    @Test
    fun homePressDoesNotFollowStalePodcastsPage() {
        assertEquals(
            null,
            HomeStrip.followSettled(Page.Home, settledIndex = 0, currentIndex = 1, scrolling = false),
        )
        assertEquals(
            null,
            HomeStrip.followSettled(Page.Todos, settledIndex = 0, currentIndex = 0, scrolling = false),
        )
        assertEquals(
            null,
            HomeStrip.followSettled(Page.Home, settledIndex = 0, currentIndex = 0, scrolling = true),
        )
        assertEquals(
            Page.Podcasts,
            HomeStrip.followSettled(Page.Home, settledIndex = 0, currentIndex = 0, scrolling = false),
        )
        assertEquals(
            null,
            HomeStrip.followSettled(Page.Home, settledIndex = 1, currentIndex = 1, scrolling = false),
        )
    }

    @Test
    fun parentPagePopsOneLevelForNestedSubPages() {
        assertEquals(Page.Stocks, HomeStrip.parentPage(Page.StockDetail))
        assertEquals(Page.Stocks, HomeStrip.parentPage(Page.StockSettings))
        assertEquals(Page.PodcastShow, HomeStrip.parentPage(Page.PodcastEpisode, hasPodcastShow = true))
        assertEquals(Page.Podcasts, HomeStrip.parentPage(Page.PodcastEpisode, hasPodcastShow = false))
        assertEquals(Page.Podcasts, HomeStrip.parentPage(Page.PodcastShow))
        assertEquals(Page.Podcasts, HomeStrip.parentPage(Page.PodcastRecent))
        assertEquals(Page.Podcasts, HomeStrip.parentPage(Page.PodcastNext))
        assertEquals(Page.Podcasts, HomeStrip.parentPage(Page.PodcastSettings))
        assertEquals(Page.Settings, HomeStrip.parentPage(Page.AiSettings))
        assertEquals(Page.Settings, HomeStrip.parentPage(Page.BackupSettings))
        assertEquals(Page.Read, HomeStrip.parentPage(Page.ReadPlayer))
        assertEquals(Page.Videos, HomeStrip.parentPage(Page.VideoPlayer))
        assertEquals(Page.Notes, HomeStrip.parentPage(Page.NoteEditor, noteFromList = true))
        assertEquals(Page.Home, HomeStrip.parentPage(Page.NoteEditor, noteFromList = false))
        assertEquals(Page.Chat, HomeStrip.parentPage(Page.ChatHistory))
        assertEquals(Page.Home, HomeStrip.parentPage(Page.Settings))
        assertEquals(Page.Home, HomeStrip.parentPage(Page.Stocks))
        assertEquals(Page.Home, HomeStrip.parentPage(Page.Videos))
        assertEquals(Page.Home, HomeStrip.parentPage(Page.Chat))
    }

    @Test
    fun nowPlayingTargetPrefersActivePlaybackAcrossPodcastArticleAndVideo() {
        assertEquals(
            NowPlayingTarget.Video("v1"),
            HomeStrip.nowPlayingTarget(
                episodeId = "ep1",
                episodePlaying = false,
                articleId = "art1",
                articlePlaying = false,
                videoId = "v1",
                videoPlaying = true,
            ),
        )
        assertEquals(
            NowPlayingTarget.Article("art1"),
            HomeStrip.nowPlayingTarget(
                episodeId = "ep1",
                episodePlaying = false,
                articleId = "art1",
                articlePlaying = true,
                videoId = "v1",
                videoPlaying = false,
            ),
        )
        assertEquals(
            NowPlayingTarget.Podcast("ep1"),
            HomeStrip.nowPlayingTarget(
                episodeId = "ep1",
                episodePlaying = true,
                articleId = "art1",
                articlePlaying = false,
                videoId = null,
                videoPlaying = false,
            ),
        )
        assertEquals(
            NowPlayingTarget.Article("art1"),
            HomeStrip.nowPlayingTarget(
                episodeId = null,
                episodePlaying = false,
                articleId = "art1",
                articlePlaying = false,
                videoId = null,
                videoPlaying = false,
            ),
        )
        assertEquals(
            NowPlayingTarget.Video("v1"),
            HomeStrip.nowPlayingTarget(
                episodeId = null,
                episodePlaying = false,
                articleId = null,
                articlePlaying = false,
                videoId = "v1",
                videoPlaying = false,
            ),
        )
        assertEquals(
            null,
            HomeStrip.nowPlayingTarget(
                episodeId = null,
                episodePlaying = false,
                articleId = null,
                articlePlaying = false,
                videoId = null,
                videoPlaying = false,
            ),
        )
    }

    @Test
    fun homeMediaControlHandlesPodcastArticleAndVideoWithActiveKind() {
        assertEquals(
            HomeMediaControl(NowPlayingTarget.Video("v1"), playing = true),
            HomeStrip.homeMediaControl(
                episodeId = "ep1",
                episodePlaying = false,
                episodeLoaded = true,
                articleId = "art1",
                articlePlaying = false,
                videoId = "v1",
                videoPlaying = true,
                activeKind = MediaKind.PODCAST,
            ),
        )
        assertEquals(
            HomeMediaControl(NowPlayingTarget.Video("v1"), playing = false),
            HomeStrip.homeMediaControl(
                episodeId = "ep1",
                episodePlaying = false,
                episodeLoaded = true,
                articleId = "art1",
                articlePlaying = false,
                videoId = "v1",
                videoPlaying = false,
                activeKind = MediaKind.VIDEO,
            ),
        )
        assertEquals(
            HomeMediaControl(NowPlayingTarget.Podcast("ep1"), playing = false),
            HomeStrip.homeMediaControl(
                episodeId = "ep1",
                episodePlaying = false,
                episodeLoaded = true,
                articleId = "art1",
                articlePlaying = false,
                videoId = "v1",
                videoPlaying = false,
                activeKind = MediaKind.PODCAST,
            ),
        )
        assertEquals(
            HomeMediaControl(NowPlayingTarget.Article("art1"), playing = true),
            HomeStrip.homeMediaControl(
                episodeId = "ep1",
                episodePlaying = false,
                episodeLoaded = true,
                articleId = "art1",
                articlePlaying = true,
                videoId = null,
                videoPlaying = false,
                activeKind = MediaKind.ARTICLE,
            ),
        )
        // When nothing is playing and activeKind is unknown, fallback prefers podcast over saved article.
        assertEquals(
            HomeMediaControl(NowPlayingTarget.Podcast("ep1"), playing = false),
            HomeStrip.homeMediaControl(
                episodeId = "ep1",
                episodePlaying = false,
                episodeLoaded = true,
                articleId = "art1",
                articlePlaying = false,
                videoId = null,
                videoPlaying = false,
                activeKind = null,
            ),
        )
        assertEquals(
            HomeMediaControl(null, playing = false),
            HomeStrip.homeMediaControl(
                episodeId = "ep1",
                episodePlaying = false,
                episodeLoaded = false,
                articleId = null,
                articlePlaying = false,
                videoId = null,
                videoPlaying = false,
                activeKind = MediaKind.PODCAST,
            ),
        )
    }
}
