import Foundation

/// Cross-platform vault merge, slimming, stamp rounding, and document mutation helpers
/// with 100% parity against `website/public/web/merge.js`, `omarchy/src/merge.cpp`,
/// and all 29 fixtures in `omarchy/tests/fixtures/merge.json`.
public enum VaultMerge {

    // MARK: - Empty Document

    public static func emptyDoc(nowMs: Int64 = currentEpochMs()) -> JsonValue {
        .object([
            "version": .number(1),
            "exportedAt": .number(Double(nowMs)),
            "items": .array([]),
            "deletedIds": .array([]),
            "taskLists": .array([]),
            "deletedTaskListIds": .array([]),
            "deletedChatIds": .array([]),
            "deletedWatchAt": .object([:]),
            "deletedZoneIds": .array([]),
            "watchlist": .array([]),
            "podcasts": .object([
                "shows": .array([]),
                "episodes": .array([]),
                "progress": .array([]),
                "deletedShowAt": .object([:]),
            ]),
            "reads": .object([
                "articles": .array([]),
                "progress": .array([]),
                "deletedIds": .array([]),
                "deletedAt": .object([:]),
            ]),
            "videos": .object([
                "videos": .array([]),
                "progress": .array([]),
                "deletedIds": .array([]),
                "deletedAt": .object([:]),
                "channels": .array([]),
                "deletedChannelIds": .array([]),
                "deletedChannelsAt": .object([:]),
            ]),
            "habits": .array([]),
            "habitMarks": .array([]),
            "deletedHabitIds": .array([]),
        ])
    }

    private final class MonotonicIdCounter: @unchecked Sendable {
        private let lock = NSLock()
        private var value: UInt64 = 0

        func next() -> UInt64 {
            lock.lock()
            value &+= 1
            let out = value
            lock.unlock()
            return out
        }
    }

    private static let idCounter = MonotonicIdCounter()

    public static func currentEpochMs() -> Int64 {
        Int64((Date().timeIntervalSince1970 * 1000.0).rounded())
    }

    public static func newId(nowMs: Int64 = currentEpochMs()) -> String {
        let seq = idCounter.next()
        let rand = UInt16.random(in: 0...UInt16.max)
        return "\(String(nowMs, radix: 36))-\(String(seq, radix: 36))\(String(format: "%04x", rand))"
    }

    public static func touchExported(_ doc: JsonValue, nowMs: Int64) -> JsonValue {
        var out = obj(doc)
        out["exportedAt"] = .number(Double(nowMs))
        if out["version"] == nil {
            out["version"] = .number(1)
        }
        return .object(out)
    }

    // MARK: - Merge

    public static func joinDocs(local: JsonValue?, remote: JsonValue?, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        guard let remote else { return local ?? emptyDoc(nowMs: nowMs) }
        guard let local else { return remote }
        return mergeDocs(local, remote)
    }

    public static func mergeDocs(_ aVal: JsonValue, _ bVal: JsonValue) -> JsonValue {
        let a = obj(aVal)
        let b = obj(bVal)
        if a.isEmpty { return .object(b) }
        if b.isEmpty { return .object(a) }

        let preferA = orNum(a, "exportedAt") >= orNum(b, "exportedAt")
        let newer = preferA ? a : b
        let older = preferA ? b : a

        let deletedIds = uniqueValues(arr(a["deletedIds"]) + arr(b["deletedIds"]))
        let deletedSet = Set(deletedIds.map(stringKeyOf))

        let deletedTaskListIds = uniqueValues(arr(a["deletedTaskListIds"]) + arr(b["deletedTaskListIds"]))
        let dropTaskLists = Set(deletedTaskListIds.map(stringKeyOf))
        let taskLists = mergeItemList(arr(a["taskLists"]), arr(b["taskLists"])).filter { value in
            !dropTaskLists.contains(idOf(obj(value)))
        }

        let mergedItems = mergeItemList(arr(a["items"]), arr(b["items"])).filter { value in
            let item = obj(value)
            if deletedSet.contains(idOf(item)) { return false }
            if isTodo(item) {
                let lid = itemListId(item)
                if !lid.isEmpty && dropTaskLists.contains(lid) { return false }
            }
            return true
        }
        let items = alignOpenOrder(arr(a["items"]), arr(b["items"]), mergedItems)

        let deletedAlarmIds = uniqueValues(arr(a["deletedAlarmIds"]) + arr(b["deletedAlarmIds"]))
        let dropAlarms = Set(deletedAlarmIds.map(stringKeyOf))

        let deletedHabitIds = uniqueValues(arr(a["deletedHabitIds"]) + arr(b["deletedHabitIds"]))
        let dropHabits = Set(deletedHabitIds.map(stringKeyOf))

        let deletedChatIds = uniqueValues(arr(a["deletedChatIds"]) + arr(b["deletedChatIds"]))
        let dropChats = Set(deletedChatIds.map(stringKeyOf))

        let deletedZoneIds = uniqueValues(arr(a["deletedZoneIds"]) + arr(b["deletedZoneIds"]))
        let dropZones = Set(deletedZoneIds.map(stringKeyOf))

        let pinMerge = mergePins(arr(a["pins"]), arr(b["pins"]), arr(a["pinChanges"]), arr(b["pinChanges"]))
        let watchMerge = mergeWatch(
            arr(a["watchlist"]),
            arr(b["watchlist"]),
            preferA: preferA,
            aDel: a["deletedWatchAt"],
            bDel: b["deletedWatchAt"]
        )

        let alarms = mergeAlarms(arr(a["alarms"]), arr(b["alarms"])).filter { !dropAlarms.contains(idOf(obj($0))) }
        let chats = mergeById(arr(a["chats"]), arr(b["chats"])).filter { !dropChats.contains(idOf(obj($0))) }
        let zones = mergeById(arr(a["zones"]), arr(b["zones"])).filter { !dropZones.contains(idOf(obj($0))) }
        let habits = mergeHabitList(arr(a["habits"]), arr(b["habits"])).filter { !dropHabits.contains(idOf(obj($0))) }
        let habitMarks = mergeMarkList(arr(a["habitMarks"]), arr(b["habitMarks"])).filter { value in
            let hid = stringKeyOf(obj(value)["habitId"] ?? .null)
            return !dropHabits.contains(hid)
        }

        let restoredArticles = Set(restoredArticleIds(newer))
        let restoredVideos = restoredVideoIds(newer)
        let restoredChannels = restoredChannelIds(newer)

        var out = older
        for (k, v) in newer {
            out[k] = v
        }
        out["version"] = .number(max(orNum(a["version"], fallback: 1), orNum(b["version"], fallback: 1)))
        out["exportedAt"] = .number(max(orNum(a, "exportedAt"), orNum(b, "exportedAt")))
        out["items"] = .array(items)
        out["deletedIds"] = .array(deletedIds)
        out["taskLists"] = .array(taskLists)
        out["deletedTaskListIds"] = .array(deletedTaskListIds)
        out["chats"] = .array(chats)
        out["deletedChatIds"] = .array(deletedChatIds)
        out["pins"] = .array(pinMerge.pins)
        out["pinChanges"] = .array(pinMerge.pinChanges)
        out["watchlist"] = .array(watchMerge.watchlist)
        out["deletedWatchAt"] = .object(watchMerge.deletedWatchAt)
        out["podcasts"] = .object(mergePods(a["podcasts"], b["podcasts"], preferA: preferA))
        out["reads"] = .object(mergeReads(a["reads"], b["reads"], restored: restoredArticles, preferA: preferA))
        out["videos"] = .object(
            mergeVideos(
                a["videos"],
                b["videos"],
                restoredList: restoredVideos,
                restoredChannelList: restoredChannels
            )
        )
        out["alarms"] = .array(alarms)
        out["zones"] = .array(zones)
        out["deletedZoneIds"] = .array(deletedZoneIds)
        out["habits"] = .array(habits)
        out["habitMarks"] = .array(habitMarks)
        out["deletedHabitIds"] = .array(deletedHabitIds)
        out["settings"] = .object(mergeSettings(older["settings"], newer["settings"]))
        out["deletedAlarmIds"] = .array(deletedAlarmIds)
        return .object(out)
    }

    // MARK: - Slim & Round Stamps

    public static func roundStamps(_ value: JsonValue) -> JsonValue {
        switch value {
        case .array(let items):
            return .array(items.map(roundStamps))
        case .object(let dict):
            var out: [String: JsonValue] = [:]
            out.reserveCapacity(dict.count)
            for (key, val) in dict {
                if isStampKey(key), case .number(let n) = val {
                    out[key] = .number(roundJs(n))
                } else if isStampKey(key), case .object(let map) = val {
                    out[key] = .object(roundStampMapValue(map))
                } else if case .object = val {
                    out[key] = roundStamps(val)
                } else if case .array = val {
                    out[key] = roundStamps(val)
                } else {
                    out[key] = val
                }
            }
            return .object(out)
        default:
            return value
        }
    }

