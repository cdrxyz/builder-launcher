#include "library.h"

#include "merge.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFont>
#include <QHash>
#include <QHostAddress>
#include <QJsonDocument>
#include <QLocalSocket>
#include <QPrinter>
#include <QRegularExpression>
#include <QSet>
#include <QStandardPaths>
#include <QTextDocument>
#include <QTimeZone>
#include <QUrl>
#include <QUrlQuery>
#include <QVariantList>
#include <QVariantMap>
#include <QXmlStreamReader>
#include <QXmlStreamWriter>
#include <QtMath>
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <functional>

namespace {

QJsonArray itemsOf(const QJsonObject &doc) {
    return doc.value(QStringLiteral("items")).toArray();
}

QString itemId(const QJsonObject &item) {
    return item.value(QStringLiteral("id")).toString();
}

bool isTodo(const QJsonObject &item) {
    return item.value(QStringLiteral("kind")).toString().compare(QLatin1String("todo"), Qt::CaseInsensitive) == 0;
}

bool isNote(const QJsonObject &item) {
    return item.value(QStringLiteral("kind")).toString().compare(QLatin1String("note"), Qt::CaseInsensitive) == 0;
}

bool isDone(const QJsonObject &item) {
    const auto value = item.value(QStringLiteral("completedAt"));
    return !value.isUndefined() && !value.isNull();
}

double rankOf(const QJsonObject &item) {
    const double order = docNum(item, "order");
    return order != 0 ? order : docNum(item, "createdAt");
}

// A dragged note keeps that place. A note that has never been placed still
// follows the last edit. The phone and the web use this same rank.
double noteRank(const QJsonObject &item) {
    const double order = docNum(item, "order");
    if (order != 0)
        return order;
    const double edited = docNum(item, "updatedAt");
    return edited > 0 ? edited : docNum(item, "createdAt");
}

QJsonObject replaceItems(QJsonObject doc, const QJsonArray &items, qint64 now) {
    doc.insert(QStringLiteral("items"), items);
    return touchExported(doc, now);
}

QVector<int> daySet(const QJsonValue &value) {
    QVector<int> days;
    for (const auto &entry : value.toArray()) {
        const int day = entry.toInt();
        if (day >= 1 && day <= 7)
            days.append(day);
    }
    std::sort(days.begin(), days.end());
    days.erase(std::unique(days.begin(), days.end()), days.end());
    return days;
}

QJsonArray dayArray(const QVector<int> &days) {
    QJsonArray out;
    for (int day : days)
        out.append(day);
    return out;
}

int isoDay(const QDateTime &local) {
    return local.date().dayOfWeek();
}

QDateTime atTime(const QDateTime &local, int hour, int minute) {
    return QDateTime(local.date(), QTime(hour, minute, 0), local.timeSpec());
}

} // namespace

namespace {
std::atomic<quint32> gIdCounter{0};
} // namespace

QString newId(qint64 now) {
    const quint32 seq = gIdCounter.fetch_add(1, std::memory_order_relaxed);
    return QString::number(now, 36) + QLatin1Char('-') + QString::number(seq, 36);
}

bool signupCodeOpens(const QString &code) {
    return !code.trimmed().isEmpty();
}

QString sanitizeArticleCacheId(const QString &articleId) {
    static const QRegularExpression safeRe(QStringLiteral("^[A-Za-z0-9_-]{1,128}$"));
    if (safeRe.match(articleId).hasMatch())
        return articleId;
    return QStringLiteral("safe-") + fnv1a64Hex(articleId);
}

QString formatPlaybackSeconds(qint64 seconds) {
    const qint64 clamped = qMax<qint64>(0, seconds);
    if (clamped >= 3600) {
        return QStringLiteral("%1:%2:%3")
            .arg(clamped / 3600)
            .arg((clamped % 3600) / 60, 2, 10, QLatin1Char('0'))
            .arg(clamped % 60, 2, 10, QLatin1Char('0'));
    }
    return QStringLiteral("%1:%2").arg(clamped / 60).arg(clamped % 60, 2, 10, QLatin1Char('0'));
}

QJsonObject touchExported(QJsonObject doc, qint64 now) {
    doc.insert(QStringLiteral("exportedAt"), double(now));
    if (!doc.contains(QStringLiteral("version")))
        doc.insert(QStringLiteral("version"), 1);
    return doc;
}

QJsonObject addTask(QJsonObject doc, const QString &text, qint64 now) {
    QJsonObject item;
    item.insert(QStringLiteral("id"), newId(now));
    item.insert(QStringLiteral("kind"), QStringLiteral("todo"));
    item.insert(QStringLiteral("text"), text);
    item.insert(QStringLiteral("createdAt"), double(now));
    item.insert(QStringLiteral("completedAt"), QJsonValue(QJsonValue::Null));
    item.insert(QStringLiteral("updatedAt"), 0);
    auto items = itemsOf(doc);
    items.prepend(item);
    return replaceItems(doc, items, now);
}

namespace {

QJsonObject withoutOrderStamps(QJsonObject item) {
    item.remove(QStringLiteral("updatedAt"));
    item.remove(QStringLiteral("orderedAt"));
    item.remove(QStringLiteral("order"));
    return item;
}

QJsonObject withoutUpdatedAt(QJsonObject item) {
    item.remove(QStringLiteral("updatedAt"));
    return item;
}

void scanStampMap(const QJsonObject &map, qint64 &latest) {
    for (auto it = map.begin(); it != map.end(); ++it)
        latest = std::max(latest, qint64(it.value().toDouble()));
}

qint64 newerEditStamp(const QJsonObject &current, qint64 now) {
    qint64 latest = qint64(docNum(current, "exportedAt"));
    for (const auto &value : itemsOf(current)) {
        const auto item = value.toObject();
        latest = std::max(latest, qint64(docNum(item, "updatedAt")));
        latest = std::max(latest, qint64(docNum(item, "completedAt")));
        latest = std::max(latest, qint64(docNum(item, "createdAt")));
        latest = std::max(latest, qint64(docNum(item, "orderedAt")));
    }
    for (const auto &value : current.value(QStringLiteral("alarms")).toArray()) {
        const auto alarm = value.toObject();
        latest = std::max(latest, qint64(docNum(alarm, "updatedAt")));
        latest = std::max(latest, qint64(docNum(alarm, "lastFiredAt")));
        latest = std::max(latest, qint64(docNum(alarm, "snoozeUntil")));
    }
    for (const auto &value : current.value(QStringLiteral("habits")).toArray()) {
        const auto habit = value.toObject();
        latest = std::max(latest, qint64(docNum(habit, "updatedAt")));
        latest = std::max(latest, qint64(docNum(habit, "createdAt")));
    }
    for (const auto &value : current.value(QStringLiteral("habitMarks")).toArray()) {
        const auto mark = value.toObject();
        latest = std::max(latest, qint64(docNum(mark, "updatedAt")));
    }
    for (const auto &value : current.value(QStringLiteral("chats")).toArray()) {
        const auto chat = value.toObject();
        latest = std::max(latest, qint64(docNum(chat, "updatedAt")));
        latest = std::max(latest, qint64(docNum(chat, "createdAt")));
    }
    for (const auto &value : current.value(QStringLiteral("zones")).toArray()) {
        const auto zone = value.toObject();
        latest = std::max(latest, qint64(docNum(zone, "updatedAt")));
        latest = std::max(latest, qint64(docNum(zone, "createdAt")));
    }
    for (const auto &value : current.value(QStringLiteral("watchlist")).toArray()) {
        const auto item = value.toObject();
        latest = std::max(latest, qint64(docNum(item, "addedAt")));
    }
    scanStampMap(current.value(QStringLiteral("deletedWatchAt")).toObject(), latest);
    const auto pods = current.value(QStringLiteral("podcasts")).toObject();
    for (const auto &value : pods.value(QStringLiteral("shows")).toArray())
        latest = std::max(latest, qint64(docNum(value.toObject(), "subscribedAt")));
    scanStampMap(pods.value(QStringLiteral("deletedShowAt")).toObject(), latest);
    const auto reads = current.value(QStringLiteral("reads")).toObject();
    for (const auto &value : reads.value(QStringLiteral("articles")).toArray())
        latest = std::max(latest, qint64(docNum(value.toObject(), "addedAt")));
    scanStampMap(reads.value(QStringLiteral("deletedAt")).toObject(), latest);
    const auto videos = current.value(QStringLiteral("videos")).toObject();
    for (const auto &value : videos.value(QStringLiteral("videos")).toArray())
        latest = std::max(latest, qint64(docNum(value.toObject(), "addedAt")));
    scanStampMap(videos.value(QStringLiteral("deletedAt")).toObject(), latest);
    for (const auto &value : videos.value(QStringLiteral("channels")).toArray()) {
        const auto ch = value.toObject();
        latest = std::max(latest, qint64(docNum(ch, "subscribedAt")));
        latest = std::max(latest, qint64(docNum(ch, "lastCheckedAt")));
    }
    scanStampMap(videos.value(QStringLiteral("deletedChannelsAt")).toObject(), latest);
    return std::max(now, latest + 1);
}

void stampIdCollection(const QJsonArray &currentArr, const QJsonArray &restoredArr, const QJsonArray &restoredDelArr,
                       qint64 at, QJsonArray *outArr, QJsonArray *outDelArr) {
    QHash<QString, QJsonObject> live;
    QStringList liveOrder;
    for (const auto &value : currentArr) {
        const auto obj = value.toObject();
        const QString id = itemId(obj);
        if (!id.isEmpty()) {
            if (!live.contains(id))
                liveOrder.append(id);
            live.insert(id, obj);
        }
    }
    QSet<QString> restoredIds;
    QJsonArray items;
    for (const auto &value : restoredArr) {
        auto obj = value.toObject();
        const QString id = itemId(obj);
        if (!id.isEmpty())
            restoredIds.insert(id);
        const auto found = live.constFind(id);
        if (found == live.constEnd() || !jsonEqual(withoutUpdatedAt(obj), withoutUpdatedAt(found.value())))
            obj.insert(QStringLiteral("updatedAt"), double(at));
        items.append(obj);
    }
    QJsonArray deleted;
    QSet<QString> seenDelete;
    for (const auto &value : restoredDelArr) {
        const QString id = value.toString();
        if (id.isEmpty() || restoredIds.contains(id) || seenDelete.contains(id))
            continue;
        seenDelete.insert(id);
        deleted.append(id);
    }
    for (const auto &id : liveOrder) {
        if (restoredIds.contains(id) || seenDelete.contains(id))
            continue;
        seenDelete.insert(id);
        deleted.append(id);
    }
    *outArr = items;
    *outDelArr = deleted;
}

QJsonObject stampTimedBag(const QJsonObject &currentBag, QJsonObject restoredBag, const QString &listKey, qint64 at) {
    QSet<QString> liveIds;
    QStringList liveOrder;
    for (const auto &value : currentBag.value(listKey).toArray()) {
        const QString id = itemId(value.toObject());
        if (!id.isEmpty() && !liveIds.contains(id)) {
            liveIds.insert(id);
            liveOrder.append(id);
        }
    }
    QSet<QString> restoredIds;
    auto deletedAt = restoredBag.value(QStringLiteral("deletedAt")).toObject();
    QJsonArray items;
    for (const auto &value : restoredBag.value(listKey).toArray()) {
        auto item = value.toObject();
        const QString id = itemId(item);
        if (!id.isEmpty()) {
            restoredIds.insert(id);
            if (!liveIds.contains(id)) {
                deletedAt.remove(id);
                item.insert(QStringLiteral("addedAt"), double(at));
            }
        }
        items.append(item);
    }
    for (const auto &id : liveOrder) {
        if (!restoredIds.contains(id))
            deletedAt.insert(id, double(at));
    }
    QJsonArray deletedIds;
    QSet<QString> seenDelete;
    for (const auto &value : restoredBag.value(QStringLiteral("deletedIds")).toArray()) {
        const QString id = value.toString();
        if (id.isEmpty() || restoredIds.contains(id) || seenDelete.contains(id))
            continue;
        seenDelete.insert(id);
        deletedIds.append(id);
    }
    for (auto it = deletedAt.begin(); it != deletedAt.end(); ++it) {
        const QString id = it.key();
        if (id.isEmpty() || restoredIds.contains(id) || seenDelete.contains(id))
            continue;
        seenDelete.insert(id);
        deletedIds.append(id);
    }
    restoredBag.insert(listKey, items);
    restoredBag.insert(QStringLiteral("deletedAt"), deletedAt);
    restoredBag.insert(QStringLiteral("deletedIds"), deletedIds);
    return restoredBag;
}

} // namespace

QJsonObject stampUndo(const QJsonObject &current, QJsonObject restored, qint64 now) {
    const qint64 at = newerEditStamp(current, now);
    QHash<QString, QJsonObject> live;
    for (const auto &value : itemsOf(current)) {
        const auto item = value.toObject();
        const QString id = itemId(item);
        if (!id.isEmpty())
            live.insert(id, item);
    }
    QJsonArray items;
    for (const auto &value : itemsOf(restored)) {
        auto item = value.toObject();
        const QString id = itemId(item);
        const auto found = live.constFind(id);
        if (found == live.constEnd()) {
            item.insert(QStringLiteral("updatedAt"), double(at));
            items.append(item);
            continue;
        }
        const auto before = found.value();
        const bool contentChanged = !jsonEqual(withoutOrderStamps(item), withoutOrderStamps(before));
        const bool orderChanged = docNum(item, "order") != docNum(before, "order") ||
                                  docNum(item, "orderedAt") != docNum(before, "orderedAt");
        if (contentChanged)
            item.insert(QStringLiteral("updatedAt"), double(at));
        if (orderChanged)
            item.insert(QStringLiteral("orderedAt"), double(at));
        items.append(item);
    }
    QSet<QString> restoredIds;
    for (const auto &value : items) {
        const QString id = itemId(value.toObject());
        if (!id.isEmpty())
            restoredIds.insert(id);
    }
    QSet<QString> liveIds;
    for (const auto &value : itemsOf(current)) {
        const QString id = itemId(value.toObject());
        if (!id.isEmpty())
            liveIds.insert(id);
    }
    // A restored row must not keep a tombstone. A row the undo removed needs one,
    // or the in-flight copy of an add is merged back in.
    QJsonArray deleted;
    QSet<QString> seenDelete;
    for (const auto &value : restored.value(QStringLiteral("deletedIds")).toArray()) {
        const QString id = value.toString();
        if (id.isEmpty() || restoredIds.contains(id) || seenDelete.contains(id))
            continue;
        seenDelete.insert(id);
        deleted.append(id);
    }
    for (const auto &id : liveIds) {
        if (restoredIds.contains(id) || seenDelete.contains(id))
            continue;
        seenDelete.insert(id);
        deleted.append(id);
    }
    restored.insert(QStringLiteral("items"), items);
    restored.insert(QStringLiteral("deletedIds"), deleted);

    if (current.contains(QStringLiteral("alarms")) || restored.contains(QStringLiteral("alarms")) ||
        current.contains(QStringLiteral("deletedAlarmIds")) || restored.contains(QStringLiteral("deletedAlarmIds"))) {
        QJsonArray alarms;
        QJsonArray deletedAlarms;
        stampIdCollection(current.value(QStringLiteral("alarms")).toArray(),
                          restored.value(QStringLiteral("alarms")).toArray(),
                          restored.value(QStringLiteral("deletedAlarmIds")).toArray(), at, &alarms, &deletedAlarms);
        restored.insert(QStringLiteral("alarms"), alarms);
        restored.insert(QStringLiteral("deletedAlarmIds"), deletedAlarms);
    }

    if (current.contains(QStringLiteral("habits")) || restored.contains(QStringLiteral("habits")) ||
        current.contains(QStringLiteral("deletedHabitIds")) || restored.contains(QStringLiteral("deletedHabitIds"))) {
        QJsonArray habits;
        QJsonArray deletedHabits;
        stampIdCollection(current.value(QStringLiteral("habits")).toArray(),
                          restored.value(QStringLiteral("habits")).toArray(),
                          restored.value(QStringLiteral("deletedHabitIds")).toArray(), at, &habits, &deletedHabits);
        restored.insert(QStringLiteral("habits"), habits);
        restored.insert(QStringLiteral("deletedHabitIds"), deletedHabits);
    }

    if (current.contains(QStringLiteral("habitMarks")) || restored.contains(QStringLiteral("habitMarks"))) {
        QSet<QString> restoredHabitIds;
        for (const auto &value : restored.value(QStringLiteral("habits")).toArray()) {
            const QString hid = itemId(value.toObject());
            if (!hid.isEmpty())
                restoredHabitIds.insert(hid);
        }
        QHash<QString, QJsonObject> liveMarks;
        for (const auto &value : current.value(QStringLiteral("habitMarks")).toArray()) {
            const auto mark = value.toObject();
            const QString id = itemId(mark);
            if (!id.isEmpty())
                liveMarks.insert(id, mark);
        }
        QSet<QString> restoredMarkIds;
        QJsonArray marks;
        for (const auto &value : restored.value(QStringLiteral("habitMarks")).toArray()) {
            auto mark = value.toObject();
            const QString id = itemId(mark);
            if (!id.isEmpty())
                restoredMarkIds.insert(id);
            const auto found = liveMarks.constFind(id);
            if (found == liveMarks.constEnd() || !jsonEqual(withoutUpdatedAt(mark), withoutUpdatedAt(found.value())))
                mark.insert(QStringLiteral("updatedAt"), double(at));
            marks.append(mark);
        }
        // Undoing the very first check of a habit removes the mark from restored;
        // emit an explicit done=false mark with a newer stamp so mergeMarkList keeps it open.
        for (const auto &value : current.value(QStringLiteral("habitMarks")).toArray()) {
            const auto mark = value.toObject();
            const QString id = itemId(mark);
            const QString hid = mark.value(QStringLiteral("habitId")).toString();
            if (id.isEmpty() || restoredMarkIds.contains(id) || !restoredHabitIds.contains(hid))
                continue;
            if (!mark.value(QStringLiteral("done")).toBool())
                continue;
            QJsonObject cleared = mark;
            cleared.insert(QStringLiteral("done"), false);
            cleared.insert(QStringLiteral("updatedAt"), double(at));
            marks.append(cleared);
            restoredMarkIds.insert(id);
        }
        restored.insert(QStringLiteral("habitMarks"), marks);
    }

    if (current.contains(QStringLiteral("chats")) || restored.contains(QStringLiteral("chats")) ||
        current.contains(QStringLiteral("deletedChatIds")) || restored.contains(QStringLiteral("deletedChatIds"))) {
        QJsonArray chats;
        QJsonArray deletedChats;
        stampIdCollection(current.value(QStringLiteral("chats")).toArray(),
                          restored.value(QStringLiteral("chats")).toArray(),
                          restored.value(QStringLiteral("deletedChatIds")).toArray(), at, &chats, &deletedChats);
        restored.insert(QStringLiteral("chats"), chats);
        restored.insert(QStringLiteral("deletedChatIds"), deletedChats);
    }

    if (current.contains(QStringLiteral("zones")) || restored.contains(QStringLiteral("zones")) ||
        current.contains(QStringLiteral("deletedZoneIds")) || restored.contains(QStringLiteral("deletedZoneIds"))) {
        QJsonArray zones;
        QJsonArray deletedZones;
        stampIdCollection(current.value(QStringLiteral("zones")).toArray(),
                          restored.value(QStringLiteral("zones")).toArray(),
                          restored.value(QStringLiteral("deletedZoneIds")).toArray(), at, &zones, &deletedZones);
        restored.insert(QStringLiteral("zones"), zones);
        restored.insert(QStringLiteral("deletedZoneIds"), deletedZones);
    }

    if (current.contains(QStringLiteral("watchlist")) || restored.contains(QStringLiteral("watchlist")) ||
        current.contains(QStringLiteral("deletedWatchAt")) || restored.contains(QStringLiteral("deletedWatchAt"))) {
        QSet<QString> liveWatch;
        QStringList liveWatchOrder;
        for (const auto &value : current.value(QStringLiteral("watchlist")).toArray()) {
            const QString sym = value.toObject().value(QStringLiteral("symbol")).toString().toUpper();
            if (!sym.isEmpty() && !liveWatch.contains(sym)) {
                liveWatch.insert(sym);
                liveWatchOrder.append(sym);
            }
        }
        QSet<QString> restoredWatch;
        auto deletedWatchAt = restored.value(QStringLiteral("deletedWatchAt")).toObject();
        QJsonArray watchlist;
        for (const auto &value : restored.value(QStringLiteral("watchlist")).toArray()) {
            auto item = value.toObject();
            const QString sym = item.value(QStringLiteral("symbol")).toString().toUpper();
            if (!sym.isEmpty()) {
                restoredWatch.insert(sym);
                if (!liveWatch.contains(sym)) {
                    deletedWatchAt.remove(sym);
                    item.insert(QStringLiteral("addedAt"), double(at));
                }
            }
            watchlist.append(item);
        }
        for (const auto &sym : liveWatchOrder) {
            if (!restoredWatch.contains(sym))
                deletedWatchAt.insert(sym, double(at));
        }
        restored.insert(QStringLiteral("watchlist"), watchlist);
        restored.insert(QStringLiteral("deletedWatchAt"), deletedWatchAt);
    }

    if (current.contains(QStringLiteral("podcasts")) || restored.contains(QStringLiteral("podcasts"))) {
        const auto currentPods = current.value(QStringLiteral("podcasts")).toObject();
        auto restoredPods = restored.value(QStringLiteral("podcasts")).toObject();
        QSet<QString> liveShows;
        QStringList liveShowOrder;
        for (const auto &value : currentPods.value(QStringLiteral("shows")).toArray()) {
            const QString key = value.toObject().value(QStringLiteral("feedUrl")).toString().toLower();
            if (!key.isEmpty() && !liveShows.contains(key)) {
                liveShows.insert(key);
                liveShowOrder.append(key);
            }
        }
        QSet<QString> restoredShows;
        auto deletedShowAt = restoredPods.value(QStringLiteral("deletedShowAt")).toObject();
        QJsonArray shows;
        for (const auto &value : restoredPods.value(QStringLiteral("shows")).toArray()) {
            auto show = value.toObject();
            const QString key = show.value(QStringLiteral("feedUrl")).toString().toLower();
            if (!key.isEmpty()) {
                restoredShows.insert(key);
                if (!liveShows.contains(key)) {
                    deletedShowAt.remove(key);
                    show.insert(QStringLiteral("subscribedAt"), double(at));
                }
            }
            shows.append(show);
        }
        for (const auto &key : liveShowOrder) {
            if (!restoredShows.contains(key))
                deletedShowAt.insert(key, double(at));
        }
        restoredPods.insert(QStringLiteral("shows"), shows);
        restoredPods.insert(QStringLiteral("deletedShowAt"), deletedShowAt);
        restored.insert(QStringLiteral("podcasts"), restoredPods);
    }

    if (current.contains(QStringLiteral("reads")) || restored.contains(QStringLiteral("reads"))) {
        restored.insert(QStringLiteral("reads"),
                        stampTimedBag(current.value(QStringLiteral("reads")).toObject(),
                                      restored.value(QStringLiteral("reads")).toObject(),
                                      QStringLiteral("articles"), at));
    }

    if (current.contains(QStringLiteral("videos")) || restored.contains(QStringLiteral("videos"))) {
        const auto currentVideos = current.value(QStringLiteral("videos")).toObject();
        auto restoredVideos = stampTimedBag(currentVideos, restored.value(QStringLiteral("videos")).toObject(),
                                            QStringLiteral("videos"), at);
        QSet<QString> liveChannels;
        QStringList liveChannelOrder;
        for (const auto &value : currentVideos.value(QStringLiteral("channels")).toArray()) {
            const QString id = value.toObject().value(QStringLiteral("channelId")).toString().trimmed();
            if (!id.isEmpty() && !liveChannels.contains(id)) {
                liveChannels.insert(id);
                liveChannelOrder.append(id);
            }
        }
        QSet<QString> restoredChannels;
        auto deletedChannelsAt = restoredVideos.value(QStringLiteral("deletedChannelsAt")).toObject();
        QJsonArray channels;
        for (const auto &value : restoredVideos.value(QStringLiteral("channels")).toArray()) {
            auto ch = value.toObject();
            const QString id = ch.value(QStringLiteral("channelId")).toString().trimmed();
            if (!id.isEmpty()) {
                restoredChannels.insert(id);
                if (!liveChannels.contains(id)) {
                    deletedChannelsAt.remove(id);
                    ch.insert(QStringLiteral("subscribedAt"), double(at));
                }
            }
            channels.append(ch);
        }
        for (const auto &id : liveChannelOrder) {
            if (!restoredChannels.contains(id))
                deletedChannelsAt.insert(id, double(at));
        }
        QStringList deletedChannelList;
        QSet<QString> seenChDel;
        for (const auto &value : restoredVideos.value(QStringLiteral("deletedChannelIds")).toArray()) {
            const QString id = value.toString();
            if (id.isEmpty() || restoredChannels.contains(id) || seenChDel.contains(id))
                continue;
            seenChDel.insert(id);
            deletedChannelList.append(id);
        }
        for (auto it = deletedChannelsAt.begin(); it != deletedChannelsAt.end(); ++it) {
            const QString id = it.key();
            if (id.isEmpty() || restoredChannels.contains(id) || seenChDel.contains(id))
                continue;
            seenChDel.insert(id);
            deletedChannelList.append(id);
        }
        std::sort(deletedChannelList.begin(), deletedChannelList.end());
        QJsonArray deletedChannelIds;
        for (const auto &id : deletedChannelList)
            deletedChannelIds.append(id);
        restoredVideos.insert(QStringLiteral("channels"), channels);
        restoredVideos.insert(QStringLiteral("deletedChannelIds"), deletedChannelIds);
        restoredVideos.insert(QStringLiteral("deletedChannelsAt"), deletedChannelsAt);
        restored.insert(QStringLiteral("videos"), restoredVideos);
    }

    return touchExported(restored, at);
}

