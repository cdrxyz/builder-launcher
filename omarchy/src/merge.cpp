#include "merge.h"

#include <QHash>
#include <QJsonArray>
#include <QSet>
#include <QVector>
#include <algorithm>
#include <cmath>

namespace {

QJsonArray concat(const QJsonArray &a, const QJsonArray &b) {
    QJsonArray out = a;
    for (const auto &value : b)
        out.append(value);
    return out;
}

QJsonObject obj(const QJsonValue &value) {
    return value.isObject() ? value.toObject() : QJsonObject();
}

QJsonArray arr(const QJsonValue &value) {
    return value.isArray() ? value.toArray() : QJsonArray();
}

// JavaScript `value || fallback`: missing, null, false, "", and 0 all fall through.
double orNum(const QJsonValue &value, double fallback = 0) {
    if (!value.isDouble())
        return fallback;
    const double number = value.toDouble();
    return number == 0 ? fallback : number;
}

double orNum(const QJsonObject &object, const char *key, double fallback = 0) {
    return orNum(object.value(key), fallback);
}

bool isFalse(const QJsonValue &value) {
    return value.isBool() && !value.toBool();
}

bool isTrue(const QJsonValue &value) {
    return value.isBool() && value.toBool();
}

QString idOf(const QJsonObject &object, const char *key = "id") {
    const QJsonValue value = object.value(key);
    if (value.isString())
        return value.toString();
    if (value.isDouble())
        return QString::number(value.toDouble(), 'f', 0);
    return {};
}

double stamp(const QJsonObject &item) {
    return std::max({orNum(item, "updatedAt"), orNum(item, "completedAt"), orNum(item, "createdAt"),
                     orNum(item, "lastPlayedAt")});
}

QHash<QString, QJsonObject> byId(const QJsonArray &list, const char *key = "id") {
    QHash<QString, QJsonObject> map;
    for (const auto &value : list) {
        if (!value.isObject())
            continue;
        const auto item = value.toObject();
        const QString id = idOf(item, key);
        if (id.isEmpty() || map.contains(id))
            continue;
        map.insert(id, item);
    }
    return map;
}

QStringList idOrder(const QJsonArray &list, const char *key = "id") {
    QStringList order;
    QSet<QString> seen;
    for (const auto &value : list) {
        if (!value.isObject())
            continue;
        const QString id = idOf(value.toObject(), key);
        if (id.isEmpty() || seen.contains(id))
            continue;
        seen.insert(id);
        order.append(id);
    }
    return order;
}

QStringList unionOrder(const QStringList &left, const QStringList &right) {
    QStringList order = left;
    QSet<QString> seen(left.begin(), left.end());
    for (const auto &id : right) {
        if (seen.contains(id))
            continue;
        seen.insert(id);
        order.append(id);
    }
    return order;
}

QJsonObject pickOrder(const QJsonObject &x, const QJsonObject &y, const QJsonObject &content) {
    const double ax = orNum(x, "orderedAt");
    const double ay = orNum(y, "orderedAt");
    if (ax != ay)
        return ax > ay ? x : y;
    const double ox = orNum(x, "order");
    const double oy = orNum(y, "order");
    if (ox != 0 && oy == 0)
        return x;
    if (oy != 0 && ox == 0)
        return y;
    return content;
}

QJsonObject mergeItem(const QJsonObject &x, const QJsonObject &y, bool hasX, bool hasY) {
    if (!hasX)
        return y;
    if (!hasY)
        return x;
    const QJsonObject content = stamp(x) >= stamp(y) ? x : y;
    const QJsonObject orderSource = pickOrder(x, y, content);
    if (orderSource == content)
        return content;
    QJsonObject out = content;
    out.insert(QStringLiteral("order"), orNum(orderSource, "order"));
    out.insert(QStringLiteral("orderedAt"), orNum(orderSource, "orderedAt"));
    return out;
}

QJsonArray mergeItemList(const QJsonArray &a, const QJsonArray &b) {
    const auto left = byId(a);
    const auto right = byId(b);
    QJsonArray out;
    for (const auto &id : unionOrder(idOrder(a), idOrder(b))) {
        out.append(mergeItem(left.value(id), right.value(id), left.contains(id), right.contains(id)));
    }
    return out;
}

bool isTodo(const QJsonObject &item) {
    return item.value(QStringLiteral("kind")).toString().compare(QLatin1String("todo"), Qt::CaseInsensitive) == 0;
}

bool isDone(const QJsonObject &item) {
    return !item.value(QStringLiteral("completedAt")).isUndefined() && !item.value(QStringLiteral("completedAt")).isNull();
}

bool isOpenTodo(const QJsonObject &item) {
    return isTodo(item) && !isDone(item);
}

QString itemListId(const QJsonObject &item) {
    const QJsonValue value = item.value(QStringLiteral("listId"));
    return value.isString() ? value.toString() : QString();
}

double taskRank(const QJsonObject &item) {
    const double order = orNum(item, "order");
    return order != 0 ? order : orNum(item, "createdAt");
}

QJsonArray alignOpenOrder(const QJsonArray &leftList, const QJsonArray &rightList, const QJsonArray &merged) {
    QSet<QString> leftIds;
    QSet<QString> rightIds;
    for (const auto &id : idOrder(leftList))
        leftIds.insert(id);
    for (const auto &id : idOrder(rightList))
        rightIds.insert(id);

    QHash<QString, QVector<QJsonObject>> groups;
    QStringList groupKeys;
    for (const auto &value : merged) {
        const auto item = value.toObject();
        if (!isOpenTodo(item))
            continue;
        const QString lid = itemListId(item);
        if (!groups.contains(lid))
            groupKeys.append(lid);
        groups[lid].append(item);
    }

    QHash<QString, double> updates;
    for (const auto &lid : groupKeys) {
        const auto &group = groups[lid];
        QVector<QJsonObject> shared;
        QVector<QJsonObject> unseen;
        for (const auto &item : group) {
            const QString id = idOf(item);
            const bool onLeft = leftIds.contains(id);
            const bool onRight = rightIds.contains(id);
            if (onLeft && onRight)
                shared.append(item);
            else if (onLeft != onRight)
                unseen.append(item);
        }
        if (shared.isEmpty() || unseen.isEmpty())
            continue;
        double maxShared = taskRank(shared.first());
        for (const auto &item : shared)
            maxShared = std::max(maxShared, taskRank(item));
        QVector<QJsonObject> need;
        for (const auto &item : unseen) {
            if (!(orNum(item, "orderedAt") > 0) && taskRank(item) <= maxShared)
                need.append(item);
        }
        std::stable_sort(need.begin(), need.end(), [](const QJsonObject &a, const QJsonObject &b) {
            return orNum(a, "createdAt") < orNum(b, "createdAt");
        });
        for (int index = 0; index < need.size(); ++index)
            updates.insert(idOf(need.at(index)), maxShared + 1 + index);
    }

    QVector<QJsonObject> lifted;
    lifted.reserve(merged.size());
    for (const auto &value : merged) {
        auto item = value.toObject();
        const auto found = updates.constFind(idOf(item));
        if (found != updates.constEnd())
            item.insert(QStringLiteral("order"), found.value());
        lifted.append(item);
    }

    QVector<QJsonObject> openLifted;
    QVector<QJsonObject> restLifted;
    for (const auto &item : lifted) {
        if (isOpenTodo(item))
            openLifted.append(item);
        else
            restLifted.append(item);
    }
    std::stable_sort(openLifted.begin(), openLifted.end(), [](const QJsonObject &a, const QJsonObject &b) {
        return taskRank(a) > taskRank(b);
    });

    QJsonArray out;
    for (const auto &item : openLifted)
        out.append(item);
    for (const auto &item : restLifted)
        out.append(item);
    return out;
}

QJsonObject mergeAlarm(const QJsonObject &x, const QJsonObject &y) {
    const double last = std::max(orNum(x, "lastFiredAt"), orNum(y, "lastFiredAt"));
    const double sx = orNum(x, "updatedAt");
    const double sy = orNum(y, "updatedAt");
    QJsonObject base = x;
    if (sy > sx)
        base = y;
    else if (sx > sy)
        base = x;
    else if (isFalse(x.value(QStringLiteral("enabled"))) && !isFalse(y.value(QStringLiteral("enabled"))))
        base = x;
    else if (isFalse(y.value(QStringLiteral("enabled"))) && !isFalse(x.value(QStringLiteral("enabled"))))
        base = y;
    const double snooze = isFalse(base.value(QStringLiteral("enabled")))
                              ? 0
                              : sx != sy ? orNum(base, "snoozeUntil")
                                         : std::max(orNum(x, "snoozeUntil"), orNum(y, "snoozeUntil"));
    const double fired = std::max({last, sx, sy});
    QJsonObject out = base;
    out.insert(QStringLiteral("lastFiredAt"), last == 0 ? QJsonValue(QJsonValue::Null) : QJsonValue(last));
    out.insert(QStringLiteral("snoozeUntil"), snooze > fired ? QJsonValue(snooze) : QJsonValue(QJsonValue::Null));
    return out;
}

QJsonArray mergeAlarms(const QJsonArray &a, const QJsonArray &b) {
    const auto left = byId(a);
    const auto right = byId(b);
    QJsonArray out;
    for (const auto &id : unionOrder(idOrder(a), idOrder(b))) {
        if (!left.contains(id))
            out.append(right.value(id));
        else if (!right.contains(id))
            out.append(left.value(id));
        else
            out.append(mergeAlarm(left.value(id), right.value(id)));
    }
    return out;
}

QJsonArray mergeById(const QJsonArray &a, const QJsonArray &b) {
    const auto left = byId(a);
    const auto right = byId(b);
    QJsonArray out;
    for (const auto &id : unionOrder(idOrder(a), idOrder(b))) {
        if (!left.contains(id))
            out.append(right.value(id));
        else if (!right.contains(id))
            out.append(left.value(id));
        else
            out.append(stamp(left.value(id)) >= stamp(right.value(id)) ? left.value(id) : right.value(id));
    }
    return out;
}

QJsonObject mergeStampMap(const QJsonValue &a, const QJsonValue &b, bool upper = false, bool lower = false) {
    QJsonObject out;
    const QJsonObject objs[2] = {obj(a), obj(b)};
    for (const auto &src : objs) {
        for (auto it = src.begin(); it != src.end(); ++it) {
            QString key = it.key();
            if (upper)
                key = key.toUpper();
            else if (lower)
                key = key.toLower();
            const double val = orNum(it.value());
            if (key.isEmpty() || !std::isfinite(val) || val <= 0)
                continue;
            const double prev = orNum(out.value(key));
            if (val > prev)
                out.insert(key, val);
        }
    }
    return out;
}

struct WatchMerge {
    QJsonArray watchlist;
    QJsonObject deletedWatchAt;
};

WatchMerge mergeWatch(const QJsonArray &a, const QJsonArray &b, bool preferA, const QJsonValue &aDel, const QJsonValue &bDel) {
    QJsonObject deletedWatchAt = mergeStampMap(aDel, bDel, true, false);
    QStringList order;
    QHash<QString, QJsonObject> bySymbol;
    const QJsonArray lists[2] = {preferA ? a : b, preferA ? b : a};
    for (const auto &list : lists) {
        for (const auto &value : list) {
            if (!value.isObject())
                continue;
            const auto item = value.toObject();
            const QString symbol = item.value(QStringLiteral("symbol")).toString().toUpper();
            if (symbol.isEmpty())
                continue;
            if (!bySymbol.contains(symbol)) {
                order.append(symbol);
                bySymbol.insert(symbol, item);
            } else if (orNum(item, "addedAt") > orNum(bySymbol.value(symbol), "addedAt")) {
                bySymbol.insert(symbol, item);
            }
        }
    }
    QJsonArray out;
    for (const auto &symbol : order) {
        const auto item = bySymbol.value(symbol);
        const double delAt = orNum(deletedWatchAt.value(symbol));
        if (delAt > 0) {
            if (orNum(item, "addedAt") > delAt) {
                deletedWatchAt.remove(symbol);
                out.append(item);
            }
            continue;
        }
        out.append(item);
    }
    return {out, deletedWatchAt};
}

struct ShowMerge {
    QJsonArray shows;
    QJsonObject deletedShowAt;
    QSet<QString> droppedShows;
};

ShowMerge mergeShows(const QJsonArray &a, const QJsonArray &b, const QJsonValue &aDel, const QJsonValue &bDel) {
    QJsonObject deletedShowAt = mergeStampMap(aDel, bDel, false, true);
    QStringList order;
    QHash<QString, QJsonObject> map;
    for (const auto &value : concat(a, b)) {
        if (!value.isObject())
            continue;
        const auto show = value.toObject();
        const QString key = show.value(QStringLiteral("feedUrl")).toString().toLower();
        if (key.isEmpty())
            continue;
        const bool known = map.contains(key);
        const auto prev = map.value(key);
        if (!known || orNum(show, "subscribedAt") >= orNum(prev, "subscribedAt"))
            map.insert(key, show);
        if (!known)
            order.append(key);
    }
    QJsonArray out;
    QSet<QString> dropped;
    for (const auto &key : order) {
        const auto show = map.value(key);
        const double delAt = orNum(deletedShowAt.value(key));
        if (delAt > 0) {
            if (orNum(show, "subscribedAt") > delAt) {
                deletedShowAt.remove(key);
                out.append(show);
            } else {
                dropped.insert(key);
            }
            continue;
        }
        out.append(show);
    }
    for (auto it = deletedShowAt.begin(); it != deletedShowAt.end(); ++it)
        dropped.insert(it.key());
    return {out, deletedShowAt, dropped};
}

QJsonObject mergeProgressRow(const QJsonObject &prev, const QJsonObject &row) {
    const double nextAt = orNum(row, "lastPlayedAt");
    const double prevAt = orNum(prev, "lastPlayedAt");
    QJsonObject chosen = prev;
    if (nextAt > prevAt)
        chosen = row;
    else if (nextAt < prevAt)
        chosen = prev;
    else if (isTrue(row.value(QStringLiteral("skipped"))) != isTrue(prev.value(QStringLiteral("skipped"))))
        chosen = isTrue(row.value(QStringLiteral("skipped"))) ? row : prev;
    else
        chosen = row;
    const double savedAt = std::max({orNum(chosen, "savedAt"), orNum(prev, "savedAt"), orNum(row, "savedAt")});
    if (savedAt == orNum(chosen, "savedAt"))
        return chosen;
    QJsonObject out = chosen;
    out.insert(QStringLiteral("savedAt"), savedAt);
    return out;
}

QJsonArray mergeProgress(const QJsonArray &a, const QJsonArray &b) {
    QStringList order;
    QHash<QString, QJsonObject> map;
    for (const auto &value : concat(a, b)) {
        if (!value.isObject())
            continue;
        const auto row = value.toObject();
        const QString id = idOf(row, "episodeId");
        if (id.isEmpty())
            continue;
        if (!map.contains(id)) {
            map.insert(id, row);
            order.append(id);
            continue;
        }
        map.insert(id, mergeProgressRow(map.value(id), row));
    }
    QJsonArray out;
    for (const auto &id : order)
        out.append(map.value(id));
    return out;
}

QJsonObject mergeEpisode(const QJsonObject &x, const QJsonObject &y, bool hasX, bool hasY) {
    if (!hasX)
        return y;
    if (!hasY)
        return x;
    const bool xNewer = orNum(x, "pubDate") >= orNum(y, "pubDate");
    const QJsonObject newer = xNewer ? x : y;
    const QJsonObject older = xNewer ? y : x;
    QJsonObject out = older;
    for (auto it = newer.begin(); it != newer.end(); ++it)
        out.insert(it.key(), it.value());
    auto keep = [](const QJsonObject &first, const QJsonObject &second, const char *key) {
        const QString value = first.value(QLatin1String(key)).toString();
        return value.isEmpty() ? second.value(QLatin1String(key)).toString() : value;
    };
    out.insert(QStringLiteral("description"), keep(newer, older, "description"));
    out.insert(QStringLiteral("title"), keep(newer, older, "title"));
    out.insert(QStringLiteral("enclosureUrl"), keep(newer, older, "enclosureUrl"));
    out.insert(QStringLiteral("durationMs"), std::max(orNum(newer, "durationMs"), orNum(older, "durationMs")));
    return out;
}

QJsonArray mergeEpisodes(const QJsonArray &a, const QJsonArray &b) {
    const auto left = byId(a);
    const auto right = byId(b);
    QJsonArray out;
    for (const auto &id : unionOrder(idOrder(a), idOrder(b)))
        out.append(mergeEpisode(left.value(id), right.value(id), left.contains(id), right.contains(id)));
    return out;
}

QJsonObject mergePods(const QJsonValue &a, const QJsonValue &b, bool preferA = true) {
    const auto left = obj(a);
    const auto right = obj(b);
    const auto newer = preferA ? left : right;
    const auto older = preferA ? right : left;
    const auto showMerge = mergeShows(arr(left.value(QStringLiteral("shows"))), arr(right.value(QStringLiteral("shows"))),
                                      left.value(QStringLiteral("deletedShowAt")), right.value(QStringLiteral("deletedShowAt")));
    QJsonArray episodes;
    for (const auto &value : mergeEpisodes(arr(left.value(QStringLiteral("episodes"))), arr(right.value(QStringLiteral("episodes"))))) {
        const auto ep = value.toObject();
        const QString key = ep.value(QStringLiteral("showId")).toString(ep.value(QStringLiteral("feedUrl")).toString()).toLower();
        if (!key.isEmpty() && showMerge.droppedShows.contains(key))
            continue;
        episodes.append(ep);
    }
    QJsonObject out;
    out.insert(QStringLiteral("shows"), showMerge.shows);
    out.insert(QStringLiteral("episodes"), episodes);
    out.insert(QStringLiteral("progress"),
               mergeProgress(arr(left.value(QStringLiteral("progress"))), arr(right.value(QStringLiteral("progress")))));
    out.insert(QStringLiteral("cacheBytes"), std::max(orNum(left, "cacheBytes"), orNum(right, "cacheBytes")));
    out.insert(QStringLiteral("deletedShowAt"), showMerge.deletedShowAt);
    const auto speedVal = !newer.value(QStringLiteral("playbackSpeed")).isUndefined() && !newer.value(QStringLiteral("playbackSpeed")).isNull()
                              ? newer.value(QStringLiteral("playbackSpeed"))
                              : older.value(QStringLiteral("playbackSpeed"));
    if (!speedVal.isUndefined() && !speedVal.isNull())
        out.insert(QStringLiteral("playbackSpeed"), speedVal);
    const auto skipVal = !newer.value(QStringLiteral("skipSilence")).isUndefined() && !newer.value(QStringLiteral("skipSilence")).isNull()
                             ? newer.value(QStringLiteral("skipSilence"))
                             : older.value(QStringLiteral("skipSilence"));
    if (!skipVal.isUndefined() && !skipVal.isNull())
        out.insert(QStringLiteral("skipSilence"), skipVal);
    return out;
}

QJsonObject mergeArticle(const QJsonObject &prev, const QJsonObject &item, bool hasPrev) {
    if (!hasPrev)
        return item;
    const bool itemNewer = orNum(item, "addedAt") >= orNum(prev, "addedAt");
    const QJsonObject newer = itemNewer ? item : prev;
    const QJsonObject older = itemNewer ? prev : item;
    const QString itemText = item.value(QStringLiteral("text")).toString();
    const QString prevText = prev.value(QStringLiteral("text")).toString();
    const QString text = itemText.size() >= prevText.size() ? itemText : prevText;
    QJsonObject out = newer;
    auto keep = [](const QJsonObject &first, const QJsonObject &second, const char *key) {
        const QString value = first.value(QLatin1String(key)).toString();
        return value.isEmpty() ? second.value(QLatin1String(key)).toString() : value;
    };
    out.insert(QStringLiteral("title"), keep(newer, older, "title"));
    out.insert(QStringLiteral("publication"), keep(newer, older, "publication"));
    out.insert(QStringLiteral("text"), text.isEmpty() ? older.value(QStringLiteral("text")).toString() : text);
    return out;
}

QJsonObject mergeReadProgress(const QJsonObject &prev, const QJsonObject &row, bool hasPrev) {
    if (!hasPrev)
        return row;
    const double nextAt = orNum(row, "updatedAt");
    const double prevAt = orNum(prev, "updatedAt");
    if (nextAt > prevAt)
        return row;
    if (nextAt < prevAt)
        return prev;
    return orNum(row, "positionMs") >= orNum(prev, "positionMs") ? row : prev;
}

QStringList restoredIds(const QJsonObject &doc) {
    const auto bag = obj(doc.value(QStringLiteral("reads")));
    QSet<QString> deleted;
    for (const auto &value : arr(bag.value(QStringLiteral("deletedIds"))))
        deleted.insert(value.toString());
    QStringList ids;
    for (const auto &value : arr(bag.value(QStringLiteral("articles")))) {
        const QString id = idOf(value.toObject());
        if (!id.isEmpty() && !deleted.contains(id))
            ids.append(id);
    }
    return ids;
}

QJsonObject mergeReads(const QJsonValue &a, const QJsonValue &b, const QSet<QString> &restored, bool preferA = true) {
    const auto left = obj(a);
    const auto right = obj(b);
    QJsonObject deletedAt = mergeStampMap(left.value(QStringLiteral("deletedAt")), right.value(QStringLiteral("deletedAt")));
    QStringList rawLegacyOrder;
    QSet<QString> rawLegacy;
    for (const auto &value : concat(arr(left.value(QStringLiteral("deletedIds"))), arr(right.value(QStringLiteral("deletedIds"))))) {
        const QString id = value.isString() ? value.toString() : value.toVariant().toString();
        if (id.isEmpty() || rawLegacy.contains(id))
            continue;
        rawLegacy.insert(id);
        rawLegacyOrder.append(id);
    }

    QStringList candOrder;
    QHash<QString, QJsonObject> candidates;
    for (const auto &value : concat(arr(left.value(QStringLiteral("articles"))), arr(right.value(QStringLiteral("articles"))))) {
        if (!value.isObject())
            continue;
        const auto item = value.toObject();
        const QString id = idOf(item);
        if (id.isEmpty())
            continue;
        const bool known = candidates.contains(id);
        candidates.insert(id, mergeArticle(candidates.value(id), item, known));
        if (!known)
            candOrder.append(id);
    }

    QStringList articleOrder;
    QHash<QString, QJsonObject> articles;
    QSet<QString> drop;
    for (const auto &id : candOrder) {
        const auto item = candidates.value(id);
        const double delAt = orNum(deletedAt.value(id));
        if (delAt > 0) {
            if (orNum(item, "addedAt") > delAt) {
                deletedAt.remove(id);
                rawLegacy.remove(id);
                articles.insert(id, item);
                articleOrder.append(id);
            } else {
                drop.insert(id);
            }
            continue;
        }
        if (rawLegacy.contains(id) && !restored.contains(id)) {
            drop.insert(id);
            continue;
        }
        rawLegacy.remove(id);
        articles.insert(id, item);
        articleOrder.append(id);
    }

    std::stable_sort(articleOrder.begin(), articleOrder.end(), [&](const QString &x, const QString &y) {
        return orNum(articles.value(x), "addedAt") > orNum(articles.value(y), "addedAt");
    });

    QStringList deletedIds;
    QSet<QString> seenDelete;
    for (auto it = deletedAt.begin(); it != deletedAt.end(); ++it) {
        if (!seenDelete.contains(it.key())) {
            seenDelete.insert(it.key());
            deletedIds.append(it.key());
            drop.insert(it.key());
        }
    }
    for (const auto &id : rawLegacyOrder) {
        if (rawLegacy.contains(id) && !articles.contains(id) && !restored.contains(id) && !seenDelete.contains(id)) {
            seenDelete.insert(id);
            deletedIds.append(id);
            drop.insert(id);
        }
    }

    QStringList progressOrder;
    QHash<QString, QJsonObject> progress;
    for (const auto &value : concat(arr(left.value(QStringLiteral("progress"))), arr(right.value(QStringLiteral("progress"))))) {
        if (!value.isObject())
            continue;
        const auto row = value.toObject();
        const QString id = idOf(row, "articleId");
        if (id.isEmpty() || drop.contains(id) || !articles.contains(id))
            continue;
        const bool known = progress.contains(id);
        progress.insert(id, mergeReadProgress(progress.value(id), row, known));
        if (!known)
            progressOrder.append(id);
    }

    QJsonArray articleList;
    for (const auto &id : articleOrder)
        articleList.append(articles.value(id));
    QJsonArray progressList;
    for (const auto &id : progressOrder)
        progressList.append(progress.value(id));
    QJsonArray deleted;
    for (const auto &id : deletedIds)
        deleted.append(id);
    QJsonObject out;
    out.insert(QStringLiteral("articles"), articleList);
    out.insert(QStringLiteral("progress"), progressList);
    out.insert(QStringLiteral("deletedIds"), deleted);
    out.insert(QStringLiteral("deletedAt"), deletedAt);
    const auto newerReads = preferA ? left : right;
    const auto olderReads = preferA ? right : left;
    const auto rSpeed = !newerReads.value(QStringLiteral("speed")).isUndefined() && !newerReads.value(QStringLiteral("speed")).isNull()
                            ? newerReads.value(QStringLiteral("speed"))
                            : olderReads.value(QStringLiteral("speed"));
    if (!rSpeed.isUndefined() && !rSpeed.isNull())
        out.insert(QStringLiteral("speed"), rSpeed);
    const auto rVoice = !newerReads.value(QStringLiteral("voice")).isUndefined() && !newerReads.value(QStringLiteral("voice")).isNull()
                            ? newerReads.value(QStringLiteral("voice"))
                            : olderReads.value(QStringLiteral("voice"));
    if (!rVoice.isUndefined() && !rVoice.isNull())
        out.insert(QStringLiteral("voice"), rVoice);
    return out;
}

QJsonObject mergeVideoProgressRow(const QJsonObject &prev, const QJsonObject &row, bool hasPrev) {
    if (!hasPrev)
        return row;
    const double nextAt = orNum(row, "lastPlayedAt");
    const double prevAt = orNum(prev, "lastPlayedAt");
    if (nextAt > prevAt)
        return row;
    if (nextAt < prevAt)
        return prev;
    if (orNum(row, "positionMs") > orNum(prev, "positionMs"))
        return row;
    return prev;
}

QString channelFeedUrlFallback(const QString &channelId) {
    return channelId.isEmpty() ? QString() : QStringLiteral("https://www.youtube.com/feeds/videos.xml?channel_id=") + channelId;
}

QJsonObject mergeChannel(const QJsonObject &prev, const QJsonObject &item, bool hasPrev) {
    if (!hasPrev)
        return item;
    const double prevSub = orNum(prev, "subscribedAt");
    const double itemSub = orNum(item, "subscribedAt");
    const double prevChk = orNum(prev, "lastCheckedAt");
    const double itemChk = orNum(item, "lastCheckedAt");
    const bool pickItem = (itemSub > prevSub) || (itemSub == prevSub && itemChk >= prevChk);
    const QJsonObject &chosen = pickItem ? item : prev;
    const QJsonObject &other = pickItem ? prev : item;
    const double maxChecked = std::max(prevChk, itemChk);
    const QString chosenId = idOf(chosen, "channelId");
    const QString id = chosenId.isEmpty() ? idOf(other, "channelId") : chosenId;
    QJsonObject out = other;
    for (auto it = chosen.begin(); it != chosen.end(); ++it)
        out.insert(it.key(), it.value());
    auto keep = [](const QJsonObject &first, const QJsonObject &second, const char *key) {
        const QString value = first.value(QLatin1String(key)).toString();
        return value.isEmpty() ? second.value(QLatin1String(key)).toString() : value;
    };
    out.insert(QStringLiteral("channelId"), id);
    out.insert(QStringLiteral("title"), keep(chosen, other, "title"));
    const QString feed = keep(chosen, other, "feedUrl");
    out.insert(QStringLiteral("feedUrl"), feed.isEmpty() ? channelFeedUrlFallback(id) : feed);
    out.insert(QStringLiteral("subscribedAt"), std::max(prevSub, itemSub));
    if (maxChecked > 0)
        out.insert(QStringLiteral("lastCheckedAt"), maxChecked);
    else
        out.remove(QStringLiteral("lastCheckedAt"));
    return out;
}

QJsonObject mergeVideos(const QJsonValue &a, const QJsonValue &b, const QStringList &restoredList,
                        const QStringList &restoredChannelList = {}) {
    QSet<QString> restored(restoredList.begin(), restoredList.end());
    const auto left = obj(a);
    const auto right = obj(b);
    QJsonObject deletedAt = mergeStampMap(left.value(QStringLiteral("deletedAt")), right.value(QStringLiteral("deletedAt")));
    QStringList rawLegacyOrder;
    QSet<QString> rawLegacy;
    for (const auto &value : concat(arr(left.value(QStringLiteral("deletedIds"))), arr(right.value(QStringLiteral("deletedIds"))))) {
        const QString id = value.toString();
        if (id.isEmpty() || rawLegacy.contains(id))
            continue;
        rawLegacy.insert(id);
        rawLegacyOrder.append(id);
    }

    QStringList candOrder;
    QHash<QString, QJsonObject> candidates;
    for (const auto &value : concat(arr(left.value(QStringLiteral("videos"))), arr(right.value(QStringLiteral("videos"))))) {
        if (!value.isObject())
            continue;
        const auto item = value.toObject();
        const QString id = idOf(item);
        if (id.isEmpty())
            continue;
        const bool known = candidates.contains(id);
        if (!known || orNum(item, "addedAt") >= orNum(candidates.value(id), "addedAt"))
            candidates.insert(id, item);
        if (!known)
            candOrder.append(id);
    }

    QStringList order;
    QHash<QString, QJsonObject> videos;
    for (const auto &id : candOrder) {
        const auto item = candidates.value(id);
        const double delAt = orNum(deletedAt.value(id));
        if (delAt > 0) {
            if (orNum(item, "addedAt") > delAt) {
                deletedAt.remove(id);
                rawLegacy.remove(id);
                videos.insert(id, item);
                order.append(id);
            }
            continue;
        }
        if (rawLegacy.contains(id) && !restored.contains(id))
            continue;
        rawLegacy.remove(id);
        videos.insert(id, item);
        order.append(id);
    }
    std::stable_sort(order.begin(), order.end(), [&](const QString &x, const QString &y) {
        return orNum(videos.value(x), "addedAt") > orNum(videos.value(y), "addedAt");
    });

    QStringList deletedIds;
    QSet<QString> seenDelete;
    for (auto it = deletedAt.begin(); it != deletedAt.end(); ++it) {
        if (!seenDelete.contains(it.key())) {
            seenDelete.insert(it.key());
            deletedIds.append(it.key());
        }
    }
    for (const auto &id : rawLegacyOrder) {
        if (rawLegacy.contains(id) && !videos.contains(id) && !restored.contains(id) && !seenDelete.contains(id)) {
            seenDelete.insert(id);
            deletedIds.append(id);
        }
    }

    QStringList progressOrder;
    QHash<QString, QJsonObject> progress;
    for (const auto &value : concat(arr(left.value(QStringLiteral("progress"))), arr(right.value(QStringLiteral("progress"))))) {
        if (!value.isObject())
            continue;
        const auto row = value.toObject();
        const QString id = idOf(row, "videoId");
        if (id.isEmpty() || !videos.contains(id))
            continue;
        const bool known = progress.contains(id);
        progress.insert(id, mergeVideoProgressRow(progress.value(id), row, known));
        if (!known)
            progressOrder.append(id);
    }

    QSet<QString> restoredChannels(restoredChannelList.begin(), restoredChannelList.end());
    QJsonObject deletedChannelsAt =
        mergeStampMap(left.value(QStringLiteral("deletedChannelsAt")), right.value(QStringLiteral("deletedChannelsAt")));
    QStringList rawLegacyChOrder;
    QSet<QString> rawLegacyCh;
    for (const auto &value :
         concat(arr(left.value(QStringLiteral("deletedChannelIds"))), arr(right.value(QStringLiteral("deletedChannelIds"))))) {
        const QString id = value.toString();
        if (id.isEmpty() || rawLegacyCh.contains(id))
            continue;
        rawLegacyCh.insert(id);
        rawLegacyChOrder.append(id);
    }

    QStringList chCandOrder;
    QHash<QString, QJsonObject> chCandidates;
    for (const auto &value : concat(arr(left.value(QStringLiteral("channels"))), arr(right.value(QStringLiteral("channels"))))) {
        if (!value.isObject())
            continue;
        const auto item = value.toObject();
        const QString id = idOf(item, "channelId").trimmed();
        if (id.isEmpty())
            continue;
        const bool known = chCandidates.contains(id);
        chCandidates.insert(id, mergeChannel(chCandidates.value(id), item, known));
        if (!known)
            chCandOrder.append(id);
    }

    QStringList chOrder;
    QHash<QString, QJsonObject> channels;
    for (const auto &id : chCandOrder) {
        const auto item = chCandidates.value(id);
        const double delAt = orNum(deletedChannelsAt.value(id));
        if (delAt > 0) {
            if (orNum(item, "subscribedAt") > delAt) {
                deletedChannelsAt.remove(id);
                rawLegacyCh.remove(id);
                channels.insert(id, item);
                chOrder.append(id);
            }
            continue;
        }
        if (rawLegacyCh.contains(id) && !restoredChannels.contains(id))
            continue;
        rawLegacyCh.remove(id);
        channels.insert(id, item);
        chOrder.append(id);
    }
    std::stable_sort(chOrder.begin(), chOrder.end(), [&](const QString &x, const QString &y) {
        const double sx = orNum(channels.value(x), "subscribedAt");
        const double sy = orNum(channels.value(y), "subscribedAt");
        if (sx != sy)
            return sx > sy;
        return x < y;
    });

    QStringList deletedChannelIds;
    QSet<QString> seenChDelete;
    for (auto it = deletedChannelsAt.begin(); it != deletedChannelsAt.end(); ++it) {
        if (!seenChDelete.contains(it.key())) {
            seenChDelete.insert(it.key());
            deletedChannelIds.append(it.key());
        }
    }
    for (const auto &id : rawLegacyChOrder) {
        if (rawLegacyCh.contains(id) && !channels.contains(id) && !restoredChannels.contains(id) && !seenChDelete.contains(id)) {
            seenChDelete.insert(id);
            deletedChannelIds.append(id);
        }
    }
    std::sort(deletedChannelIds.begin(), deletedChannelIds.end());

    QJsonArray list;
    for (const auto &id : order)
        list.append(videos.value(id));
    QJsonArray progressList;
    for (const auto &id : progressOrder)
        progressList.append(progress.value(id));
    QJsonArray deleted;
    for (const auto &id : deletedIds)
        deleted.append(id);
    QJsonArray channelList;
    for (const auto &id : chOrder)
        channelList.append(channels.value(id));
    QJsonArray deletedChannels;
    for (const auto &id : deletedChannelIds)
        deletedChannels.append(id);
    QJsonObject out;
    out.insert(QStringLiteral("videos"), list);
    out.insert(QStringLiteral("progress"), progressList);
    out.insert(QStringLiteral("deletedIds"), deleted);
    out.insert(QStringLiteral("deletedAt"), deletedAt);
    out.insert(QStringLiteral("channels"), channelList);
    out.insert(QStringLiteral("deletedChannelIds"), deletedChannels);
    out.insert(QStringLiteral("deletedChannelsAt"), deletedChannelsAt);
    return out;
}

QJsonObject pickPinChange(const QJsonObject &prev, const QJsonObject &change, bool hasPrev) {
    if (!hasPrev)
        return change;
    const double at = orNum(change, "at");
    const double prevAt = orNum(prev, "at");
    if (at > prevAt)
        return change;
    if (at < prevAt)
        return prev;
    if (isFalse(change.value(QStringLiteral("pinned"))))
        return change;
    if (isFalse(prev.value(QStringLiteral("pinned"))))
        return prev;
    return change;
}

struct PinMerge {
    QJsonArray pins;
    QJsonArray pinChanges;
};

PinMerge mergePins(const QJsonArray &aPins, const QJsonArray &bPins, const QJsonArray &aChanges, const QJsonArray &bChanges) {
    QStringList changeOrder;
    QHash<QString, QJsonObject> latest;
    for (const auto &value : concat(aChanges, bChanges)) {
        if (!value.isObject())
            continue;
        const auto change = value.toObject();
        const QString key = change.value(QStringLiteral("packageName")).toString();
        if (key.isEmpty())
            continue;
        const bool known = latest.contains(key);
        latest.insert(key, pickPinChange(latest.value(key), change, known));
        if (!known)
            changeOrder.append(key);
    }
    QJsonArray pins;
    QSet<QString> seen;
    for (const auto &value : concat(aPins, bPins)) {
        const QString key = value.toString();
        const auto change = latest.value(key);
        if (latest.contains(key) && isFalse(change.value(QStringLiteral("pinned"))))
            continue;
        if (key.isEmpty() || seen.contains(key))
            continue;
        seen.insert(key);
        pins.append(value);
    }
    for (const auto &key : changeOrder) {
        const auto change = latest.value(key);
        if (isTrue(change.value(QStringLiteral("pinned"))) && !seen.contains(key)) {
            seen.insert(key);
            pins.append(change.value(QStringLiteral("packageName")));
        }
    }
    QJsonArray changes;
    for (const auto &key : changeOrder)
        changes.append(latest.value(key));
    return {pins, changes};
}

QJsonArray uniqueValues(const QJsonArray &list) {
    QJsonArray out;
    QSet<QString> seen;
    for (const auto &value : list) {
        const QString key = value.toVariant().toString();
        if (seen.contains(key))
            continue;
        seen.insert(key);
        out.append(value);
    }
    return out;
}

QJsonObject mergeSettings(const QJsonValue &olderValue, const QJsonValue &newerValue) {
    const auto previous = obj(olderValue);
    const auto incoming = obj(newerValue);
    QJsonObject merged = previous;
    for (auto it = incoming.begin(); it != incoming.end(); ++it)
        merged.insert(it.key(), it.value());
    const QStringList keys = {QStringLiteral("apiKey"), QStringLiteral("oauthAccess"), QStringLiteral("oauthRefresh"),
                              QStringLiteral("oauthAccount"), QStringLiteral("oauthExpiresAtEpochMs")};
    const QString prevProvider = previous.value(QStringLiteral("provider")).toString().trimmed().toUpper();
    const QString nextProvider = incoming.value(QStringLiteral("provider")).toString().trimmed().toUpper();
    const bool providerChanged = !prevProvider.isEmpty() && !nextProvider.isEmpty() && prevProvider != nextProvider;
    if (providerChanged) {
        for (const auto &key : keys) {
            if (!incoming.contains(key))
                merged.remove(key);
        }
        return merged;
    }
    for (const auto &key : keys) {
        const auto incomingValue = incoming.value(key);
        const bool blank = incomingValue.isUndefined() || incomingValue.isNull() ||
                           (incomingValue.isString() && incomingValue.toString().isEmpty()) ||
                           (key == QLatin1String("oauthExpiresAtEpochMs") && incomingValue.isDouble() && incomingValue.toDouble() == 0);
        if (!blank)
            continue;
        const auto kept = previous.value(key);
        if (kept.isUndefined() || kept.isNull()) {
            if (incomingValue.isUndefined())
                merged.remove(key);
            else
                merged.insert(key, incomingValue);
        } else {
            merged.insert(key, kept);
        }
    }
    return merged;
}

QJsonArray slimWatch(const QJsonArray &list) {
    QJsonArray out;
    for (const auto &value : list) {
        if (!value.isObject())
            continue;
        const auto item = value.toObject();
        QJsonObject slim;
        slim.insert(QStringLiteral("symbol"), item.value(QStringLiteral("symbol")));
        const QString name = item.value(QStringLiteral("name")).toString();
        slim.insert(QStringLiteral("name"), name.isEmpty() ? item.value(QStringLiteral("symbol")) : QJsonValue(name));
        slim.insert(QStringLiteral("addedAt"), orNum(item, "addedAt"));
        slim.insert(QStringLiteral("exchange"), item.value(QStringLiteral("exchange")).toString());
        out.append(slim);
    }
    return out;
}

QStringList videoIds(const QJsonObject &doc) {
    const auto bag = obj(doc.value(QStringLiteral("videos")));
    QSet<QString> deleted;
    for (const auto &value : arr(bag.value(QStringLiteral("deletedIds"))))
        deleted.insert(value.toString());
    QStringList ids;
    for (const auto &value : arr(bag.value(QStringLiteral("videos")))) {
        const QString id = idOf(value.toObject());
        if (!id.isEmpty() && !deleted.contains(id))
            ids.append(id);
    }
    return ids;
}

QStringList videoChannelIds(const QJsonObject &doc) {
    const auto bag = obj(doc.value(QStringLiteral("videos")));
    QSet<QString> deleted;
    for (const auto &value : arr(bag.value(QStringLiteral("deletedChannelIds"))))
        deleted.insert(value.toString());
    QStringList ids;
    for (const auto &value : arr(bag.value(QStringLiteral("channels")))) {
        const QString id = idOf(value.toObject(), "channelId");
        if (!id.isEmpty() && !deleted.contains(id))
            ids.append(id);
    }
    return ids;
}

bool isStampKey(const QString &key) {
    return key == QLatin1String("at") || key.endsWith(QLatin1String("At")) || key.endsWith(QLatin1String("Ms"));
}

double roundJs(double v) {
    if (!std::isfinite(v) || std::floor(v) == v)
        return v;
    return std::floor(v + 0.5);
}

QJsonObject roundStampMapValue(const QJsonObject &map) {
    QJsonObject out;
    for (auto it = map.begin(); it != map.end(); ++it) {
        if (it.value().isDouble())
            out.insert(it.key(), roundJs(it.value().toDouble()));
        else
            out.insert(it.key(), it.value());
    }
    return out;
}

QJsonValue roundStampsValue(const QJsonValue &value) {
    if (value.isArray()) {
        QJsonArray out;
        for (const auto &item : value.toArray())
            out.append(roundStampsValue(item));
        return out;
    }
    if (value.isObject()) {
        const auto object = value.toObject();
        QJsonObject out;
        for (auto it = object.begin(); it != object.end(); ++it) {
            const QString key = it.key();
            const QJsonValue val = it.value();
            if (isStampKey(key) && val.isDouble())
                out.insert(key, roundJs(val.toDouble()));
            else if (isStampKey(key) && val.isObject())
                out.insert(key, roundStampMapValue(val.toObject()));
            else if (val.isObject() || val.isArray())
                out.insert(key, roundStampsValue(val));
            else
                out.insert(key, val);
        }
        return out;
    }
    return value;
}

} // namespace

