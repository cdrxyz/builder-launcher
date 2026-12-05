package xyz.cdr.builderlauncher.ui

sealed class NowPlayingTarget {
    data class Podcast(val episodeId: String) : NowPlayingTarget()
    data class Article(val articleId: String) : NowPlayingTarget()
    data class Video(val videoId: String) : NowPlayingTarget()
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