    public static func stripAiCredentials(_ docVal: JsonValue) -> JsonValue {
        var doc = obj(docVal)
        guard case .object(var settings) = doc["settings"] else {
            return docVal
        }
        for key in Array(settings.keys) {
            if key == "apiKey" || key.hasPrefix("oauth") {
                settings.removeValue(forKey: key)
            }
        }
        doc["settings"] = .object(settings)
        return .object(doc)
    }

    public static func slimDoc(_ docVal: JsonValue) -> JsonValue {
        let doc = obj(docVal)
        if doc.isEmpty { return docVal }

        let pods = obj(doc["podcasts"])
        let reads = obj(doc["reads"])
        let videos = obj(doc["videos"])

        let keptProgress = arr(pods["progress"]).filter { value in
            guard case .object(let row) = value else { return false }
            return orNum(row, "lastPlayedAt") > 0 || orNum(row, "savedAt") > 0 || isTrue(row["skipped"])
        }

        var slimPods: [String: JsonValue] = [
            "shows": .array(arr(pods["shows"])),
            "episodes": .array([]),
            "progress": .array(keptProgress),
            "deletedShowAt": .object(obj(pods["deletedShowAt"])),
        ]
        if let speed = pods["playbackSpeed"], !speed.isNull {
            slimPods["playbackSpeed"] = speed
        }
        if let skip = pods["skipSilence"], !skip.isNull {
            slimPods["skipSilence"] = skip
        }

        var slimReads: [String: JsonValue] = [
            "articles": .array(arr(reads["articles"])),
            "progress": .array(arr(reads["progress"])),
            "deletedIds": .array(arr(reads["deletedIds"])),
            "deletedAt": .object(obj(reads["deletedAt"])),
        ]
        if let speed = reads["speed"], !speed.isNull {
            slimReads["speed"] = speed
        }
        if let voice = reads["voice"], !voice.isNull {
            slimReads["voice"] = voice
        }

        let slimVideos: [String: JsonValue] = [
            "videos": .array(arr(videos["videos"])),
            "progress": .array(arr(videos["progress"])),
            "deletedIds": .array(arr(videos["deletedIds"])),
            "deletedAt": .object(obj(videos["deletedAt"])),
            "channels": .array(arr(videos["channels"])),
            "deletedChannelIds": .array(arr(videos["deletedChannelIds"])),
            "deletedChannelsAt": .object(obj(videos["deletedChannelsAt"])),
        ]

        var out = doc
        out["taskLists"] = .array(arr(doc["taskLists"]))
        out["deletedTaskListIds"] = .array(arr(doc["deletedTaskListIds"]))
        out["watchlist"] = .array(slimWatch(arr(doc["watchlist"])))
        out["deletedWatchAt"] = .object(obj(doc["deletedWatchAt"]))
        out["deletedChatIds"] = .array(arr(doc["deletedChatIds"]))
        out["deletedZoneIds"] = .array(arr(doc["deletedZoneIds"]))
        out["podcasts"] = .object(slimPods)
        out["reads"] = .object(slimReads)
        out["videos"] = .object(slimVideos)
        return roundStamps(.object(out))
    }

    // MARK: - Mutation Helpers (Tasks, Notes, Videos, Channels, Habits, Reads, Watchlist)

    public static func addTask(_ docVal: JsonValue, text: String, listId: String = "", nowMs: Int64 = currentEpochMs()) -> JsonValue {
        var doc = obj(docVal)
        var rawItem: [String: JsonValue] = [
            "id": .string(newId(nowMs: nowMs)),
            "kind": .string("todo"),
            "text": .string(text),
            "createdAt": .number(Double(nowMs)),
            "completedAt": .null,
            "updatedAt": .number(0),
        ]
        if !listId.isEmpty {
            rawItem["listId"] = .string(listId)
        }
        let item: JsonValue = .object(rawItem)
        var items = arr(doc["items"])
        items.insert(item, at: 0)
        doc["items"] = .array(items)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func addTaskList(_ docVal: JsonValue, name: String, nowMs: Int64 = currentEpochMs()) -> (doc: JsonValue, id: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return (docVal, "") }
        let id = newId(nowMs: nowMs)
        var doc = obj(docVal)
        var lists = arr(doc["taskLists"])
        lists.append(.object([
            "id": .string(id),
            "name": .string(trimmed),
            "createdAt": .number(Double(nowMs)),
            "updatedAt": .number(Double(nowMs)),
            "order": .number(0),
            "orderedAt": .number(0),
        ]))
        doc["taskLists"] = .array(lists)
        return (touchExported(.object(doc), nowMs: nowMs), id)
    }