double docNum(const QJsonObject &object, const char *key) {
    return orNum(object, key);
}

QJsonObject emptyDoc(qint64 now) {
    QJsonObject doc;
    doc.insert(QStringLiteral("version"), 1);
    doc.insert(QStringLiteral("exportedAt"), double(now));
    doc.insert(QStringLiteral("items"), QJsonArray());
    doc.insert(QStringLiteral("deletedIds"), QJsonArray());
    doc.insert(QStringLiteral("taskLists"), QJsonArray());
    doc.insert(QStringLiteral("deletedTaskListIds"), QJsonArray());
    doc.insert(QStringLiteral("deletedChatIds"), QJsonArray());
    doc.insert(QStringLiteral("deletedWatchAt"), QJsonObject());
    doc.insert(QStringLiteral("deletedZoneIds"), QJsonArray());
    doc.insert(QStringLiteral("watchlist"), QJsonArray());
    QJsonObject pods;
    pods.insert(QStringLiteral("shows"), QJsonArray());
    pods.insert(QStringLiteral("episodes"), QJsonArray());
    pods.insert(QStringLiteral("progress"), QJsonArray());
    pods.insert(QStringLiteral("deletedShowAt"), QJsonObject());
    doc.insert(QStringLiteral("podcasts"), pods);
    QJsonObject reads;
    reads.insert(QStringLiteral("articles"), QJsonArray());
    reads.insert(QStringLiteral("progress"), QJsonArray());
    reads.insert(QStringLiteral("deletedIds"), QJsonArray());
    reads.insert(QStringLiteral("deletedAt"), QJsonObject());
    doc.insert(QStringLiteral("reads"), reads);
    QJsonObject videos;
    videos.insert(QStringLiteral("videos"), QJsonArray());
    videos.insert(QStringLiteral("progress"), QJsonArray());
    videos.insert(QStringLiteral("deletedIds"), QJsonArray());
    videos.insert(QStringLiteral("deletedAt"), QJsonObject());
    videos.insert(QStringLiteral("channels"), QJsonArray());
    videos.insert(QStringLiteral("deletedChannelIds"), QJsonArray());
    videos.insert(QStringLiteral("deletedChannelsAt"), QJsonObject());
    doc.insert(QStringLiteral("videos"), videos);
    doc.insert(QStringLiteral("habits"), QJsonArray());
    doc.insert(QStringLiteral("habitMarks"), QJsonArray());
    doc.insert(QStringLiteral("deletedHabitIds"), QJsonArray());
    return doc;
}

