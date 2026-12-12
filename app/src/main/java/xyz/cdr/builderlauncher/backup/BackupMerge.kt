package xyz.cdr.builderlauncher.backup

import xyz.cdr.builderlauncher.clock.ClockAlarm
import xyz.cdr.builderlauncher.clock.WorldClock
import xyz.cdr.builderlauncher.data.ChatThread
import xyz.cdr.builderlauncher.data.Habit
import xyz.cdr.builderlauncher.data.Habits
import xyz.cdr.builderlauncher.data.HomeTodos
import xyz.cdr.builderlauncher.data.LocalItem
import xyz.cdr.builderlauncher.data.PinChange
import xyz.cdr.builderlauncher.data.TaskList
import xyz.cdr.builderlauncher.podcasts.EpisodeProgress
import xyz.cdr.builderlauncher.podcasts.PodcastEpisode
import xyz.cdr.builderlauncher.podcasts.PodcastShow
import xyz.cdr.builderlauncher.read.Reads
import xyz.cdr.builderlauncher.videos.Videos
import xyz.cdr.builderlauncher.stocks.WatchItem

object BackupMerge {
    fun join(local: BackupDocument, remote: BackupDocument?): BackupDocument {
        if (remote == null) return local
        return merge(local, remote)
    }

    fun merge(a: BackupDocument, b: BackupDocument): BackupDocument {
        val preferA = a.exportedAt >= b.exportedAt
        val newer = if (preferA) a else b
        val deleted = (a.deletedIds + b.deletedIds).distinct()
        val drop = deleted.toSet()
        val deletedTaskLists = (a.deletedTaskListIds + b.deletedTaskListIds).distinct()
        val dropTaskLists = deletedTaskLists.toSet()
        val mergedTaskLists = mergeTaskLists(a.taskLists, b.taskLists).filterNot { it.id in dropTaskLists }
        val deletedAlarms = (a.deletedAlarmIds + b.deletedAlarmIds).distinct()
        val dropAlarms = deletedAlarms.toSet()
        val deletedHabits = (a.deletedHabitIds + b.deletedHabitIds).distinct()
        val dropHabits = deletedHabits.toSet()
        val deletedChats = (a.deletedChatIds + b.deletedChatIds).distinct()
        val dropChats = deletedChats.toSet()
        val deletedZones = (a.deletedZoneIds + b.deletedZoneIds).distinct()
        val dropZones = deletedZones.toSet()
        val (pins, pinChanges) = mergePins(a.pins, b.pins, a.pinChanges, b.pinChanges)
        val (watchlist, deletedWatchAt) = mergeWatch(a.watchlist, b.watchlist, preferA, a.deletedWatchAt, b.deletedWatchAt)
        val restoredVideos = Videos.restoredIds(newer.videos)
        val restoredChannels = Videos.restoredChannelIds(newer.videos)
        return BackupDocument(
            version = maxOf(a.version, b.version),
            exportedAt = maxOf(a.exportedAt, b.exportedAt),
            items = HomeTodos.alignOpenOrder(
                a.items,
                b.items,
                mergeItems(a.items, b.items).filterNot { item ->
                    item.id in drop ||
                        (item.kind.equals("todo", ignoreCase = true) && item.listId.isNotEmpty() && item.listId in dropTaskLists)
                },
            ),
            deletedIds = deleted,
            taskLists = mergedTaskLists,
            deletedTaskListIds = deletedTaskLists,
            chats = mergeChats(a.chats, b.chats).filterNot { it.id in dropChats },
            deletedChatIds = deletedChats,
            pins = pins,
            pinChanges = pinChanges,
            watchlist = watchlist,
            deletedWatchAt = deletedWatchAt,
            podcasts = mergePods(a.podcasts, b.podcasts, preferA),
            reads = Reads.mergeBackup(a.reads, b.reads, Reads.restoredIds(newer.reads), preferA),
            videos = Videos.mergeBackup(a.videos, b.videos, restoredVideos, restoredChannels),
            alarms = mergeAlarms(a.alarms, b.alarms).filterNot { it.id in dropAlarms },
            zones = mergeZones(a.zones, b.zones, preferA).filterNot { it.id in dropZones },
            deletedZoneIds = deletedZones,
            habits = Habits.mergeHabits(a.habits, b.habits).filterNot { it.id in dropHabits },
            habitMarks = Habits.mergeMarks(a.habitMarks, b.habitMarks).filterNot { it.habitId in dropHabits },
            deletedHabitIds = deletedHabits,
            settings = mergeSettings(a.settings, b.settings, preferA),
            deletedAlarmIds = deletedAlarms,
        )
    }