QJsonObject toggleTask(QJsonObject doc, const QString &id, qint64 now) {
    QJsonArray items = doc.take(QStringLiteral("items")).toArray();
    for (int i = 0; i < items.size(); ++i) {
        auto item = items.at(i).toObject();
        if (itemId(item) != id)
            continue;
        const bool markingDone = item.value(QStringLiteral("completedAt")).isNull() ||
                                 item.value(QStringLiteral("completedAt")).isUndefined();
        item.insert(QStringLiteral("completedAt"), markingDone ? QJsonValue(double(now)) : QJsonValue(QJsonValue::Null));
        item.insert(QStringLiteral("updatedAt"), double(now));
        items.replace(i, item);
        break;
    }
    return replaceItems(std::move(doc), items, now);
}

QJsonObject updateItemText(QJsonObject doc, const QString &id, const QString &text, qint64 now) {
    QJsonArray items = doc.take(QStringLiteral("items")).toArray();
    for (int i = 0; i < items.size(); ++i) {
        auto item = items.at(i).toObject();
        if (itemId(item) != id)
            continue;
        item.insert(QStringLiteral("text"), text);
        item.insert(QStringLiteral("updatedAt"), double(now));
        items.replace(i, item);
        break;
    }
    return replaceItems(std::move(doc), items, now);
}

QJsonObject deleteItem(QJsonObject doc, const QString &id, qint64 now) {
    QJsonArray items;
    for (const auto &value : itemsOf(doc)) {
        if (itemId(value.toObject()) != id)
            items.append(value);
    }
    QJsonArray deleted = doc.value(QStringLiteral("deletedIds")).toArray();
    bool seen = false;
    for (const auto &value : deleted)
        if (value.toString() == id)
            seen = true;
    if (!seen)
        deleted.append(id);
    doc.insert(QStringLiteral("deletedIds"), deleted);
    return replaceItems(doc, items, now);
}

QJsonObject moveOpenTask(QJsonObject doc, int from, int to, qint64 now) {
    auto open = openTodos(doc);
    if (from == to || from < 0 || to < 0 || from >= open.size() || to >= open.size())
        return doc;
    const auto moved = open.takeAt(from);
    open.insert(to, moved);
    const qint64 top = now > open.size() ? now - 1 : open.size();
    QHash<QString, QJsonObject> ranked;
    for (int index = 0; index < open.size(); ++index) {
        auto item = open.at(index);
        item.insert(QStringLiteral("order"), double(top - index));
        item.insert(QStringLiteral("orderedAt"), double(now));
        ranked.insert(itemId(item), item);
    }
    QJsonArray items;
    for (const auto &value : itemsOf(doc)) {
        const auto item = value.toObject();
        items.append(ranked.contains(itemId(item)) ? ranked.value(itemId(item)) : item);
    }
    return replaceItems(doc, items, now);
}

QJsonObject moveNotes(QJsonObject doc, int from, int to, qint64 now) {
    auto notes = notesOf(doc);
    if (from == to || from < 0 || to < 0 || from >= notes.size() || to >= notes.size())
        return doc;
    const auto moved = notes.takeAt(from);
    notes.insert(to, moved);
    const qint64 top = now > notes.size() ? now - 1 : notes.size();
    QHash<QString, QJsonObject> ranked;
    for (int index = 0; index < notes.size(); ++index) {
        auto item = notes.at(index);
        item.insert(QStringLiteral("order"), double(top - index));
        item.insert(QStringLiteral("orderedAt"), double(now));
        ranked.insert(itemId(item), item);
    }
    QJsonArray items;
    for (const auto &value : itemsOf(doc)) {
        const auto item = value.toObject();
        items.append(ranked.contains(itemId(item)) ? ranked.value(itemId(item)) : item);
    }
    return replaceItems(doc, items, now);
}

QJsonObject moveWatch(QJsonObject doc, int from, int to, qint64 now) {
    auto list = doc.value(QStringLiteral("watchlist")).toArray();
    if (from == to || from < 0 || to < 0 || from >= list.size() || to >= list.size())
        return doc;
    const auto moved = list.takeAt(from);
    list.insert(to, moved);
    doc.insert(QStringLiteral("watchlist"), list);
    return touchExported(doc, now);
}

QJsonObject addTicker(QJsonObject doc, const QString &symbol, const QString &name, const QString &exchange, qint64 now) {
    const QString found = symbol.trimmed().toUpper();
    if (found.isEmpty())
        return doc;
    const auto list = doc.value(QStringLiteral("watchlist")).toArray();
    for (const auto &value : list) {
        if (value.toObject().value(QStringLiteral("symbol")).toString().compare(found, Qt::CaseInsensitive) == 0)
            return doc;
    }
    if (list.size() >= 100)
        return doc;
    QJsonObject item;
    item.insert(QStringLiteral("symbol"), found);
    item.insert(QStringLiteral("name"), name.trimmed().isEmpty() ? found : name.trimmed());
    item.insert(QStringLiteral("exchange"), exchange.trimmed());
    item.insert(QStringLiteral("addedAt"), double(now));
    const QString insertPos =
        doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("stockInsert")).toString().trimmed().toUpper();
    QJsonArray nextList;
    if (insertPos == QLatin1String("BOTTOM")) {
        nextList = list;
        nextList.append(item);
    } else {
        nextList.append(item);
        for (const auto &value : list)
            nextList.append(value);
    }
    auto deletedWatchAt = doc.value(QStringLiteral("deletedWatchAt")).toObject();
    deletedWatchAt.remove(found);
    doc.insert(QStringLiteral("watchlist"), nextList);
    doc.insert(QStringLiteral("deletedWatchAt"), deletedWatchAt);
    return touchExported(doc, now);
}

QString noteTitle(const QString &text) {
    const qsizetype nl = text.indexOf(QLatin1Char('\n'));
    QStringView line = (nl < 0 ? QStringView(text) : QStringView(text).left(nl)).trimmed();
    if (!line.isEmpty() && line.at(0) == QLatin1Char('#')) {
        qsizetype i = 0;
        while (i < line.size() && line.at(i) == QLatin1Char('#'))
            ++i;
        while (i < line.size() && line.at(i).isSpace())
            ++i;
        line = line.mid(i);
    }
    return line.isEmpty() ? QCoreApplication::translate("Backend", "untitled") : line.toString();
}

void prepareNoteDocument(QTextDocument &document, const QString &markdown) {
    QFont font;
    font.setFamilies({QStringLiteral("sans-serif")});
    font.setPointSize(11);
    document.setDefaultFont(font);
    document.setMarkdown(markdown);
}

QString noteMarkdownHtml(const QString &markdown) {
    QTextDocument document;
    prepareNoteDocument(document, markdown);
    return document.toHtml();
}

bool writeNotePdf(const QString &markdown, const QString &path) {
    if (path.isEmpty())
        return false;
    QTextDocument document;
    prepareNoteDocument(document, markdown);
    QPrinter printer(QPrinter::ScreenResolution);
    printer.setOutputFormat(QPrinter::PdfFormat);
    printer.setOutputFileName(path);
    printer.setDocName(noteTitle(markdown));
    document.print(&printer);
    return QFile::exists(path) && QFile(path).size() > 0;
}

QJsonObject addNote(QJsonObject doc, const QString &title, qint64 now) {
    const QString heading = title.trimmed();
    QJsonObject item;
    item.insert(QStringLiteral("id"), newId(now));
    item.insert(QStringLiteral("kind"), QStringLiteral("note"));
    item.insert(QStringLiteral("text"), heading.isEmpty() ? QStringLiteral("# ") : QStringLiteral("# ") + heading);
    item.insert(QStringLiteral("createdAt"), double(now));
    item.insert(QStringLiteral("completedAt"), QJsonValue(QJsonValue::Null));
    item.insert(QStringLiteral("updatedAt"), 0);
    auto items = itemsOf(doc);
    items.prepend(item);
    return replaceItems(doc, items, now);
}

QVector<QJsonObject> openTodos(const QJsonObject &doc) {
    struct Ranked {
        double rank = 0;
        QJsonObject item;
    };
    const auto arr = itemsOf(doc);
    QVector<Ranked> ranked;
    ranked.reserve(arr.size());
    for (const auto &value : arr) {
        const auto item = value.toObject();
        if (isTodo(item) && !isDone(item))
            ranked.append(Ranked{rankOf(item), item});
    }
    std::stable_sort(ranked.begin(), ranked.end(), [](const Ranked &a, const Ranked &b) {
        return a.rank > b.rank;
    });
    QVector<QJsonObject> open;
    open.reserve(ranked.size());
    for (auto &entry : ranked)
        open.append(std::move(entry.item));
    return open;
}

QVector<QJsonObject> doneTodos(const QJsonObject &doc) {
    struct Ranked {
        double completedAt = 0;
        QJsonObject item;
    };
    const auto arr = itemsOf(doc);
    QVector<Ranked> ranked;
    ranked.reserve(arr.size());
    for (const auto &value : arr) {
        const auto item = value.toObject();
        if (isTodo(item) && isDone(item))
            ranked.append(Ranked{docNum(item, "completedAt"), item});
    }
    std::stable_sort(ranked.begin(), ranked.end(), [](const Ranked &a, const Ranked &b) {
        return a.completedAt > b.completedAt;
    });
    QVector<QJsonObject> done;
    done.reserve(ranked.size());
    for (auto &entry : ranked)
        done.append(std::move(entry.item));
    return done;
}

int countOpenTodos(const QJsonObject &doc) {
    int count = 0;
    for (const auto &value : itemsOf(doc)) {
        const auto item = value.toObject();
        if (isTodo(item) && !isDone(item))
            ++count;
    }
    return count;
}

int countNotes(const QJsonObject &doc) {
    int count = 0;
    for (const auto &value : itemsOf(doc)) {
        if (isNote(value.toObject()))
            ++count;
    }
    return count;
}

TaskSettleMap beginTaskSettle(TaskSettleMap settling, const QString &id, int index, qint64 now) {
    if (id.isEmpty())
        return settling;
    TaskSettle entry;
    entry.phase = QStringLiteral("hold");
    entry.until = now + kTaskCompleteHoldMs;
    entry.index = qMax(0, index);
    settling.insert(id, entry);
    return settling;
}

TaskSettleMap cancelTaskSettle(TaskSettleMap settling, const QString &id) {
    settling.remove(id);
    return settling;
}

TaskSettleMap advanceTaskSettle(TaskSettleMap settling, qint64 now) {
    const auto ids = settling.keys();
    for (const auto &id : ids) {
        auto entry = settling.value(id);
        if (now < entry.until)
            continue;
        // A timer that is a little late still plays the leave. One that slept
        // through the whole leave drops the row instead of animating late.
        if (entry.phase == QLatin1String("hold") && now < entry.until + kTaskCompleteLeaveMs) {
            entry.phase = QStringLiteral("leave");
            entry.leaveAt = now;
            entry.until = now + kTaskCompleteLeaveMs;
            settling.insert(id, entry);
            continue;
        }
        settling.remove(id);
    }
    return settling;
}

QVector<QJsonObject> displayOpenTodos(const QJsonObject &doc, const TaskSettleMap &settling) {
    auto open = openTodos(doc);
    if (settling.isEmpty())
        return open;
    struct Held {
        int index = 0;
        QJsonObject item;
    };
    QVector<Held> held;
    for (const auto &item : doneTodos(doc)) {
        const auto found = settling.constFind(item.value(QStringLiteral("id")).toString());
        if (found == settling.constEnd())
            continue;
        held.append(Held{found->index, item});
    }
    std::stable_sort(held.begin(), held.end(), [](const Held &left, const Held &right) { return left.index < right.index; });
    for (const auto &entry : held)
        open.insert(qBound(0, entry.index, static_cast<int>(open.size())), entry.item);
    return open;
}

QVector<QJsonObject> displayDoneTodos(const QJsonObject &doc, const TaskSettleMap &settling) {
    auto done = doneTodos(doc);
    if (settling.isEmpty())
        return done;
    QVector<QJsonObject> shown;
    shown.reserve(done.size());
    for (const auto &item : done) {
        if (!settling.contains(item.value(QStringLiteral("id")).toString()))
            shown.append(item);
    }
    return shown;
}

QVector<QJsonObject> notesOf(const QJsonObject &doc) {
    struct Ranked {
        double rank = 0;
        QJsonObject item;
    };
    const auto arr = itemsOf(doc);
    QVector<Ranked> ranked;
    ranked.reserve(arr.size());
    for (const auto &value : arr) {
        const auto item = value.toObject();
        if (isNote(item))
            ranked.append(Ranked{noteRank(item), item});
    }
    std::stable_sort(ranked.begin(), ranked.end(), [](const Ranked &a, const Ranked &b) {
        return a.rank > b.rank;
    });
    QVector<QJsonObject> notes;
    notes.reserve(ranked.size());
    for (auto &entry : ranked)
        notes.append(std::move(entry.item));
    return notes;
}

namespace {

struct TimeHit {
    int hour = -1;
    int minute = 0;
    int start = -1;
    int length = 0;
};

TimeHit findTime(const QString &text) {
    static const QRegularExpression expression(
        QStringLiteral("(?i)(?:^|\\s)(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?(?=\\s|$)"));
    auto it = expression.globalMatch(text);
    TimeHit hit;
    while (it.hasNext()) {
        const auto match = it.next();
        int hour = match.captured(1).toInt();
        int minute = match.captured(2).isEmpty() ? 0 : match.captured(2).toInt();
        const QString suffix = match.captured(3).toLower();
        if (!suffix.isEmpty()) {
            if (hour < 1 || hour > 12 || minute > 59)
                continue;
            if (suffix == QLatin1String("pm") && hour < 12)
                hour += 12;
            if (suffix == QLatin1String("am") && hour == 12)
                hour = 0;
        } else if (hour > 23 || minute > 59) {
            continue;
        }
        hit.hour = hour;
        hit.minute = minute;
        hit.start = match.capturedStart(1);
        hit.length = match.capturedEnd(0) - hit.start;
        if (!suffix.isEmpty() || !match.captured(2).isEmpty())
            return hit;
    }
    return hit;
}

QVector<int> extractDays(QString &text) {
    QVector<int> days;
    auto take = [&](const QString &word, const QVector<int> &set) {
        const QRegularExpression re(QStringLiteral("\\b") + word + QStringLiteral("\\b"),
                                    QRegularExpression::CaseInsensitiveOption);
        const auto match = re.match(text);
        if (!match.hasMatch())
            return false;
        text.remove(match.capturedStart(), match.capturedLength());
        days = set;
        return true;
    };
    if (take(QStringLiteral("weekdays"), {1, 2, 3, 4, 5}) || take(QStringLiteral("weekends"), {6, 7}) ||
        take(QStringLiteral("daily"), {1, 2, 3, 4, 5, 6, 7})) {
        text = text.simplified();
        return days;
    }
    const QStringList names = {QStringLiteral("mon"), QStringLiteral("tue"), QStringLiteral("wed"), QStringLiteral("thu"),
                               QStringLiteral("fri"), QStringLiteral("sat"), QStringLiteral("sun")};
    for (int index = 0; index < names.size(); ++index) {
        const auto expression = QRegularExpression(QStringLiteral("\\b") + names.at(index) + QStringLiteral("\\w*\\b"),
                                                   QRegularExpression::CaseInsensitiveOption);
        if (expression.match(text).hasMatch()) {
            text.remove(expression);
            days.append(index + 1);
        }
    }
    std::sort(days.begin(), days.end());
    text = text.simplified();
    return days;
}

} // namespace

QVector<ParsedAlarm> parseAlarmInputs(const QString &raw) {
    QString text = raw.trimmed();
    if (text.isEmpty() || text.startsWith(QLatin1String("timer "), Qt::CaseInsensitive))
        return {};
    int everyMinutes = 0;
    static const QRegularExpression interval(
        QStringLiteral("(?i)\\bevery\\s+(\\d+)\\s+(hours?|minutes?)\\b(?:\\s+starting(?:\\s+at)?)?"));
    const auto intervalMatch = interval.match(text);
    if (intervalMatch.hasMatch()) {
        const int count = intervalMatch.captured(1).toInt();
        const bool hours = intervalMatch.captured(2).startsWith(QLatin1String("hour"), Qt::CaseInsensitive);
        everyMinutes = hours ? count * 60 : count;
        text.remove(intervalMatch.capturedStart(), intervalMatch.capturedLength());
        text = text.simplified();
        if (everyMinutes <= 0 || 24 * 60 % everyMinutes != 0 || (24 * 60 / everyMinutes) > 96)
            return {};
    }
    const auto days = extractDays(text);
    const auto time = findTime(text);
    if (time.hour < 0)
        return {};
    QString label = text;
    label.remove(time.start, time.length);
    label.remove(QRegularExpression(QStringLiteral("(?i)\\b(starting|at)\\b")));
    label = label.simplified();
    QVector<ParsedAlarm> out;
    if (everyMinutes == 0) {
        out.append({time.hour, time.minute, label, days});
        return out;
    }
    int minutes = time.hour * 60 + time.minute;
    const int count = 24 * 60 / everyMinutes;
    for (int index = 0; index < count; ++index) {
        const int wrapped = (minutes + index * everyMinutes) % (24 * 60);
        out.append({wrapped / 60, wrapped % 60, label, days});
    }
    return out;
}

