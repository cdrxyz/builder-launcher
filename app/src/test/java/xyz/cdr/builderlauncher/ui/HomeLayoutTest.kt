package xyz.cdr.builderlauncher.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeLayoutTest {
    @Test
    fun titan2EliteUsesCompactHeightLayout() {
        // 1080x1200 @ 440dpi = 393x436dp (usable inner ~353x412dp)
        assertTrue(HomeLayout.isCompactHeight(412))
        assertEquals(52, HomeLayout.analogFaceDp(412))
        assertEquals(6, HomeLayout.clockTimeGapDp(412))
        assertEquals(4, HomeLayout.sectionGapDp(412))
        assertTrue(HomeLayout.hideHeader(412, overlayMenus = true, filtering = false))
        assertTrue(HomeLayout.hideHeader(412, overlayMenus = false, filtering = true))
        assertFalse(HomeLayout.hideHeader(412, overlayMenus = false, filtering = false))
    }

    @Test
    fun pixel5SlabKeepsFullProportions() {
        // 1080x2340 @ 440dpi = 393x851dp (usable inner ~353x827dp)
        assertFalse(HomeLayout.isCompactHeight(827))
        assertFalse(HomeLayout.isNarrowWidth(353))
        assertEquals(72, HomeLayout.analogFaceDp(827))
        assertEquals(16, HomeLayout.clockTimeGapDp(827))
        assertEquals(8, HomeLayout.sectionGapDp(827))
        assertEquals(56, HomeLayout.clockFlankWidthDp(353))
        assertFalse(HomeLayout.hideHeader(827, overlayMenus = true, filtering = true))
    }

    @Test
    fun narrowKeyboardScreenShrinksClockFlanks() {
        // Titan 2 Elite @ 480dpi (320dp inner) or Titan Pocket (318dp inner)
        assertTrue(HomeLayout.isNarrowWidth(320))
        assertEquals(40, HomeLayout.clockFlankWidthDp(320))
        assertEquals(44, HomeLayout.headerCenterPaddingDp(320))
    }
}
