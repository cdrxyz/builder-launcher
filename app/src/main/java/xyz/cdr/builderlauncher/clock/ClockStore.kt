package xyz.cdr.builderlauncher.clock

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import xyz.cdr.builderlauncher.data.AtomicFileWrite
import xyz.cdr.builderlauncher.data.ListReorder
import java.io.File

class ClockStore internal constructor(private val file: File) {
    private val _state = MutableStateFlow(Clock.normalize(ClockPersistence.read(file)))
    val state: StateFlow<ClockSnapshot> = _state.asStateFlow()

    fun snapshot(): ClockSnapshot = _state.value

    fun setTimer(timer: TimerState) {
        val current = Clock.normalize(_state.value)
        persist(current.copy(timers = Clock.replaceTimer(current.timers, timer)))
    }

    fun replaceTimers(timers: List<TimerState>) {
        persist(_state.value.copy(timers = timers))
    }

    fun addTimer(parsed: ParsedTimer): TimerState {
        val current = Clock.normalize(_state.value)
        val next = Clock.addTimer(current.timers, parsed)
        persist(current.copy(timers = next))
        return next.last()
    }

    fun removeTimer(id: String) {
        val current = Clock.normalize(_state.value)
        val remaining = current.timers.filterNot { it.id == id }
        persist(current.copy(timers = remaining))
    }

    fun setAlert(alert: ClockAlert?) {
        persist(_state.value.copy(alert = alert))
    }

    fun replaceAlarm(alarm: ClockAlarm) {
        persist(
            _state.value.copy(
                alarms = _state.value.alarms.map { if (it.id == alarm.id) alarm else it },
            ),
        )
    }

    fun addAlarm(hour: Int, minute: Int, label: String = "", days: Set<Int> = emptySet()): ClockAlarm {
        val alarm = ClockAlarm(
            id = AtomicFileWrite.newId(),
            hour = hour,
            minute = minute,
            label = label.trim(),
            days = days.filter { it in 1..7 }.toSet(),
        )
        persist(_state.value.copy(alarms = (_state.value.alarms + alarm).sortedWith(compareBy({ it.hour }, { it.minute }))))
        return alarm
    }

    fun addAlarms(items: List<ParsedAlarm>): List<ClockAlarm> {
        if (items.isEmpty()) return emptyList()
        val stamp = System.currentTimeMillis().toString(36)
        val nonce = System.nanoTime().toString(36)
        val created = items.mapIndexed { index, item ->
            ClockAlarm(
                id = "$stamp-$nonce-$index",
                hour = item.hour,
                minute = item.minute,
                label = item.label.trim(),
                days = item.days.filter { it in 1..7 }.toSet(),
            )
        }
        persist(
            _state.value.copy(
                alarms = (_state.value.alarms + created).sortedWith(compareBy({ it.hour }, { it.minute })),
            ),
        )
        return created
    }

    fun toggleAlarm(id: String, now: Long = System.currentTimeMillis()) {
        persist(
            _state.value.copy(
                alarms = _state.value.alarms.map { alarm ->
                    if (alarm.id != id) alarm
                    else alarm.copy(enabled = !alarm.enabled, snoozeUntil = null, updatedAt = now)
                },
            ),
        )
    }

    fun removeAlarm(id: String) {
        val current = _state.value
        persist(
            current.copy(
                alarms = current.alarms.filterNot { it.id == id },
                deletedAlarmIds = (current.deletedAlarmIds + id).distinct(),
            ),
        )
    }

    fun addZone(label: String, zoneId: String): WorldClock? {
        val zone = runCatching { java.time.ZoneId.of(zoneId) }.getOrNull() ?: return null
        val existing = _state.value.zones
        if (existing.any { it.zoneId == zone.id }) return existing.find { it.zoneId == zone.id }
        val row = WorldClock(
            id = AtomicFileWrite.newId(),
            label = label,
            zoneId = zone.id,
        )
        persist(_state.value.copy(zones = existing + row))
        return row
    }

    fun removeZone(id: String) {
        val current = _state.value
        persist(
            current.copy(
                zones = current.zones.filterNot { it.id == id },
                deletedZoneIds = (current.deletedZoneIds + id).distinct(),
            ),
        )
    }

    fun moveZone(from: Int, to: Int) {
        persist(_state.value.copy(zones = ListReorder.move(_state.value.zones, from, to)))
    }

    fun replaceFromBackup(snapshot: ClockSnapshot) {
        persist(snapshot)
    }

    private fun persist(next: ClockSnapshot) {
        val normalized = Clock.normalize(next)
        ClockPersistence.write(file, normalized)
        _state.value = normalized
    }

    companion object {
        @Volatile private var instance: ClockStore? = null

        fun get(context: Context): ClockStore {
            instance?.let { return it }
            return synchronized(this) {
                instance ?: ClockStore(File(context.applicationContext.filesDir, "clock.json")).also { instance = it }
            }
        }
    }
}