QJsonObject slimDoc(const QJsonObject &doc) {
    if (doc.isEmpty())
        return doc;
    const auto pods = obj(doc.value(QStringLiteral("podcasts")));
    const auto reads = obj(doc.value(QStringLiteral("reads")));
    const auto videos = obj(doc.value(QStringLiteral("videos")));
    QJsonArray progress;
    for (const auto &value : arr(pods.value(QStringLiteral("progress")))) {
        if (!value.isObject())
            continue;
        const auto row = value.toObject();
        if (orNum(row, "lastPlayedAt") > 0 || orNum(row, "savedAt") > 0 || isTrue(row.value(QStringLiteral("skipped"))))
            progress.append(row);
    }
    QJsonObject slimPods;
    slimPods.insert(QStringLiteral("shows"), arr(pods.value(QStringLiteral("shows"))));
    slimPods.insert(QStringLiteral("episodes"), QJsonArray());
    slimPods.insert(QStringLiteral("progress"), progress);
    slimPods.insert(QStringLiteral("deletedShowAt"), obj(pods.value(QStringLiteral("deletedShowAt"))));
    if (!pods.value(QStringLiteral("playbackSpeed")).isUndefined() && !pods.value(QStringLiteral("playbackSpeed")).isNull())
        slimPods.insert(QStringLiteral("playbackSpeed"), pods.value(QStringLiteral("playbackSpeed")));
    if (!pods.value(QStringLiteral("skipSilence")).isUndefined() && !pods.value(QStringLiteral("skipSilence")).isNull())
        slimPods.insert(QStringLiteral("skipSilence"), pods.value(QStringLiteral("skipSilence")));
    QJsonObject slimReads;
    slimReads.insert(QStringLiteral("articles"), arr(reads.value(QStringLiteral("articles"))));
    slimReads.insert(QStringLiteral("progress"), arr(reads.value(QStringLiteral("progress"))));
    slimReads.insert(QStringLiteral("deletedIds"), arr(reads.value(QStringLiteral("deletedIds"))));
    slimReads.insert(QStringLiteral("deletedAt"), obj(reads.value(QStringLiteral("deletedAt"))));
    if (!reads.value(QStringLiteral("speed")).isUndefined() && !reads.value(QStringLiteral("speed")).isNull())
        slimReads.insert(QStringLiteral("speed"), reads.value(QStringLiteral("speed")));
    if (!reads.value(QStringLiteral("voice")).isUndefined() && !reads.value(QStringLiteral("voice")).isNull())
        slimReads.insert(QStringLiteral("voice"), reads.value(QStringLiteral("voice")));
    QJsonObject slimVideos;
    slimVideos.insert(QStringLiteral("videos"), arr(videos.value(QStringLiteral("videos"))));
    slimVideos.insert(QStringLiteral("progress"), arr(videos.value(QStringLiteral("progress"))));
    slimVideos.insert(QStringLiteral("deletedIds"), arr(videos.value(QStringLiteral("deletedIds"))));
    slimVideos.insert(QStringLiteral("deletedAt"), obj(videos.value(QStringLiteral("deletedAt"))));
    slimVideos.insert(QStringLiteral("channels"), arr(videos.value(QStringLiteral("channels"))));
    slimVideos.insert(QStringLiteral("deletedChannelIds"), arr(videos.value(QStringLiteral("deletedChannelIds"))));
    slimVideos.insert(QStringLiteral("deletedChannelsAt"), obj(videos.value(QStringLiteral("deletedChannelsAt"))));
    QJsonObject out = doc;
    out.insert(QStringLiteral("taskLists"), arr(doc.value(QStringLiteral("taskLists"))));
    out.insert(QStringLiteral("deletedTaskListIds"), arr(doc.value(QStringLiteral("deletedTaskListIds"))));
    out.insert(QStringLiteral("watchlist"), slimWatch(arr(doc.value(QStringLiteral("watchlist")))));
    out.insert(QStringLiteral("deletedWatchAt"), obj(doc.value(QStringLiteral("deletedWatchAt"))));
    out.insert(QStringLiteral("deletedChatIds"), arr(doc.value(QStringLiteral("deletedChatIds"))));
    out.insert(QStringLiteral("deletedZoneIds"), arr(doc.value(QStringLiteral("deletedZoneIds"))));
    out.insert(QStringLiteral("podcasts"), slimPods);
    out.insert(QStringLiteral("reads"), slimReads);
    out.insert(QStringLiteral("videos"), slimVideos);
    return roundStampsValue(out).toObject();
}