    private fun mergeSettings(a: BackupSettings, b: BackupSettings, preferA: Boolean): BackupSettings {
        val newer = if (preferA) a else b
        val older = if (preferA) b else a
        if (newer.provider != older.provider) return newer
        val exp = newer.oauthExpiresAtEpochMs?.takeIf { it != 0L } ?: older.oauthExpiresAtEpochMs
        return newer.copy(
            apiKey = newer.apiKey?.takeIf { it.isNotEmpty() } ?: older.apiKey,
            oauthAccess = newer.oauthAccess?.takeIf { it.isNotEmpty() } ?: older.oauthAccess,
            oauthRefresh = newer.oauthRefresh?.takeIf { it.isNotEmpty() } ?: older.oauthRefresh,
            oauthExpiresAtEpochMs = exp,
            oauthAccount = newer.oauthAccount?.takeIf { it.isNotEmpty() } ?: older.oauthAccount,
        )
    }

    private fun stamp(item: LocalItem): Long =
        maxOf(item.createdAt, item.updatedAt, item.completedAt ?: 0L)

    private fun stamp(list: TaskList): Long =
        maxOf(list.createdAt, list.updatedAt)

    internal fun mergeTaskLists(a: List<TaskList>, b: List<TaskList>): List<TaskList> {
        val map = LinkedHashMap<String, TaskList>()
        (a + b).forEach { list ->
            val prev = map[list.id]
            map[list.id] = if (prev == null) list else mergeTaskList(prev, list)
        }
        return map.values.toList()
    }

    private fun mergeTaskList(prev: TaskList, next: TaskList): TaskList {
        val content = if (stamp(next) > stamp(prev)) next else prev
        val orderSource = when {
            next.orderedAt != prev.orderedAt -> if (next.orderedAt > prev.orderedAt) next else prev
            next.order != 0L && prev.order == 0L -> next
            prev.order != 0L && next.order == 0L -> prev
            else -> content
        }
        return if (orderSource === content) content
        else content.copy(order = orderSource.order, orderedAt = orderSource.orderedAt)
    }

    private fun mergePins(
        aPins: List<String>,
        bPins: List<String>,
        aChanges: List<PinChange>,
        bChanges: List<PinChange>,
    ): Pair<List<String>, List<PinChange>> {
        val latest = LinkedHashMap<String, PinChange>()
        for (change in aChanges + bChanges) {
            val prev = latest[change.packageName]
            latest[change.packageName] = when {
                prev == null -> change
                change.at > prev.at -> change
                change.at < prev.at -> prev
                !change.pinned -> change
                !prev.pinned -> prev
                else -> change
            }
        }
        val pinned = LinkedHashSet<String>()
        for (pkg in aPins + bPins) {
            val change = latest[pkg]
            if (change == null || change.pinned) pinned.add(pkg)
        }
        for ((pkg, change) in latest) {
            if (change.pinned) pinned.add(pkg)
        }
        return pinned.toList() to latest.values.toList()
    }