ParsedTimer parseTimerInput(const QString &raw) {
    QString text = raw.trimmed();
    if (text.isEmpty())
        return {};
    const bool explicitTimer = text.startsWith(QLatin1String("timer "), Qt::CaseInsensitive);
    if (explicitTimer)
        text = text.mid(6).trimmed();
    if (text.isEmpty())
        return {};

    // 1. Compound h/m/s units (e.g. "10m tea", "1h 30m", "90s")
    static const QRegularExpression clockShape(
        QStringLiteral("(?i)(?:^|\\s)\\d{1,2}:\\d{2}(?!:\\d{2})\\b|(?:^|\\s)\\d{1,2}\\s*(?:am|pm)\\b"));
    if (explicitTimer || !clockShape.match(text).hasMatch()) {
        static const QRegularExpression token(
            QStringLiteral("(?i)(?<![A-Za-z0-9])(\\d+)\\s*(hours?|hrs?|hr|h|minutes?|mins?|min|m|seconds?|secs?|sec|s)\\b"));
        auto it = token.globalMatch(text);
        qint64 totalSec = 0;
        QVector<QPair<int, int>> spans;
        while (it.hasNext()) {
            const auto m = it.next();
            const qint64 value = m.captured(1).toLongLong();
            const QString unit = m.captured(2).toLower();
            if (value <= 0)
                continue;
            if (unit.startsWith(QLatin1Char('h')))
                totalSec += value * 3600;
            else if (unit.startsWith(QLatin1Char('m')))
                totalSec += value * 60;
            else
                totalSec += value;
            spans.append({static_cast<int>(m.capturedStart()), static_cast<int>(m.capturedLength())});
        }
        if (!spans.isEmpty() && totalSec > 0 && totalSec <= 24LL * 3600) {
            QString label = text;
            for (int i = spans.size() - 1; i >= 0; --i)
                label.remove(spans.at(i).first, spans.at(i).second);
            label.remove(QRegularExpression(QStringLiteral("(?i)^\\s*for\\b")));
            label = label.simplified();
            return ParsedTimer{static_cast<int>(totalSec), label};
        }
    }

    // 2. hh:mm:ss (always a duration) or mm:ss (explicit "timer mm:ss" or mm >= 24)
    static const QRegularExpression hmsRe(QStringLiteral("(?:^|\\s)(\\d{1,2}):(\\d{2}):(\\d{2})(?:\\s|$)"));
    const auto hms = hmsRe.match(text);
    if (hms.hasMatch()) {
        const qint64 hh = hms.captured(1).toLongLong();
        const qint64 mm = hms.captured(2).toLongLong();
        const qint64 ss = hms.captured(3).toLongLong();
        if (mm <= 59 && ss <= 59) {
            const qint64 totalSec = hh * 3600 + mm * 60 + ss;
            if (totalSec > 0 && totalSec <= 24LL * 3600) {
                QString label = text;
                label.remove(hms.capturedStart(), hms.capturedLength());
                label.remove(QRegularExpression(QStringLiteral("(?i)^\\s*for\\b")));
                return ParsedTimer{static_cast<int>(totalSec), label.simplified()};
            }
        }
        return {};
    }

    static const QRegularExpression msRe(QStringLiteral("(?:^|\\s)(\\d{1,3}):(\\d{2})(?:\\s|$)"));
    const auto ms = msRe.match(text);
    if (ms.hasMatch()) {
        const qint64 mm = ms.captured(1).toLongLong();
        const qint64 ss = ms.captured(2).toLongLong();
        if ((explicitTimer || mm >= 24) && ss <= 59) {
            const qint64 totalSec = mm * 60 + ss;
            if (totalSec > 0 && totalSec <= 24LL * 3600) {
                QString label = text;
                label.remove(ms.capturedStart(), ms.capturedLength());
                label.remove(QRegularExpression(QStringLiteral("(?i)^\\s*for\\b")));
                return ParsedTimer{static_cast<int>(totalSec), label.simplified()};
            }
        }
        return {};
    }

    // 3. Bare-minute input: "15" or "timer 15" / "timer 15 pasta"
    static const QRegularExpression bareRe(QStringLiteral("^(\\d{1,4})(?:\\s+(.*))?$"));
    const auto bare = bareRe.match(text);
    if (bare.hasMatch()) {
        const QString trailing = bare.captured(2).trimmed();
        if (explicitTimer || trailing.isEmpty()) {
            const qint64 mins = bare.captured(1).toLongLong();
            if (mins > 0 && mins <= 24 * 60) {
                QString label = trailing;
                label.remove(QRegularExpression(QStringLiteral("(?i)^\\s*for\\b")));
                return ParsedTimer{static_cast<int>(mins * 60), label.simplified()};
            }
        }
    }

    return {};
}

QString resolveTimeZoneId(const QString &query, QString *labelOut) {
    QString text = query.trimmed();
    if (text.isEmpty())
        return {};
    const auto setLabel = [&](const QString &iana, const QString &preferred) {
        if (!labelOut)
            return;
        if (!preferred.isEmpty()) {
            *labelOut = preferred;
            return;
        }
        const int slash = iana.lastIndexOf(QLatin1Char('/'));
        QString city = slash >= 0 ? iana.mid(slash + 1) : iana;
        city.replace(QLatin1Char('_'), QLatin1Char(' '));
        *labelOut = city;
    };
    const QByteArray rawBytes = text.toUtf8();
    if (QTimeZone::isTimeZoneIdAvailable(rawBytes)) {
        const QString canonical = QString::fromUtf8(QTimeZone(rawBytes).id());
        setLabel(canonical, {});
        return canonical;
    }
    const QString key = text.toLower().simplified();
    static const QHash<QString, QPair<QString, QString>> aliases = {
        {QStringLiteral("utc"), {QStringLiteral("UTC"), QStringLiteral("UTC")}},
        {QStringLiteral("gmt"), {QStringLiteral("Etc/GMT"), QStringLiteral("GMT")}},
        {QStringLiteral("new york"), {QStringLiteral("America/New_York"), QStringLiteral("New York")}},
        {QStringLiteral("nyc"), {QStringLiteral("America/New_York"), QStringLiteral("New York")}},
        {QStringLiteral("est"), {QStringLiteral("America/New_York"), QStringLiteral("New York")}},
        {QStringLiteral("edt"), {QStringLiteral("America/New_York"), QStringLiteral("New York")}},
        {QStringLiteral("boston"), {QStringLiteral("America/New_York"), QStringLiteral("Boston")}},
        {QStringLiteral("miami"), {QStringLiteral("America/New_York"), QStringLiteral("Miami")}},
        {QStringLiteral("chicago"), {QStringLiteral("America/Chicago"), QStringLiteral("Chicago")}},
        {QStringLiteral("cst"), {QStringLiteral("America/Chicago"), QStringLiteral("Chicago")}},
        {QStringLiteral("denver"), {QStringLiteral("America/Denver"), QStringLiteral("Denver")}},
        {QStringLiteral("mst"), {QStringLiteral("America/Denver"), QStringLiteral("Denver")}},
        {QStringLiteral("phoenix"), {QStringLiteral("America/Phoenix"), QStringLiteral("Phoenix")}},
        {QStringLiteral("los angeles"), {QStringLiteral("America/Los_Angeles"), QStringLiteral("Los Angeles")}},
        {QStringLiteral("la"), {QStringLiteral("America/Los_Angeles"), QStringLiteral("Los Angeles")}},
        {QStringLiteral("san francisco"), {QStringLiteral("America/Los_Angeles"), QStringLiteral("San Francisco")}},
        {QStringLiteral("sf"), {QStringLiteral("America/Los_Angeles"), QStringLiteral("San Francisco")}},
        {QStringLiteral("seattle"), {QStringLiteral("America/Los_Angeles"), QStringLiteral("Seattle")}},
        {QStringLiteral("pst"), {QStringLiteral("America/Los_Angeles"), QStringLiteral("Los Angeles")}},
        {QStringLiteral("pdt"), {QStringLiteral("America/Los_Angeles"), QStringLiteral("Los Angeles")}},
        {QStringLiteral("toronto"), {QStringLiteral("America/Toronto"), QStringLiteral("Toronto")}},
        {QStringLiteral("vancouver"), {QStringLiteral("America/Vancouver"), QStringLiteral("Vancouver")}},
        {QStringLiteral("london"), {QStringLiteral("Europe/London"), QStringLiteral("London")}},
        {QStringLiteral("dublin"), {QStringLiteral("Europe/Dublin"), QStringLiteral("Dublin")}},
        {QStringLiteral("lisbon"), {QStringLiteral("Europe/Lisbon"), QStringLiteral("Lisbon")}},
        {QStringLiteral("paris"), {QStringLiteral("Europe/Paris"), QStringLiteral("Paris")}},
        {QStringLiteral("berlin"), {QStringLiteral("Europe/Berlin"), QStringLiteral("Berlin")}},
        {QStringLiteral("copenhagen"), {QStringLiteral("Europe/Copenhagen"), QStringLiteral("Copenhagen")}},
        {QStringLiteral("amsterdam"), {QStringLiteral("Europe/Amsterdam"), QStringLiteral("Amsterdam")}},
        {QStringLiteral("stockholm"), {QStringLiteral("Europe/Stockholm"), QStringLiteral("Stockholm")}},
        {QStringLiteral("oslo"), {QStringLiteral("Europe/Oslo"), QStringLiteral("Oslo")}},
        {QStringLiteral("zurich"), {QStringLiteral("Europe/Zurich"), QStringLiteral("Zurich")}},
        {QStringLiteral("madrid"), {QStringLiteral("Europe/Madrid"), QStringLiteral("Madrid")}},
        {QStringLiteral("rome"), {QStringLiteral("Europe/Rome"), QStringLiteral("Rome")}},
        {QStringLiteral("cet"), {QStringLiteral("Europe/Berlin"), QStringLiteral("CET")}},
        {QStringLiteral("dubai"), {QStringLiteral("Asia/Dubai"), QStringLiteral("Dubai")}},
        {QStringLiteral("mumbai"), {QStringLiteral("Asia/Kolkata"), QStringLiteral("Mumbai")}},
        {QStringLiteral("delhi"), {QStringLiteral("Asia/Kolkata"), QStringLiteral("Delhi")}},
        {QStringLiteral("kolkata"), {QStringLiteral("Asia/Kolkata"), QStringLiteral("Kolkata")}},
        {QStringLiteral("bangkok"), {QStringLiteral("Asia/Bangkok"), QStringLiteral("Bangkok")}},
        {QStringLiteral("singapore"), {QStringLiteral("Asia/Singapore"), QStringLiteral("Singapore")}},
        {QStringLiteral("hong kong"), {QStringLiteral("Asia/Hong_Kong"), QStringLiteral("Hong Kong")}},
        {QStringLiteral("shanghai"), {QStringLiteral("Asia/Shanghai"), QStringLiteral("Shanghai")}},
        {QStringLiteral("beijing"), {QStringLiteral("Asia/Shanghai"), QStringLiteral("Beijing")}},
        {QStringLiteral("taipei"), {QStringLiteral("Asia/Taipei"), QStringLiteral("Taipei")}},
        {QStringLiteral("seoul"), {QStringLiteral("Asia/Seoul"), QStringLiteral("Seoul")}},
        {QStringLiteral("tokyo"), {QStringLiteral("Asia/Tokyo"), QStringLiteral("Tokyo")}},
        {QStringLiteral("sydney"), {QStringLiteral("Australia/Sydney"), QStringLiteral("Sydney")}},
        {QStringLiteral("melbourne"), {QStringLiteral("Australia/Melbourne"), QStringLiteral("Melbourne")}},
        {QStringLiteral("auckland"), {QStringLiteral("Pacific/Auckland"), QStringLiteral("Auckland")}},
        {QStringLiteral("honolulu"), {QStringLiteral("Pacific/Honolulu"), QStringLiteral("Honolulu")}},
        {QStringLiteral("sao paulo"), {QStringLiteral("America/Sao_Paulo"), QStringLiteral("São Paulo")}},
        {QStringLiteral("mexico city"), {QStringLiteral("America/Mexico_City"), QStringLiteral("Mexico City")}}};
    const auto aliased = aliases.constFind(key);
    if (aliased != aliases.constEnd() && QTimeZone::isTimeZoneIdAvailable(aliased->first.toUtf8())) {
        setLabel(aliased->first, aliased->second);
        return aliased->first;
    }
    const QString underscored = key;
    for (const QByteArray &idBytes : QTimeZone::availableTimeZoneIds()) {
        const QString id = QString::fromUtf8(idBytes);
        if (id.compare(text, Qt::CaseInsensitive) == 0) {
            setLabel(id, {});
            return id;
        }
        const int slash = id.lastIndexOf(QLatin1Char('/'));
        if (slash >= 0) {
            QString city = id.mid(slash + 1).toLower();
            city.replace(QLatin1Char('_'), QLatin1Char(' '));
            if (city == underscored) {
                setLabel(id, {});
                return id;
            }
        }
    }
    return {};
}

QJsonObject addZone(QJsonObject doc, const QString &zoneId, const QString &label, qint64 now) {
    if (zoneId.isEmpty())
        return doc;
    const QString cleanLabel = label.trimmed().isEmpty() ? zoneId : label.trimmed();
    QJsonArray list = doc.value(QStringLiteral("zones")).toArray();
    for (int i = 0; i < list.size(); ++i) {
        auto existing = list.at(i).toObject();
        if (existing.value(QStringLiteral("zoneId")).toString().compare(zoneId, Qt::CaseInsensitive) == 0) {
            existing.insert(QStringLiteral("label"), cleanLabel);
            existing.insert(QStringLiteral("updatedAt"), double(now));
            list[i] = existing;
            doc.insert(QStringLiteral("zones"), list);
            return touchExported(doc, now);
        }
    }
    QJsonObject row;
    row.insert(QStringLiteral("id"), newId(now));
    row.insert(QStringLiteral("label"), cleanLabel);
    row.insert(QStringLiteral("zoneId"), zoneId);
    row.insert(QStringLiteral("createdAt"), double(now));
    row.insert(QStringLiteral("updatedAt"), double(now));
    list.append(row);
    doc.insert(QStringLiteral("zones"), list);
    return touchExported(doc, now);
}

QJsonObject deleteZone(QJsonObject doc, const QString &id, qint64 now) {
    if (id.isEmpty())
        return doc;
    QJsonArray list;
    for (const auto &value : doc.value(QStringLiteral("zones")).toArray()) {
        if (itemId(value.toObject()) != id)
            list.append(value);
    }
    auto deleted = doc.value(QStringLiteral("deletedZoneIds")).toArray();
    bool seen = false;
    for (const auto &value : deleted) {
        if (value.toString() == id)
            seen = true;
    }
    if (!seen)
        deleted.append(id);
    doc.insert(QStringLiteral("zones"), list);
    doc.insert(QStringLiteral("deletedZoneIds"), deleted);
    return touchExported(doc, now);
}

QString formatAlarmTime(int hour, int minute) {
    return QStringLiteral("%1:%2").arg(hour, 2, 10, QLatin1Char('0')).arg(minute, 2, 10, QLatin1Char('0'));
}

QString formatAlarmDays(const QVector<int> &days) {
    QVector<int> wanted;
    for (int day : days)
        if (day >= 1 && day <= 7)
            wanted.append(day);
    std::sort(wanted.begin(), wanted.end());
    wanted.erase(std::unique(wanted.begin(), wanted.end()), wanted.end());
    if (wanted.isEmpty())
        return {};
    if (wanted.size() == 7)
        return QCoreApplication::translate("Backend", "daily");
    if (wanted == QVector<int>({1, 2, 3, 4, 5}))
        return QCoreApplication::translate("Backend", "weekdays");
    if (wanted == QVector<int>({6, 7}))
        return QCoreApplication::translate("Backend", "weekends");
    const QLocale locale;
    QStringList parts;
    for (int day : wanted)
        parts.append(locale.dayName(day, QLocale::ShortFormat));
    return parts.join(' ');
}

QJsonObject addAlarms(QJsonObject doc, const QVector<ParsedAlarm> &alarms, qint64 now) {
    auto list = doc.value(QStringLiteral("alarms")).toArray();
    auto deleted = doc.value(QStringLiteral("deletedAlarmIds")).toArray();
    for (int index = 0; index < alarms.size(); ++index) {
        const auto &alarm = alarms.at(index);
        const QString id = newId(now + index);
        QJsonObject row;
        row.insert(QStringLiteral("id"), id);
        row.insert(QStringLiteral("hour"), alarm.hour);
        row.insert(QStringLiteral("minute"), alarm.minute);
        row.insert(QStringLiteral("enabled"), true);
        row.insert(QStringLiteral("label"), alarm.label);
        row.insert(QStringLiteral("days"), dayArray(alarm.days));
        row.insert(QStringLiteral("snoozeUntil"), QJsonValue(QJsonValue::Null));
        row.insert(QStringLiteral("lastFiredAt"), QJsonValue(QJsonValue::Null));
        row.insert(QStringLiteral("updatedAt"), double(now));
        list.append(row);
    }
    doc.insert(QStringLiteral("alarms"), list);
    doc.insert(QStringLiteral("deletedAlarmIds"), deleted);
    return touchExported(doc, now);
}

QJsonObject mapAlarm(QJsonObject doc, const QString &id, const std::function<QJsonObject(QJsonObject)> &edit, qint64 now) {
    QJsonArray list;
    for (const auto &value : doc.value(QStringLiteral("alarms")).toArray()) {
        auto alarm = value.toObject();
        if (itemId(alarm) == id)
            alarm = edit(alarm);
        list.append(alarm);
    }
    doc.insert(QStringLiteral("alarms"), list);
    return touchExported(doc, now);
}

QJsonObject toggleAlarm(QJsonObject doc, const QString &id, qint64 now) {
    return mapAlarm(
        doc, id,
        [now](QJsonObject alarm) {
            const bool enabled = alarm.value(QStringLiteral("enabled")).isBool() ? alarm.value(QStringLiteral("enabled")).toBool() : true;
            alarm.insert(QStringLiteral("enabled"), !enabled);
            alarm.insert(QStringLiteral("updatedAt"), double(now));
            if (enabled)
                alarm.insert(QStringLiteral("snoozeUntil"), QJsonValue(QJsonValue::Null));
            return alarm;
        },
        now);
}

QJsonObject deleteAlarm(QJsonObject doc, const QString &id, qint64 now) {
    QJsonArray list;
    for (const auto &value : doc.value(QStringLiteral("alarms")).toArray())
        if (itemId(value.toObject()) != id)
            list.append(value);
    auto deleted = doc.value(QStringLiteral("deletedAlarmIds")).toArray();
    deleted.append(id);
    doc.insert(QStringLiteral("alarms"), list);
    doc.insert(QStringLiteral("deletedAlarmIds"), deleted);
    return touchExported(doc, now);
}

QJsonObject snoozeAlarm(QJsonObject doc, const QString &id, qint64 now) {
    return mapAlarm(
        doc, id,
        [now](QJsonObject alarm) {
            alarm.insert(QStringLiteral("enabled"), true);
            alarm.insert(QStringLiteral("snoozeUntil"), double(now + 8 * 60 * 1000));
            alarm.insert(QStringLiteral("updatedAt"), double(now));
            return alarm;
        },
        now);
}

QJsonObject acknowledgeAlarm(QJsonObject doc, const QString &id, qint64 now) {
    return mapAlarm(
        doc, id,
        [now](QJsonObject alarm) {
            const double last = docNum(alarm, "lastFiredAt");
            alarm.insert(QStringLiteral("snoozeUntil"), QJsonValue(QJsonValue::Null));
            alarm.insert(QStringLiteral("lastFiredAt"), double(std::max(last, double(now))));
            return alarm;
        },
        now);
}

QJsonObject stampAlarmFired(QJsonObject doc, const QString &id, qint64 now) {
    return mapAlarm(
        doc, id,
        [now](QJsonObject alarm) {
            alarm.insert(QStringLiteral("snoozeUntil"), QJsonValue(QJsonValue::Null));
            alarm.insert(QStringLiteral("lastFiredAt"), double(now));
            return alarm;
        },
        now);
}

qint64 nextTrigger(int hour, int minute, qint64 now, const QVector<int> &days) {
    const QDateTime local = QDateTime::fromMSecsSinceEpoch(now);
    QDateTime candidate = atTime(local, hour, minute);
    if (!candidate.isValid() || candidate <= local)
        candidate = candidate.addDays(1);
    if (days.isEmpty())
        return candidate.toMSecsSinceEpoch();
    for (int hop = 0; hop < 8; ++hop) {
        if (days.contains(isoDay(candidate)) && candidate > local)
            return candidate.toMSecsSinceEpoch();
        candidate = candidate.addDays(1);
    }
    return candidate.toMSecsSinceEpoch();
}

qint64 previousTrigger(int hour, int minute, qint64 now, const QVector<int> &days) {
    const QDateTime local = QDateTime::fromMSecsSinceEpoch(now);
    QDateTime candidate = atTime(local, hour, minute);
    if (!candidate.isValid() || candidate > local)
        candidate = candidate.addDays(-1);
    if (days.isEmpty())
        return candidate.toMSecsSinceEpoch();
    for (int hop = 0; hop < 8; ++hop) {
        if (days.contains(isoDay(candidate)) && candidate <= local)
            return candidate.toMSecsSinceEpoch();
        candidate = candidate.addDays(-1);
    }
    return candidate.toMSecsSinceEpoch();
}

bool alarmDue(const QJsonObject &alarm, qint64 now) {
    const auto enabled = alarm.value(QStringLiteral("enabled"));
    if (enabled.isBool() && !enabled.toBool())
        return false;
    const double snooze = docNum(alarm, "snoozeUntil");
    if (snooze > now)
        return false;
    if (snooze > 0 && snooze <= now && alarm.value(QStringLiteral("snoozeUntil")).isDouble())
        return docNum(alarm, "lastFiredAt") < snooze;
    const auto days = daySet(alarm.value(QStringLiteral("days")));
    const qint64 prev = previousTrigger(alarm.value(QStringLiteral("hour")).toInt(), alarm.value(QStringLiteral("minute")).toInt(), now, days);
    const qint64 age = now - prev;
    if (age < 1 || age >= 2LL * 60 * 60 * 1000)
        return false;
    return docNum(alarm, "lastFiredAt") < prev;
}

namespace {

struct Parser {
    QString text;
    int index = 0;
    bool ok = true;
    QChar peek() const { return index < text.size() ? text.at(index) : QChar(); }
    void skip() {
        while (peek().isSpace())
            ++index;
    }
    double parseExpr();
    double parseTerm();
    double parseFactor();
};

double Parser::parseExpr() {
    double value = parseTerm();
    while (ok) {
        skip();
        if (peek() == '+') {
            ++index;
            value += parseTerm();
        } else if (peek() == '-') {
            ++index;
            value -= parseTerm();
        } else {
            break;
        }
    }
    return value;
}

double Parser::parseTerm() {
    double value = parseFactor();
    while (ok) {
        skip();
        if (peek() == '*') {
            ++index;
            value *= parseFactor();
        } else if (peek() == '/') {
            ++index;
            const double right = parseFactor();
            if (right == 0) {
                ok = false;
                return 0;
            }
            value /= right;
        } else {
            break;
        }
    }
    return value;
}

double Parser::parseFactor() {
    skip();
    if (peek() == '(') {
        ++index;
        const double value = parseExpr();
        skip();
        if (peek() != ')')
            ok = false;
        else
            ++index;
        return value;
    }
    if (peek() == '-') {
        ++index;
        return -parseFactor();
    }
    const int start = index;
    while (peek().isDigit() || peek() == '.')
        ++index;
    if (start == index) {
        ok = false;
        return 0;
    }
    bool converted = false;
    const double value = text.mid(start, index - start).toDouble(&converted);
    ok = ok && converted;
    return value;
}

} // namespace