QJsonObject mergeHabit(const QJsonObject &a, const QJsonObject &b) {
    const double au = std::max(orNum(a, "updatedAt"), orNum(a, "createdAt"));
    const double bu = std::max(orNum(b, "updatedAt"), orNum(b, "createdAt"));
    const bool aOff = a.value(QStringLiteral("enabled")).isBool() && !a.value(QStringLiteral("enabled")).toBool();
    const bool bOff = b.value(QStringLiteral("enabled")).isBool() && !b.value(QStringLiteral("enabled")).toBool();
    const bool contentIsA = (au != bu) ? (au > bu) : (aOff && !bOff);
    const QJsonObject &content = contentIsA ? a : b;

    const double ao = orNum(a, "orderedAt");
    const double bo = orNum(b, "orderedAt");
    const double aOrd = orNum(a, "order");
    const double bOrd = orNum(b, "order");
    const QJsonObject *orderSource = &content;
    if (ao != bo)
        orderSource = ao > bo ? &a : &b;
    else if (aOrd != 0 && bOrd == 0)
        orderSource = &a;
    else if (bOrd != 0 && aOrd == 0)
        orderSource = &b;

    if (orderSource == &content)
        return content;
    QJsonObject out = content;
    out.insert(QStringLiteral("order"), orNum(*orderSource, "order"));
    out.insert(QStringLiteral("orderedAt"), orNum(*orderSource, "orderedAt"));
    return out;
}