    public static func renameTaskList(_ docVal: JsonValue, id: String, name: String, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !id.isEmpty else { return docVal }
        var doc = obj(docVal)
        let lists = arr(doc["taskLists"]).map { value -> JsonValue in
            var item = obj(value)
            if idOf(item) == id {
                item["name"] = .string(trimmed)
                item["updatedAt"] = .number(Double(nowMs))
            }
            return .object(item)
        }
        doc["taskLists"] = .array(lists)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func deleteTaskList(_ docVal: JsonValue, id: String, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        guard !id.isEmpty else { return docVal }
        var doc = obj(docVal)
        doc["taskLists"] = .array(arr(doc["taskLists"]).filter { idOf(obj($0)) != id })
        let deletedLists = uniqueValues(arr(doc["deletedTaskListIds"]) + [.string(id)])
        doc["deletedTaskListIds"] = .array(deletedLists)
        var removedItemIds: [JsonValue] = []
        let keptItems = arr(doc["items"]).filter { value in
            let item = obj(value)
            if isTodo(item) && itemListId(item) == id {
                let itemId = idOf(item)
                if !itemId.isEmpty { removedItemIds.append(.string(itemId)) }
                return false
            }
            return true
        }
        doc["items"] = .array(keptItems)
        doc["deletedIds"] = .array(uniqueValues(arr(doc["deletedIds"]) + removedItemIds))
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func moveTaskToList(_ docVal: JsonValue, id: String, targetListId: String, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        var doc = obj(docVal)
        let items = arr(doc["items"]).map { value -> JsonValue in
            var item = obj(value)
            if idOf(item) == id && isTodo(item) {
                item["listId"] = .string(targetListId)
                item["updatedAt"] = .number(Double(nowMs))
                item["order"] = .number(0)
                item["orderedAt"] = .number(0)
            }
            return .object(item)
        }
        doc["items"] = .array(items)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func mergeSharedListDoc(_ prevVal: JsonValue?, _ incomingVal: JsonValue?, resourceId: String) -> JsonValue {
        let prev = prevVal.map(obj) ?? [:]
        let incoming = incomingVal.map(obj) ?? [:]
        var prevList = obj(prev["list"])
        var nextList = obj(incoming["list"])
        if !prevList.isEmpty { prevList["id"] = .string(resourceId) }
        if !nextList.isEmpty { nextList["id"] = .string(resourceId) }
        var mergedList: [String: JsonValue]
        if !prevList.isEmpty && !nextList.isEmpty {
            mergedList = mergeItem(prevList, nextList)
        } else if !prevList.isEmpty {
            mergedList = prevList
        } else if !nextList.isEmpty {
            mergedList = nextList
        } else {
            mergedList = [
                "id": .string(resourceId),
                "name": .string("Untitled list"),
                "createdAt": .number(0),
                "updatedAt": .number(0),
            ]
        }
        mergedList["id"] = .string(resourceId)

        let deletedIds = uniqueValues(arr(prev["deletedIds"]) + arr(incoming["deletedIds"]))
        let deletedSet = Set(deletedIds.map(stringKeyOf))

        func normItems(_ raw: [JsonValue]) -> [JsonValue] {
            raw.compactMap { val in
                var item = obj(val)
                let id = idOf(item)
                guard !id.isEmpty else { return nil }
                item["id"] = .string(id)
                item["kind"] = .string("todo")
                item["listId"] = .string(resourceId)
                return .object(item)
            }
        }
        let leftItems = normItems(arr(prev["items"]))
        let rightItems = normItems(arr(incoming["items"]))
        let mergedItems = mergeItemList(leftItems, rightItems).filter { !deletedSet.contains(idOf(obj($0))) }
        let items = alignOpenOrder(leftItems, rightItems, mergedItems)
        return roundStamps(.object([
            "list": .object(mergedList),
            "items": .array(items),
            "deletedIds": .array(deletedIds),
        ]))
    }

    public static func mergeSharedNoteDoc(_ prevVal: JsonValue?, _ incomingVal: JsonValue?, resourceId: String) -> JsonValue {
        let prev = prevVal.map(obj) ?? [:]
        let incoming = incomingVal.map(obj) ?? [:]
        var prevNote = obj(prev["note"])
        var nextNote = obj(incoming["note"])
        if !prevNote.isEmpty {
            prevNote["id"] = .string(resourceId)
            prevNote["kind"] = .string("note")
        }
        if !nextNote.isEmpty {
            nextNote["id"] = .string(resourceId)
            nextNote["kind"] = .string("note")
        }
        var merged: [String: JsonValue]
        if !prevNote.isEmpty && !nextNote.isEmpty {
            merged = mergeItem(prevNote, nextNote)
        } else if !prevNote.isEmpty {
            merged = prevNote
        } else if !nextNote.isEmpty {
            merged = nextNote
        } else {
            merged = [
                "id": .string(resourceId),
                "kind": .string("note"),
                "text": .string(""),
                "createdAt": .number(0),
                "updatedAt": .number(0),
            ]
        }
        merged["id"] = .string(resourceId)
        merged["kind"] = .string("note")
        return roundStamps(.object(["note": .object(merged)]))
    }

    public static func toggleTask(_ docVal: JsonValue, id: String, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        var doc = obj(docVal)
        let items = arr(doc["items"]).map { value -> JsonValue in
            var item = obj(value)
            guard idOf(item) == id else { return value }
            let markingDone = item["completedAt"] == nil || item["completedAt"] == .null
            item["completedAt"] = markingDone ? .number(Double(nowMs)) : .null
            item["updatedAt"] = .number(Double(nowMs))
            return .object(item)
        }
        doc["items"] = .array(items)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func editTask(_ docVal: JsonValue, id: String, text: String, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        var doc = obj(docVal)
        let items = arr(doc["items"]).map { value -> JsonValue in
            var item = obj(value)
            if idOf(item) == id {
                item["text"] = .string(text)
                item["updatedAt"] = .number(Double(nowMs))
            }
            return .object(item)
        }
        doc["items"] = .array(items)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func deleteItem(_ docVal: JsonValue, id: String, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        var doc = obj(docVal)
        let items = arr(doc["items"]).filter { idOf(obj($0)) != id }
        var deleted = arr(doc["deletedIds"])
        if !deleted.contains(where: { stringKeyOf($0) == id }) {
            deleted.append(.string(id))
        }
        doc["items"] = .array(items)
        doc["deletedIds"] = .array(deleted)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func addNote(
        _ docVal: JsonValue,
        title: String,
        id: String? = nil,
        nowMs: Int64 = currentEpochMs()
    ) -> JsonValue {
        var doc = obj(docVal)
        let heading = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = heading.isEmpty ? "# " : (heading.hasPrefix("#") ? heading : "# \(heading)")
        let noteId = (id?.isEmpty == false) ? id! : newId(nowMs: nowMs)
        let item: JsonValue = .object([
            "id": .string(noteId),
            "kind": .string("note"),
            "text": .string(text),
            "createdAt": .number(Double(nowMs)),
            "completedAt": .null,
            "updatedAt": .number(0),
        ])
        var items = arr(doc["items"])
        items.insert(item, at: 0)
        doc["items"] = .array(items)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func updateNote(_ docVal: JsonValue, id: String, text: String, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        editTask(docVal, id: id, text: text, nowMs: nowMs)
    }

    public static func openTodos(_ docVal: JsonValue) -> [[String: JsonValue]] {
        let open = arr(obj(docVal)["items"]).compactMap { value -> [String: JsonValue]? in
            let item = obj(value)
            return isOpenTodo(item) ? item : nil
        }
        return stableSorted(open) { taskRank($0) > taskRank($1) }
    }

    public static func doneTodos(_ docVal: JsonValue) -> [[String: JsonValue]] {
        let done = arr(obj(docVal)["items"]).compactMap { value -> [String: JsonValue]? in
            let item = obj(value)
            return (isTodo(item) && isDone(item)) ? item : nil
        }
        return stableSorted(done) { orNum($0, "completedAt") > orNum($1, "completedAt") }
    }

    public static func notesOf(_ docVal: JsonValue) -> [[String: JsonValue]] {
        let notes = arr(obj(docVal)["items"]).compactMap { value -> [String: JsonValue]? in
            let item = obj(value)
            return isNote(item) ? item : nil
        }
        return stableSorted(notes) { noteRank($0) > noteRank($1) }
    }

    public static func upsertVideo(
        _ docVal: JsonValue,
        id: String,
        url: String,
        title: String,
        author: String = "",
        durationMs: Int64 = 0,
        nowMs: Int64 = currentEpochMs()
    ) -> JsonValue {
        let cleanId = id.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanId.isEmpty else { return docVal }
        var doc = obj(docVal)
        var bag = obj(doc["videos"])
        var list = arr(bag["videos"]).compactMap { value -> [String: JsonValue]? in
            let row = obj(value)
            return idOf(row) == cleanId ? nil : row
        }
        let next: [String: JsonValue] = [
            "id": .string(cleanId),
            "url": .string(url),
            "title": .string(title.isEmpty ? "Video" : title),
            "author": .string(author),
            "durationMs": .number(Double(max(0, durationMs))),
            "addedAt": .number(Double(nowMs)),
        ]
        list.insert(next, at: 0)
        let sorted = stableSorted(list) { orNum($0, "addedAt") > orNum($1, "addedAt") }
        let capped = Array(sorted.prefix(100))

        let deletedIds = arr(bag["deletedIds"]).filter { stringKeyOf($0) != cleanId }
        var deletedAt = obj(bag["deletedAt"])
        deletedAt.removeValue(forKey: cleanId)

        bag["videos"] = .array(capped.map { .object($0) })
        bag["deletedIds"] = .array(deletedIds)
        bag["deletedAt"] = .object(deletedAt)
        doc["videos"] = .object(bag)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func deleteVideo(_ docVal: JsonValue, id: String, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        let cleanId = id.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanId.isEmpty else { return docVal }
        var doc = obj(docVal)
        var bag = obj(doc["videos"])
        let videos = arr(bag["videos"]).filter { idOf(obj($0)) != cleanId }
        let progress = arr(bag["progress"]).filter { idOf(obj($0), key: "videoId") != cleanId }
        var deletedIds = arr(bag["deletedIds"])
        if !deletedIds.contains(where: { stringKeyOf($0) == cleanId }) {
            deletedIds.append(.string(cleanId))
        }
        var deletedAt = obj(bag["deletedAt"])
        deletedAt[cleanId] = .number(Double(nowMs))

        bag["videos"] = .array(videos)
        bag["progress"] = .array(progress)
        bag["deletedIds"] = .array(deletedIds)
        bag["deletedAt"] = .object(deletedAt)
        doc["videos"] = .object(bag)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func upsertVideoProgress(
        _ docVal: JsonValue,
        videoId: String,
        positionMs: Int64,
        durationMs: Int64,
        nowMs: Int64 = currentEpochMs()
    ) -> JsonValue {
        let cleanId = videoId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanId.isEmpty else { return docVal }
        var doc = obj(docVal)
        var bag = obj(doc["videos"])
        var prev: [String: JsonValue] = [:]
        var kept: [JsonValue] = []
        for value in arr(bag["progress"]) {
            let row = obj(value)
            if idOf(row, key: "videoId") == cleanId {
                prev = row
            } else {
                kept.append(value)
            }
        }
        let dur = durationMs > 0 ? durationMs : Int64(orNum(prev, "durationMs"))
        let pos = max(Int64(0), positionMs)
        let next: JsonValue = .object([
            "videoId": .string(cleanId),
            "positionMs": .number(Double(pos)),
            "durationMs": .number(Double(max(Int64(0), dur))),
            "lastPlayedAt": .number(Double(nowMs)),
        ])
        kept.append(next)
        bag["progress"] = .array(kept)
        doc["videos"] = .object(bag)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func upsertChannel(
        _ docVal: JsonValue,
        channelId: String,
        title: String,
        feedUrl: String = "",
        nowMs: Int64 = currentEpochMs(),
        lastCheckedAt: Int64 = 0
    ) -> JsonValue {
        let id = channelId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return docVal }
        var doc = obj(docVal)
        var bag = obj(doc["videos"])
        var prev: [String: JsonValue] = [:]
        var kept: [[String: JsonValue]] = []
        for value in arr(bag["channels"]) {
            guard case .object(let row) = value else { continue }
            if idOf(row, key: "channelId").trimmingCharacters(in: .whitespacesAndNewlines) == id {
                prev = row
            } else {
                kept.append(row)
            }
        }
        let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let prevTitle = (prev["title"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanTitle = trimmedTitle.isEmpty ? (prevTitle.isEmpty ? id : prevTitle) : trimmedTitle

        let trimmedFeed = feedUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        let prevFeed = (prev["feedUrl"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanFeed = trimmedFeed.isEmpty ? (prevFeed.isEmpty ? channelFeedUrlFallback(id) : prevFeed) : trimmedFeed

        let checked = max(Int64(orNum(prev, "lastCheckedAt")), lastCheckedAt)
        var next: [String: JsonValue] = [
            "channelId": .string(id),
            "title": .string(cleanTitle),
            "feedUrl": .string(cleanFeed),
            "subscribedAt": .number(Double(nowMs)),
        ]
        if checked > 0 {
            next["lastCheckedAt"] = .number(Double(checked))
        }
        kept.insert(next, at: 0)
        let sorted = stableSorted(kept) { a, b in
            let sa = orNum(a, "subscribedAt")
            let sb = orNum(b, "subscribedAt")
            if sa != sb { return sa > sb }
            return idOf(a, key: "channelId") < idOf(b, key: "channelId")
        }

        var delSet = Set<String>()
        for value in arr(bag["deletedChannelIds"]) {
            let item = stringKeyOf(value)
            if !item.isEmpty && item != id {
                delSet.insert(item)
            }
        }
        var delAt = obj(bag["deletedChannelsAt"])
        delAt.removeValue(forKey: id)

        bag["channels"] = .array(sorted.map { .object($0) })
        bag["deletedChannelIds"] = .array(delSet.sorted().map { .string($0) })
        bag["deletedChannelsAt"] = .object(delAt)
        doc["videos"] = .object(bag)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func deleteChannel(_ docVal: JsonValue, channelId: String, nowMs: Int64 = currentEpochMs()) -> JsonValue {
        let id = channelId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !id.isEmpty else { return docVal }
        var doc = obj(docVal)
        var bag = obj(doc["videos"])
        let kept = arr(bag["channels"]).compactMap { value -> [String: JsonValue]? in
            guard case .object(let row) = value else { return nil }
            return idOf(row, key: "channelId").trimmingCharacters(in: .whitespacesAndNewlines) == id ? nil : row
        }
        let sorted = stableSorted(kept) { a, b in
            let sa = orNum(a, "subscribedAt")
            let sb = orNum(b, "subscribedAt")
            if sa != sb { return sa > sb }
            return idOf(a, key: "channelId") < idOf(b, key: "channelId")
        }
        var delSet = Set<String>()
        for value in arr(bag["deletedChannelIds"]) {
            let item = stringKeyOf(value)
            if !item.isEmpty { delSet.insert(item) }
        }
        delSet.insert(id)
        var delAt = obj(bag["deletedChannelsAt"])
        delAt[id] = .number(Double(nowMs))

        bag["channels"] = .array(sorted.map { .object($0) })
        bag["deletedChannelIds"] = .array(delSet.sorted().map { .string($0) })
        bag["deletedChannelsAt"] = .object(delAt)
        doc["videos"] = .object(bag)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    public static func toggleHabitCompletion(
        _ docVal: JsonValue,
        habitId: String,
        slotAt: Int64,
        nowMs: Int64 = currentEpochMs()
    ) -> JsonValue {
        guard !habitId.isEmpty, slotAt != 0 else { return docVal }
        var doc = obj(docVal)
        let markId = "\(habitId):\(slotAt)"
        var wasDone = false
        var kept: [JsonValue] = []
        for value in arr(doc["habitMarks"]) {
            let mark = obj(value)
            if idOf(mark) == markId {
                wasDone = isTrue(mark["done"])
            } else {
                kept.append(value)
            }
        }
        let next: JsonValue = .object([
            "id": .string(markId),
            "habitId": .string(habitId),
            "slotAt": .number(Double(slotAt)),
            "done": .bool(!wasDone),
            "updatedAt": .number(Double(nowMs)),
        ])
        kept.append(next)
        doc["habitMarks"] = .array(kept)
        return touchExported(.object(doc), nowMs: nowMs)
    }

    // MARK: - Internal Helpers

    private static func obj(_ value: JsonValue?) -> [String: JsonValue] {
        if case .object(let dict) = value { return dict }
        return [:]
    }

    private static func arr(_ value: JsonValue?) -> [JsonValue] {
        if case .array(let list) = value { return list }
        return []
    }

    private static func orNum(_ value: JsonValue?, fallback: Double = 0) -> Double {
        guard case .number(let n) = value else { return fallback }
        return n == 0 ? fallback : n
    }

    private static func orNum(_ dict: [String: JsonValue], _ key: String, fallback: Double = 0) -> Double {
        orNum(dict[key], fallback: fallback)
    }

    private static func isFalse(_ value: JsonValue?) -> Bool {
        if case .bool(let b) = value { return !b }
        return false
    }

    private static func isTrue(_ value: JsonValue?) -> Bool {
        if case .bool(let b) = value { return b }
        return false
    }

    private static func idOf(_ dict: [String: JsonValue], key: String = "id") -> String {
        guard let value = dict[key] else { return "" }
        switch value {
        case .string(let s):
            return s
        case .number(let n):
            return String(format: "%.0f", n)
        default:
            return ""
        }
    }

    private static func stringKeyOf(_ value: JsonValue) -> String {
        switch value {
        case .string(let s):
            return s
        case .number(let n):
            if n.isFinite && n.rounded(.towardZero) == n {
                return String(Int64(n))
            }
            return String(n)
        case .bool(let b):
            return b ? "true" : "false"
        default:
            return ""
        }
    }

    private static func stableSorted<T>(_ array: [T], by areInIncreasingOrder: (T, T) -> Bool) -> [T] {
        array.enumerated().sorted { lhs, rhs in
            if areInIncreasingOrder(lhs.element, rhs.element) { return true }
            if areInIncreasingOrder(rhs.element, lhs.element) { return false }
            return lhs.offset < rhs.offset
        }.map(\.element)
    }

    private static func stamp(_ item: [String: JsonValue]) -> Double {
        max(
            max(orNum(item, "updatedAt"), orNum(item, "completedAt")),
            max(orNum(item, "createdAt"), orNum(item, "lastPlayedAt"))
        )
    }

    private static func byId(_ list: [JsonValue], key: String = "id") -> [String: [String: JsonValue]] {
        var map: [String: [String: JsonValue]] = [:]
        for value in list {
            guard case .object(let item) = value else { continue }
            let id = idOf(item, key: key)
            if id.isEmpty || map[id] != nil { continue }
            map[id] = item
        }
        return map
    }

    private static func idOrder(_ list: [JsonValue], key: String = "id") -> [String] {
        var order: [String] = []
        var seen = Set<String>()
        for value in list {
            guard case .object(let item) = value else { continue }
            let id = idOf(item, key: key)
            if id.isEmpty || seen.contains(id) { continue }
            seen.insert(id)
            order.append(id)
        }
        return order
    }

    private static func unionOrder(_ left: [String], _ right: [String]) -> [String] {
        var order = left
        var seen = Set(left)
        for id in right where !seen.contains(id) {
            seen.insert(id)
            order.append(id)
        }
        return order
    }

    private static func pickOrder(
        _ x: [String: JsonValue],
        _ y: [String: JsonValue],
        content: [String: JsonValue]
    ) -> [String: JsonValue] {
        let ax = orNum(x, "orderedAt")
        let ay = orNum(y, "orderedAt")
        if ax != ay { return ax > ay ? x : y }
        let ox = orNum(x, "order")
        let oy = orNum(y, "order")
        if ox != 0 && oy == 0 { return x }
        if oy != 0 && ox == 0 { return y }
        return content
    }

    private static func mergeItem(_ x: [String: JsonValue]?, _ y: [String: JsonValue]?) -> [String: JsonValue] {
        guard let x else { return y ?? [:] }
        guard let y else { return x }
        let content = stamp(x) >= stamp(y) ? x : y
        let orderSource = pickOrder(x, y, content: content)
        if orderSource == content { return content }
        var out = content
        out["order"] = .number(orNum(orderSource, "order"))
        out["orderedAt"] = .number(orNum(orderSource, "orderedAt"))
        return out
    }

    private static func mergeItemList(_ a: [JsonValue], _ b: [JsonValue]) -> [JsonValue] {
        let left = byId(a)
        let right = byId(b)
        return unionOrder(idOrder(a), idOrder(b)).map { id in
            .object(mergeItem(left[id], right[id]))
        }
    }

    private static func isTodo(_ item: [String: JsonValue]) -> Bool {
        (item["kind"]?.stringValue ?? "").lowercased() == "todo"
    }

    private static func isNote(_ item: [String: JsonValue]) -> Bool {
        (item["kind"]?.stringValue ?? "").lowercased() == "note"
    }

    private static func isDone(_ item: [String: JsonValue]) -> Bool {
        if let completed = item["completedAt"], !completed.isNull {
            return true
        }
        return false
    }

    private static func isOpenTodo(_ item: [String: JsonValue]) -> Bool {
        isTodo(item) && !isDone(item)
    }

    public static func itemListId(_ item: [String: JsonValue]) -> String {
        item["listId"]?.stringValue ?? ""
    }

    private static func taskRank(_ item: [String: JsonValue]) -> Double {
        let order = orNum(item, "order")
        return order != 0 ? order : orNum(item, "createdAt")
    }

    private static func noteRank(_ item: [String: JsonValue]) -> Double {
        let order = orNum(item, "order")
        if order != 0 { return order }
        let edited = orNum(item, "updatedAt")
        return edited > 0 ? edited : orNum(item, "createdAt")
    }

    private static func alignOpenOrder(
        _ leftList: [JsonValue],
        _ rightList: [JsonValue],
        _ merged: [JsonValue]
    ) -> [JsonValue] {
        let leftIds = Set(idOrder(leftList))
        let rightIds = Set(idOrder(rightList))

        var groups: [String: [[String: JsonValue]]] = [:]
        var groupKeys: [String] = []
        for value in merged {
            let item = obj(value)
            if isOpenTodo(item) {
                let lid = itemListId(item)
                if groups[lid] == nil {
                    groupKeys.append(lid)
                    groups[lid] = []
                }
                groups[lid]?.append(item)
            }
        }

        var updates: [String: Double] = [:]
        for lid in groupKeys {
            guard let group = groups[lid] else { continue }
            var shared: [[String: JsonValue]] = []
            var unseen: [[String: JsonValue]] = []
            for item in group {
                let id = idOf(item)
                let onLeft = leftIds.contains(id)
                let onRight = rightIds.contains(id)
                if onLeft && onRight {
                    shared.append(item)
                } else if onLeft != onRight {
                    unseen.append(item)
                }
            }
            if !shared.isEmpty && !unseen.isEmpty {
                var maxShared = taskRank(shared[0])
                for item in shared {
                    maxShared = max(maxShared, taskRank(item))
                }
                let need = stableSorted(
                    unseen.filter { !(orNum($0, "orderedAt") > 0) && taskRank($0) <= maxShared }
                ) { orNum($0, "createdAt") < orNum($1, "createdAt") }
                for (index, item) in need.enumerated() {
                    updates[idOf(item)] = maxShared + 1.0 + Double(index)
                }
            }
        }

        var openLifted: [[String: JsonValue]] = []
        var restLifted: [[String: JsonValue]] = []
        for value in merged {
            var item = obj(value)
            if let newOrder = updates[idOf(item)] {
                item["order"] = .number(newOrder)
            }
            if isOpenTodo(item) {
                openLifted.append(item)
            } else {
                restLifted.append(item)
            }
        }

        openLifted = stableSorted(openLifted) { taskRank($0) > taskRank($1) }
        return (openLifted + restLifted).map { .object($0) }
    }

    private static func mergeAlarm(_ x: [String: JsonValue], _ y: [String: JsonValue]) -> [String: JsonValue] {
        let last = max(orNum(x, "lastFiredAt"), orNum(y, "lastFiredAt"))
        let sx = orNum(x, "updatedAt")
        let sy = orNum(y, "updatedAt")
        var base = x
        if sy > sx {
            base = y
        } else if sx > sy {
            base = x
        } else if isFalse(x["enabled"]) && !isFalse(y["enabled"]) {
            base = x
        } else if isFalse(y["enabled"]) && !isFalse(x["enabled"]) {
            base = y
        }
        let snooze: Double
        if isFalse(base["enabled"]) {
            snooze = 0
        } else if sx != sy {
            snooze = orNum(base, "snoozeUntil")
        } else {
            snooze = max(orNum(x, "snoozeUntil"), orNum(y, "snoozeUntil"))
        }
        let fired = max(last, max(sx, sy))
        var out = base
        out["lastFiredAt"] = last == 0 ? .null : .number(last)
        out["snoozeUntil"] = snooze > fired ? .number(snooze) : .null
        return out
    }

    private static func mergeAlarms(_ a: [JsonValue], _ b: [JsonValue]) -> [JsonValue] {
        let left = byId(a)
        let right = byId(b)
        return unionOrder(idOrder(a), idOrder(b)).map { id in
            if let x = left[id], let y = right[id] {
                return .object(mergeAlarm(x, y))
            }
            return .object(left[id] ?? right[id] ?? [:])
        }
    }

    private static func mergeById(_ a: [JsonValue], _ b: [JsonValue]) -> [JsonValue] {
        let left = byId(a)
        let right = byId(b)
        return unionOrder(idOrder(a), idOrder(b)).map { id in
            if let x = left[id], let y = right[id] {
                return .object(stamp(x) >= stamp(y) ? x : y)
            }
            return .object(left[id] ?? right[id] ?? [:])
        }
    }

    private static func mergeStampMap(
        _ a: JsonValue?,
        _ b: JsonValue?,
        transformKey: (String) -> String = { $0 }
    ) -> [String: JsonValue] {
        var out: [String: JsonValue] = [:]
        for src in [obj(a), obj(b)] {
            for (rawKey, rawVal) in src {
                let key = transformKey(rawKey)
                let val = orNum(rawVal)
                if key.isEmpty || !val.isFinite || val <= 0 { continue }
                let prev = orNum(out[key])
                if val > prev {
                    out[key] = .number(val)
                }
            }
        }
        return out
    }

    private struct WatchMerge {
        let watchlist: [JsonValue]
        let deletedWatchAt: [String: JsonValue]
    }

    private static func mergeWatch(
        _ a: [JsonValue],
        _ b: [JsonValue],
        preferA: Bool,
        aDel: JsonValue?,
        bDel: JsonValue?
    ) -> WatchMerge {
        var deletedWatchAt = mergeStampMap(aDel, bDel) { $0.uppercased() }
        var order: [String] = []
        var bySymbol: [String: [String: JsonValue]] = [:]
        let combined = preferA ? (a + b) : (b + a)
        for value in combined {
            guard case .object(let item) = value else { continue }
            let symbol = (item["symbol"]?.stringValue ?? "").uppercased()
            if symbol.isEmpty { continue }
            if let prev = bySymbol[symbol] {
                if orNum(item, "addedAt") > orNum(prev, "addedAt") {
                    bySymbol[symbol] = item
                }
            } else {
                order.append(symbol)
                bySymbol[symbol] = item
            }
        }
        var out: [JsonValue] = []
        for symbol in order {
            guard let item = bySymbol[symbol] else { continue }
            let delAt = orNum(deletedWatchAt[symbol])
            if delAt > 0 {
                if orNum(item, "addedAt") > delAt {
                    deletedWatchAt.removeValue(forKey: symbol)
                    out.append(.object(item))
                }
                continue
            }
            out.append(.object(item))
        }
        return WatchMerge(watchlist: out, deletedWatchAt: deletedWatchAt)
    }

    private struct ShowMerge {
        let shows: [JsonValue]
        let deletedShowAt: [String: JsonValue]
        let droppedShows: Set<String>
    }

    private static func mergeShows(
        _ a: [JsonValue],
        _ b: [JsonValue],
        aDel: JsonValue?,
        bDel: JsonValue?
    ) -> ShowMerge {
        var deletedShowAt = mergeStampMap(aDel, bDel) { $0.lowercased() }
        var order: [String] = []
        var map: [String: [String: JsonValue]] = [:]
        for value in a + b {
            guard case .object(let show) = value else { continue }
            let key = (show["feedUrl"]?.stringValue ?? "").lowercased()
            if key.isEmpty { continue }
            if let prev = map[key] {
                if orNum(show, "subscribedAt") >= orNum(prev, "subscribedAt") {
                    map[key] = show
                }
            } else {
                order.append(key)
                map[key] = show
            }
        }
        var out: [JsonValue] = []
        var dropped = Set<String>()
        for key in order {
            guard let show = map[key] else { continue }
            let delAt = orNum(deletedShowAt[key])
            if delAt > 0 {
                if orNum(show, "subscribedAt") > delAt {
                    deletedShowAt.removeValue(forKey: key)
                    out.append(.object(show))
                } else {
                    dropped.insert(key)
                }
                continue
            }
            out.append(.object(show))
        }
        for key in deletedShowAt.keys {
            dropped.insert(key)
        }
        return ShowMerge(shows: out, deletedShowAt: deletedShowAt, droppedShows: dropped)
    }

    private static func mergeProgressRow(
        _ prev: [String: JsonValue],
        _ row: [String: JsonValue]
    ) -> [String: JsonValue] {
        let nextAt = orNum(row, "lastPlayedAt")
        let prevAt = orNum(prev, "lastPlayedAt")
        let chosen: [String: JsonValue]
        if nextAt > prevAt {
            chosen = row
        } else if nextAt < prevAt {
            chosen = prev
        } else if isTrue(row["skipped"]) != isTrue(prev["skipped"]) {
            chosen = isTrue(row["skipped"]) ? row : prev
        } else {
            chosen = row
        }
        let savedAt = max(orNum(chosen, "savedAt"), max(orNum(prev, "savedAt"), orNum(row, "savedAt")))
        if savedAt == orNum(chosen, "savedAt") {
            return chosen
        }
        var out = chosen
        out["savedAt"] = .number(savedAt)
        return out
    }

    private static func mergeProgress(_ a: [JsonValue], _ b: [JsonValue]) -> [JsonValue] {
        var order: [String] = []
        var map: [String: [String: JsonValue]] = [:]
        for value in a + b {
            guard case .object(let row) = value else { continue }
            let id = idOf(row, key: "episodeId")
            if id.isEmpty { continue }
            if let prev = map[id] {
                map[id] = mergeProgressRow(prev, row)
            } else {
                map[id] = row
                order.append(id)
            }
        }
        return objectsInOrder(order, from: map)
    }

    private static func mergeEpisode(_ x: [String: JsonValue]?, _ y: [String: JsonValue]?) -> [String: JsonValue] {
        guard let x else { return y ?? [:] }
        guard let y else { return x }
        let xNewer = orNum(x, "pubDate") >= orNum(y, "pubDate")
        let newer = xNewer ? x : y
        let older = xNewer ? y : x
        var out = older
        for (k, v) in newer { out[k] = v }
        func keep(_ key: String) -> String {
            let v = newer[key]?.stringValue ?? ""
            return v.isEmpty ? (older[key]?.stringValue ?? "") : v
        }
        out["description"] = .string(keep("description"))
        out["title"] = .string(keep("title"))
        out["enclosureUrl"] = .string(keep("enclosureUrl"))
        out["durationMs"] = .number(max(orNum(newer, "durationMs"), orNum(older, "durationMs")))
        return out
    }

    private static func mergeEpisodes(_ a: [JsonValue], _ b: [JsonValue]) -> [JsonValue] {
        let left = byId(a)
        let right = byId(b)
        return unionOrder(idOrder(a), idOrder(b)).map { id in
            .object(mergeEpisode(left[id], right[id]))
        }
    }

    private static func mergePods(_ a: JsonValue?, _ b: JsonValue?, preferA: Bool) -> [String: JsonValue] {
        let left = obj(a)
        let right = obj(b)
        let newer = preferA ? left : right
        let older = preferA ? right : left
        let showMerge = mergeShows(
            arr(left["shows"]),
            arr(right["shows"]),
            aDel: left["deletedShowAt"],
            bDel: right["deletedShowAt"]
        )
        let episodes = mergeEpisodes(arr(left["episodes"]), arr(right["episodes"])).filter { value in
            let ep = obj(value)
            let showIdStr = ep["showId"]?.stringValue ?? ""
            let raw = showIdStr.isEmpty ? (ep["feedUrl"]?.stringValue ?? "") : showIdStr
            let key = raw.lowercased()
            return key.isEmpty || !showMerge.droppedShows.contains(key)
        }
        var out: [String: JsonValue] = [
            "shows": .array(showMerge.shows),
            "episodes": .array(episodes),
            "progress": .array(mergeProgress(arr(left["progress"]), arr(right["progress"]))),
            "cacheBytes": .number(max(orNum(left, "cacheBytes"), orNum(right, "cacheBytes"))),
            "deletedShowAt": .object(showMerge.deletedShowAt),
        ]
        if let speed = nonNull(newer["playbackSpeed"]) ?? nonNull(older["playbackSpeed"]) {
            out["playbackSpeed"] = speed
        }
        if let skip = nonNull(newer["skipSilence"]) ?? nonNull(older["skipSilence"]) {
            out["skipSilence"] = skip
        }
        return out
    }

    private static func nonNull(_ value: JsonValue?) -> JsonValue? {
        guard let v = value, !v.isNull else { return nil }
        return v
    }

    private static func mergeArticle(_ prev: [String: JsonValue]?, _ item: [String: JsonValue]) -> [String: JsonValue] {
        guard let prev else { return item }
        let itemNewer = orNum(item, "addedAt") >= orNum(prev, "addedAt")
        let newer = itemNewer ? item : prev
        let older = itemNewer ? prev : item
        let itemText = item["text"]?.stringValue ?? ""
        let prevText = prev["text"]?.stringValue ?? ""
        let text = itemText.count >= prevText.count ? itemText : prevText
        var out = newer
        func keep(_ key: String) -> String {
            let v = newer[key]?.stringValue ?? ""
            return v.isEmpty ? (older[key]?.stringValue ?? "") : v
        }
        out["title"] = .string(keep("title"))
        out["publication"] = .string(keep("publication"))
        out["text"] = .string(text.isEmpty ? (older["text"]?.stringValue ?? "") : text)
        return out
    }

    private static func mergeReadProgress(
        _ prev: [String: JsonValue]?,
        _ row: [String: JsonValue]
    ) -> [String: JsonValue] {
        guard let prev else { return row }
        let nextAt = orNum(row, "updatedAt")
        let prevAt = orNum(prev, "updatedAt")
        if nextAt > prevAt { return row }
        if nextAt < prevAt { return prev }
        return orNum(row, "positionMs") >= orNum(prev, "positionMs") ? row : prev
    }

    private static func restoredArticleIds(_ doc: [String: JsonValue]) -> [String] {
        let bag = obj(doc["reads"])
        let deleted = Set(arr(bag["deletedIds"]).map(stringKeyOf))
        var ids: [String] = []
        for value in arr(bag["articles"]) {
            let id = idOf(obj(value))
            if !id.isEmpty && !deleted.contains(id) {
                ids.append(id)
            }
        }
        return ids
    }

    private static func mergeReads(
        _ a: JsonValue?,
        _ b: JsonValue?,
        restored: Set<String>,
        preferA: Bool
    ) -> [String: JsonValue] {
        let left = obj(a)
        let right = obj(b)
        var deletedAt = mergeStampMap(left["deletedAt"], right["deletedAt"])
        var rawLegacyOrder: [String] = []
        var rawLegacy = Set<String>()
        for value in arr(left["deletedIds"]) + arr(right["deletedIds"]) {
            let id = stringKeyOf(value)
            if id.isEmpty || rawLegacy.contains(id) { continue }
            rawLegacy.insert(id)
            rawLegacyOrder.append(id)
        }

        var candOrder: [String] = []
        var candidates: [String: [String: JsonValue]] = [:]
        for value in arr(left["articles"]) + arr(right["articles"]) {
            guard case .object(let item) = value else { continue }
            let id = idOf(item)
            if id.isEmpty { continue }
            if candidates[id] == nil { candOrder.append(id) }
            candidates[id] = mergeArticle(candidates[id], item)
        }

        var articleOrder: [String] = []
        var articles: [String: [String: JsonValue]] = [:]
        var drop = Set<String>()
        for id in candOrder {
            guard let item = candidates[id] else { continue }
            let delAt = orNum(deletedAt[id])
            if delAt > 0 {
                if orNum(item, "addedAt") > delAt {
                    deletedAt.removeValue(forKey: id)
                    rawLegacy.remove(id)
                    articles[id] = item
                    articleOrder.append(id)
                } else {
                    drop.insert(id)
                }
                continue
            }
            if rawLegacy.contains(id) && !restored.contains(id) {
                drop.insert(id)
                continue
            }
            rawLegacy.remove(id)
            articles[id] = item
            articleOrder.append(id)
        }

        articleOrder = stableSorted(articleOrder) { x, y in
            orNum(articles[x] ?? [:], "addedAt") > orNum(articles[y] ?? [:], "addedAt")
        }

        var deletedIds: [String] = []
        var seenDelete = Set<String>()
        for key in deletedAt.keys.sorted() {
            if !seenDelete.contains(key) {
                seenDelete.insert(key)
                deletedIds.append(key)
                drop.insert(key)
            }
        }
        for id in rawLegacyOrder {
            if rawLegacy.contains(id) && articles[id] == nil && !restored.contains(id) && !seenDelete.contains(id) {
                seenDelete.insert(id)
                deletedIds.append(id)
                drop.insert(id)
            }
        }

        var progressOrder: [String] = []
        var progress: [String: [String: JsonValue]] = [:]
        for value in arr(left["progress"]) + arr(right["progress"]) {
            guard case .object(let row) = value else { continue }
            let id = idOf(row, key: "articleId")
            if id.isEmpty || drop.contains(id) || articles[id] == nil { continue }
            if progress[id] == nil { progressOrder.append(id) }
            progress[id] = mergeReadProgress(progress[id], row)
        }

        var out: [String: JsonValue] = [
            "articles": .array(objectsInOrder(articleOrder, from: articles)),
            "progress": .array(objectsInOrder(progressOrder, from: progress)),
            "deletedIds": .array(deletedIds.map { .string($0) }),
            "deletedAt": .object(deletedAt),
        ]
        let newerReads = preferA ? left : right
        let olderReads = preferA ? right : left
        if let speed = nonNull(newerReads["speed"]) ?? nonNull(olderReads["speed"]) {
            out["speed"] = speed
        }
        if let voice = nonNull(newerReads["voice"]) ?? nonNull(olderReads["voice"]) {
            out["voice"] = voice
        }
        return out
    }

    private static func mergeVideoProgressRow(
        _ prev: [String: JsonValue]?,
        _ row: [String: JsonValue]
    ) -> [String: JsonValue] {
        guard let prev else { return row }
        let nextAt = orNum(row, "lastPlayedAt")
        let prevAt = orNum(prev, "lastPlayedAt")
        if nextAt > prevAt { return row }
        if nextAt < prevAt { return prev }
        if orNum(row, "positionMs") > orNum(prev, "positionMs") { return row }
        return prev
    }

    private static func channelFeedUrlFallback(_ channelId: String) -> String {
        channelId.isEmpty ? "" : "https://www.youtube.com/feeds/videos.xml?channel_id=\(channelId)"
    }

    private static func mergeChannel(
        _ prev: [String: JsonValue]?,
        _ item: [String: JsonValue]
    ) -> [String: JsonValue] {
        guard let prev else { return item }
        let prevSub = orNum(prev, "subscribedAt")
        let itemSub = orNum(item, "subscribedAt")
        let prevChk = orNum(prev, "lastCheckedAt")
        let itemChk = orNum(item, "lastCheckedAt")
        let pickItem = (itemSub > prevSub) || (itemSub == prevSub && itemChk >= prevChk)
        let chosen = pickItem ? item : prev
        let other = pickItem ? prev : item
        let maxChecked = max(prevChk, itemChk)
        let chosenId = idOf(chosen, key: "channelId")
        let id = chosenId.isEmpty ? idOf(other, key: "channelId") : chosenId
        var out = other
        for (k, v) in chosen { out[k] = v }
        func keep(_ key: String) -> String {
            let v = chosen[key]?.stringValue ?? ""
            return v.isEmpty ? (other[key]?.stringValue ?? "") : v
        }
        out["channelId"] = .string(id)
        out["title"] = .string(keep("title"))
        let feed = keep("feedUrl")
        out["feedUrl"] = .string(feed.isEmpty ? channelFeedUrlFallback(id) : feed)
        out["subscribedAt"] = .number(max(prevSub, itemSub))
        if maxChecked > 0 {
            out["lastCheckedAt"] = .number(maxChecked)
        } else {
            out.removeValue(forKey: "lastCheckedAt")
        }
        return out
    }

    private static func restoredVideoIds(_ doc: [String: JsonValue]) -> [String] {
        let bag = obj(doc["videos"])
        let deleted = Set(arr(bag["deletedIds"]).map(stringKeyOf))
        var ids: [String] = []
        for value in arr(bag["videos"]) {
            let id = idOf(obj(value))
            if !id.isEmpty && !deleted.contains(id) { ids.append(id) }
        }
        return ids
    }

    private static func restoredChannelIds(_ doc: [String: JsonValue]) -> [String] {
        let bag = obj(doc["videos"])
        let deleted = Set(arr(bag["deletedChannelIds"]).map(stringKeyOf))
        var ids: [String] = []
        for value in arr(bag["channels"]) {
            let id = idOf(obj(value), key: "channelId")
            if !id.isEmpty && !deleted.contains(id) { ids.append(id) }
        }
        return ids
    }

    private static func mergeVideos(
        _ a: JsonValue?,
        _ b: JsonValue?,
        restoredList: [String],
        restoredChannelList: [String]
    ) -> [String: JsonValue] {
        let restored = Set(restoredList)
        let left = obj(a)
        let right = obj(b)
        var deletedAt = mergeStampMap(left["deletedAt"], right["deletedAt"])
        var rawLegacyOrder: [String] = []
        var rawLegacy = Set<String>()
        for value in arr(left["deletedIds"]) + arr(right["deletedIds"]) {
            let id = value.stringValue ?? ""
            if id.isEmpty || rawLegacy.contains(id) { continue }
            rawLegacy.insert(id)
            rawLegacyOrder.append(id)
        }

        var candOrder: [String] = []
        var candidates: [String: [String: JsonValue]] = [:]
        for value in arr(left["videos"]) + arr(right["videos"]) {
            guard case .object(let item) = value else { continue }
            let id = idOf(item)
            if id.isEmpty { continue }
            if let prev = candidates[id] {
                if orNum(item, "addedAt") >= orNum(prev, "addedAt") {
                    candidates[id] = item
                }
            } else {
                candidates[id] = item
                candOrder.append(id)
            }
        }

        var order: [String] = []
        var videos: [String: [String: JsonValue]] = [:]
        for id in candOrder {
            guard let item = candidates[id] else { continue }
            let delAt = orNum(deletedAt[id])
            if delAt > 0 {
                if orNum(item, "addedAt") > delAt {
                    deletedAt.removeValue(forKey: id)
                    rawLegacy.remove(id)
                    videos[id] = item
                    order.append(id)
                }
                continue
            }
            if rawLegacy.contains(id) && !restored.contains(id) { continue }
            rawLegacy.remove(id)
            videos[id] = item
            order.append(id)
        }
        order = stableSorted(order) { x, y in
            orNum(videos[x] ?? [:], "addedAt") > orNum(videos[y] ?? [:], "addedAt")
        }

        var deletedIds: [String] = []
        var seenDelete = Set<String>()
        for key in deletedAt.keys.sorted() {
            if !seenDelete.contains(key) {
                seenDelete.insert(key)
                deletedIds.append(key)
            }
        }
        for id in rawLegacyOrder {
            if rawLegacy.contains(id) && videos[id] == nil && !restored.contains(id) && !seenDelete.contains(id) {
                seenDelete.insert(id)
                deletedIds.append(id)
            }
        }

        var progressOrder: [String] = []
        var progress: [String: [String: JsonValue]] = [:]
        for value in arr(left["progress"]) + arr(right["progress"]) {
            guard case .object(let row) = value else { continue }
            let id = idOf(row, key: "videoId")
            if id.isEmpty || videos[id] == nil { continue }
            if progress[id] == nil { progressOrder.append(id) }
            progress[id] = mergeVideoProgressRow(progress[id], row)
        }

        let restoredChannels = Set(restoredChannelList)
        var deletedChannelsAt = mergeStampMap(left["deletedChannelsAt"], right["deletedChannelsAt"])
        var rawLegacyChOrder: [String] = []
        var rawLegacyCh = Set<String>()
        for value in arr(left["deletedChannelIds"]) + arr(right["deletedChannelIds"]) {
            let id = value.stringValue ?? ""
            if id.isEmpty || rawLegacyCh.contains(id) { continue }
            rawLegacyCh.insert(id)
            rawLegacyChOrder.append(id)
        }

        var chCandOrder: [String] = []
        var chCandidates: [String: [String: JsonValue]] = [:]
        for value in arr(left["channels"]) + arr(right["channels"]) {
            guard case .object(let item) = value else { continue }
            let id = idOf(item, key: "channelId").trimmingCharacters(in: .whitespacesAndNewlines)
            if id.isEmpty { continue }
            if chCandidates[id] == nil { chCandOrder.append(id) }
            chCandidates[id] = mergeChannel(chCandidates[id], item)
        }

        var chOrder: [String] = []
        var channels: [String: [String: JsonValue]] = [:]
        for id in chCandOrder {
            guard let item = chCandidates[id] else { continue }
            let delAt = orNum(deletedChannelsAt[id])
            if delAt > 0 {
                if orNum(item, "subscribedAt") > delAt {
                    deletedChannelsAt.removeValue(forKey: id)
                    rawLegacyCh.remove(id)
                    channels[id] = item
                    chOrder.append(id)
                }
                continue
            }
            if rawLegacyCh.contains(id) && !restoredChannels.contains(id) { continue }
            rawLegacyCh.remove(id)
            channels[id] = item
            chOrder.append(id)
        }
        chOrder = stableSorted(chOrder) { x, y in
            let sx = orNum(channels[x] ?? [:], "subscribedAt")
            let sy = orNum(channels[y] ?? [:], "subscribedAt")
            if sx != sy { return sx > sy }
            return x < y
        }

        var deletedChannelIds: [String] = []
        var seenChDelete = Set<String>()
        for key in deletedChannelsAt.keys.sorted() {
            if !seenChDelete.contains(key) {
                seenChDelete.insert(key)
                deletedChannelIds.append(key)
            }
        }
        for id in rawLegacyChOrder {
            if rawLegacyCh.contains(id) && channels[id] == nil && !restoredChannels.contains(id) && !seenChDelete.contains(id) {
                seenChDelete.insert(id)
                deletedChannelIds.append(id)
            }
        }
        deletedChannelIds.sort()

        return [
            "videos": .array(objectsInOrder(order, from: videos)),
            "progress": .array(objectsInOrder(progressOrder, from: progress)),
            "deletedIds": .array(deletedIds.map { .string($0) }),
            "deletedAt": .object(deletedAt),
            "channels": .array(objectsInOrder(chOrder, from: channels)),
            "deletedChannelIds": .array(deletedChannelIds.map { .string($0) }),
            "deletedChannelsAt": .object(deletedChannelsAt),
        ]
    }

    private struct PinMerge {
        let pins: [JsonValue]
        let pinChanges: [JsonValue]
    }

    private static func pickPinChange(
        _ prev: [String: JsonValue]?,
        _ change: [String: JsonValue]
    ) -> [String: JsonValue] {
        guard let prev else { return change }
        let at = orNum(change, "at")
        let prevAt = orNum(prev, "at")
        if at > prevAt { return change }
        if at < prevAt { return prev }
        if isFalse(change["pinned"]) { return change }
        if isFalse(prev["pinned"]) { return prev }
        return change
    }

    private static func mergePins(
        _ aPins: [JsonValue],
        _ bPins: [JsonValue],
        _ aChanges: [JsonValue],
        _ bChanges: [JsonValue]
    ) -> PinMerge {
        var changeOrder: [String] = []
        var latest: [String: [String: JsonValue]] = [:]
        for value in aChanges + bChanges {
            guard case .object(let change) = value else { continue }
            let key = change["packageName"]?.stringValue ?? ""
            if key.isEmpty { continue }
            if latest[key] == nil { changeOrder.append(key) }
            latest[key] = pickPinChange(latest[key], change)
        }
        var pins: [JsonValue] = []
        var seen = Set<String>()
        for value in aPins + bPins {
            let key = value.stringValue ?? ""
            if let change = latest[key], isFalse(change["pinned"]) { continue }
            if key.isEmpty || seen.contains(key) { continue }
            seen.insert(key)
            pins.append(value)
        }
        for key in changeOrder {
            if let change = latest[key], isTrue(change["pinned"]), !seen.contains(key),
               let pkg = change["packageName"] {
                seen.insert(key)
                pins.append(pkg)
            }
        }
        let changes = objectsInOrder(changeOrder, from: latest)
        return PinMerge(pins: pins, pinChanges: changes)
    }

    private static func objectsInOrder(_ order: [String], from map: [String: [String: JsonValue]]) -> [JsonValue] {
        order.compactMap { key in
            guard let obj = map[key] else { return nil }
            return JsonValue.object(obj)
        }
    }

    private static func uniqueValues(_ list: [JsonValue]) -> [JsonValue] {
        var out: [JsonValue] = []
        var seen = Set<String>()
        for value in list {
            let key = stringKeyOf(value)
            if seen.contains(key) { continue }
            seen.insert(key)
            out.append(value)
        }
        return out
    }

    private static func mergeSettings(_ olderVal: JsonValue?, _ newerVal: JsonValue?) -> [String: JsonValue] {
        let previous = obj(olderVal)
        let incoming = obj(newerVal)
        var merged = previous
        for (k, v) in incoming { merged[k] = v }

        let olderProvider = (previous["provider"]?.stringValue ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .uppercased()
        let newerProvider = (incoming["provider"]?.stringValue ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .uppercased()
        let switchedProvider = !olderProvider.isEmpty && !newerProvider.isEmpty && olderProvider != newerProvider

        let keys = [
            "apiKey",
            "oauthAccess",
            "oauthRefresh",
            "oauthAccount",
            "oauthExpiresAt",
            "oauthExpiresAtEpochMs",
        ]
        if switchedProvider {
            for key in keys {
                if let incomingValue = incoming[key] {
                    merged[key] = incomingValue
                } else {
                    merged.removeValue(forKey: key)
                }
            }
            return merged
        }

        for key in keys {
            let incomingValue = incoming[key]
            let blank: Bool
            if incomingValue == nil || incomingValue == .null {
                blank = true
            } else if case .string(let s) = incomingValue, s.isEmpty {
                blank = true
            } else if (key == "oauthExpiresAtEpochMs" || key == "oauthExpiresAt"),
                      case .number(let n) = incomingValue, n == 0
            {
                blank = true
            } else {
                blank = false
            }
            if !blank { continue }

            if let kept = previous[key], !kept.isNull {
                merged[key] = kept
            } else if let incomingValue {
                merged[key] = incomingValue
            } else {
                merged.removeValue(forKey: key)
            }
        }
        return merged
    }

    private static func slimWatch(_ list: [JsonValue]) -> [JsonValue] {
        list.compactMap { value -> JsonValue? in
            guard case .object(let item) = value else { return nil }
            let symbol = item["symbol"] ?? .null
            let rawName = item["name"]?.stringValue ?? ""
            let name: JsonValue = rawName.isEmpty ? symbol : .string(rawName)
            let exchange = item["exchange"]?.stringValue ?? ""
            return .object([
                "symbol": symbol,
                "name": name,
                "addedAt": .number(orNum(item, "addedAt")),
                "exchange": .string(exchange),
            ])
        }
    }

    private static func mergeHabit(_ a: [String: JsonValue], _ b: [String: JsonValue]) -> [String: JsonValue] {
        let au = max(orNum(a, "updatedAt"), orNum(a, "createdAt"))
        let bu = max(orNum(b, "updatedAt"), orNum(b, "createdAt"))
        let aOff = isFalse(a["enabled"])
        let bOff = isFalse(b["enabled"])
        let contentIsA = (au != bu) ? (au > bu) : (aOff && !bOff)
        let content = contentIsA ? a : b

        let ao = orNum(a, "orderedAt")
        let bo = orNum(b, "orderedAt")
        let aOrd = orNum(a, "order")
        let bOrd = orNum(b, "order")
        let orderSourceIsA: Bool?
        if ao != bo {
            orderSourceIsA = ao > bo
        } else if aOrd != 0 && bOrd == 0 {
            orderSourceIsA = true
        } else if bOrd != 0 && aOrd == 0 {
            orderSourceIsA = false
        } else {
            orderSourceIsA = nil
        }

        guard let pickA = orderSourceIsA, pickA != contentIsA else {
            return content
        }
        let orderSource = pickA ? a : b
        var out = content
        out["order"] = .number(orNum(orderSource, "order"))
        out["orderedAt"] = .number(orNum(orderSource, "orderedAt"))
        return out
    }

    private static func mergeHabitList(_ a: [JsonValue], _ b: [JsonValue]) -> [JsonValue] {
        var map: [String: [String: JsonValue]] = [:]
        var order: [String] = []
        for value in a + b {
            guard case .object(let item) = value else { continue }
            let id = idOf(item)
            if map[id] == nil { order.append(id) }
            if let prev = map[id] {
                map[id] = mergeHabit(prev, item)
            } else {
                map[id] = item
            }
        }
        return objectsInOrder(order, from: map)
    }

    private static func mergeMarkList(_ a: [JsonValue], _ b: [JsonValue]) -> [JsonValue] {
        var map: [String: [String: JsonValue]] = [:]
        var order: [String] = []
        for value in a + b {
            guard case .object(let item) = value else { continue }
            let id = idOf(item)
            if map[id] == nil { order.append(id) }
            if let prev = map[id] {
                map[id] = orNum(item, "updatedAt") >= orNum(prev, "updatedAt") ? item : prev
            } else {
                map[id] = item
            }
        }
        return objectsInOrder(order, from: map)
    }

    private static func isStampKey(_ key: String) -> Bool {
        key == "at" || key.hasSuffix("At") || key.hasSuffix("Ms")
    }

    private static func roundJs(_ value: Double) -> Double {
        if !value.isFinite || floor(value) == value {
            return value
        }
        return floor(value + 0.5)
    }

    private static func roundStampMapValue(_ map: [String: JsonValue]) -> [String: JsonValue] {
        var out: [String: JsonValue] = [:]
        out.reserveCapacity(map.count)
        for (key, val) in map {
            if case .number(let n) = val {
                out[key] = .number(roundJs(n))
            } else {
                out[key] = val
            }
        }
        return out
    }
}