bool looksLikeMath(const QString &text) {
    const QString compact = text.simplified();
    if (compact.size() < 3)
        return false;
    static const QRegularExpression expression(QStringLiteral("^[0-9.\\s+\\-*/()]+$"));
    if (!expression.match(compact).hasMatch())
        return false;
    return compact.contains(QRegularExpression(QStringLiteral("[+\\-*/]")));
}

QString evaluateMath(const QString &text) {
    if (!looksLikeMath(text))
        return {};
    Parser parser;
    parser.text = text.simplified();
    const double value = parser.parseExpr();
    parser.skip();
    if (!parser.ok || parser.index != parser.text.size() || !std::isfinite(value))
        return {};
    if (qAbs(value) < 1e15) {
        const qint64 rounded = qRound64(value);
        if (qFuzzyCompare(value, double(rounded)))
            return QString::number(rounded);
    }
    return QString::number(value, 'g', 12);
}

QString weatherCode(int code) {
    if (code == 0)
        return QCoreApplication::translate("Backend", "clear");
    if (code <= 3)
        return QCoreApplication::translate("Backend", "cloud");
    if (code <= 48)
        return QCoreApplication::translate("Backend", "fog");
    if (code <= 67)
        return QCoreApplication::translate("Backend", "rain");
    if (code <= 77)
        return QCoreApplication::translate("Backend", "snow");
    if (code <= 82)
        return QCoreApplication::translate("Backend", "showers");
    return QCoreApplication::translate("Backend", "storm");
}

QString articleIdForUrl(const QString &raw) {
    QString text = raw.trimmed();
    if (text.isEmpty() || text.contains(' '))
        return {};
    if (!text.contains(QLatin1String("://"))) {
        if (!text.contains('.') || text.startsWith('/') || text.startsWith('.'))
            return {};
        text.prepend(QStringLiteral("https://"));
    }
    QUrl url(text);
    if (!url.isValid() || (url.scheme() != QLatin1String("http") && url.scheme() != QLatin1String("https")))
        return {};
    if (!url.userName().isEmpty() || !url.password().isEmpty())
        return {};
    url.setHost(url.host().toLower());
    url.setFragment({});
    if ((url.scheme() == QLatin1String("https") && url.port() == 443) ||
        (url.scheme() == QLatin1String("http") && url.port() == 80))
        url.setPort(-1);
    if (url.path().size() > 1 && url.path().endsWith('/'))
        url.setPath(url.path().chopped(1));
    const QByteArray key = url.toString(QUrl::FullyEncoded).toUtf8();
    quint64 hash = 0xcbf29ce484222325ULL;
    for (unsigned char byte : key) {
        hash ^= byte;
        hash *= 0x100000001b3ULL;
    }
    return QStringLiteral("r") + QString::number(hash, 16).rightJustified(16, QLatin1Char('0'));
}

namespace {

bool isPublicArticleLink(const QString &raw, QString *cleanedOut = nullptr) {
    const QString trimmed = raw.trimmed();
    if (trimmed.isEmpty() || trimmed.contains(QLatin1Char(' ')))
        return false;
    QUrl url(trimmed);
    if (!url.isValid() || (url.scheme() != QLatin1String("http") && url.scheme() != QLatin1String("https")))
        return false;
    if (!url.userName().isEmpty() || !url.password().isEmpty())
        return false;
    QString host = url.host().toLower();
    while (host.endsWith(QLatin1Char('.')))
        host.chop(1);
    if (host.isEmpty() || !host.contains(QLatin1Char('.')) || host.contains(QLatin1Char(':')) ||
        host.startsWith(QLatin1Char('[')) || host.endsWith(QLatin1Char(']')) ||
        host == QLatin1String("localhost") || host.endsWith(QLatin1String(".localhost")) ||
        host.endsWith(QLatin1String(".local")) || host.endsWith(QLatin1String(".localdomain")) ||
        host.endsWith(QLatin1String(".lan")) || host.endsWith(QLatin1String(".home.arpa")) ||
        host.endsWith(QLatin1String(".internal"))) {
        return false;
    }
    QHostAddress addr;
    if (addr.setAddress(host)) {
        if (addr.protocol() != QAbstractSocket::IPv4Protocol)
            return false;
        const quint32 ip = addr.toIPv4Address();
        const int a = (ip >> 24) & 0xff;
        const int b = (ip >> 16) & 0xff;
        const int c = (ip >> 8) & 0xff;
        if (a == 0 || a == 10 || (a == 100 && b >= 64 && b <= 127) || a == 127 ||
            (a == 169 && b == 254) || (a == 172 && b >= 16 && b <= 31) ||
            (a == 192 && b == 0 && c == 0) || (a == 192 && b == 168) ||
            (a == 198 && (b == 18 || b == 19)) || a >= 224) {
            return false;
        }
    }
    if (cleanedOut)
        *cleanedOut = url.toString(QUrl::FullyEncoded);
    return true;
}

} // namespace

bool isPublicArticleUrl(const QString &raw) {
    return isPublicArticleLink(raw);
}

QString plainArticleText(const QString &raw) {
    if (!raw.contains(QLatin1String("](")))
        return raw;
    QString out;
    out.reserve(raw.size());
    qsizetype i = 0;
    const qsizetype len = raw.size();
    while (i < len) {
        if (raw.at(i) == QLatin1Char('!') && i + 1 < len && raw.at(i + 1) == QLatin1Char('[')) {
            const qsizetype closeBracket = raw.indexOf(QLatin1String("]("), i + 2);
            if (closeBracket >= i + 2) {
                const qsizetype closeParen = raw.indexOf(QLatin1Char(')'), closeBracket + 2);
                if (closeParen > closeBracket + 2) {
                    const QString alt = raw.mid(i + 2, closeBracket - i - 2);
                    if (!alt.contains(QLatin1Char('\n')) && !alt.contains(QLatin1Char('['))) {
                        const QString rawUrl = raw.mid(closeBracket + 2, closeParen - closeBracket - 2).trimmed();
                        if (isPublicArticleLink(rawUrl)) {
                            i = closeParen + 1;
                            if (i < len && raw.at(i) == QLatin1Char('\n') && (out.isEmpty() || out.endsWith(QLatin1Char('\n'))))
                                ++i;
                            continue;
                        }
                    }
                }
            }
        }
        if (raw.at(i) == QLatin1Char('[')) {
            const qsizetype closeBracket = raw.indexOf(QLatin1String("]("), i + 1);
            if (closeBracket > i + 1) {
                const qsizetype closeParen = raw.indexOf(QLatin1Char(')'), closeBracket + 2);
                if (closeParen > closeBracket + 2) {
                    const QString label = raw.mid(i + 1, closeBracket - i - 1);
                    if (!label.contains(QLatin1Char('\n')) && !label.contains(QLatin1Char('[')) && !label.trimmed().isEmpty()) {
                        const QString rawUrl = raw.mid(closeBracket + 2, closeParen - closeBracket - 2).trimmed();
                        if (isPublicArticleLink(rawUrl)) {
                            out.append(label);
                            i = closeParen + 1;
                            continue;
                        }
                    }
                }
            }
        }
        out.append(raw.at(i));
        ++i;
    }
    return out;
}

QString articleTextToHtml(const QString &raw, const QString &accentColor) {
    const QString color = accentColor.trimmed().isEmpty() ? QStringLiteral("#4ade80") : accentColor.trimmed().toHtmlEscaped();
    QString out;
    out.reserve(raw.size() + 256);
    out.append(QStringLiteral("<div>"));
    const QStringList lines = raw.split(QLatin1Char('\n'));
    for (const QString &line : lines) {
        const QString trimmed = line.trimmed();
        if (trimmed.isEmpty())
            continue;
        if (trimmed.startsWith(QLatin1String("![")) && trimmed.endsWith(QLatin1Char(')'))) {
            const qsizetype closeBracket = trimmed.indexOf(QLatin1String("]("), 2);
            if (closeBracket >= 2) {
                const QString alt = trimmed.mid(2, closeBracket - 2).trimmed();
                const QString rawUrl = trimmed.mid(closeBracket + 2, trimmed.size() - closeBracket - 3).trimmed();
                QString safeUrl;
                if (!alt.contains(QLatin1Char('[')) && isPublicArticleLink(rawUrl, &safeUrl)) {
                    out.append(QStringLiteral("<p style=\"margin:12px 0;\"><img src=\""));
                    out.append(safeUrl.toHtmlEscaped());
                    out.append(QStringLiteral("\" width=\"520\"/>"));
                    if (!alt.isEmpty()) {
                        out.append(QStringLiteral("<br/><span style=\"font-size:small;opacity:0.75;\">"));
                        out.append(alt.toHtmlEscaped());
                        out.append(QStringLiteral("</span>"));
                    }
                    out.append(QStringLiteral("</p>"));
                    continue;
                }
            }
        }
        out.append(QStringLiteral("<p style=\"margin:0 0 12px 0;\">"));
        qsizetype i = 0;
        const qsizetype len = line.size();
        while (i < len) {
            if (line.at(i) == QLatin1Char('[')) {
                const qsizetype closeBracket = line.indexOf(QLatin1String("]("), i + 1);
                if (closeBracket > i + 1) {
                    const qsizetype closeParen = line.indexOf(QLatin1Char(')'), closeBracket + 2);
                    if (closeParen > closeBracket + 2) {
                        const QString label = line.mid(i + 1, closeBracket - i - 1);
                        if (!label.contains(QLatin1Char('[')) && !label.trimmed().isEmpty()) {
                            const QString rawUrl = line.mid(closeBracket + 2, closeParen - closeBracket - 2).trimmed();
                            QString safeUrl;
                            if (isPublicArticleLink(rawUrl, &safeUrl)) {
                                out.append(QStringLiteral("<a href=\""));
                                out.append(safeUrl.toHtmlEscaped());
                                out.append(QStringLiteral("\" style=\"color:"));
                                out.append(color);
                                out.append(QStringLiteral(";text-decoration:underline;\">"));
                                out.append(label.toHtmlEscaped());
                                out.append(QStringLiteral("</a>"));
                                i = closeParen + 1;
                                continue;
                            }
                        }
                    }
                }
            }
            const QChar ch = line.at(i);
            if (ch == QLatin1Char('&'))
                out.append(QStringLiteral("&amp;"));
            else if (ch == QLatin1Char('<'))
                out.append(QStringLiteral("&lt;"));
            else if (ch == QLatin1Char('>'))
                out.append(QStringLiteral("&gt;"));
            else if (ch == QLatin1Char('"'))
                out.append(QStringLiteral("&quot;"));
            else
                out.append(ch);
            ++i;
        }
        out.append(QStringLiteral("</p>"));
    }
    out.append(QStringLiteral("</div>"));
    return out;
}

QString articleAppUserAgent() {
    return QStringLiteral("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 BuilderLauncher");
}
QString articleGooglebotUserAgent() {
    return QStringLiteral("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)");
}
QString articleBingbotUserAgent() {
    return QStringLiteral("Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)");
}
QString articleSocialCrawlerUserAgent() {
    return QStringLiteral("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)");
}

namespace {
struct ArticleRuleGroup {
    QString ua;
    QString referer;
    QStringList hosts;
};
const QList<ArticleRuleGroup> &articleRuleGroups() {
    static const QList<ArticleRuleGroup> groups = {
        {QString(), QStringLiteral("https://www.facebook.com/"),
         {QStringLiteral("fd.nl"), QStringLiteral("intrafish.com"), QStringLiteral("law.com"),
          QStringLiteral("rechargenews.com"), QStringLiteral("sloanreview.mit.edu"),
          QStringLiteral("tradewindsnews.com"), QStringLiteral("upstreamonline.com")}},
        {QString(), QStringLiteral("https://www.google.com/"),
         {QStringLiteral("investorschronicle.co.uk"), QStringLiteral("lecho.be"), QStringLiteral("statista.com"),
          QStringLiteral("the-tls.co.uk"), QStringLiteral("tijd.be")}},
        {QString(), QStringLiteral("https://t.co/"), {QStringLiteral("law360.com")}},
        {articleBingbotUserAgent(), QString(),
         {QStringLiteral("haaretz.co.il"), QStringLiteral("haaretz.com"), QStringLiteral("nzherald.co.nz"),
          QStringLiteral("stratfor.com"), QStringLiteral("themarker.com")}},
        {articleGooglebotUserAgent(), QString(),
         {QStringLiteral("aamulehti.fi"), QStringLiteral("abc.es"), QStringLiteral("abendblatt.de"),
          QStringLiteral("adelaidenow.com.au"), QStringLiteral("aftonbladet.se"), QStringLiteral("aisnenouvelle.fr"),
          QStringLiteral("ara.cat"), QStringLiteral("arabalears.cat"), QStringLiteral("arvopaperi.fi"),
          QStringLiteral("azcentral.com"), QStringLiteral("barrons.com"), QStringLiteral("berlingske.dk"),
          QStringLiteral("blogfolha.uol.com.br"), QStringLiteral("bnn.de"), QStringLiteral("bonappetit.com"),
          QStringLiteral("braunschweiger-zeitung.de"), QStringLiteral("cairnspost.com.au"), QStringLiteral("cincinnati.com"),
          QStringLiteral("codesports.com.au"), QStringLiteral("courier-journal.com"), QStringLiteral("couriermail.com.au"),
          QStringLiteral("courrier-picard.fr"), QStringLiteral("dailytelegraph.com.au"), QStringLiteral("dallasnews.com"),
          QStringLiteral("detroitnews.com"), QStringLiteral("deutsche-wirtschafts-nachrichten.de"), QStringLiteral("df.cl"),
          QStringLiteral("di.se"), QStringLiteral("dn.se"), QStringLiteral("economictimes.com"),
          QStringLiteral("economictimes.indiatimes.com"), QStringLiteral("editorialedomani.it"), QStringLiteral("elmercurio.com"),
          QStringLiteral("euobserver.com"), QStringLiteral("eurekareport.com.au"), QStringLiteral("fnlondon.com"),
          QStringLiteral("folha.uol.com.br"), QStringLiteral("freep.com"), QStringLiteral("ft.com"),
          QStringLiteral("geelongadvertiser.com.au"), QStringLiteral("goldcoastbulletin.com.au"), QStringLiteral("gq.com"),
          QStringLiteral("handelsblatt.com"), QStringLiteral("heraldsun.com.au"), QStringLiteral("hilltimes.com"),
          QStringLiteral("hs.fi"), QStringLiteral("iltalehti.fi"), QStringLiteral("indystar.com"),
          QStringLiteral("intelligentinvestor.com.au"), QStringLiteral("jsonline.com"), QStringLiteral("kauppalehti.fi"),
          QStringLiteral("lalibre.be"), QStringLiteral("lardennais.fr"), QStringLiteral("lavoixdunord.fr"),
          QStringLiteral("lenouveleconomiste.fr"), QStringLiteral("leparisien.fr"), QStringLiteral("lesoir.be"),
          QStringLiteral("lest-eclair.fr"), QStringLiteral("liberation-champagne.fr"), QStringLiteral("lunion.fr"),
          QStringLiteral("mainichi.jp"), QStringLiteral("marmai.fi"), QStringLiteral("mediuutiset.fi"),
          QStringLiteral("mikrobitti.fi"), QStringLiteral("morgenpost.de"), QStringLiteral("nationalreview.com"),
          QStringLiteral("newleftreview.org"), QStringLiteral("newyorker.com"), QStringLiteral("nordeclair.fr"),
          QStringLiteral("nordlittoral.fr"), QStringLiteral("northjersey.com"), QStringLiteral("nouvelobs.com"),
          QStringLiteral("nrz.de"), QStringLiteral("ntnews.com.au"), QStringLiteral("nzz.ch"), QStringLiteral("otz.de"),
          QStringLiteral("paris-normandie.fr"), QStringLiteral("piqd.de"), QStringLiteral("quora.com"),
          QStringLiteral("rhein-zeitung.de"), QStringLiteral("rheinpfalz.de"), QStringLiteral("statesman.com"),
          QStringLiteral("sudinfo.be"), QStringLiteral("talouselama.fi"), QStringLiteral("tekniikkatalous.fi"),
          QStringLiteral("telerama.fr"), QStringLiteral("tennessean.com"), QStringLiteral("theaustralian.com.au"),
          QStringLiteral("thechronicle.com.au"), QStringLiteral("thelawyersdaily.ca"), QStringLiteral("themarket.ch"),
          QStringLiteral("themercury.com.au"), QStringLiteral("thetimes.co.uk"), QStringLiteral("thueringer-allgemeine.de"),
          QStringLiteral("timesofindia.com"), QStringLiteral("timesofindia.indiatimes.com"), QStringLiteral("tivi.fi"),
          QStringLiteral("tlz.de"), QStringLiteral("townsvillebulletin.com.au"), QStringLiteral("usatoday.com"),
          QStringLiteral("usinenouvelle.com"), QStringLiteral("uusisuomi.fi"), QStringLiteral("vanityfair.com"),
          QStringLiteral("vogue.com"), QStringLiteral("voguebusiness.com"), QStringLiteral("waz.de"),
          QStringLiteral("weeklytimesnow.com.au"), QStringLiteral("westfalen-blatt.de"), QStringLiteral("wired.com"),
          QStringLiteral("wn.de"), QStringLiteral("worldpoliticsreview.com"), QStringLiteral("wp.de"),
          QStringLiteral("wr.de"), QStringLiteral("wsj.com"), QStringLiteral("wz.de"), QStringLiteral("zeit.de")}},
    };
    return groups;
}
} // namespace

QList<ArticleSiteStrategy> articleSiteStrategies(const QString &pageUrl) {
    const QString host = QUrl(pageUrl).host().toLower();
    QList<ArticleSiteStrategy> out;
    if (host.isEmpty())
        return out;
    for (const auto &group : articleRuleGroups()) {
        for (const auto &h : group.hosts) {
            if (host == h || host.endsWith(QStringLiteral(".") + h)) {
                out.append({group.ua, group.referer});
                break;
            }
        }
    }
    return out;
}

QList<ArticleFetchAttempt> articleFetchAttemptQueue(const QString &pageUrl) {
    QList<ArticleFetchAttempt> queue;
    queue.append({pageUrl, articleAppUserAgent(), QString()});
    for (const auto &strategy : articleSiteStrategies(pageUrl))
        queue.append({pageUrl, strategy.ua.isEmpty() ? articleAppUserAgent() : strategy.ua, strategy.referer});
    queue.append({pageUrl, articleSocialCrawlerUserAgent(), QString()});
    QSet<QString> seen;
    QList<ArticleFetchAttempt> deduped;
    for (const auto &attempt : queue) {
        const QString key = attempt.url + QLatin1Char('|') + attempt.userAgent + QLatin1Char('|') + attempt.referer;
        if (seen.contains(key))
            continue;
        seen.insert(key);
        deduped.append(attempt);
    }
    return deduped;
}

QString savedVideoId(const QString &raw) {
    const QString id = youtubeIdOf(raw);
    return id.isEmpty() ? QString() : QStringLiteral("v") + id;
}

QStringList slashNames() {
    return {QStringLiteral("articles"), QStringLiteral("clock"),    QStringLiteral("habits"),   QStringLiteral("help"),
            QStringLiteral("home"),     QStringLiteral("keybindings"), QStringLiteral("notes"), QStringLiteral("podcasts"),
            QStringLiteral("pull"),     QStringLiteral("push"),     QStringLiteral("settings"), QStringLiteral("stocks"),
            QStringLiteral("tasks"),    QStringLiteral("update"),   QStringLiteral("videos"),   QStringLiteral("weather")};
}

QString slashCommand(const QString &query) {
    const QString q = query.trimmed().toLower();
    if (q.isEmpty())
        return {};
    const QHash<QString, QString> alias = {
        {QStringLiteral("habit"), QStringLiteral("habits")},
        {QStringLiteral("note"), QStringLiteral("notes")},       {QStringLiteral("stock"), QStringLiteral("stocks")},
        {QStringLiteral("podcast"), QStringLiteral("podcasts")}, {QStringLiteral("pods"), QStringLiteral("podcasts")},
        {QStringLiteral("article"), QStringLiteral("articles")}, {QStringLiteral("video"), QStringLiteral("videos")},
        {QStringLiteral("setting"), QStringLiteral("settings")}, {QStringLiteral("backup"), QStringLiteral("settings")},
        {QStringLiteral("todo"), QStringLiteral("tasks")},       {QStringLiteral("todos"), QStringLiteral("tasks")},
        {QStringLiteral("ai"), QStringLiteral("chat")},          {QStringLiteral("ask"), QStringLiteral("chat")},
        {QStringLiteral("chat"), QStringLiteral("chat")},
        {QStringLiteral("keys"), QStringLiteral("keybindings")},
        {QStringLiteral("shortcuts"), QStringLiteral("keybindings")},
        {QStringLiteral("keybinding"), QStringLiteral("keybindings")},
        {QStringLiteral("bindings"), QStringLiteral("keybindings")},
        {QStringLiteral("upgrade"), QStringLiteral("update")}};
    if (alias.contains(q))
        return alias.value(q);
    const QStringList names = slashNames();
    if (names.contains(q))
        return q;
    QStringList hits;
    for (const auto &name : names)
        if (name.startsWith(q))
            hits.append(name);
    return hits.size() == 1 ? hits.first() : QString();
}

qint64 feedDurationMs(const QString &raw) {
    const QString text = raw.trimmed();
    if (text.isEmpty())
        return 0;
    const auto parts = text.split(QLatin1Char(':'));
    if (parts.size() == 1) {
        bool ok = false;
        const double seconds = text.toDouble(&ok);
        return ok ? qint64(seconds * 1000.0) : 0;
    }
    qint64 total = 0;
    for (const auto &part : parts) {
        bool ok = false;
        total = total * 60 + part.toInt(&ok);
        if (!ok)
            return 0;
    }
    return total * 1000;
}

