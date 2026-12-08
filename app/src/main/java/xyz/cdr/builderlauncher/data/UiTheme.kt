package xyz.cdr.builderlauncher.data

enum class UiTone {
    DARK,
    LIGHT,
    ;

    val label: String get() = name.lowercase()

    companion object {
        fun parse(raw: String?): UiTone =
            entries.find { it.name.equals(raw, ignoreCase = true) } ?: DARK
    }
}

enum class UiTheme {
    CYBERPUNK,
    PLAIN,
    MATERIAL,
    IOS,
    ;

    val label: String get() = name.lowercase()

    val defaultTone: UiTone
        get() = when (this) {
            CYBERPUNK, PLAIN -> UiTone.DARK
            MATERIAL, IOS -> UiTone.LIGHT
        }

    val defaultAccentHex: String get() = defaultAccentHex(defaultTone)

    fun defaultAccentHex(tone: UiTone): String = when (this) {
        CYBERPUNK -> if (tone == UiTone.DARK) AccentColor.DEFAULT_HEX else "#008C28"
        PLAIN -> if (tone == UiTone.DARK) "#F05232" else "#E04828"
        MATERIAL -> if (tone == UiTone.DARK) "#D0BCFF" else "#6750A4"
        IOS -> if (tone == UiTone.DARK) "#0A84FF" else "#007AFF"
    }

    val blurb: String
        get() = when (this) {
            CYBERPUNK -> "Terminal UI. Monospace, green on black."
            PLAIN -> "Minimal OS (Minimal Phone 2). Peek widget, 24-dot activity bar, coral accent."
            MATERIAL -> "Android Material 3. Tonal cards, pill search, segmented buttons."
            IOS -> "Apple iOS. Large titles, inset grouped cards, segmented controls."
        }

    companion object {
        fun parse(raw: String?): UiTheme {
            val clean = raw?.trim().orEmpty()
            if (clean.equals("minimal", ignoreCase = true) || clean.equals("minimal_os", ignoreCase = true)) {
                return PLAIN
            }
            return entries.find { it.name.equals(clean, ignoreCase = true) } ?: CYBERPUNK
        }
    }
}