QJsonArray mergeHabitList(const QJsonArray &a, const QJsonArray &b) {
    QHash<QString, QJsonObject> map;
    QStringList order;
    for (const auto &value : concat(a, b)) {
        if (!value.isObject())
            continue;
        const auto item = value.toObject();
        const QString id = idOf(item);
        if (!map.contains(id))
            order.append(id);
        const auto prev = map.value(id);
        map.insert(id, prev.isEmpty() ? item : mergeHabit(prev, item));
    }
    QJsonArray out;
    for (const auto &id : order)
        out.append(map.value(id));
    return out;
}

QJsonArray mergeMarkList(const QJsonArray &a, const QJsonArray &b) {
    QHash<QString, QJsonObject> map;
    QStringList order;
    for (const auto &value : concat(a, b)) {
        if (!value.isObject())
            continue;
        const auto item = value.toObject();
        const QString id = idOf(item);
        if (!map.contains(id))
            order.append(id);
        const auto prev = map.value(id);
        map.insert(id, prev.isEmpty() || orNum(item, "updatedAt") >= orNum(prev, "updatedAt") ? item : prev);
    }
    QJsonArray out;
    for (const auto &id : order)
        out.append(map.value(id));
    return out;
}

QJsonObject mergeDocs(const QJsonObject &a, const QJsonObject &b) {
    if (a.isEmpty())
        return b;
    if (b.isEmpty())
        return a;
    const bool preferA = orNum(a, "exportedAt") >= orNum(b, "exportedAt");
    const QJsonObject newer = preferA ? a : b;
    const QJsonObject older = preferA ? b : a;
    const QJsonArray deletedIds = uniqueValues(concat(arr(a.value(QStringLiteral("deletedIds"))), arr(b.value(QStringLiteral("deletedIds")))));
    QSet<QString> deleted;
    for (const auto &value : deletedIds)
        deleted.insert(value.toVariant().toString());
    const QJsonArray deletedTaskListIds =
        uniqueValues(concat(arr(a.value(QStringLiteral("deletedTaskListIds"))), arr(b.value(QStringLiteral("deletedTaskListIds")))));
    QSet<QString> dropTaskLists;
    for (const auto &value : deletedTaskListIds)
        dropTaskLists.insert(value.toVariant().toString());
    QJsonArray taskLists;
    for (const auto &value : mergeItemList(arr(a.value(QStringLiteral("taskLists"))), arr(b.value(QStringLiteral("taskLists"))))) {
        if (!dropTaskLists.contains(idOf(value.toObject())))
            taskLists.append(value);
    }
    QJsonArray mergedItems;
    for (const auto &value : mergeItemList(arr(a.value(QStringLiteral("items"))), arr(b.value(QStringLiteral("items"))))) {
        const auto item = value.toObject();
        if (deleted.contains(idOf(item)))
            continue;
        if (isTodo(item)) {
            const QString lid = itemListId(item);
            if (!lid.isEmpty() && dropTaskLists.contains(lid))
                continue;
        }
        mergedItems.append(value);
    }
    const QJsonArray items = alignOpenOrder(arr(a.value(QStringLiteral("items"))), arr(b.value(QStringLiteral("items"))), mergedItems);
    const QJsonArray deletedAlarmIds =
        uniqueValues(concat(arr(a.value(QStringLiteral("deletedAlarmIds"))), arr(b.value(QStringLiteral("deletedAlarmIds")))));
    QSet<QString> dropAlarms;
    for (const auto &value : deletedAlarmIds)
        dropAlarms.insert(value.toVariant().toString());
    const QJsonArray deletedHabitIds =
        uniqueValues(concat(arr(a.value(QStringLiteral("deletedHabitIds"))), arr(b.value(QStringLiteral("deletedHabitIds")))));
    QSet<QString> dropHabits;
    for (const auto &value : deletedHabitIds)
        dropHabits.insert(value.toVariant().toString());
    const QJsonArray deletedChatIds =
        uniqueValues(concat(arr(a.value(QStringLiteral("deletedChatIds"))), arr(b.value(QStringLiteral("deletedChatIds")))));
    QSet<QString> dropChats;
    for (const auto &value : deletedChatIds)
        dropChats.insert(value.toVariant().toString());
    const QJsonArray deletedZoneIds =
        uniqueValues(concat(arr(a.value(QStringLiteral("deletedZoneIds"))), arr(b.value(QStringLiteral("deletedZoneIds")))));
    QSet<QString> dropZones;
    for (const auto &value : deletedZoneIds)
        dropZones.insert(value.toVariant().toString());
    const auto pinMerge = mergePins(arr(a.value(QStringLiteral("pins"))), arr(b.value(QStringLiteral("pins"))),
                                    arr(a.value(QStringLiteral("pinChanges"))), arr(b.value(QStringLiteral("pinChanges"))));
    const auto watchMerge = mergeWatch(arr(a.value(QStringLiteral("watchlist"))), arr(b.value(QStringLiteral("watchlist"))), preferA,
                                       a.value(QStringLiteral("deletedWatchAt")), b.value(QStringLiteral("deletedWatchAt")));
    QJsonArray alarms;
    for (const auto &value : mergeAlarms(arr(a.value(QStringLiteral("alarms"))), arr(b.value(QStringLiteral("alarms"))))) {
        if (!dropAlarms.contains(idOf(value.toObject())))
            alarms.append(value);
    }
    QJsonArray chats;
    for (const auto &value : mergeById(arr(a.value(QStringLiteral("chats"))), arr(b.value(QStringLiteral("chats"))))) {
        if (!dropChats.contains(idOf(value.toObject())))
            chats.append(value);
    }
    QJsonArray zones;
    for (const auto &value : mergeById(arr(a.value(QStringLiteral("zones"))), arr(b.value(QStringLiteral("zones"))))) {
        if (!dropZones.contains(idOf(value.toObject())))
            zones.append(value);
    }
    QSet<QString> restored;
    for (const auto &id : restoredIds(newer))
        restored.insert(id);
    QJsonObject out = older;
    for (auto it = newer.begin(); it != newer.end(); ++it)
        out.insert(it.key(), it.value());
    out.insert(QStringLiteral("version"), std::max(orNum(a.value(QStringLiteral("version")), 1), orNum(b.value(QStringLiteral("version")), 1)));
    out.insert(QStringLiteral("exportedAt"), std::max(orNum(a, "exportedAt"), orNum(b, "exportedAt")));
    out.insert(QStringLiteral("items"), items);
    out.insert(QStringLiteral("deletedIds"), deletedIds);
    out.insert(QStringLiteral("taskLists"), taskLists);
    out.insert(QStringLiteral("deletedTaskListIds"), deletedTaskListIds);
    out.insert(QStringLiteral("chats"), chats);
    out.insert(QStringLiteral("deletedChatIds"), deletedChatIds);
    out.insert(QStringLiteral("pins"), pinMerge.pins);
    out.insert(QStringLiteral("pinChanges"), pinMerge.pinChanges);
    out.insert(QStringLiteral("watchlist"), watchMerge.watchlist);
    out.insert(QStringLiteral("deletedWatchAt"), watchMerge.deletedWatchAt);
    out.insert(QStringLiteral("podcasts"), mergePods(a.value(QStringLiteral("podcasts")), b.value(QStringLiteral("podcasts")), preferA));
    out.insert(QStringLiteral("reads"), mergeReads(a.value(QStringLiteral("reads")), b.value(QStringLiteral("reads")), restored, preferA));
    out.insert(QStringLiteral("videos"),
               mergeVideos(a.value(QStringLiteral("videos")), b.value(QStringLiteral("videos")), videoIds(newer), videoChannelIds(newer)));
    out.insert(QStringLiteral("alarms"), alarms);
    out.insert(QStringLiteral("zones"), zones);
    out.insert(QStringLiteral("deletedZoneIds"), deletedZoneIds);
    QJsonArray habits;
    for (const auto &value : mergeHabitList(arr(a.value(QStringLiteral("habits"))), arr(b.value(QStringLiteral("habits"))))) {
        if (!dropHabits.contains(idOf(value.toObject())))
            habits.append(value);
    }
    QJsonArray habitMarks;
    for (const auto &value : mergeMarkList(arr(a.value(QStringLiteral("habitMarks"))), arr(b.value(QStringLiteral("habitMarks"))))) {
        if (!dropHabits.contains(value.toObject().value(QStringLiteral("habitId")).toVariant().toString()))
            habitMarks.append(value);
    }
    out.insert(QStringLiteral("habits"), habits);
    out.insert(QStringLiteral("habitMarks"), habitMarks);
    out.insert(QStringLiteral("deletedHabitIds"), deletedHabitIds);
    out.insert(QStringLiteral("settings"), mergeSettings(older.value(QStringLiteral("settings")), newer.value(QStringLiteral("settings"))));
    out.insert(QStringLiteral("deletedAlarmIds"), deletedAlarmIds);
    return out;
}