QJsonArray parseFeedEpisodes(const QByteArray &xml, const QString &feedUrl) {
    QXmlStreamReader reader(xml);
    QString itemTitle;
    QString enclosure;
    QString guid;
    QString pubDate;
    QString updatedDate;
    QString duration;
    QString description;
    bool inItem = false;
    QJsonArray episodes;
    static const QRegularExpression htmlTags(QStringLiteral("<[^>]+>"));
    while (!reader.atEnd()) {
        reader.readNext();
        if (reader.isStartElement()) {
            const auto name = reader.name();
            if (name == QLatin1String("item") || name == QLatin1String("entry")) {
                inItem = true;
                itemTitle.clear();
                enclosure.clear();
                guid.clear();
                pubDate.clear();
                updatedDate.clear();
                duration.clear();
                description.clear();
            } else if (inItem && name == QLatin1String("title")) {
                itemTitle = reader.readElementText(QXmlStreamReader::IncludeChildElements).trimmed();
            } else if (inItem && (name == QLatin1String("guid") || name == QLatin1String("id"))) {
                guid = reader.readElementText().trimmed();
            } else if (inItem && (name == QLatin1String("pubDate") || name == QLatin1String("published"))) {
                pubDate = reader.readElementText().trimmed();
            } else if (inItem && name == QLatin1String("updated")) {
                updatedDate = reader.readElementText().trimmed();
            } else if (inItem && name == QLatin1String("duration")) {
                duration = reader.readElementText().trimmed();
            } else if (inItem && (name == QLatin1String("description") || name == QLatin1String("summary") ||
                                  name == QLatin1String("content"))) {
                const QString rawDesc = reader.readElementText(QXmlStreamReader::IncludeChildElements);
                if (description.isEmpty() || name == QLatin1String("summary") || name == QLatin1String("description")) {
                    QString plain = rawDesc;
                    plain.remove(htmlTags);
                    plain = plain.simplified();
                    if (!plain.isEmpty())
                        description = plain.left(320);
                }
            } else if (inItem && name == QLatin1String("enclosure")) {
                const QString url = reader.attributes().value(QStringLiteral("url")).toString().trimmed();
                if (!url.isEmpty())
                    enclosure = url;
            } else if (inItem && name == QLatin1String("link")) {
                const auto attrs = reader.attributes();
                if (attrs.value(QStringLiteral("rel")).toString().compare(QLatin1String("enclosure"), Qt::CaseInsensitive) == 0) {
                    const QString href = attrs.value(QStringLiteral("href")).toString().trimmed();
                    if (!href.isEmpty())
                        enclosure = href;
                }
            }
        } else if (reader.isEndElement() && (reader.name() == QLatin1String("item") || reader.name() == QLatin1String("entry"))) {
            inItem = false;
            if (itemTitle.isEmpty() || enclosure.isEmpty())
                continue;
            QJsonObject episode;
            episode.insert(QStringLiteral("id"), guid.isEmpty() ? enclosure : guid);
            episode.insert(QStringLiteral("showId"), feedUrl);
            episode.insert(QStringLiteral("title"), itemTitle);
            episode.insert(QStringLiteral("enclosureUrl"), enclosure);
            const QString rawDate = pubDate.isEmpty() ? updatedDate : pubDate;
            QDateTime when = QDateTime::fromString(rawDate, Qt::RFC2822Date);
            if (!when.isValid())
                when = QDateTime::fromString(rawDate, Qt::ISODate);
            if (!when.isValid())
                when = QDateTime::fromString(rawDate, Qt::ISODateWithMs);
            episode.insert(QStringLiteral("pubDate"), when.isValid() ? double(when.toMSecsSinceEpoch()) : 0);
            episode.insert(QStringLiteral("durationMs"), double(feedDurationMs(duration)));
            if (!description.isEmpty())
                episode.insert(QStringLiteral("description"), description);
            episodes.append(episode);
            if (episodes.size() >= 40)
                break;
        }
    }
    return episodes;
}

QStringList feedsToRefresh(const QJsonObject &doc, qint64 now, const QString &openFeed, qint64 staleMs) {
    const auto pods = doc.value(QStringLiteral("podcasts")).toObject();
    QSet<QString> have;
    for (const auto &value : pods.value(QStringLiteral("episodes")).toArray()) {
        const auto episode = value.toObject();
        const QString showId = episode.value(QStringLiteral("showId")).toString(episode.value(QStringLiteral("feedUrl")).toString());
        if (!showId.isEmpty())
            have.insert(showId.toLower());
    }
    struct Due {
        QString url;
        int rank = 1;
    };
    QVector<Due> due;
    const QString open = openFeed.trimmed().toLower();
    for (const auto &value : pods.value(QStringLiteral("shows")).toArray()) {
        const auto show = value.toObject();
        const QString feed = show.value(QStringLiteral("feedUrl")).toString();
        if (feed.isEmpty())
            continue;
        const QString key = feed.toLower();
        const qint64 last = qint64(show.value(QStringLiteral("lastCheckedAt")).toDouble());
        if (have.contains(key) && last > 0 && now - last < staleMs)
            continue;
        due.append(Due{feed, !open.isEmpty() && key == open ? 0 : 1});
    }
    std::stable_sort(due.begin(), due.end(), [](const Due &a, const Due &b) { return a.rank < b.rank; });
    QStringList urls;
    for (const auto &item : due)
        urls.append(item.url);
    return urls;
}

qint64 speechDurationMs(const QString &text) {
    const QString visible = plainArticleText(text);
    int words = 0;
    bool inWord = false;
    bool hasAlnum = false;
    const QChar *data = visible.constData();
    const qsizetype n = visible.size();
    for (qsizetype i = 0; i < n; ++i) {
        const ushort u = data[i].unicode();
        const bool isSpace = (u <= 0x20) ? (u == ' ' || (u >= '\t' && u <= '\r')) : data[i].isSpace();
        if (isSpace) {
            if (inWord) {
                if (hasAlnum)
                    ++words;
                inWord = false;
                hasAlnum = false;
            }
        } else {
            inWord = true;
            if (!hasAlnum &&
                ((u >= '0' && u <= '9') || (u >= 'A' && u <= 'Z') || (u >= 'a' && u <= 'z'))) {
                hasAlnum = true;
            }
        }
    }
    if (inWord && hasAlnum)
        ++words;
    if (words <= 0)
        return 0;
    return words * 60000LL / 160;
}

QString fnv1a64Hex(const QString &text) {
    const QByteArray bytes = text.toUtf8();
    quint64 hash = 0xcbf29ce484222325ULL;
    for (unsigned char byte : bytes) {
        hash ^= byte;
        hash *= 0x100000001b3ULL;
    }
    return QString::number(hash, 16).rightJustified(16, QLatin1Char('0'));
}

QString speechHash(const QString &text) {
    return fnv1a64Hex(QStringLiteral("60000\nclean\n") + text);
}

QStringList storedPieces(const QString &text) {
    constexpr int kSpeakStore = 60000;
    const QString source = text.trimmed();
    if (source.isEmpty())
        return {};
    QStringList rows;
    int start = 0;
    const int total = source.size();
    while (start < total) {
        int end = qMin(total, start + kSpeakStore);
        if (end < total) {
            const QString window = source.mid(start, end - start);
            int dot = window.lastIndexOf(QStringLiteral(". "));
            dot = qMax(dot, window.lastIndexOf(QStringLiteral("! ")));
            dot = qMax(dot, window.lastIndexOf(QStringLiteral("? ")));
            dot = qMax(dot, window.lastIndexOf(QLatin1Char('\n')));
            if (dot > 80)
                end = start + dot + 1;
        }
        const QString slice = source.mid(start, end - start).trimmed();
        if (!slice.isEmpty())
            rows.append(slice);
        start = end;
        while (start < total && source.at(start).isSpace())
            ++start;
    }
    return rows;
}

QStringList articleVoiceIds() {
    return {QStringLiteral("leo"), QStringLiteral("eve"),   QStringLiteral("ara"),  QStringLiteral("rex"),
            QStringLiteral("sal"), QStringLiteral("orion"), QStringLiteral("luna"), QStringLiteral("atlas")};
}

QString normalizeArticleVoice(const QString &raw) {
    const QString id = raw.trimmed().toLower();
    return articleVoiceIds().contains(id) ? id : QStringLiteral("leo");
}

qint64 articlePositionMs(const QJsonObject &doc, const QString &articleId) {
    if (articleId.isEmpty())
        return 0;
    for (const auto &value : doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("progress")).toArray()) {
        const auto row = value.toObject();
        if (row.value(QStringLiteral("articleId")).toString() == articleId)
            return qMax<qint64>(0, qint64(row.value(QStringLiteral("positionMs")).toDouble()));
    }
    return 0;
}

double articleReadingFraction(const QJsonObject &doc, const QString &articleId) {
    QString text;
    for (const auto &value : doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray()) {
        const auto article = value.toObject();
        if (article.value(QStringLiteral("id")).toString() == articleId)
            text = article.value(QStringLiteral("text")).toString();
    }
    const qint64 duration = speechDurationMs(text);
    if (duration <= 0)
        return 0;
    return std::clamp(double(articlePositionMs(doc, articleId)) / double(duration), 0.0, 1.0);
}

QJsonObject saveArticleProgress(QJsonObject doc, const QString &articleId, qint64 positionMs, qint64 now) {
    if (articleId.isEmpty())
        return doc;
    auto reads = doc.take(QStringLiteral("reads")).toObject();
    auto progress = reads.take(QStringLiteral("progress")).toArray();
    QJsonObject next;
    next.insert(QStringLiteral("articleId"), articleId);
    next.insert(QStringLiteral("positionMs"), double(qMax<qint64>(0, positionMs)));
    next.insert(QStringLiteral("updatedAt"), double(now));
    int foundIdx = -1;
    for (int i = progress.size() - 1; i >= 0; --i) {
        if (progress.at(i).toObject().value(QStringLiteral("articleId")).toString() == articleId) {
            if (foundIdx < 0)
                foundIdx = i;
            else
                progress.removeAt(i);
        }
    }
    if (foundIdx >= 0)
        progress.replace(foundIdx, next);
    else
        progress.append(next);
    reads.insert(QStringLiteral("progress"), progress);
    doc.insert(QStringLiteral("reads"), reads);
    return touchExported(std::move(doc), now);
}

namespace {

inline bool isYoutubeVideoId(QStringView s) {
    if (s.size() != 11)
        return false;
    for (int i = 0; i < 11; ++i) {
        const ushort u = s.at(i).unicode();
        if (!((u >= '0' && u <= '9') || (u >= 'A' && u <= 'Z') || (u >= 'a' && u <= 'z') || u == '_' || u == '-'))
            return false;
    }
    return true;
}

} // namespace

QString youtubeIdOf(const QString &raw) {
    const QStringView trimmed = QStringView(raw).trimmed();
    if (isYoutubeVideoId(trimmed))
        return trimmed.toString();
    static constexpr QLatin1String kWatchPrefix("https://www.youtube.com/watch?v=");
    if (trimmed.startsWith(kWatchPrefix) && trimmed.size() >= kWatchPrefix.size() + 11) {
        const QStringView cand = trimmed.mid(kWatchPrefix.size(), 11);
        const bool boundary = (trimmed.size() == kWatchPrefix.size() + 11) ||
                              trimmed.at(kWatchPrefix.size() + 11) == QLatin1Char('&') ||
                              trimmed.at(kWatchPrefix.size() + 11) == QLatin1Char('#');
        if (boundary && isYoutubeVideoId(cand))
            return cand.toString();
    }
    const QString text = trimmed.toString();
    QUrl url(text.contains(QLatin1String("://")) ? text : QStringLiteral("https://") + text);
    if (!url.isValid())
        return {};
    QString host = url.host().toLower();
    if (host.startsWith(QLatin1String("www.")))
        host = host.mid(4);
    if (host == QLatin1String("youtu.be")) {
        const QString part = url.path().split('/', Qt::SkipEmptyParts).value(0);
        return isYoutubeVideoId(part) ? part : QString();
    }
    if (host != QLatin1String("youtube.com") && host != QLatin1String("m.youtube.com") &&
        host != QLatin1String("music.youtube.com"))
        return {};
    const QString fromQuery = url.query(QUrl::FullyDecoded).contains(QLatin1String("v=")) ? QUrlQuery(url).queryItemValue(QStringLiteral("v")) : QString();
    if (isYoutubeVideoId(fromQuery))
        return fromQuery;
    const auto parts = url.path().split('/', Qt::SkipEmptyParts);
    const QStringList markers = {QStringLiteral("shorts"), QStringLiteral("embed"), QStringLiteral("live"), QStringLiteral("v")};
    for (int index = 0; index < parts.size(); ++index) {
        if (markers.contains(parts.at(index)) && index + 1 < parts.size() && isYoutubeVideoId(parts.at(index + 1)))
            return parts.at(index + 1);
    }
    return {};
}

QVector<int> alarmDays(const QJsonObject &alarm) {
    QVector<int> days;
    for (const auto &value : alarm.value(QStringLiteral("days")).toArray()) {
        const int day = value.toInt();
        if (day >= 1 && day <= 7)
            days.append(day);
    }
    return days;
}

QJsonObject findById(const QJsonArray &list, const QString &id, const char *key) {
    for (const auto &value : list) {
        const auto item = value.toObject();
        if (item.value(QLatin1String(key)).toString() == id)
            return item;
    }
    return {};
}

QJsonObject restoreLocalMedia(QJsonObject adopted, const QJsonObject &local) {
    auto pods = adopted.value(QStringLiteral("podcasts")).toObject();
    const auto localPods = local.value(QStringLiteral("podcasts")).toObject();
    if (pods.value(QStringLiteral("episodes")).toArray().isEmpty())
        pods.insert(QStringLiteral("episodes"), localPods.value(QStringLiteral("episodes")));
    if (!pods.contains(QStringLiteral("cacheBytes")))
        pods.insert(QStringLiteral("cacheBytes"), localPods.value(QStringLiteral("cacheBytes")));
    adopted.insert(QStringLiteral("podcasts"), pods);
    return adopted;
}

bool slimDiffers(const QJsonObject &left, const QJsonObject &right) {
    return !jsonEqual(slimDoc(left), slimDoc(right));
}

bool playbackDue(qint64 lastSavedAt, qint64 now, qint64 lastPos, qint64 pos, bool force) {
    if (force)
        return true;
    return !(now - lastSavedAt < 10000 && qAbs(pos - lastPos) < 10000);
}

BackgroundSync backgroundSyncAction(bool signedIn, bool syncing, bool scheduled, bool composing, bool dirty, qint64 now,
                                    qint64 holdUntil) {
    if (!signedIn || syncing || scheduled)
        return BackgroundSync::Wait;
    if (composing && (!dirty || now < holdUntil))
        return BackgroundSync::Wait;
    if (dirty)
        return BackgroundSync::Push;
    return BackgroundSync::Pull;
}

bool playbackFinished(qint64 positionMs, qint64 durationMs) {
    if (durationMs <= 0)
        return false;
    const qint64 remaining = durationMs - positionMs;
    return remaining <= 30000 || positionMs >= durationMs * 95 / 100;
}

namespace {

QString currencySymbol(const QString &code) {
    const QString key = code.trimmed().toUpper();
    static const QHash<QString, QString> symbols = {
        {QStringLiteral("USD"), QStringLiteral("$")},  {QStringLiteral("EUR"), QStringLiteral("€")},
        {QStringLiteral("GBP"), QStringLiteral("£")},  {QStringLiteral("JPY"), QStringLiteral("¥")},
        {QStringLiteral("CNY"), QStringLiteral("¥")},  {QStringLiteral("DKK"), QStringLiteral("kr")},
        {QStringLiteral("SEK"), QStringLiteral("kr")}, {QStringLiteral("NOK"), QStringLiteral("kr")},
        {QStringLiteral("CHF"), QStringLiteral("CHF")},{QStringLiteral("CAD"), QStringLiteral("$")},
        {QStringLiteral("AUD"), QStringLiteral("$")},  {QStringLiteral("NZD"), QStringLiteral("$")},
        {QStringLiteral("INR"), QStringLiteral("₹")},  {QStringLiteral("KRW"), QStringLiteral("₩")},
        {QStringLiteral("HKD"), QStringLiteral("$")},  {QStringLiteral("SGD"), QStringLiteral("$")},
        {QStringLiteral("BRL"), QStringLiteral("R$")}, {QStringLiteral("ZAR"), QStringLiteral("R")},
        {QStringLiteral("PLN"), QStringLiteral("zł")}, {QStringLiteral("TRY"), QStringLiteral("₺")},
        {QStringLiteral("CZK"), QStringLiteral("Kč")}, {QStringLiteral("HUF"), QStringLiteral("Ft")},
        {QStringLiteral("ISK"), QStringLiteral("kr")}};
    return symbols.value(key, key);
}

int quotePrecision(const QString &currency, double price) {
    const QString key = currency.trimmed().toUpper();
    if (key == QLatin1String("JPY") || key == QLatin1String("KRW") || key == QLatin1String("VND") ||
        key == QLatin1String("HUF") || key == QLatin1String("ISK"))
        return 0;
    if (qAbs(price) > 0 && qAbs(price) < 1.0)
        return 4;
    return 2;
}

int quoteTenths(double percent) {
    return qRound(percent * 10.0);
}

// The bar's text is untrusted. Dropping the markup characters keeps a title
// such as "<img src='https://example.invalid/t'>" from being fetched as rich text.
QString plainBar(const QString &text) {
    QString out;
    out.reserve(text.size());
    for (const QChar &ch : text) {
        if (ch == QLatin1Char('<') || ch == QLatin1Char('>') || ch == QLatin1Char('&'))
            continue;
        if (ch == QLatin1Char('\n') || ch == QLatin1Char('\r') || ch == QLatin1Char('\t'))
            out.append(QLatin1Char(' '));
        else if (ch.category() != QChar::Other_Control)
            out.append(ch);
    }
    out = out.simplified();
    if (out.size() > 180)
        out = out.left(177) + QStringLiteral("...");
    return out;
}

bool barIdOk(const QString &id) {
    static const QRegularExpression pattern(QStringLiteral("^[A-Za-z0-9_-]{1,80}$"));
    return pattern.match(id).hasMatch();
}

bool barStockSymbolOk(const QString &symbol) {
    static const QRegularExpression pattern(QStringLiteral("^[A-Za-z0-9.^=_-]{1,20}$"));
    return pattern.match(symbol).hasMatch();
}

} // namespace

QString barTaskText(const QString &text) {
    QString out;
    out.reserve(text.size());
    for (const QChar &ch : text) {
        if (ch == QLatin1Char('\n') || ch == QLatin1Char('\r') || ch == QLatin1Char('\t'))
            out.append(QLatin1Char(' '));
        else if (ch.category() != QChar::Other_Control)
            out.append(ch);
    }
    out = out.simplified();
    if (out.size() > 400)
        out.truncate(400);
    if (!out.isEmpty() && out.back().isHighSurrogate())
        out.chop(1);
    return out;
}

Quote quoteFromChart(const QJsonObject &body) {
    Quote quote;
    const auto results = body.value(QStringLiteral("chart")).toObject().value(QStringLiteral("result")).toArray();
    if (results.isEmpty())
        return quote;
    const auto meta = results.first().toObject().value(QStringLiteral("meta")).toObject();
    if (!meta.contains(QStringLiteral("regularMarketPrice")))
        return quote;
    quote.price = meta.value(QStringLiteral("regularMarketPrice")).toDouble();
    const double previous = meta.contains(QStringLiteral("chartPreviousClose"))
                                ? meta.value(QStringLiteral("chartPreviousClose")).toDouble()
                                : meta.value(QStringLiteral("previousClose")).toDouble(quote.price);
    quote.percent = previous == 0 ? 0 : (quote.price - previous) / previous * 100.0;
    quote.currency = meta.value(QStringLiteral("currency")).toString();
    quote.ok = true;
    return quote;
}

bool quoteForShownRange(const Quote &existing, const QString &shownRange, double price, double percent,
                        const QString &currency, Quote *out) {
    if (!out)
        return false;
    const bool daily = shownRange == QLatin1String("1D");
    if (!daily && !existing.ok)
        return false;
    Quote quote = existing;
    quote.ok = true;
    quote.price = price;
    quote.currency = currency;
    if (daily)
        quote.percent = percent;
    *out = quote;
    return true;
}

QString formatQuotePrice(const Quote &quote, const QLocale &locale) {
    if (!quote.ok)
        return {};
    const int precision = quotePrecision(quote.currency, quote.price);
    const QString symbol = currencySymbol(quote.currency);
    if (symbol.isEmpty())
        return locale.toString(quote.price, 'f', precision);
    return locale.toCurrencyString(quote.price, symbol, precision);
}

QString formatQuoteChange(const Quote &quote, const QLocale &locale) {
    const int tenths = quoteTenths(quote.percent);
    const QString body = locale.toString(qAbs(tenths / 10.0), 'f', 1);
    if (tenths > 0)
        return QStringLiteral("+") + body + QLatin1Char('%');
    if (tenths < 0)
        return locale.negativeSign() + body + QLatin1Char('%');
    return body + QLatin1Char('%');
}

QString quoteTone(double percent) {
    const int tenths = quoteTenths(percent);
    if (tenths > 0)
        return QStringLiteral("up");
    if (tenths < 0)
        return QStringLiteral("down");
    return QStringLiteral("flat");
}

QString deskDataDir() {
    static QByteArray cachedXdg;
    static QByteArray cachedHome;
    static bool cachedTestMode = false;
    static QString cachedDir;
    static bool initialized = false;
    const QByteArray xdg = qgetenv("XDG_DATA_HOME");
    const QByteArray home = qgetenv("HOME");
    const bool testMode = QStandardPaths::isTestModeEnabled();
    if (!initialized || xdg != cachedXdg || home != cachedHome || testMode != cachedTestMode) {
        cachedXdg = xdg;
        cachedHome = home;
        cachedTestMode = testMode;
        cachedDir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
        QDir().mkpath(cachedDir);
        initialized = true;
    }
    return cachedDir;
}

QString barSocketPath() {
    return deskDataDir() + QStringLiteral("/bar.sock");
}

QString barStatusPath() {
    return deskDataDir() + QStringLiteral("/bar.json");
}