    private fun mergeItems(a: List<LocalItem>, b: List<LocalItem>): List<LocalItem> {
        val map = LinkedHashMap<String, LocalItem>()
        (a + b).forEach { item ->
            val prev = map[item.id]
            map[item.id] = if (prev == null) item else mergeItem(prev, item)
        }
        return map.values.toList()
    }

    private fun mergeItem(prev: LocalItem, next: LocalItem): LocalItem {
        val content = if (stamp(next) > stamp(prev)) next else prev
        val orderSource = when {
            next.orderedAt != prev.orderedAt -> if (next.orderedAt > prev.orderedAt) next else prev
            next.order != 0L && prev.order == 0L -> next
            prev.order != 0L && next.order == 0L -> prev
            else -> content
        }
        return if (orderSource === content) content
        else content.copy(order = orderSource.order, orderedAt = orderSource.orderedAt)
    }

    private fun mergeChats(a: List<ChatThread>, b: List<ChatThread>): List<ChatThread> {
        val map = LinkedHashMap<String, ChatThread>()
        (a + b).forEach { item ->
            val prev = map[item.id]
            map[item.id] = if (prev == null || item.updatedAt > prev.updatedAt) item else prev
        }
        return map.values.toList()
    }

    private fun mergeStampMap(
        a: Map<String, Long>,
        b: Map<String, Long>,
        normalize: (String) -> String,
    ): LinkedHashMap<String, Long> {
        val out = LinkedHashMap<String, Long>()
        for (src in listOf(a, b)) {
            for ((rawKey, value) in src) {
                val key = normalize(rawKey)
                if (key.isEmpty() || value <= 0L) continue
                val prev = out[key] ?: 0L
                if (value > prev) out[key] = value
            }
        }
        return out
    }

    private fun mergeWatch(
        a: List<WatchItem>,
        b: List<WatchItem>,
        preferA: Boolean,
        aDeletedAt: Map<String, Long>,
        bDeletedAt: Map<String, Long>,
    ): Pair<List<WatchItem>, Map<String, Long>> {
        val deletedAt = mergeStampMap(aDeletedAt, bDeletedAt) { it.uppercase() }
        val first = if (preferA) a else b
        val second = if (preferA) b else a
        val order = ArrayList<String>()
        val bySymbol = LinkedHashMap<String, WatchItem>()
        (first + second).forEach { item ->
            val symbol = item.symbol.uppercase()
            if (symbol.isEmpty()) return@forEach
            val prev = bySymbol[symbol]
            if (prev == null) {
                order += symbol
                bySymbol[symbol] = item
            } else if (item.addedAt > prev.addedAt) {
                bySymbol[symbol] = item
            }
        }
        val out = ArrayList<WatchItem>()
        for (symbol in order) {
            val item = bySymbol[symbol] ?: continue
            val delAt = deletedAt[symbol] ?: 0L
            if (delAt > 0L) {
                if (item.addedAt > delAt) {
                    deletedAt.remove(symbol)
                    out += item
                }
                continue
            }
            out += item
        }
        return out to deletedAt
    }

    private fun mergeEpisode(prev: PodcastEpisode?, ep: PodcastEpisode): PodcastEpisode {
        if (prev == null) return ep
        val newer = if (ep.pubDate >= prev.pubDate) ep else prev
        val older = if (newer === ep) prev else ep
        return newer.copy(
            title = newer.title.ifBlank { older.title },
            enclosureUrl = newer.enclosureUrl.ifBlank { older.enclosureUrl },
            description = newer.description.ifBlank { older.description },
            durationMs = maxOf(newer.durationMs, older.durationMs),
        )
    }