QJsonObject mergeSharedListDoc(const QJsonObject &prev, const QJsonObject &incoming, const QString &resourceId) {
    QJsonObject prevList = obj(prev.value(QStringLiteral("list")));
    QJsonObject nextList = obj(incoming.value(QStringLiteral("list")));
    if (!prevList.isEmpty())
        prevList.insert(QStringLiteral("id"), resourceId);
    if (!nextList.isEmpty())
        nextList.insert(QStringLiteral("id"), resourceId);
    QJsonObject mergedList;
    if (!prevList.isEmpty() && !nextList.isEmpty())
        mergedList = mergeItem(prevList, nextList, true, true);
    else if (!prevList.isEmpty())
        mergedList = prevList;
    else if (!nextList.isEmpty())
        mergedList = nextList;
    else {
        mergedList.insert(QStringLiteral("id"), resourceId);
        mergedList.insert(QStringLiteral("name"), QStringLiteral("Untitled list"));
        mergedList.insert(QStringLiteral("createdAt"), 0);
        mergedList.insert(QStringLiteral("updatedAt"), 0);
    }
    mergedList.insert(QStringLiteral("id"), resourceId);

    const QJsonArray deletedIds =
        uniqueValues(concat(arr(prev.value(QStringLiteral("deletedIds"))), arr(incoming.value(QStringLiteral("deletedIds")))));
    QSet<QString> deleted;
    for (const auto &v : deletedIds)
        deleted.insert(v.toVariant().toString());

    auto normItems = [&](const QJsonArray &raw) {
        QJsonArray out;
        for (const auto &v : raw) {
            if (!v.isObject())
                continue;
            auto item = v.toObject();
            const QString id = idOf(item);
            if (id.isEmpty())
                continue;
            item.insert(QStringLiteral("id"), id);
            item.insert(QStringLiteral("kind"), QStringLiteral("todo"));
            item.insert(QStringLiteral("listId"), resourceId);
            out.append(item);
        }
        return out;
    };

    const QJsonArray leftItems = normItems(arr(prev.value(QStringLiteral("items"))));
    const QJsonArray rightItems = normItems(arr(incoming.value(QStringLiteral("items"))));
    QJsonArray mergedItems;
    for (const auto &v : mergeItemList(leftItems, rightItems)) {
        if (!deleted.contains(idOf(v.toObject())))
            mergedItems.append(v);
    }
    QJsonObject out;
    out.insert(QStringLiteral("list"), mergedList);
    out.insert(QStringLiteral("items"), alignOpenOrder(leftItems, rightItems, mergedItems));
    out.insert(QStringLiteral("deletedIds"), deletedIds);
    return roundStampsValue(out).toObject();
}

