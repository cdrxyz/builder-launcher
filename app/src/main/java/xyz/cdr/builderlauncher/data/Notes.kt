package xyz.cdr.builderlauncher.data

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

object Notes {
    const val MORE = "… all notes >"
    const val BACK = "<"
    const val PREFIX = "+"
    const val COMMAND = "notes"

    /** Dragged notes keep `order`. Otherwise last edit, then created. Higher is closer to the top. */
    fun rank(item: LocalItem): Long = if (item.order != 0L) item.order else item.editedAt

    fun of(items: List<LocalItem>): List<LocalItem> =
        items.filter { it.kind.equals("note", ignoreCase = true) }
            .sortedByDescending { rank(it) }

    fun title(text: String): String {
        val first = text.lineSequence().firstOrNull { it.isNotBlank() }?.trim().orEmpty()
        val stripped = first.replace(Regex("^#+\\s*"), "").trim()
        return stripped.ifBlank { "untitled" }
    }

    fun matchesQuery(query: String): Boolean {
        val q = query.trim().lowercase()
        return q.isNotEmpty() && COMMAND.startsWith(q)
    }

    fun draftFromInput(value: String): String {
        if (!value.startsWith(PREFIX)) return value
        return value.drop(1).trimStart()
    }

    fun headingDraft(text: String): String {
        val first = text.lineSequence().firstOrNull().orEmpty()
        if (first.trimStart().startsWith("#")) return text
        val rest = text.lineSequence().drop(1).joinToString("\n")
        val heading = if (first.isBlank()) "# " else "# ${first.trimStart()}"
        return if (rest.isEmpty()) heading else "$heading\n$rest"
    }

    fun editedLabel(
        millis: Long,
        locale: Locale = Locale.getDefault(),
        zone: TimeZone = TimeZone.getDefault(),
    ): String {
        val fmt = SimpleDateFormat("d MMM HH:mm", locale)
        fmt.timeZone = zone
        return fmt.format(Date(millis))
    }

    /** Text to write when the editor is left. Same draft the back control stores. Null if blank. */
    fun leave(id: String?, draft: String): NoteLeave? {
        val text = draft.trim()
        if (text.isEmpty()) return null
        return NoteLeave(id, text)
    }
}

data class NoteLeave(val id: String?, val text: String)