QJsonObject barStatus(const QJsonObject &doc, const QHash<QString, Quote> &quotes, const BarMedia &media,
                      const BarMedia &reading, const QString &weatherTemp, const QLocale &locale,
                      const TaskSettleMap &settling) {
    QJsonObject status;
    QJsonArray todos;
    int shown = 0;
    for (const auto &item : displayOpenTodos(doc, settling)) {
        if (shown >= 3)
            break;
        const QString id = item.value(QStringLiteral("id")).toString();
        if (!barIdOk(id))
            continue;
        ++shown;
        QJsonObject row;
        row.insert(QStringLiteral("id"), id);
        row.insert(QStringLiteral("title"), plainBar(item.value(QStringLiteral("text")).toString()));
        const auto settle = settling.constFind(id);
        if (settle != settling.constEnd()) {
            row.insert(QStringLiteral("phase"), settle->phase);
            if (settle->leaveAt > 0)
                row.insert(QStringLiteral("leaveAt"), double(settle->leaveAt));
        }
        todos.append(row);
    }
    status.insert(QStringLiteral("todos"), todos);
    status.insert(QStringLiteral("taskLeaveMs"), kTaskCompleteLeaveMs);

    const auto mediaRow = [](const BarMedia &item) {
        QJsonObject row;
        if (barIdOk(item.id))
            row.insert(QStringLiteral("id"), item.id);
        row.insert(QStringLiteral("title"), plainBar(item.title));
        row.insert(QStringLiteral("detail"), plainBar(item.detail));
        const QString kind = item.kind == QLatin1String("article") ? QStringLiteral("article")
            : item.kind == QLatin1String("video")                  ? QStringLiteral("video")
                                                                   : QStringLiteral("episode");
        row.insert(QStringLiteral("kind"), kind);
        row.insert(QStringLiteral("playing"), item.playing);
        row.insert(QStringLiteral("position"), plainBar(item.position));
        return row;
    };
    if (!plainBar(media.title).isEmpty())
        status.insert(QStringLiteral("media"), mediaRow(media));
    if (!plainBar(reading.title).isEmpty())
        status.insert(QStringLiteral("reading"), mediaRow(reading));

    QJsonArray ticker;
    int quoted = 0;
    for (const auto &value : doc.value(QStringLiteral("watchlist")).toArray()) {
        if (quoted >= 12)
            break;
        const QString symbol = value.toObject().value(QStringLiteral("symbol")).toString().trimmed();
        if (symbol.isEmpty())
            continue;
        ++quoted;
        QJsonObject row;
        row.insert(QStringLiteral("symbol"), plainBar(symbol));
        const Quote quote = quotes.value(symbol.toUpper());
        if (quote.ok) {
            row.insert(QStringLiteral("price"), formatQuotePrice(quote, locale));
            row.insert(QStringLiteral("change"), formatQuoteChange(quote, locale));
            row.insert(QStringLiteral("tone"), quoteTone(quote.percent));
        }
        ticker.append(row);
    }
    status.insert(QStringLiteral("quotes"), ticker);

    const QString place = doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("weatherPlace")).toString();
    if (!plainBar(place).isEmpty() || !plainBar(weatherTemp).isEmpty()) {
        QJsonObject weather;
        weather.insert(QStringLiteral("place"), plainBar(place));
        weather.insert(QStringLiteral("temp"), plainBar(weatherTemp));
        status.insert(QStringLiteral("weather"), weather);
    }

    for (const auto &value : doc.value(QStringLiteral("alarms")).toArray()) {
        const auto alarm = value.toObject();
        if (alarm.value(QStringLiteral("enabled")).isBool() && !alarm.value(QStringLiteral("enabled")).toBool())
            continue;
        QJsonObject row;
        row.insert(QStringLiteral("time"),
                   formatAlarmTime(alarm.value(QStringLiteral("hour")).toInt(), alarm.value(QStringLiteral("minute")).toInt()));
        row.insert(QStringLiteral("label"), plainBar(alarm.value(QStringLiteral("label")).toString()));
        status.insert(QStringLiteral("alarm"), row);
        break;
    }
    return status;
}

bool barDeskListening() {
    QLocalSocket socket;
    socket.connectToServer(barSocketPath());
    if (!socket.waitForConnected(200))
        return false;
    socket.disconnectFromServer();
    return true;
}

int sendBarCommand(const QStringList &args) {
    if (args.isEmpty() || args.first() == QLatin1String("status")) {
        QFile file(barStatusPath());
        QByteArray body = QByteArrayLiteral("{}\n");
        if (file.open(QIODevice::ReadOnly)) {
            body = file.readAll();
            if (!body.endsWith('\n'))
                body.append('\n');
        }
        QFile out;
        if (out.open(stdout, QIODevice::WriteOnly))
            out.write(body);
        return 0;
    }

    const QString name = args.first();
    QJsonObject cmd;
    if (name == QLatin1String("play-pause") || name == QLatin1String("ping")) {
        cmd.insert(QStringLiteral("cmd"), name);
    } else if (name == QLatin1String("back") || name == QLatin1String("forward")) {
        cmd.insert(QStringLiteral("cmd"), QStringLiteral("seek"));
        cmd.insert(QStringLiteral("ms"), name == QLatin1String("back") ? -15000 : 30000);
    } else if (name == QLatin1String("toggle") && args.size() >= 2 && barIdOk(args.at(1))) {
        cmd.insert(QStringLiteral("cmd"), QStringLiteral("toggle"));
        cmd.insert(QStringLiteral("id"), args.at(1));
    } else if (name == QLatin1String("open")) {
        cmd.insert(QStringLiteral("cmd"), QStringLiteral("open"));
        const QString page = args.size() >= 2 ? args.at(1) : QString();
        if (!page.isEmpty())
            cmd.insert(QStringLiteral("page"), page);
        if (args.size() >= 3) {
            const QString target = args.at(2);
            const bool isStock = page == QLatin1String("stock") || page == QLatin1String("stocks");
            if (isStock ? barStockSymbolOk(target) : barIdOk(target))
                cmd.insert(QStringLiteral("id"), target);
        }
    } else if (name == QLatin1String("theme") && args.size() >= 2 && !args.at(1).trimmed().isEmpty()) {
        cmd.insert(QStringLiteral("cmd"), QStringLiteral("theme"));
        cmd.insert(QStringLiteral("theme"), args.at(1).trimmed());
    } else if (name == QLatin1String("tone") && args.size() >= 2 && !args.at(1).trimmed().isEmpty()) {
        cmd.insert(QStringLiteral("cmd"), QStringLiteral("tone"));
        cmd.insert(QStringLiteral("tone"), args.at(1).trimmed());
    } else if (name == QLatin1String("add")) {
        const QString text = barTaskText(args.mid(1).join(QLatin1Char(' ')));
        if (text.isEmpty()) {
            std::fprintf(stderr, "Usage: builder-launcher bar add TEXT\n");
            return 2;
        }
        cmd.insert(QStringLiteral("cmd"), QStringLiteral("add"));
        cmd.insert(QStringLiteral("text"), text);
    } else {
        std::fprintf(stderr, "Usage: builder-launcher bar [status|ping|play-pause|back|forward|toggle ID|open PAGE|add TEXT]\n");
        return 2;
    }

    QLocalSocket socket;
    socket.connectToServer(barSocketPath());
    if (!socket.waitForConnected(400)) {
        std::fprintf(stderr, "Builder Launcher is not running.\n");
        return 1;
    }
    const QByteArray line = QJsonDocument(cmd).toJson(QJsonDocument::Compact) + '\n';
    if (socket.write(line) != line.size() || !socket.waitForBytesWritten(400) || !socket.waitForReadyRead(400))
        return 1;
    const auto reply = QJsonDocument::fromJson(socket.readAll()).object();
    return reply.value(QStringLiteral("ok")).toBool() ? 0 : 1;
}

qint64 savedResumeMs(const QJsonObject &doc, const QString &episodeId) {
    const auto progress = doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("progress")).toArray();
    for (const auto &value : progress) {
        const auto row = value.toObject();
        if (row.value(QStringLiteral("episodeId")).toString() != episodeId)
            continue;
        const qint64 pos = qint64(row.value(QStringLiteral("positionMs")).toDouble());
        const qint64 dur = qint64(row.value(QStringLiteral("durationMs")).toDouble());
        if (row.value(QStringLiteral("finished")).toBool() || playbackFinished(pos, dur))
            return 0;
        return qMax<qint64>(0, pos);
    }
    return 0;
}

QJsonObject saveEpisodeProgress(QJsonObject doc, const QString &episodeId, qint64 positionMs, qint64 durationMs, qint64 now,
                                bool ended) {
    auto pods = doc.take(QStringLiteral("podcasts")).toObject();
    auto progress = pods.take(QStringLiteral("progress")).toArray();
    QJsonObject prev;
    int foundIdx = -1;
    for (int i = progress.size() - 1; i >= 0; --i) {
        const auto row = progress.at(i).toObject();
        if (row.value(QStringLiteral("episodeId")).toString() == episodeId) {
            if (foundIdx < 0) {
                foundIdx = i;
                prev = row;
            } else {
                progress.removeAt(i);
            }
        }
    }
    const qint64 dur = durationMs > 0 ? durationMs : qint64(prev.value(QStringLiteral("durationMs")).toDouble());
    const qint64 pos = qMax<qint64>(0, positionMs);
    QJsonObject next;
    next.insert(QStringLiteral("episodeId"), episodeId);
    next.insert(QStringLiteral("positionMs"), double(pos));
    next.insert(QStringLiteral("durationMs"), double(dur));
    next.insert(QStringLiteral("lastPlayedAt"), double(now));
    next.insert(QStringLiteral("finished"), ended || playbackFinished(pos, dur));
    next.insert(QStringLiteral("skipped"), false);
    if (prev.contains(QStringLiteral("savedAt")) && prev.value(QStringLiteral("savedAt")).toDouble() > 0)
        next.insert(QStringLiteral("savedAt"), prev.value(QStringLiteral("savedAt")));
    if (foundIdx >= 0)
        progress.replace(foundIdx, next);
    else
        progress.append(next);
    pods.insert(QStringLiteral("progress"), progress);
    doc.insert(QStringLiteral("podcasts"), pods);
    return touchExported(std::move(doc), now);
}

qint64 videoResumeMs(const QJsonObject &doc, const QString &videoId) {
    if (videoId.isEmpty())
        return 0;
    const auto progress = doc.value(QStringLiteral("videos")).toObject().value(QStringLiteral("progress")).toArray();
    for (const auto &value : progress) {
        const auto row = value.toObject();
        if (row.value(QStringLiteral("videoId")).toString() != videoId)
            continue;
        const qint64 pos = qint64(row.value(QStringLiteral("positionMs")).toDouble());
        const qint64 dur = qint64(row.value(QStringLiteral("durationMs")).toDouble());
        if (dur > 0 && playbackFinished(pos, dur))
            return 0;
        return qMax<qint64>(0, pos);
    }
    return 0;
}

QJsonObject saveVideoProgress(QJsonObject doc, const QString &videoId, qint64 positionMs, qint64 durationMs, qint64 now) {
    if (videoId.isEmpty())
        return doc;
    auto videos = doc.take(QStringLiteral("videos")).toObject();
    auto progress = videos.take(QStringLiteral("progress")).toArray();
    QJsonObject prev;
    int foundIdx = -1;
    for (int i = progress.size() - 1; i >= 0; --i) {
        const auto row = progress.at(i).toObject();
        if (row.value(QStringLiteral("videoId")).toString() == videoId) {
            if (foundIdx < 0) {
                foundIdx = i;
                prev = row;
            } else {
                progress.removeAt(i);
            }
        }
    }
    const qint64 dur = durationMs > 0 ? durationMs : qint64(prev.value(QStringLiteral("durationMs")).toDouble());
    const qint64 pos = qMax<qint64>(0, positionMs);
    QJsonObject next;
    next.insert(QStringLiteral("videoId"), videoId);
    next.insert(QStringLiteral("positionMs"), double(pos));
    next.insert(QStringLiteral("durationMs"), double(qMax<qint64>(0, dur)));
    next.insert(QStringLiteral("lastPlayedAt"), double(now));
    if (foundIdx >= 0)
        progress.replace(foundIdx, next);
    else
        progress.append(next);
    videos.insert(QStringLiteral("progress"), progress);
    doc.insert(QStringLiteral("videos"), videos);
    return touchExported(std::move(doc), now);
}

QString videoChannelFeedUrl(const QString &channelId) {
    const QString id = channelId.trimmed();
    if (id.isEmpty())
        return {};
    return QStringLiteral("https://www.youtube.com/feeds/videos.xml?channel_id=") +
           QString::fromUtf8(QUrl::toPercentEncoding(id));
}

QJsonObject upsertVideoChannel(QJsonObject doc, const QString &channelId, const QString &title,
                               const QString &feedUrl, qint64 now, qint64 lastCheckedAt) {
    const QString id = channelId.trimmed();
    if (id.isEmpty())
        return doc;
    auto videos = doc.value(QStringLiteral("videos")).toObject();
    QVector<QJsonObject> kept;
    QJsonObject prev;
    for (const auto &value : videos.value(QStringLiteral("channels")).toArray()) {
        if (!value.isObject())
            continue;
        const auto row = value.toObject();
        if (row.value(QStringLiteral("channelId")).toString().trimmed() == id)
            prev = row;
        else
            kept.append(row);
    }
    const QString cleanTitle = title.trimmed().isEmpty()
                                   ? prev.value(QStringLiteral("title")).toString().trimmed()
                                   : title.trimmed();
    const QString cleanFeed = feedUrl.trimmed().isEmpty()
                                  ? prev.value(QStringLiteral("feedUrl")).toString().trimmed()
                                  : feedUrl.trimmed();
    const qint64 prevChecked = qint64(docNum(prev, "lastCheckedAt"));
    const qint64 checked = std::max(prevChecked, lastCheckedAt);
    QJsonObject next;
    next.insert(QStringLiteral("channelId"), id);
    next.insert(QStringLiteral("title"), cleanTitle.isEmpty() ? id : cleanTitle);
    next.insert(QStringLiteral("feedUrl"), cleanFeed.isEmpty() ? videoChannelFeedUrl(id) : cleanFeed);
    next.insert(QStringLiteral("subscribedAt"), double(now));
    if (checked > 0)
        next.insert(QStringLiteral("lastCheckedAt"), double(checked));
    kept.prepend(next);
    std::stable_sort(kept.begin(), kept.end(), [](const QJsonObject &a, const QJsonObject &b) {
        const double sa = docNum(a, "subscribedAt");
        const double sb = docNum(b, "subscribedAt");
        if (sa != sb)
            return sa > sb;
        return a.value(QStringLiteral("channelId")).toString() < b.value(QStringLiteral("channelId")).toString();
    });
    QJsonArray channelArr;
    for (const auto &row : kept)
        channelArr.append(row);

    QStringList delList;
    QSet<QString> seenDel;
    for (const auto &value : videos.value(QStringLiteral("deletedChannelIds")).toArray()) {
        const QString item = value.toString();
        if (item.isEmpty() || item == id || seenDel.contains(item))
            continue;
        seenDel.insert(item);
        delList.append(item);
    }
    std::sort(delList.begin(), delList.end());
    QJsonArray delArr;
    for (const auto &item : delList)
        delArr.append(item);
    auto delAt = videos.value(QStringLiteral("deletedChannelsAt")).toObject();
    delAt.remove(id);

    videos.insert(QStringLiteral("channels"), channelArr);
    videos.insert(QStringLiteral("deletedChannelIds"), delArr);
    videos.insert(QStringLiteral("deletedChannelsAt"), delAt);
    doc.insert(QStringLiteral("videos"), videos);
    return touchExported(doc, now);
}

QJsonObject deleteVideoChannel(QJsonObject doc, const QString &channelId, qint64 now) {
    const QString id = channelId.trimmed();
    if (id.isEmpty())
        return doc;
    auto videos = doc.value(QStringLiteral("videos")).toObject();
    QVector<QJsonObject> kept;
    for (const auto &value : videos.value(QStringLiteral("channels")).toArray()) {
        if (!value.isObject())
            continue;
        const auto row = value.toObject();
        if (row.value(QStringLiteral("channelId")).toString().trimmed() != id)
            kept.append(row);
    }
    std::stable_sort(kept.begin(), kept.end(), [](const QJsonObject &a, const QJsonObject &b) {
        const double sa = docNum(a, "subscribedAt");
        const double sb = docNum(b, "subscribedAt");
        if (sa != sb)
            return sa > sb;
        return a.value(QStringLiteral("channelId")).toString() < b.value(QStringLiteral("channelId")).toString();
    });
    QJsonArray channelArr;
    for (const auto &row : kept)
        channelArr.append(row);

    QStringList delList;
    QSet<QString> seenDel;
    for (const auto &value : videos.value(QStringLiteral("deletedChannelIds")).toArray()) {
        const QString item = value.toString();
        if (item.isEmpty() || seenDel.contains(item))
            continue;
        seenDel.insert(item);
        delList.append(item);
    }
    if (!seenDel.contains(id))
        delList.append(id);
    std::sort(delList.begin(), delList.end());
    QJsonArray delArr;
    for (const auto &item : delList)
        delArr.append(item);
    auto delAt = videos.value(QStringLiteral("deletedChannelsAt")).toObject();
    delAt.insert(id, double(now));

    videos.insert(QStringLiteral("channels"), channelArr);
    videos.insert(QStringLiteral("deletedChannelIds"), delArr);
    videos.insert(QStringLiteral("deletedChannelsAt"), delAt);
    doc.insert(QStringLiteral("videos"), videos);
    return touchExported(doc, now);
}

constexpr int kDefaultMinute = 8 * 60;
constexpr int kDayMinutes = 24 * 60;