QJsonObject mergeSharedNoteDoc(const QJsonObject &prev, const QJsonObject &incoming, const QString &resourceId) {
    QJsonObject prevNote = obj(prev.value(QStringLiteral("note")));
    QJsonObject nextNote = obj(incoming.value(QStringLiteral("note")));
    if (!prevNote.isEmpty()) {
        prevNote.insert(QStringLiteral("id"), resourceId);
        prevNote.insert(QStringLiteral("kind"), QStringLiteral("note"));
    }
    if (!nextNote.isEmpty()) {
        nextNote.insert(QStringLiteral("id"), resourceId);
        nextNote.insert(QStringLiteral("kind"), QStringLiteral("note"));
    }
    QJsonObject merged;
    if (!prevNote.isEmpty() && !nextNote.isEmpty())
        merged = mergeItem(prevNote, nextNote, true, true);
    else if (!prevNote.isEmpty())
        merged = prevNote;
    else if (!nextNote.isEmpty())
        merged = nextNote;
    else {
        merged.insert(QStringLiteral("id"), resourceId);
        merged.insert(QStringLiteral("kind"), QStringLiteral("note"));
        merged.insert(QStringLiteral("text"), QString());
        merged.insert(QStringLiteral("createdAt"), 0);
        merged.insert(QStringLiteral("updatedAt"), 0);
    }
    merged.insert(QStringLiteral("id"), resourceId);
    merged.insert(QStringLiteral("kind"), QStringLiteral("note"));
    QJsonObject out;
    out.insert(QStringLiteral("note"), merged);
    return roundStampsValue(out).toObject();
}

namespace {

bool sameNumber(double left, double right) {
    return left == right || (std::isnan(left) && std::isnan(right));
}

} // namespace

bool jsonEqual(const QJsonValue &left, const QJsonValue &right) {
    if (left.isDouble() || right.isDouble()) {
        if (!(left.isDouble() && right.isDouble()))
            return false;
        return sameNumber(left.toDouble(), right.toDouble());
    }
    if (left.type() != right.type())
        return false;
    if (left.isArray()) {
        const auto a = left.toArray();
        const auto b = right.toArray();
        if (a.size() != b.size())
            return false;
        for (int i = 0; i < a.size(); ++i)
            if (!jsonEqual(a.at(i), b.at(i)))
                return false;
        return true;
    }
    if (left.isObject()) {
        const auto a = left.toObject();
        const auto b = right.toObject();
        if (a.size() != b.size())
            return false;
        for (auto it = a.begin(); it != a.end(); ++it) {
            if (!b.contains(it.key()) || !jsonEqual(it.value(), b.value(it.key())))
                return false;
        }
        return true;
    }
    return left == right;
}
