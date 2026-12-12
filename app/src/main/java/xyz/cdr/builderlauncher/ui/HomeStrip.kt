package xyz.cdr.builderlauncher.ui

import xyz.cdr.builderlauncher.media.MediaKind

sealed class NowPlayingTarget {
    data class Podcast(val episodeId: String) : NowPlayingTarget()
    data class Article(val articleId: String) : NowPlayingTarget()
    data class Video(val videoId: String) : NowPlayingTarget()
}

data class HomeMediaControl(
    val target: NowPlayingTarget?,
    val playing: Boolean,
) {
    val loaded: Boolean get() = target != null
}

object HomeStrip {
    const val PODCASTS = 0
    const val HOME = 1
    const val HUB = 2
    const val COUNT = 3

    val pages = listOf(Page.Podcasts, Page.Home, Page.Hub)

    fun contains(page: Page): Boolean = page == Page.Home || page == Page.Hub || page == Page.Podcasts

    fun coversPager(page: Page): Boolean = !contains(page)

    fun indexOf(page: Page): Int? = when (page) {
        Page.Podcasts -> PODCASTS
        Page.Home -> HOME
        Page.Hub -> HUB
        else -> null
    }

    fun pageAt(index: Int): Page = pages.getOrElse(index) { Page.Home }

    fun homeAfterOverlay(): Page = Page.Home

    fun parentPage(
        page: Page,
        hasPodcastShow: Boolean = false,
        noteFromList: Boolean = true,
    ): Page = when (page) {
        Page.StockDetail, Page.StockSettings -> Page.Stocks
        Page.PodcastEpisode -> if (hasPodcastShow) Page.PodcastShow else Page.Podcasts
        Page.PodcastShow, Page.PodcastRecent, Page.PodcastNext, Page.PodcastSettings -> Page.Podcasts
        Page.AiSettings, Page.BackupSettings -> Page.Settings
        Page.ReadPlayer -> Page.Read
        Page.VideoPlayer -> Page.Videos
        Page.NoteEditor -> if (noteFromList) Page.Notes else Page.Home
        Page.ChatHistory -> Page.Chat
        else -> Page.Home
    }

    fun nowPlayingTarget(
        episodeId: String?,
        episodePlaying: Boolean,
        articleId: String?,
        articlePlaying: Boolean,
        videoId: String?,
        videoPlaying: Boolean,
    ): NowPlayingTarget? = when {
        videoPlaying && !videoId.isNullOrBlank() -> NowPlayingTarget.Video(videoId)
        articlePlaying && !articleId.isNullOrBlank() -> NowPlayingTarget.Article(articleId)
        episodePlaying && !episodeId.isNullOrBlank() -> NowPlayingTarget.Podcast(episodeId)
        !episodeId.isNullOrBlank() -> NowPlayingTarget.Podcast(episodeId)
        !articleId.isNullOrBlank() -> NowPlayingTarget.Article(articleId)
        !videoId.isNullOrBlank() -> NowPlayingTarget.Video(videoId)
        else -> null
    }

    fun homeMediaControl(
        episodeId: String?,
        episodePlaying: Boolean,
        episodeLoaded: Boolean,
        articleId: String?,
        articlePlaying: Boolean,
        videoId: String?,
        videoPlaying: Boolean,
        activeKind: MediaKind? = null,
    ): HomeMediaControl {
        val validEpisode = episodeId?.takeIf { it.isNotBlank() && episodeLoaded }
        val validArticle = articleId?.takeIf { it.isNotBlank() }
        val validVideo = videoId?.takeIf { it.isNotBlank() }
        if (videoPlaying && validVideo != null) {
            return HomeMediaControl(NowPlayingTarget.Video(validVideo), playing = true)
        }
        if (articlePlaying && validArticle != null) {
            return HomeMediaControl(NowPlayingTarget.Article(validArticle), playing = true)
        }
        if (episodePlaying && validEpisode != null) {
            return HomeMediaControl(NowPlayingTarget.Podcast(validEpisode), playing = true)
        }
        val activeTarget = when (activeKind) {
            MediaKind.VIDEO -> validVideo?.let { NowPlayingTarget.Video(it) }
            MediaKind.ARTICLE -> validArticle?.let { NowPlayingTarget.Article(it) }
            MediaKind.PODCAST -> validEpisode?.let { NowPlayingTarget.Podcast(it) }
            null -> null
        }
        if (activeTarget != null) {
            return HomeMediaControl(activeTarget, playing = false)
        }
        val fallback = when {
            validArticle != null -> NowPlayingTarget.Article(validArticle)
            validEpisode != null -> NowPlayingTarget.Podcast(validEpisode)
            validVideo != null -> NowPlayingTarget.Video(validVideo)
            else -> null
        }
        return HomeMediaControl(fallback, playing = false)
    }

    fun followSettled(
        page: Page,
        settledIndex: Int,
        currentIndex: Int,
        scrolling: Boolean,
    ): Page? {
        if (scrolling || currentIndex != settledIndex) return null
        if (!contains(page)) return null
        val next = pageAt(settledIndex)
        return next.takeIf { it != page }
    }
}
