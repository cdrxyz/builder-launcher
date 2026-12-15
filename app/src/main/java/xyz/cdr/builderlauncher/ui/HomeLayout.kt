package xyz.cdr.builderlauncher.ui

/**
 * Adaptive sizing for the home screen so compact / square hardware-keyboard displays
 * (such as the 4.03" 1080×1200 Unihertz Titan 2 Elite or 716×720 Titan Pocket) keep
 * the clock, tasks, pins, live search results, and command bar unobstructed, while
 * standard tall slab screens keep their full proportions.
 */
internal object HomeLayout {
    const val COMPACT_HEIGHT_DP = 560
    const val NARROW_WIDTH_DP = 340

    fun isCompactHeight(heightDp: Int): Boolean = heightDp in 1 until COMPACT_HEIGHT_DP

    fun isNarrowWidth(widthDp: Int): Boolean = widthDp in 1 until NARROW_WIDTH_DP

    fun analogFaceDp(heightDp: Int): Int = if (isCompactHeight(heightDp)) 52 else 72

    fun clockTimeGapDp(heightDp: Int): Int = if (isCompactHeight(heightDp)) 6 else 16

    fun clockFlankWidthDp(widthDp: Int): Int = if (isNarrowWidth(widthDp)) 40 else 56

    fun headerCenterPaddingDp(widthDp: Int): Int = if (isNarrowWidth(widthDp)) 44 else 56

    fun sectionGapDp(heightDp: Int): Int = if (isCompactHeight(heightDp)) 4 else 8

    fun hideHeader(heightDp: Int, overlayMenus: Boolean, filtering: Boolean): Boolean =
        isCompactHeight(heightDp) && (overlayMenus || filtering)
}
