package xyz.cdr.builderlauncher.backup

import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

/**
 * Epoch-millisecond stamps cross the sync boundary as integers. A client that
 * writes a fractional stamp (`updatedAt: 1794951762423.9924`) cannot be
 * decoded into the Long fields of [BackupDocument] and bricks this phone's
 * sync until the vault is rewritten. The Worker rounds stamps on every vault
 * read and write (merge.js roundStamps); this side tolerates a document that
 * was stored before that deploy, so the next sync heals the vault instead of
 * failing forever.
 */
object BackupStamps {
    fun decodeDocument(text: String, json: Json): BackupDocument =
        runCatching { json.decodeFromString<BackupDocument>(text) }.getOrElse {
            json.decodeFromJsonElement(roundStamps(json.parseToJsonElement(text)))
        }

    fun <T> decode(text: String, deserializer: DeserializationStrategy<T>, json: Json): T =
        runCatching { json.decodeFromString(deserializer, text) }.getOrElse {
            json.decodeFromJsonElement(deserializer, roundStamps(json.parseToJsonElement(text)))
        }

    /**
     * Copies only the paths that change: an integral document comes back
     * byte-identical, a fractional stamp becomes a rounded integer. Stamp
     * keys are `…At`, `…AtEpochMs`, `…Ms`, and pinChanges' `at`; other
     * fractional numbers (prices, coordinates, speed) stay untouched.
     */
    fun roundStamps(element: JsonElement): JsonElement = when (element) {
        is JsonObject -> {
            var out: LinkedHashMap<String, JsonElement>? = null
            var idx = 0
            for ((key, value) in element) {
                val next = when {
                    value is JsonPrimitive && !value.isString && isStampKey(key) -> rounded(value)
                    value is JsonObject && isStampKey(key) -> roundStampMap(value)
                    else -> roundStamps(value)
                }
                if (out != null) {
                    out[key] = next
                } else if (next !== value && next != value) {
                    val copy = LinkedHashMap<String, JsonElement>(element.size)
                    var j = 0
                    for ((prevKey, prevVal) in element) {
                        if (j == idx) break
                        copy[prevKey] = prevVal
                        j++
                    }
                    copy[key] = next
                    out = copy
                }
                idx++
            }
            if (out != null) JsonObject(out) else element
        }
        is JsonArray -> {
            var out: ArrayList<JsonElement>? = null
            for (i in 0 until element.size) {
                val value = element[i]
                val next = roundStamps(value)
                if (out != null) {
                    out.add(next)
                } else if (next !== value && next != value) {
                    val copy = ArrayList<JsonElement>(element.size)
                    for (j in 0 until i) copy.add(element[j])
                    copy.add(next)
                    out = copy
                }
            }
            if (out != null) JsonArray(out) else element
        }
        else -> element
    }

    private fun roundStampMap(map: JsonObject): JsonObject {
        var out: LinkedHashMap<String, JsonElement>? = null
        var idx = 0
        for ((k, v) in map) {
            val next = if (v is JsonPrimitive && !v.isString) rounded(v) else v
            if (out != null) {
                out[k] = next
            } else if (next !== v && next != v) {
                val copy = LinkedHashMap<String, JsonElement>(map.size)
                var j = 0
                for ((pk, pv) in map) {
                    if (j == idx) break
                    copy[pk] = pv
                    j++
                }
                copy[k] = next
                out = copy
            }
            idx++
        }
        return if (out != null) JsonObject(out) else map
    }

    private fun isStampKey(key: String): Boolean =
        key == "at" || key.endsWith("At") || key.endsWith("Ms")

    private fun rounded(primitive: JsonPrimitive): JsonElement {
        // Integral longs pass through untouched; only a fractional number
        // becomes a rounded long. Math.round matches the Worker's JS
        // Math.round (ties toward positive infinity); kotlin.math.round
        // would round ties to even and disagree by 1 ms on half values.
        if (primitive.longOrNull != null) return primitive
        val fraction = primitive.doubleOrNull ?: return primitive
        if (!fraction.isFinite() || fraction == kotlin.math.floor(fraction)) return primitive
        return JsonPrimitive(Math.round(fraction))
    }
}
