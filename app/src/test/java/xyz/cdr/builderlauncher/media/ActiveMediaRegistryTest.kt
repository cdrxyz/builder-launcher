package xyz.cdr.builderlauncher.media

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ActiveMediaRegistryTest {
    @Before
    fun setUp() {
        ActiveMediaRegistry.clear()
    }

    @After
    fun tearDown() {
        ActiveMediaRegistry.clear()
    }

    @Test
    fun switchesActiveKindAcrossPodcastVideoArticleAndClear() {
        assertNull(ActiveMediaRegistry.activeKind)
        assertNull(ActiveMediaRegistry.active.value)

        ActiveMediaRegistry.activate(
            kind = MediaKind.PODCAST,
            title = "Episode 612",
            subtitle = "ATP",
            artworkUrl = "https://atp.fm/art.jpg",
            durationMs = 5_400_000L,
        )
        assertEquals(MediaKind.PODCAST, ActiveMediaRegistry.activeKind)
        assertEquals("Episode 612", ActiveMediaRegistry.active.value?.title)
        assertEquals("ATP", ActiveMediaRegistry.active.value?.subtitle)
        assertEquals("https://atp.fm/art.jpg", ActiveMediaRegistry.active.value?.artworkUrl)
        assertEquals(5_400_000L, ActiveMediaRegistry.active.value?.durationMs)

        ActiveMediaRegistry.activate(
            kind = MediaKind.VIDEO,
            title = "Deep Dive",
            subtitle = "Channel One",
            artworkUrl = "https://img.youtube.com/vi/abc/hqdefault.jpg",
            durationMs = 900_000L,
        )
        assertEquals(MediaKind.VIDEO, ActiveMediaRegistry.activeKind)
        assertFalse(ActiveMediaRegistry.clearIfActive(MediaKind.PODCAST))
        assertEquals(MediaKind.VIDEO, ActiveMediaRegistry.activeKind)

        ActiveMediaRegistry.activate(
            kind = MediaKind.ARTICLE,
            title = "The Bitter Lesson",
            subtitle = "Saved Articles",
            durationMs = 420_000L,
        )
        assertEquals(MediaKind.ARTICLE, ActiveMediaRegistry.activeKind)
        assertFalse(ActiveMediaRegistry.clearIfActive(MediaKind.VIDEO))
        assertFalse(ActiveMediaRegistry.clearIfActive(MediaKind.PODCAST))
        assertEquals(MediaKind.ARTICLE, ActiveMediaRegistry.activeKind)

        assertTrue(ActiveMediaRegistry.clearIfActive(MediaKind.ARTICLE))
        assertNull(ActiveMediaRegistry.activeKind)
        assertNull(ActiveMediaRegistry.active.value)
        assertFalse(ActiveMediaRegistry.clearIfActive(MediaKind.ARTICLE))
    }

    @Test
    fun updatesMetadataOnlyForCurrentlyActiveKind() {
        ActiveMediaRegistry.activate(
            kind = MediaKind.PODCAST,
            title = "   ",
            subtitle = "",
            artworkUrl = "  https://cdn.example/art.png  ",
            durationMs = -50L,
        )
        val initial = ActiveMediaRegistry.active.value!!
        assertEquals("Podcast", initial.title)
        assertEquals("Podcast", initial.subtitle)
        assertEquals("https://cdn.example/art.png", initial.artworkUrl)
        assertEquals(0L, initial.durationMs)

        assertFalse(ActiveMediaRegistry.updateMetadata(MediaKind.VIDEO, title = "Ignored"))
        assertEquals("Podcast", ActiveMediaRegistry.active.value?.title)

        assertTrue(
            ActiveMediaRegistry.updateMetadata(
                kind = MediaKind.PODCAST,
                title = "New Episode",
                subtitle = "Show Name",
                durationMs = 1_800_000L,
            ),
        )
        val updated = ActiveMediaRegistry.active.value!!
        assertEquals("New Episode", updated.title)
        assertEquals("Show Name", updated.subtitle)
        assertEquals("https://cdn.example/art.png", updated.artworkUrl)
        assertEquals(1_800_000L, updated.durationMs)
    }

    @Test
    fun resolvesMetadataWithPrimaryOverFallback() {
        val fallback = ActiveMediaMetadata(
            kind = MediaKind.VIDEO,
            title = "Saved Title",
            subtitle = "Saved Channel",
            artworkUrl = "https://img.example/thumb.jpg",
            durationMs = 600_000L,
        )

        val mergedFromFallback = ActiveMediaRegistry.resolveMetadata(
            primaryTitle = " ",
            primarySubtitle = null,
            primaryArtworkUrl = "",
            primaryDurationMs = 0L,
            fallback = fallback,
        )
        assertEquals("Saved Title", mergedFromFallback.title)
        assertEquals("Saved Channel", mergedFromFallback.subtitle)
        assertEquals("https://img.example/thumb.jpg", mergedFromFallback.artworkUrl)
        assertEquals(600_000L, mergedFromFallback.durationMs)

        val mergedFromPrimary = ActiveMediaRegistry.resolveMetadata(
            primaryTitle = "Stream Title",
            primarySubtitle = "Stream Author",
            primaryArtworkUrl = "https://img.example/live.jpg",
            primaryDurationMs = 720_000L,
            fallback = fallback,
        )
        assertEquals("Stream Title", mergedFromPrimary.title)
        assertEquals("Stream Author", mergedFromPrimary.subtitle)
        assertEquals("https://img.example/live.jpg", mergedFromPrimary.artworkUrl)
        assertEquals(720_000L, mergedFromPrimary.durationMs)

        val blankFallback = ActiveMediaMetadata(kind = MediaKind.ARTICLE, title = "", subtitle = "")
        val defaultResolved = ActiveMediaRegistry.resolveMetadata(fallback = blankFallback)
        assertEquals("Saved Articles", defaultResolved.title)
        assertEquals("Saved Articles", defaultResolved.subtitle)
        assertEquals("", defaultResolved.artworkUrl)
        assertEquals(0L, defaultResolved.durationMs)
    }

    @Test
    fun mapsSkipDeltasSeekingAndControlCommands() {
        assertEquals(15_000L, ActiveMediaRegistry.skipDeltaMs(forward = true))
        assertEquals(-15_000L, ActiveMediaRegistry.skipDeltaMs(forward = false))
        assertEquals(30_000L, ActiveMediaRegistry.skipDeltaMs(forward = true, incrementMs = 30_000L))
        assertEquals(0L, ActiveMediaRegistry.skipDeltaMs(forward = true, incrementMs = -100L))

        assertEquals(0L, ActiveMediaRegistry.clampedSeekTarget(5_000L, -15_000L, 120_000L))
        assertEquals(120_000L, ActiveMediaRegistry.clampedSeekTarget(110_000L, 15_000L, 120_000L))
        assertEquals(45_000L, ActiveMediaRegistry.clampedSeekTarget(30_000L, 15_000L, 120_000L))
        assertEquals(45_000L, ActiveMediaRegistry.clampedSeekTarget(30_000L, 15_000L, 0L))
        assertEquals(0L, ActiveMediaRegistry.clampedSeekTarget(5_000L, -15_000L, 0L))

        assertEquals(-15_000L, ActiveMediaRegistry.commandSkipDeltaMs(MediaControlCommand.SEEK_BACK))
        assertEquals(-15_000L, ActiveMediaRegistry.commandSkipDeltaMs(MediaControlCommand.SEEK_PREV_AS_SKIP))
        assertEquals(15_000L, ActiveMediaRegistry.commandSkipDeltaMs(MediaControlCommand.SEEK_FORWARD))
        assertEquals(15_000L, ActiveMediaRegistry.commandSkipDeltaMs(MediaControlCommand.SEEK_NEXT_AS_SKIP))
        assertNull(ActiveMediaRegistry.commandSkipDeltaMs(MediaControlCommand.PLAY_PAUSE))
        assertNull(ActiveMediaRegistry.commandSkipDeltaMs(MediaControlCommand.SEEK_TO_POSITION))
        assertNull(ActiveMediaRegistry.commandSkipDeltaMs(MediaControlCommand.STOP))

        assertTrue(ActiveMediaRegistry.supportedControlCommands(hasActiveMedia = false).isEmpty())
        val activeCommands = ActiveMediaRegistry.supportedControlCommands(hasActiveMedia = true)
        assertTrue(MediaControlCommand.PLAY_PAUSE in activeCommands)
        assertTrue(MediaControlCommand.SEEK_BACK in activeCommands)
        assertTrue(MediaControlCommand.SEEK_FORWARD in activeCommands)
        assertTrue(MediaControlCommand.SEEK_TO_POSITION in activeCommands)
        assertTrue(MediaControlCommand.SEEK_NEXT_AS_SKIP in activeCommands)
        assertTrue(MediaControlCommand.SEEK_PREV_AS_SKIP in activeCommands)
        assertTrue(MediaControlCommand.STOP in activeCommands)
    }

    @Test
    fun keepsRunningOnTaskRemovedOnlyWhenPlayingOrReadyToPlay() {
        assertTrue(ActiveMediaRegistry.shouldKeepRunningOnTaskRemoved(isPlaying = true, playWhenReady = true))
        assertTrue(ActiveMediaRegistry.shouldKeepRunningOnTaskRemoved(isPlaying = true, playWhenReady = false))
        assertTrue(ActiveMediaRegistry.shouldKeepRunningOnTaskRemoved(isPlaying = false, playWhenReady = true))
        assertFalse(ActiveMediaRegistry.shouldKeepRunningOnTaskRemoved(isPlaying = false, playWhenReady = false))
    }

    @Test
    fun stopsIdleStickyOrStopStartsAndRecognizesTrustedControllers() {
        assertTrue(
            BuilderMediaSessionService.shouldStopOnStart(
                action = null,
                hasActiveMedia = false,
                isAnyPlaying = false,
            ),
        )
        assertTrue(
            BuilderMediaSessionService.shouldStopOnStart(
                action = BuilderMediaSessionService.ACTION_STOP,
                hasActiveMedia = false,
                isAnyPlaying = false,
            ),
        )
        assertFalse(
            BuilderMediaSessionService.shouldStopOnStart(
                action = BuilderMediaSessionService.ACTION_SYNC,
                hasActiveMedia = false,
                isAnyPlaying = false,
            ),
        )
        assertFalse(
            BuilderMediaSessionService.shouldStopOnStart(
                action = null,
                hasActiveMedia = true,
                isAnyPlaying = false,
            ),
        )
        assertFalse(
            BuilderMediaSessionService.shouldStopOnStart(
                action = BuilderMediaSessionService.ACTION_STOP,
                hasActiveMedia = false,
                isAnyPlaying = true,
            ),
        )

        assertTrue(
            BuilderMediaSessionService.isTrustedController(
                isMediaNotificationController = true,
                controllerPackage = "com.android.systemui",
                ownPackage = "xyz.cdr.builderlauncher",
            ),
        )
        assertTrue(
            BuilderMediaSessionService.isTrustedController(
                isMediaNotificationController = false,
                controllerPackage = "xyz.cdr.builderlauncher",
                ownPackage = "xyz.cdr.builderlauncher",
            ),
        )
        assertFalse(
            BuilderMediaSessionService.isTrustedController(
                isMediaNotificationController = false,
                controllerPackage = "com.android.systemui",
                ownPackage = "xyz.cdr.builderlauncher",
            ),
        )
    }
}