    private fun mergePods(a: PodcastBackup, b: PodcastBackup, preferA: Boolean): PodcastBackup {
        val deletedShowAt = mergeStampMap(a.deletedShowAt, b.deletedShowAt) { it.lowercase() }
        val rawShows = LinkedHashMap<String, PodcastShow>()
        (a.shows + b.shows).forEach { show ->
            val key = show.feedUrl.lowercase()
            if (key.isEmpty()) return@forEach
            val prev = rawShows[key]
            if (prev == null || show.subscribedAt >= prev.subscribedAt) rawShows[key] = show
        }
        val shows = ArrayList<PodcastShow>()
        val droppedShows = HashSet<String>()
        for ((key, show) in rawShows) {
            val delAt = deletedShowAt[key] ?: 0L
            if (delAt > 0L) {
                if (show.subscribedAt > delAt) {
                    deletedShowAt.remove(key)
                    shows += show
                } else {
                    droppedShows += key
                }
                continue
            }
            shows += show
        }
        droppedShows += deletedShowAt.keys
        val episodes = LinkedHashMap<String, PodcastEpisode>()
        (a.episodes + b.episodes).forEach { ep ->
            val key = ep.showId.lowercase()
            if (key.isNotEmpty() && key in droppedShows) return@forEach
            episodes[ep.id] = mergeEpisode(episodes[ep.id], ep)
        }
        val progress = LinkedHashMap<String, EpisodeProgress>()
        (a.progress + b.progress).forEach { row ->
            val prev = progress[row.episodeId]
            val chosen = when {
                prev == null -> row
                row.lastPlayedAt > prev.lastPlayedAt -> row
                row.lastPlayedAt < prev.lastPlayedAt -> prev
                row.skipped != prev.skipped -> if (row.skipped) row else prev
                else -> row
            }
            val savedAt = maxOf(chosen.savedAt, prev?.savedAt ?: 0L, row.savedAt)
            progress[row.episodeId] = if (savedAt == chosen.savedAt) chosen else chosen.copy(savedAt = savedAt)
        }
        val newer = if (preferA) a else b
        val older = if (preferA) b else a
        return PodcastBackup(
            shows = shows,
            episodes = episodes.values.toList(),
            progress = progress.values.toList(),
            cacheBytes = maxOf(a.cacheBytes, b.cacheBytes),
            deletedShowAt = deletedShowAt,
            playbackSpeed = newer.playbackSpeed ?: older.playbackSpeed,
            skipSilence = newer.skipSilence ?: older.skipSilence,
        )
    }

    private fun mergeAlarms(a: List<ClockAlarm>, b: List<ClockAlarm>): List<ClockAlarm> {
        val map = LinkedHashMap<String, ClockAlarm>()
        (a + b).forEach { item ->
            val prev = map[item.id]
            map[item.id] = if (prev == null) item else mergeAlarm(prev, item)
        }
        return map.values.toList()
    }

    private fun mergeAlarm(a: ClockAlarm, b: ClockAlarm): ClockAlarm {
        val last = maxOf(a.lastFiredAt ?: 0L, b.lastFiredAt ?: 0L).takeIf { it > 0L }
        val base = when {
            a.updatedAt != b.updatedAt -> if (a.updatedAt > b.updatedAt) a else b
            !a.enabled && b.enabled -> a
            !b.enabled && a.enabled -> b
            else -> a
        }
        val snooze = if (!base.enabled) {
            null
        } else if (a.updatedAt != b.updatedAt) {
            base.snoozeUntil
        } else {
            maxOf(a.snoozeUntil ?: 0L, b.snoozeUntil ?: 0L).takeIf { it > 0L }
        }
        val fired = maxOf(last ?: 0L, a.updatedAt, b.updatedAt)
        return base.copy(
            lastFiredAt = last,
            snoozeUntil = snooze?.takeIf { it > fired },
        )
    }

    private fun mergeZones(a: List<WorldClock>, b: List<WorldClock>, preferA: Boolean): List<WorldClock> {
        val map = LinkedHashMap<String, WorldClock>()
        val first = if (preferA) a else b
        val second = if (preferA) b else a
        for (item in first) map.putIfAbsent(item.id, item)
        for (item in second) map.putIfAbsent(item.id, item)
        return map.values.toList()
    }
}
