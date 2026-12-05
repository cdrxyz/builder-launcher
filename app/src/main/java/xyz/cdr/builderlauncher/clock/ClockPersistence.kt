package xyz.cdr.builderlauncher.clock

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import xyz.cdr.builderlauncher.data.AtomicFileWrite
import java.io.File

object ClockPersistence {
    private val json = Json { ignoreUnknownKeys = true; prettyPrint = true }

    fun encode(snapshot: ClockSnapshot): String = json.encodeToString(snapshot)

    fun decode(text: String): ClockSnapshot? =
        runCatching { json.decodeFromString<ClockSnapshot>(text) }.getOrNull()

    fun read(file: File): ClockSnapshot {
        if (!file.exists()) return ClockSnapshot()
        val text = runCatching { file.readText() }.getOrNull() ?: return ClockSnapshot()
        return decode(text) ?: ClockSnapshot()
    }

    fun write(file: File, snapshot: ClockSnapshot) {
        AtomicFileWrite.writeText(file, encode(snapshot))
    }
}