namespace {

struct ClockHit {
    int minute = 0;
    int start = 0;
    int end = 0;
};

int ampmMinute(const QRegularExpressionMatch &match) {
    int hour = match.captured(1).toInt();
    const int minute = match.captured(2).isEmpty() ? 0 : match.captured(2).toInt();
    if (hour < 1 || hour > 12 || minute > 59)
        return -1;
    if (hour == 12)
        hour = 0;
    if (match.captured(3).startsWith(QLatin1Char('p'), Qt::CaseInsensitive))
        hour += 12;
    return hour * 60 + minute;
}

int compactMinute(const QString &raw) {
    const int hour = raw.size() == 3 ? raw.left(1).toInt() : raw.left(2).toInt();
    const int minute = raw.right(2).toInt();
    if (hour > 23 || minute > 59)
        return -1;
    return hour * 60 + minute;
}

void collect(QVector<ClockHit> &found, const QRegularExpression &re, const QString &text,
             const std::function<int(const QRegularExpressionMatch &)> &minuteOf) {
    auto it = re.globalMatch(text);
    while (it.hasNext()) {
        const auto match = it.next();
        const int minute = minuteOf(match);
        if (minute >= 0)
            found.append({minute, static_cast<int>(match.capturedStart()), static_cast<int>(match.capturedEnd())});
    }
}

QVector<ClockHit> clockHits(const QString &text) {
    QVector<ClockHit> found;
    static const QRegularExpression named(QStringLiteral("(?<![A-Za-z0-9])(noon|midday|midnight)\\b"),
                                           QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression ampm(QStringLiteral("(?<![A-Za-z0-9])(\\d{1,2})(?::([0-5]\\d))?\\s*(am|pm|a|p)\\b"),
                                          QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression colon(QStringLiteral("(?<![A-Za-z0-9])([01]?\\d|2[0-3]):([0-5]\\d)\\b"));
    static const QRegularExpression compact(QStringLiteral("(?<![A-Za-z0-9])(\\d{3,4})\\b"));
    collect(found, named, text, [](const QRegularExpressionMatch &match) {
        return match.captured(1).compare(QStringLiteral("midnight"), Qt::CaseInsensitive) == 0 ? 0 : 12 * 60;
    });
    collect(found, ampm, text, [](const QRegularExpressionMatch &match) { return ampmMinute(match); });
    collect(found, colon, text, [](const QRegularExpressionMatch &match) {
        const int hour = match.captured(1).toInt();
        const int minute = match.captured(2).toInt();
        if (hour > 23 || minute > 59)
            return -1;
        return hour * 60 + minute;
    });
    collect(found, compact, text, [](const QRegularExpressionMatch &match) { return compactMinute(match.captured(1)); });
    std::sort(found.begin(), found.end(), [](const ClockHit &a, const ClockHit &b) {
        if (a.start != b.start)
            return a.start < b.start;
        return a.end > b.end;
    });
    QVector<ClockHit> kept;
    for (const auto &hit : found) {
        bool overlap = false;
        for (const auto &prev : kept) {
            if (prev.start <= hit.end - 1 && hit.start <= prev.end - 1)
                overlap = true;
        }
        if (!overlap)
            kept.append(hit);
    }
    return kept;
}

QVector<int> clocksIn(const QString &text) {
    QVector<int> found;
    for (const auto &hit : clockHits(text))
        found.append(hit.minute);
    return found;
}

QString cleanHabitName(QString raw) {
    const auto hits = clockHits(raw);
    for (int i = hits.size() - 1; i >= 0; --i)
        raw.remove(hits.at(i).start, hits.at(i).end - hits.at(i).start);
    static const QRegularExpression filler(QStringLiteral("\\b(?:starting at|starts at|from|at|and|daily|everyday|(?:every(?:\\s+1)?|each|once\\s+a)\\s+day)\\b|[,]+"),
                                            QRegularExpression::CaseInsensitiveOption);
    return raw.replace(filler, QStringLiteral(" ")).simplified();
}

qint64 dayStartMs(qint64 epoch) {
    const QDateTime local = QDateTime::fromMSecsSinceEpoch(epoch);
    return QDateTime(local.date(), QTime(0, 0), local.timeZone()).toMSecsSinceEpoch();
}

qint64 plusDaysMs(qint64 start, int days) {
    return QDateTime::fromMSecsSinceEpoch(start).addDays(days).toMSecsSinceEpoch();
}

bool isSingleSlotHabitKind(const QString &kind) {
    return kind == QLatin1String("daily") || kind == QLatin1String("weekly") ||
           kind == QLatin1String("monthly") || kind == QLatin1String("yearly");
}

QDate parseHabitIsoDate(const QString &raw) {
    static const QRegularExpression exact(QStringLiteral("^(\\d{4})-(\\d{2})-(\\d{2})$"));
    const auto hit = exact.match(raw.trimmed());
    if (!hit.hasMatch())
        return {};
    const QDate d(hit.captured(1).toInt(), hit.captured(2).toInt(), hit.captured(3).toInt());
    return d.isValid() ? d : QDate();
}

QDate habitAnchorDate(const QJsonObject &habit) {
    const QDate explicitDate = parseHabitIsoDate(habit.value(QStringLiteral("startDate")).toString());
    if (explicitDate.isValid())
        return explicitDate;
    const qint64 created = static_cast<qint64>(habit.value(QStringLiteral("createdAt")).toDouble());
    if (created > 0)
        return QDateTime::fromMSecsSinceEpoch(created).date();
    return QDate::currentDate();
}

QString habitOrdinal(int day) {
    const int mod100 = day % 100;
    QString suffix = QStringLiteral("th");
    if (mod100 < 11 || mod100 > 13) {
        if (day % 10 == 1)
            suffix = QStringLiteral("st");
        else if (day % 10 == 2)
            suffix = QStringLiteral("nd");
        else if (day % 10 == 3)
            suffix = QStringLiteral("rd");
    }
    return QString::number(day) + suffix;
}

QString habitWeekdayName(int isoDow) {
    static const QStringList names = {
        QString(),
        QStringLiteral("Monday"),
        QStringLiteral("Tuesday"),
        QStringLiteral("Wednesday"),
        QStringLiteral("Thursday"),
        QStringLiteral("Friday"),
        QStringLiteral("Saturday"),
        QStringLiteral("Sunday"),
    };
    return (isoDow >= 1 && isoDow <= 7) ? names.at(isoDow) : QString();
}

QString habitShortMonthName(int month) {
    static const QStringList names = {
        QString(),
        QStringLiteral("Jan"),
        QStringLiteral("Feb"),
        QStringLiteral("Mar"),
        QStringLiteral("Apr"),
        QStringLiteral("May"),
        QStringLiteral("Jun"),
        QStringLiteral("Jul"),
        QStringLiteral("Aug"),
        QStringLiteral("Sep"),
        QStringLiteral("Oct"),
        QStringLiteral("Nov"),
        QStringLiteral("Dec"),
    };
    return (month >= 1 && month <= 12) ? names.at(month) : QString();
}

int parseHabitMonthToken(const QString &raw) {
    const QString key = raw.left(3).toLower();
    static const QStringList keys = {
        QString(),
        QStringLiteral("jan"), QStringLiteral("feb"), QStringLiteral("mar"), QStringLiteral("apr"),
        QStringLiteral("may"), QStringLiteral("jun"), QStringLiteral("jul"), QStringLiteral("aug"),
        QStringLiteral("sep"), QStringLiteral("oct"), QStringLiteral("nov"), QStringLiteral("dec"),
    };
    const int idx = keys.indexOf(key);
    return idx > 0 ? idx : 0;
}

int maxHabitMonthDay(int month) {
    if (month == 2)
        return 29;
    if (month == 4 || month == 6 || month == 9 || month == 11)
        return 30;
    return 31;
}

int parseHabitWeekdayToken(const QString &raw) {
    const QString key = raw.left(3).toLower();
    static const QStringList keys = {
        QString(),
        QStringLiteral("mon"), QStringLiteral("tue"), QStringLiteral("wed"),
        QStringLiteral("thu"), QStringLiteral("fri"), QStringLiteral("sat"), QStringLiteral("sun"),
    };
    const int idx = keys.indexOf(key);
    return idx > 0 ? idx : 0;
}

QDate nextWeeklyHabitDate(const QDate &today, int targetDow) {
    const int diff = (targetDow - today.dayOfWeek() + 7) % 7;
    return today.addDays(diff);
}

QDate nextMonthlyHabitDate(const QDate &today, int day) {
    if (day <= today.daysInMonth()) {
        const QDate cand(today.year(), today.month(), day);
        if (cand >= today)
            return cand;
        const QDate nextM = today.addMonths(1);
        if (day <= nextM.daysInMonth())
            return QDate(nextM.year(), nextM.month(), day);
        return cand;
    }
    const QDate prevM = today.addMonths(-1);
    return QDate(prevM.year(), prevM.month(), qMin(day, prevM.daysInMonth()));
}

QDate nextYearlyHabitDate(const QDate &today, int month, int day) {
    if (month == 2 && day == 29) {
        for (int y = today.year(); y <= today.year() + 8; ++y) {
            if (QDate::isLeapYear(y)) {
                const QDate cand(y, 2, 29);
                if (cand >= today)
                    return cand;
            }
        }
    }
    const QDate thisYear(today.year(), month, day);
    return thisYear >= today ? thisYear : QDate(today.year() + 1, month, day);
}

bool habitMatchesDate(const QString &kind, const QDate &explicitStart, const QDate &anchor, const QDate &date) {
    if (explicitStart.isValid() && date < explicitStart)
        return false;
    if (kind == QLatin1String("weekly"))
        return date.dayOfWeek() == anchor.dayOfWeek();
    if (kind == QLatin1String("monthly"))
        return date.day() == qMin(anchor.day(), date.daysInMonth());
    if (kind == QLatin1String("yearly"))
        return date.month() == anchor.month() && date.day() == qMin(anchor.day(), date.daysInMonth());
    return true;
}

QString removeMatchSpan(const QString &src, const QRegularExpressionMatch &hit) {
    return src.left(hit.capturedStart()) + src.mid(hit.capturedEnd());
}

QVector<int> intervalMinutes(const QJsonObject &habit) {
    const int step = habit.value(QStringLiteral("everyMinutes")).toInt();
    if (step <= 0)
        return {};
    const auto times = habit.value(QStringLiteral("times")).toArray();
    const int anchor = times.isEmpty() ? kDefaultMinute : times.first().toInt();
    const int phase = ((anchor % step) + step) % step;
    QVector<int> minutes;
    for (int minute = phase; minute < kDayMinutes; minute += step)
        minutes.append(minute);
    return minutes;
}

QVector<qint64> slotsOnDayRange(const QJsonObject &habit, qint64 start, qint64 end) {
    if (habit.value(QStringLiteral("enabled")).isBool() && !habit.value(QStringLiteral("enabled")).toBool())
        return {};
    const qint64 created = static_cast<qint64>(habit.value(QStringLiteral("createdAt")).toDouble());
    if (created >= end)
        return {};
    const QString kind = habit.value(QStringLiteral("kind")).toString();
    const QDate date = QDateTime::fromMSecsSinceEpoch(start).date();
    const QDate explicitStart = parseHabitIsoDate(habit.value(QStringLiteral("startDate")).toString());
    const QDate anchor = explicitStart.isValid() ? explicitStart : QDateTime::fromMSecsSinceEpoch(created).date();
    if (!habitMatchesDate(kind, explicitStart, anchor, date))
        return {};
    if (isSingleSlotHabitKind(kind))
        return {start};
    QVector<int> minutes;
    if (kind == QLatin1String("interval"))
        minutes = intervalMinutes(habit);
    else {
        for (const auto &value : habit.value(QStringLiteral("times")).toArray())
            minutes.append(value.toInt());
    }
    // Named daySlots because Qt turns the word slots into a macro.
    QVector<qint64> daySlots;
    daySlots.reserve(minutes.size());
    for (int minute : minutes) {
        const qint64 slot = start + static_cast<qint64>(minute) * 60'000;
        if (slot >= created && slot < end)
            daySlots.append(slot);
    }
    return daySlots;
}

QVector<qint64> slotsOnDay(const QJsonObject &habit, qint64 start) {
    return slotsOnDayRange(habit, start, plusDaysMs(start, 1));
}

} // namespace

QJsonObject parseHabit(const QString &raw, qint64 now) {
    const QString text = raw.simplified();
    if (text.isEmpty())
        return {};
    const QDate today = now > 0 ? QDateTime::fromMSecsSinceEpoch(now).date() : QDate::currentDate();

    QDate explicitDate;
    QString work = text;
    static const QRegularExpression isoRe(
        QStringLiteral("\\b(?:(?:starting|starts|from|on)\\s+)?(\\d{4})-(\\d{2})-(\\d{2})\\b"),
        QRegularExpression::CaseInsensitiveOption);
    const auto isoHit = isoRe.match(work);
    if (isoHit.hasMatch()) {
        const QDate parsed(isoHit.captured(1).toInt(), isoHit.captured(2).toInt(), isoHit.captured(3).toInt());
        if (parsed.isValid()) {
            explicitDate = parsed;
            work = removeMatchSpan(work, isoHit).simplified();
        }
    }
    const QString explicitIso = explicitDate.isValid() ? explicitDate.toString(Qt::ISODate) : QString();

    static const QRegularExpression interval(QStringLiteral("\\bevery\\s+(\\d+)\\s*(hours?|hrs?|h|minutes?|mins?|m)\\b"),
                                              QRegularExpression::CaseInsensitiveOption);
    const auto hit = interval.match(work);
    if (hit.hasMatch()) {
        const int count = hit.captured(1).toInt();
        const int minutes = hit.captured(2).toLower().startsWith('h') ? count * 60 : count;
        if (minutes <= 0 || minutes > kDayMinutes || kDayMinutes % minutes != 0)
            return {};
        const auto after = clocksIn(work.mid(hit.capturedEnd()));
        const QString name = cleanHabitName(removeMatchSpan(work, hit));
        if (name.isEmpty())
            return {};
        QJsonObject draft;
        draft.insert(QStringLiteral("name"), name);
        draft.insert(QStringLiteral("kind"), QStringLiteral("interval"));
        draft.insert(QStringLiteral("everyMinutes"), minutes);
        draft.insert(QStringLiteral("times"), QJsonArray{after.isEmpty() ? kDefaultMinute : after.first()});
        if (!explicitIso.isEmpty())
            draft.insert(QStringLiteral("startDate"), explicitIso);
        return draft;
    }

    // Yearly
    static const QRegularExpression yearlyWordRe(
        QStringLiteral("\\b(?:yearly|annually|annual|(?:every(?:\\s+1)?|each|once\\s+a)\\s+year)\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression monthDayRe(
        QStringLiteral("\\b(?:(?:every|on)\\s+(?:the\\s+)?)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression everyMonthDayRe(
        QStringLiteral("\\bevery\\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b"),
        QRegularExpression::CaseInsensitiveOption);
    const auto yearlyWord = yearlyWordRe.match(work);
    const auto everyMonthDay = everyMonthDayRe.match(work);
    if (yearlyWord.hasMatch() || everyMonthDay.hasMatch()) {
        QString rest = yearlyWord.hasMatch() ? removeMatchSpan(work, yearlyWord) : work;
        int month = 0;
        int day = 0;
        const auto mdHit = monthDayRe.match(rest);
        if (mdHit.hasMatch()) {
            const int pm = parseHabitMonthToken(mdHit.captured(1));
            const int pd = mdHit.captured(2).toInt();
            if (pm >= 1 && pm <= 12 && pd >= 1 && pd <= maxHabitMonthDay(pm)) {
                month = pm;
                day = pd;
                rest = removeMatchSpan(rest, mdHit);
            }
        }
        if (yearlyWord.hasMatch() || month >= 1) {
            const auto times = clocksIn(rest);
            const QString name = cleanHabitName(rest);
            if (name.isEmpty())
                return {};
            const QDate start = explicitDate.isValid() ? explicitDate : (month >= 1 ? nextYearlyHabitDate(today, month, day) : today);
            QJsonObject draft;
            draft.insert(QStringLiteral("name"), name);
            draft.insert(QStringLiteral("kind"), QStringLiteral("yearly"));
            draft.insert(QStringLiteral("everyMinutes"), 0);
            draft.insert(QStringLiteral("times"), QJsonArray{times.isEmpty() ? kDefaultMinute : times.first()});
            draft.insert(QStringLiteral("startDate"), start.toString(Qt::ISODate));
            return draft;
        }
    }

    // Monthly
    static const QRegularExpression monthlyWordRe(
        QStringLiteral("\\b(?:monthly|(?:every(?:\\s+1)?|each|once\\s+a)\\s+month)\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression monthlyOrdinalRe(
        QStringLiteral("\\b(?:(?:every|on)\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)(?:\\s+of\\s+(?:every|each|the)\\s+month)?\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression monthlyOnDayRe(
        QStringLiteral("\\bon\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of\\s+(?:every|each|the)\\s+month)?\\b(?!\\s*(?:am|pm|a|p|:)\\b)"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression monthlyEveryOrdRe(
        QStringLiteral("\\bevery\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)(?:\\s+of\\s+(?:every|each|the)\\s+month)?\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression monthlyOfMonthRe(
        QStringLiteral("\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)\\s+of\\s+(?:every|each|the)\\s+month\\b"),
        QRegularExpression::CaseInsensitiveOption);
    const auto monthlyWord = monthlyWordRe.match(work);
    const auto monthlyStanding = monthlyWord.hasMatch()
                                     ? QRegularExpressionMatch()
                                     : (monthlyEveryOrdRe.match(work).hasMatch() ? monthlyEveryOrdRe.match(work)
                                                                                 : monthlyOfMonthRe.match(work));
    if (monthlyWord.hasMatch() || monthlyStanding.hasMatch()) {
        QString rest = monthlyWord.hasMatch() ? removeMatchSpan(work, monthlyWord) : work;
        int day = 0;
        QRegularExpressionMatch dayHit;
        if (monthlyWord.hasMatch()) {
            dayHit = monthlyOrdinalRe.match(rest);
            if (!dayHit.hasMatch())
                dayHit = monthlyOnDayRe.match(rest);
        } else {
            dayHit = monthlyStanding;
        }
        if (dayHit.hasMatch()) {
            const int pd = dayHit.captured(1).toInt();
            if (pd >= 1 && pd <= 31) {
                day = pd;
                rest = removeMatchSpan(rest, dayHit);
            }
        }
        if (monthlyWord.hasMatch() || (day >= 1 && day <= 31)) {
            const auto times = clocksIn(rest);
            const QString name = cleanHabitName(rest);
            if (name.isEmpty())
                return {};
            const QDate start = explicitDate.isValid() ? explicitDate : (day >= 1 ? nextMonthlyHabitDate(today, day) : today);
            QJsonObject draft;
            draft.insert(QStringLiteral("name"), name);
            draft.insert(QStringLiteral("kind"), QStringLiteral("monthly"));
            draft.insert(QStringLiteral("everyMinutes"), 0);
            draft.insert(QStringLiteral("times"), QJsonArray{times.isEmpty() ? kDefaultMinute : times.first()});
            draft.insert(QStringLiteral("startDate"), start.toString(Qt::ISODate));
            return draft;
        }
    }

    // Weekly
    static const QRegularExpression weeklyWordRe(
        QStringLiteral("\\b(?:weekly|(?:every(?:\\s+1)?|each|once\\s+a)\\s+week)\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression weeklyDayRe(
        QStringLiteral("\\b(?:(?:every|on)\\s+)?(mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?)\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression everyWeekdayRe(
        QStringLiteral("\\bevery\\s+(mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?)\\b"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression onPluralWeekdayRe(
        QStringLiteral("\\bon\\s+(mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)\\b"),
        QRegularExpression::CaseInsensitiveOption);
    const auto weeklyWord = weeklyWordRe.match(work);
    const auto weeklyStanding = weeklyWord.hasMatch()
                                    ? QRegularExpressionMatch()
                                    : (everyWeekdayRe.match(work).hasMatch() ? everyWeekdayRe.match(work)
                                                                             : onPluralWeekdayRe.match(work));
    if (weeklyWord.hasMatch() || weeklyStanding.hasMatch()) {
        QString rest = weeklyWord.hasMatch() ? removeMatchSpan(work, weeklyWord) : work;
        int dow = 0;
        const auto dayHit = weeklyWord.hasMatch() ? weeklyDayRe.match(rest) : weeklyStanding;
        if (dayHit.hasMatch()) {
            const int parsed = parseHabitWeekdayToken(dayHit.captured(1));
            if (parsed >= 1 && parsed <= 7) {
                dow = parsed;
                rest = removeMatchSpan(rest, dayHit);
            }
        }
        const auto times = clocksIn(rest);
        const QString name = cleanHabitName(rest);
        if (name.isEmpty())
            return {};
        const QDate start = explicitDate.isValid() ? explicitDate : (dow >= 1 ? nextWeeklyHabitDate(today, dow) : today);
        QJsonObject draft;
        draft.insert(QStringLiteral("name"), name);
        draft.insert(QStringLiteral("kind"), QStringLiteral("weekly"));
        draft.insert(QStringLiteral("everyMinutes"), 0);
        draft.insert(QStringLiteral("times"), QJsonArray{times.isEmpty() ? kDefaultMinute : times.first()});
        draft.insert(QStringLiteral("startDate"), start.toString(Qt::ISODate));
        return draft;
    }

    const auto times = clocksIn(work);
    if (times.size() >= 2) {
        const QString name = cleanHabitName(work);
        if (name.isEmpty())
            return {};
        QJsonArray sorted;
        QVector<int> unique = times;
        std::sort(unique.begin(), unique.end());
        unique.erase(std::unique(unique.begin(), unique.end()), unique.end());
        for (int minute : unique)
            sorted.append(minute);
        QJsonObject draft;
        draft.insert(QStringLiteral("name"), name);
        draft.insert(QStringLiteral("kind"), QStringLiteral("times"));
        draft.insert(QStringLiteral("everyMinutes"), 0);
        draft.insert(QStringLiteral("times"), sorted);
        if (!explicitIso.isEmpty())
            draft.insert(QStringLiteral("startDate"), explicitIso);
        return draft;
    }
    if (work.contains(QRegularExpression(QStringLiteral("\\b(?:daily|everyday|(?:every(?:\\s+1)?|each|once\\s+a)\\s+day)\\b"), QRegularExpression::CaseInsensitiveOption)) ||
        times.size() == 1) {
        const QString name = cleanHabitName(work);
        if (name.isEmpty())
            return {};
        QJsonObject draft;
        draft.insert(QStringLiteral("name"), name);
        draft.insert(QStringLiteral("kind"), QStringLiteral("daily"));
        draft.insert(QStringLiteral("everyMinutes"), 0);
        draft.insert(QStringLiteral("times"), QJsonArray{times.isEmpty() ? kDefaultMinute : times.first()});
        if (!explicitIso.isEmpty())
            draft.insert(QStringLiteral("startDate"), explicitIso);
        return draft;
    }
    return {};
}

QString habitMinuteLabel(int minute) {
    const int h24 = minute / 60;
    const int m = minute % 60;
    const QString ap = h24 < 12 ? QStringLiteral("am") : QStringLiteral("pm");
    const int h = h24 % 12 == 0 ? 12 : h24 % 12;
    return m == 0 ? QStringLiteral("%1%2").arg(h).arg(ap)
                  : QStringLiteral("%1:%2%3").arg(h).arg(m, 2, 10, QLatin1Char('0')).arg(ap);
}

QString habitSchedule(const QJsonObject &habit) {
    const QString kind = habit.value(QStringLiteral("kind")).toString();
    QString base;
    if (kind == QLatin1String("daily")) {
        const auto times = habit.value(QStringLiteral("times")).toArray();
        const int minute = times.isEmpty() ? kDefaultMinute : times.first().toInt();
        base = minute == kDefaultMinute ? QCoreApplication::translate("Backend", "daily")
                                        : QCoreApplication::translate("Backend", "daily at %1").arg(habitMinuteLabel(minute));
    } else if (kind == QLatin1String("weekly")) {
        const auto times = habit.value(QStringLiteral("times")).toArray();
        const int minute = times.isEmpty() ? kDefaultMinute : times.first().toInt();
        const QDate anchor = habitAnchorDate(habit);
        const QString dayPart = QStringLiteral("weekly on %1").arg(habitWeekdayName(anchor.dayOfWeek()));
        base = minute == kDefaultMinute ? dayPart : QStringLiteral("%1 at %2").arg(dayPart, habitMinuteLabel(minute));
    } else if (kind == QLatin1String("monthly")) {
        const auto times = habit.value(QStringLiteral("times")).toArray();
        const int minute = times.isEmpty() ? kDefaultMinute : times.first().toInt();
        const QDate anchor = habitAnchorDate(habit);
        const QString dayPart = QStringLiteral("monthly on the %1").arg(habitOrdinal(anchor.day()));
        base = minute == kDefaultMinute ? dayPart : QStringLiteral("%1 at %2").arg(dayPart, habitMinuteLabel(minute));
    } else if (kind == QLatin1String("yearly")) {
        const auto times = habit.value(QStringLiteral("times")).toArray();
        const int minute = times.isEmpty() ? kDefaultMinute : times.first().toInt();
        const QDate anchor = habitAnchorDate(habit);
        const QString dayPart = QStringLiteral("yearly on %1 %2").arg(habitShortMonthName(anchor.month())).arg(anchor.day());
        base = minute == kDefaultMinute ? dayPart : QStringLiteral("%1 at %2").arg(dayPart, habitMinuteLabel(minute));
    } else if (kind == QLatin1String("interval")) {
        const int every = habit.value(QStringLiteral("everyMinutes")).toInt();
        base = every % 60 == 0 ? QCoreApplication::translate("Backend", "every %1 hours").arg(every / 60)
                               : QCoreApplication::translate("Backend", "every %1 minutes").arg(every);
    } else {
        QStringList labels;
        for (const auto &value : habit.value(QStringLiteral("times")).toArray()) {
            const int minute = value.toInt();
            labels.append(habitMinuteLabel(minute));
        }
        base = labels.join(QCoreApplication::translate("Backend", " and "));
    }
    if (habit.value(QStringLiteral("remind")).isBool() && !habit.value(QStringLiteral("remind")).toBool())
        return base + QStringLiteral(" · alarm off");
    return base;
}

qint64 openHabitSlot(const QJsonObject &habit, qint64 now) {
    const auto daySlots = slotsOnDay(habit, dayStartMs(now));
    if (daySlots.isEmpty())
        return 0;
    if (isSingleSlotHabitKind(habit.value(QStringLiteral("kind")).toString()))
        return daySlots.first();
    qint64 current = 0;
    for (qint64 slot : daySlots) {
        if (slot <= now)
            current = slot;
    }
    return current != 0 ? current : daySlots.first();
}

QString habitMarkKey(const QString &habitId, qint64 slot) {
    return habitId + QLatin1Char(':') + QString::number(slot);
}

QSet<QString> doneHabitMarkKeys(const QJsonObject &doc) {
    QSet<QString> done;
    const auto marks = doc.value(QStringLiteral("habitMarks")).toArray();
    done.reserve(marks.size());
    for (const auto &value : marks) {
        const auto mark = value.toObject();
        if (!mark.value(QStringLiteral("done")).toBool())
            continue;
        const QString hid = mark.value(QStringLiteral("habitId")).toString();
        const qint64 slot = static_cast<qint64>(mark.value(QStringLiteral("slotAt")).toDouble());
        done.insert(habitMarkKey(hid, slot));
    }
    return done;
}

bool habitDone(const QJsonObject &doc, const QString &habitId, qint64 slot) {
    for (const auto &value : doc.value(QStringLiteral("habitMarks")).toArray()) {
        const auto mark = value.toObject();
        if (mark.value(QStringLiteral("habitId")).toString() == habitId &&
            static_cast<qint64>(mark.value(QStringLiteral("slotAt")).toDouble()) == slot &&
            mark.value(QStringLiteral("done")).toBool())
            return true;
    }
    return false;
}

QString habitPhrase(const QJsonObject &habit) {
    const QString name = habit.value(QStringLiteral("name")).toString();
    const QString kind = habit.value(QStringLiteral("kind")).toString();
    const auto times = habit.value(QStringLiteral("times")).toArray();
    const int minute = times.isEmpty() ? 8 * 60 : times.first().toInt();
    if (kind == QLatin1String("daily"))
        return minute == 8 * 60 ? QStringLiteral("%1 daily").arg(name)
                                : QStringLiteral("%1 daily at %2").arg(name, habitMinuteLabel(minute));
    if (kind == QLatin1String("weekly")) {
        const QDate anchor = habitAnchorDate(habit);
        const QString base = QStringLiteral("%1 weekly on %2").arg(name, habitWeekdayName(anchor.dayOfWeek()));
        return minute == 8 * 60 ? base : QStringLiteral("%1 at %2").arg(base, habitMinuteLabel(minute));
    }
    if (kind == QLatin1String("monthly")) {
        const QDate anchor = habitAnchorDate(habit);
        const QString base = QStringLiteral("%1 monthly on the %2").arg(name, habitOrdinal(anchor.day()));
        return minute == 8 * 60 ? base : QStringLiteral("%1 at %2").arg(base, habitMinuteLabel(minute));
    }
    if (kind == QLatin1String("yearly")) {
        const QDate anchor = habitAnchorDate(habit);
        const QString base = QStringLiteral("%1 yearly on %2 %3").arg(name, habitShortMonthName(anchor.month())).arg(anchor.day());
        return minute == 8 * 60 ? base : QStringLiteral("%1 at %2").arg(base, habitMinuteLabel(minute));
    }
    if (kind == QLatin1String("interval")) {
        const int every = habit.value(QStringLiteral("everyMinutes")).toInt();
        const QString gap = every % 60 == 0 ? QStringLiteral("every %1 hours").arg(every / 60)
                                             : QStringLiteral("every %1 minutes").arg(every);
        return minute == 8 * 60 ? QStringLiteral("%1 %2").arg(name, gap)
                                : QStringLiteral("%1 %2 starting at %3").arg(name, gap, habitMinuteLabel(minute));
    }
    QStringList labels;
    for (const auto &value : times)
        labels.append(habitMinuteLabel(value.toInt()));
    return QStringLiteral("%1 %2").arg(name, labels.join(QStringLiteral(" and ")));
}

QJsonObject updateHabit(QJsonObject doc, const QString &id, const QJsonObject &draft, qint64 now) {
    if (id.isEmpty() || draft.isEmpty())
        return doc;
    QJsonArray habits;
    bool found = false;
    for (const auto &value : doc.value(QStringLiteral("habits")).toArray()) {
        auto habit = value.toObject();
        if (habit.value(QStringLiteral("id")).toString() == id) {
            found = true;
            habit.insert(QStringLiteral("name"), draft.value(QStringLiteral("name")));
            habit.insert(QStringLiteral("kind"), draft.value(QStringLiteral("kind")));
            habit.insert(QStringLiteral("everyMinutes"), draft.value(QStringLiteral("everyMinutes")));
            habit.insert(QStringLiteral("times"), draft.value(QStringLiteral("times")));
            if (draft.contains(QStringLiteral("startDate")))
                habit.insert(QStringLiteral("startDate"), draft.value(QStringLiteral("startDate")));
            else if (isSingleSlotHabitKind(draft.value(QStringLiteral("kind")).toString()) &&
                     draft.value(QStringLiteral("kind")).toString() == QLatin1String("daily"))
                habit.remove(QStringLiteral("startDate"));
            if (draft.contains(QStringLiteral("remind")))
                habit.insert(QStringLiteral("remind"), draft.value(QStringLiteral("remind")));
            habit.insert(QStringLiteral("updatedAt"), now);
        }
        habits.append(habit);
    }
    if (!found)
        return doc;
    doc.insert(QStringLiteral("habits"), habits);
    return touchExported(doc, now);
}

QJsonObject addHabit(QJsonObject doc, const QJsonObject &draft, qint64 now) {
    if (draft.isEmpty())
        return doc;
    QJsonObject habit = draft;
    habit.insert(QStringLiteral("id"), newId(now));
    habit.insert(QStringLiteral("createdAt"), now);
    habit.insert(QStringLiteral("updatedAt"), now);
    habit.insert(QStringLiteral("enabled"), true);
    QJsonArray habits;
    habits.append(habit);
    for (const auto &value : doc.value(QStringLiteral("habits")).toArray())
        habits.append(value);
    doc.insert(QStringLiteral("habits"), habits);
    QJsonArray deleted;
    for (const auto &value : doc.value(QStringLiteral("deletedHabitIds")).toArray()) {
        if (value.toString() != habit.value(QStringLiteral("id")).toString())
            deleted.append(value);
    }
    doc.insert(QStringLiteral("deletedHabitIds"), deleted);
    return touchExported(doc, now);
}

QJsonObject toggleHabit(QJsonObject doc, const QString &id, qint64 slot, qint64 now) {
    if (id.isEmpty() || slot == 0)
        return doc;
    const QString markId = id + QLatin1Char(':') + QString::number(slot);
    bool done = false;
    QJsonArray marks;
    for (const auto &value : doc.value(QStringLiteral("habitMarks")).toArray()) {
        const auto mark = value.toObject();
        if (mark.value(QStringLiteral("id")).toString() == markId) {
            done = mark.value(QStringLiteral("done")).toBool();
            continue;
        }
        marks.append(mark);
    }
    QJsonObject next;
    next.insert(QStringLiteral("id"), markId);
    next.insert(QStringLiteral("habitId"), id);
    next.insert(QStringLiteral("slotAt"), slot);
    next.insert(QStringLiteral("done"), !done);
    next.insert(QStringLiteral("updatedAt"), now);
    marks.append(next);
    doc.insert(QStringLiteral("habitMarks"), marks);
    return touchExported(doc, now);
}

QJsonObject deleteHabit(QJsonObject doc, const QString &id, qint64 now) {
    QJsonArray habits;
    for (const auto &value : doc.value(QStringLiteral("habits")).toArray()) {
        if (value.toObject().value(QStringLiteral("id")).toString() != id)
            habits.append(value);
    }
    QJsonArray marks;
    for (const auto &value : doc.value(QStringLiteral("habitMarks")).toArray()) {
        if (value.toObject().value(QStringLiteral("habitId")).toString() != id)
            marks.append(value);
    }
    QJsonArray deleted = doc.value(QStringLiteral("deletedHabitIds")).toArray();
    deleted.append(id);
    doc.insert(QStringLiteral("habits"), habits);
    doc.insert(QStringLiteral("habitMarks"), marks);
    doc.insert(QStringLiteral("deletedHabitIds"), deleted);
    return touchExported(doc, now);
}

QString habitDayLabel(const QJsonObject &doc, qint64 now, const QSet<QString> &doneMarks) {
    const qint64 start = dayStartMs(now);
    const qint64 end = plusDaysMs(start, 1);
    int due = 0;
    int completed = 0;
    for (const auto &value : doc.value(QStringLiteral("habits")).toArray()) {
        const auto habit = value.toObject();
        const QString id = habit.value(QStringLiteral("id")).toString();
        for (qint64 slot : slotsOnDayRange(habit, start, end)) {
            due += 1;
            if (!doneMarks.isEmpty() && doneMarks.contains(habitMarkKey(id, slot)))
                completed += 1;
        }
    }
    const int percent = due == 0 ? 0 : (completed * 100) / due;
    return QCoreApplication::translate("Backend", "%1 of %2 · %3%").arg(completed).arg(due).arg(percent);
}

QString habitDayLabel(const QJsonObject &doc, qint64 now) {
    return habitDayLabel(doc, now, doneHabitMarkKeys(doc));
}

QVariantList habitHistory14(const QJsonObject &doc, qint64 now, const QLocale &locale, const QSet<QString> &doneMarks) {
    const qint64 todayStart = dayStartMs(now);
    const auto habitsArr = doc.value(QStringLiteral("habits")).toArray();

    struct ParsedHabitSpec {
        QString id;
        QString kind;
        qint64 created = 0;
        QDate explicitStart;
        QDate anchor;
        bool isSingleSlot = false;
        QVector<int> minutes;
    };
    QVector<ParsedHabitSpec> specs;
    specs.reserve(habitsArr.size());
    for (const auto &value : habitsArr) {
        const auto habit = value.toObject();
        if (habit.value(QStringLiteral("enabled")).isBool() && !habit.value(QStringLiteral("enabled")).toBool())
            continue;
        ParsedHabitSpec spec;
        spec.id = habit.value(QStringLiteral("id")).toString();
        spec.created = static_cast<qint64>(habit.value(QStringLiteral("createdAt")).toDouble());
        spec.kind = habit.value(QStringLiteral("kind")).toString();
        spec.explicitStart = parseHabitIsoDate(habit.value(QStringLiteral("startDate")).toString());
        spec.anchor = spec.explicitStart.isValid() ? spec.explicitStart : QDateTime::fromMSecsSinceEpoch(spec.created).date();
        if (isSingleSlotHabitKind(spec.kind)) {
            spec.isSingleSlot = true;
        } else if (spec.kind == QLatin1String("interval")) {
            spec.minutes = intervalMinutes(habit);
        } else {
            for (const auto &mv : habit.value(QStringLiteral("times")).toArray())
                spec.minutes.append(mv.toInt());
        }
        specs.append(std::move(spec));
    }

    QVariantList out;
    out.reserve(14);
    const bool hasDone = !doneMarks.isEmpty();
    qint64 start = plusDaysMs(todayStart, -13);
    for (int offset = -13; offset <= 0; ++offset) {
        const qint64 end = plusDaysMs(todayStart, offset + 1);
        const QDate date = QDateTime::fromMSecsSinceEpoch(start).date();
        int due = 0;
        int completed = 0;
        for (const auto &spec : specs) {
            if (spec.created >= end)
                continue;
            if (!habitMatchesDate(spec.kind, spec.explicitStart, spec.anchor, date))
                continue;
            if (spec.isSingleSlot) {
                due += 1;
                if (hasDone && doneMarks.contains(habitMarkKey(spec.id, start)))
                    completed += 1;
            } else {
                for (int minute : spec.minutes) {
                    const qint64 slot = start + static_cast<qint64>(minute) * 60'000;
                    if (slot >= spec.created && slot < end) {
                        due += 1;
                        if (hasDone && doneMarks.contains(habitMarkKey(spec.id, slot)))
                            completed += 1;
                    }
                }
            }
        }
        const double ratio = due > 0 ? double(completed) / double(due) : 0.0;
        const QString shortDay = locale.dayName(date.dayOfWeek(), QLocale::ShortFormat);
        out.append(QVariantMap{{QStringLiteral("label"), shortDay.left(1).toUpper()},
                               {QStringLiteral("day"), shortDay},
                               {QStringLiteral("date"), date.toString(Qt::ISODate)},
                               {QStringLiteral("completed"), completed},
                               {QStringLiteral("due"), due},
                               {QStringLiteral("ratio"), ratio},
                               {QStringLiteral("isToday"), offset == 0}});
        start = end;
    }
    return out;
}

QVariantList habitHistory14(const QJsonObject &doc, qint64 now, const QLocale &locale) {
    return habitHistory14(doc, now, locale, doneHabitMarkKeys(doc));
}

QJsonObject dueHabit(const QJsonObject &doc, qint64 now, const QSet<QString> &reminded) {
    const auto habits = doc.value(QStringLiteral("habits")).toArray();
    if (habits.isEmpty())
        return {};
    const QSet<QString> doneMarks = doneHabitMarkKeys(doc);
    const qint64 todayStart = dayStartMs(now);
    const qint64 todayEnd = plusDaysMs(todayStart, 1);
    for (const auto &value : habits) {
        const auto habit = value.toObject();
        if (habit.value(QStringLiteral("remind")).isBool() && !habit.value(QStringLiteral("remind")).toBool())
            continue;
        const auto daySlots = slotsOnDayRange(habit, todayStart, todayEnd);
        if (daySlots.isEmpty())
            continue;
        qint64 slot = 0;
        const QString kind = habit.value(QStringLiteral("kind")).toString();
        if (isSingleSlotHabitKind(kind)) {
            slot = daySlots.first();
        } else {
            for (qint64 s : daySlots) {
                if (s <= now)
                    slot = s;
            }
            if (slot == 0)
                slot = daySlots.first();
        }
        if (slot == 0)
            continue;
        const QString id = habit.value(QStringLiteral("id")).toString();
        const QString key = habitMarkKey(id, slot);
        if (doneMarks.contains(key))
            continue;
        qint64 at = slot;
        if (isSingleSlotHabitKind(kind)) {
            const auto times = habit.value(QStringLiteral("times")).toArray();
            const int minute = times.isEmpty() ? kDefaultMinute : times.first().toInt();
            at = todayStart + static_cast<qint64>(minute) * 60'000;
        }
        if (now < at)
            continue;
        if (reminded.contains(key))
            continue;
        QJsonObject due;
        due.insert(QStringLiteral("id"), id);
        due.insert(QStringLiteral("slot"), slot);
        due.insert(QStringLiteral("name"), habit.value(QStringLiteral("name")));
        due.insert(QStringLiteral("key"), key);
        due.insert(QStringLiteral("body"), habitSchedule(habit));
        return due;
    }
    return {};
}

QVector<OpmlPodcast> parsePodcastOpml(const QString &xml) {
    QVector<OpmlPodcast> out;
    if (xml.trimmed().isEmpty())
        return out;
    QXmlStreamReader reader(xml);
    QSet<QString> seen;
    while (!reader.atEnd()) {
        if (reader.readNext() != QXmlStreamReader::StartElement)
            continue;
        if (reader.name().compare(QLatin1String("outline"), Qt::CaseInsensitive) != 0)
            continue;
        QString feedUrl;
        QString textAttr;
        QString titleAttr;
        for (const auto &attr : reader.attributes()) {
            const auto name = attr.name();
            if (name.compare(QLatin1String("xmlUrl"), Qt::CaseInsensitive) == 0)
                feedUrl = attr.value().toString().trimmed();
            else if (name.compare(QLatin1String("text"), Qt::CaseInsensitive) == 0)
                textAttr = attr.value().toString().trimmed();
            else if (name.compare(QLatin1String("title"), Qt::CaseInsensitive) == 0)
                titleAttr = attr.value().toString().trimmed();
        }
        if (feedUrl.isEmpty())
            continue;
        const QUrl parsed(feedUrl);
        const QString scheme = parsed.scheme().toLower();
        if (!parsed.isValid() || (scheme != QLatin1String("http") && scheme != QLatin1String("https")) ||
            parsed.host().trimmed().isEmpty())
            continue;
        const QString key = feedUrl.toLower();
        if (seen.contains(key))
            continue;
        seen.insert(key);
        const QString title = !textAttr.isEmpty() ? textAttr : (!titleAttr.isEmpty() ? titleAttr : feedUrl);
        out.append(OpmlPodcast{title, feedUrl});
    }
    return out;
}

QString exportPodcastOpml(const QJsonObject &doc) {
    QString output;
    QXmlStreamWriter writer(&output);
    writer.setAutoFormatting(true);
    writer.writeStartDocument(QStringLiteral("1.0"));
    writer.writeStartElement(QStringLiteral("opml"));
    writer.writeAttribute(QStringLiteral("version"), QStringLiteral("2.0"));
    writer.writeStartElement(QStringLiteral("head"));
    writer.writeTextElement(QStringLiteral("title"), QStringLiteral("Builder Launcher Podcasts"));
    writer.writeEndElement(); // head
    writer.writeStartElement(QStringLiteral("body"));
    for (const auto &value : doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray()) {
        const auto show = value.toObject();
        const QString feedUrl = show.value(QStringLiteral("feedUrl")).toString().trimmed();
        if (feedUrl.isEmpty())
            continue;
        const QString title = show.value(QStringLiteral("title")).toString().trimmed();
        const QString displayTitle = title.isEmpty() ? feedUrl : title;
        writer.writeEmptyElement(QStringLiteral("outline"));
        writer.writeAttribute(QStringLiteral("text"), displayTitle);
        writer.writeAttribute(QStringLiteral("title"), displayTitle);
        writer.writeAttribute(QStringLiteral("type"), QStringLiteral("rss"));
        writer.writeAttribute(QStringLiteral("xmlUrl"), feedUrl);
    }
    writer.writeEndElement(); // body
    writer.writeEndElement(); // opml
    writer.writeEndDocument();
    return output;
}

namespace {

QString csvEscape(const QString &value) {
    if (value.contains(QLatin1Char(',')) || value.contains(QLatin1Char('"')) || value.contains(QLatin1Char('\n')) ||
        value.contains(QLatin1Char('\r'))) {
        QString escaped = value;
        escaped.replace(QLatin1Char('"'), QStringLiteral("\"\""));
        return QLatin1Char('"') + escaped + QLatin1Char('"');
    }
    return value;
}

QStringList csvSplitLine(const QString &line) {
    QStringList out;
    QString buf;
    bool quoted = false;
    for (int i = 0; i < line.size(); ++i) {
        const QChar c = line.at(i);
        if (c == QLatin1Char('"')) {
            if (quoted && i + 1 < line.size() && line.at(i + 1) == QLatin1Char('"')) {
                buf.append(QLatin1Char('"'));
                ++i;
            } else {
                quoted = !quoted;
            }
        } else if ((c == QLatin1Char(',') || c == QLatin1Char(';') || c == QLatin1Char('\t')) && !quoted) {
            out.append(buf.trimmed());
            buf.clear();
        } else {
            buf.append(c);
        }
    }
    out.append(buf.trimmed());
    return out;
}

struct CsvColumns {
    bool valid = false;
    int exchange = -1;
    int ticker = -1;
    int name = -1;
};

CsvColumns csvColumnMap(const QStringList &header) {
    CsvColumns cols;
    if (header.isEmpty())
        return cols;
    auto findCol = [&](std::initializer_list<const char *> names) -> int {
        for (int i = 0; i < header.size(); ++i) {
            const QString lower = header.at(i).trimmed().toLower();
            for (const char *want : names) {
                if (lower == QLatin1String(want))
                    return i;
            }
        }
        return -1;
    };
    const int ticker = findCol({"ticker", "symbol", "sym", "ticker symbol"});
    const int name = findCol({"name", "company", "company name", "shortname"});
    const int exchange = findCol({"exchange", "exch", "exchdisp", "market"});
    if (ticker < 0 && name < 0 && exchange < 0)
        return cols;
    if (ticker < 0 && header.size() == 1)
        return cols;
    cols.valid = true;
    cols.exchange = exchange;
    cols.ticker = ticker >= 0 ? ticker : 0;
    cols.name = name;
    return cols;
}

} // namespace

QString exportWatchlistCsv(const QJsonObject &doc) {
    QStringList rows;
    rows.append(QStringLiteral("Exchange,Ticker,Name"));
    for (const auto &value : doc.value(QStringLiteral("watchlist")).toArray()) {
        const auto item = value.toObject();
        const QString symbol = item.value(QStringLiteral("symbol")).toString().trimmed();
        if (symbol.isEmpty())
            continue;
        const QString exchange = item.value(QStringLiteral("exchange")).toString().trimmed();
        const QString name = item.value(QStringLiteral("name")).toString().trimmed();
        rows.append(csvEscape(exchange) + QLatin1Char(',') + csvEscape(symbol) + QLatin1Char(',') +
                    csvEscape(name.isEmpty() ? symbol : name));
    }
    return rows.join(QLatin1Char('\n'));
}

QVector<StockHit> parseWatchlistCsv(const QString &raw) {
    QString normalized = raw;
    normalized.replace(QStringLiteral("\r\n"), QStringLiteral("\n"));
    normalized.replace(QLatin1Char('\r'), QLatin1Char('\n'));
    QStringList lines;
    for (const QString &part : normalized.split(QLatin1Char('\n'))) {
        QString trimmed = part.trimmed();
        if (trimmed.startsWith(QChar(0xFEFF)))
            trimmed.remove(0, 1);
        trimmed = trimmed.trimmed();
        if (!trimmed.isEmpty())
            lines.append(trimmed);
    }
    if (lines.isEmpty())
        return {};
    const QStringList firstCols = csvSplitLine(lines.first());
    const CsvColumns mapped = csvColumnMap(firstCols);
    const int startRow = mapped.valid ? 1 : 0;
    QVector<StockHit> out;
    QSet<QString> seen;
    for (int i = startRow; i < lines.size(); ++i) {
        const QStringList cols = csvSplitLine(lines.at(i));
        if (cols.isEmpty())
            continue;
        StockHit hit;
        if (mapped.valid) {
            hit.symbol = (mapped.ticker >= 0 && mapped.ticker < cols.size()) ? cols.at(mapped.ticker) : QString();
            hit.name = (mapped.name >= 0 && mapped.name < cols.size()) ? cols.at(mapped.name) : QString();
            hit.exchange = (mapped.exchange >= 0 && mapped.exchange < cols.size()) ? cols.at(mapped.exchange) : QString();
        } else if (cols.size() == 1) {
            hit.symbol = cols.at(0);
            hit.name = cols.at(0);
        } else if (cols.size() == 2) {
            const QString a = cols.at(0);
            const QString b = cols.at(1);
            if (stockLooksLikeSymbol(a) && !stockLooksLikeSymbol(b)) {
                hit.symbol = a;
                hit.name = b;
            } else if (stockLooksLikeSymbol(b)) {
                hit.exchange = a;
                hit.symbol = b;
                hit.name = b;
            } else {
                hit.symbol = a;
                hit.name = b;
            }
        } else {
            hit.exchange = cols.at(0);
            hit.symbol = cols.at(1);
            hit.name = cols.at(2);
        }
        hit.symbol = hit.symbol.trimmed().toUpper();
        if (!stockLooksLikeSymbol(hit.symbol) || seen.contains(hit.symbol))
            continue;
        seen.insert(hit.symbol);
        hit.name = hit.name.trimmed().isEmpty() ? hit.symbol : hit.name.trimmed();
        hit.exchange = hit.exchange.trimmed();
        out.append(hit);
    }
    return out;
}
