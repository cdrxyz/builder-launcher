#include "backend.h"

#include "library.h"
#include "merge.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSaveFile>
#include <QStandardPaths>
#include <QUrl>

namespace {

QString sharesCachePath() {
    const QString base = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QDir().mkpath(base);
    return base + QStringLiteral("/shares.json");
}

QJsonObject findItemById(const QJsonArray &items, const QString &id) {
    for (const auto &v : items) {
        const auto obj = v.toObject();
        if (obj.value(QStringLiteral("id")).toString() == id)
            return obj;
    }
    return {};
}

QString encodeSegment(const QString &value) {
    return QString::fromUtf8(QUrl::toPercentEncoding(value));
}

} // namespace

QJsonObject Backend::findShareResource(const QString &id) const {
    if (id.isEmpty())
        return {};
    for (const auto &v : m_shareResources) {
        const auto obj = v.toObject();
        if (obj.value(QStringLiteral("id")).toString() == id)
            return obj;
    }
    return {};
}

bool Backend::isOwnedSharedResource(const QString &id) const {
    const auto res = findShareResource(id);
    return !res.isEmpty() && res.value(QStringLiteral("isOwner")).toBool();
}

bool Backend::isCollaboratorList(const QString &id) const {
    const auto res = findShareResource(id);
    return !res.isEmpty() && res.value(QStringLiteral("kind")).toString() == QLatin1String("list") &&
           !res.value(QStringLiteral("isOwner")).toBool();
}

bool Backend::isCollaboratorNote(const QString &id) const {
    const auto res = findShareResource(id);
    return !res.isEmpty() && res.value(QStringLiteral("kind")).toString() == QLatin1String("note") &&
           !res.value(QStringLiteral("isOwner")).toBool();
}

QVector<QJsonObject> Backend::collaboratorNotes() const {
    QVector<QJsonObject> out;
    for (const auto &v : m_shareResources) {
        const auto res = v.toObject();
        if (res.value(QStringLiteral("kind")).toString() != QLatin1String("note") || res.value(QStringLiteral("isOwner")).toBool())
            continue;
        auto note = res.value(QStringLiteral("document")).toObject().value(QStringLiteral("note")).toObject();
        if (note.isEmpty())
            continue;
        note.insert(QStringLiteral("id"), res.value(QStringLiteral("id")).toString());
        note.insert(QStringLiteral("kind"), QStringLiteral("note"));
        out.append(note);
    }
    return out;
}

void Backend::loadSharesCache() {
    QFile f(sharesCachePath());
    if (!f.open(QIODevice::ReadOnly))
        return;
    const auto root = QJsonDocument::fromJson(f.readAll()).object();
    m_shareInvites = root.value(QStringLiteral("invites")).toArray();
    m_shareResources = root.value(QStringLiteral("resources")).toArray();
}

void Backend::saveSharesCache() {
    QJsonObject root;
    root.insert(QStringLiteral("invites"), m_shareInvites);
    root.insert(QStringLiteral("resources"), m_shareResources);
    QSaveFile f(sharesCachePath());
    if (!f.open(QIODevice::WriteOnly))
        return;
    f.write(QJsonDocument(root).toJson(QJsonDocument::Compact));
    f.commit();
}

void Backend::clearSharesState() {
    m_activeTaskListId.clear();
    m_shareInvites = QJsonArray();
    m_shareResources = QJsonArray();
    m_dirtyShareIds.clear();
    m_pendingShareDeletes.clear();
    m_shareSettingsKind.clear();
    m_shareSettingsId.clear();
    m_shareStatus.clear();
    m_shareBusy = false;
    QFile::remove(sharesCachePath());
}

void Backend::upsertShareResourceLocal(const QJsonObject &res) {
    const QString id = res.value(QStringLiteral("id")).toString();
    if (id.isEmpty())
        return;
    QJsonArray next;
    next.append(res);
    for (const auto &v : m_shareResources) {
        if (v.toObject().value(QStringLiteral("id")).toString() != id)
            next.append(v);
    }
    m_shareResources = next;
    saveSharesCache();
}

void Backend::removeShareResourceLocal(const QString &id) {
    m_dirtyShareIds.remove(id);
    m_pendingShareDeletes.remove(id);
    QJsonArray next;
    for (const auto &v : m_shareResources) {
        if (v.toObject().value(QStringLiteral("id")).toString() != id)
            next.append(v);
    }
    m_shareResources = next;
    saveSharesCache();
}

void Backend::scheduleSharePush(const QString &id) {
    if (id.isEmpty())
        return;
    m_dirtyShareIds.insert(id);
    if (!signedIn())
        return;
    m_sharePushTimer.start();
}

QJsonObject Backend::buildOwnedShareDocument(const QString &kind, const QString &resourceId) const {
    if (kind == QLatin1String("list")) {
        QJsonObject listObj;
        for (const auto &v : m_doc.value(QStringLiteral("taskLists")).toArray()) {
            if (v.toObject().value(QStringLiteral("id")).toString() == resourceId) {
                listObj = v.toObject();
                break;
            }
        }
        if (listObj.isEmpty())
            return {};
        QJsonArray items;
        for (const auto &v : m_doc.value(QStringLiteral("items")).toArray()) {
            const auto item = v.toObject();
            if (item.value(QStringLiteral("kind")).toString().compare(QLatin1String("todo"), Qt::CaseInsensitive) == 0 &&
                item.value(QStringLiteral("listId")).toString() == resourceId) {
                items.append(item);
            }
        }
        QJsonArray del;
        for (const auto &did : m_pendingShareDeletes.value(resourceId))
            del.append(did);
        QJsonObject doc;
        doc.insert(QStringLiteral("list"), listObj);
        doc.insert(QStringLiteral("items"), items);
        doc.insert(QStringLiteral("deletedIds"), del);
        return doc;
    }
    if (kind == QLatin1String("note")) {
        const auto note = findItemById(m_doc.value(QStringLiteral("items")).toArray(), resourceId);
        if (note.isEmpty())
            return {};
        QJsonObject doc;
        doc.insert(QStringLiteral("note"), note);
        return doc;
    }
    return {};
}

QVariantList Backend::taskLists() const {
    QVariantList out;
    QVariantMap pri;
    pri.insert(QStringLiteral("id"), QString());
    pri.insert(QStringLiteral("name"), tr("Priorities"));
    pri.insert(QStringLiteral("isOwner"), true);
    pri.insert(QStringLiteral("shared"), false);
    pri.insert(QStringLiteral("ownerEmail"), QString());
    pri.insert(QStringLiteral("memberCount"), 0);
    out.append(pri);

    QSet<QString> seen;
    for (const auto &entry : orderedTaskLists(m_doc)) {
        const QString id = entry.value(QStringLiteral("id")).toString();
        seen.insert(id);
        const auto res = findShareResource(id);
        const auto members = res.value(QStringLiteral("members")).toArray();
        QVariantMap row;
        row.insert(QStringLiteral("id"), id);
        row.insert(QStringLiteral("name"), entry.value(QStringLiteral("name")).toString());
        row.insert(QStringLiteral("isOwner"), true);
        row.insert(QStringLiteral("shared"), !members.isEmpty());
        row.insert(QStringLiteral("ownerEmail"), res.value(QStringLiteral("ownerEmail")).toString());
        row.insert(QStringLiteral("memberCount"), members.size());
        out.append(row);
    }

    for (const auto &v : m_shareResources) {
        const auto res = v.toObject();
        const QString id = res.value(QStringLiteral("id")).toString();
        if (res.value(QStringLiteral("kind")).toString() != QLatin1String("list") || res.value(QStringLiteral("isOwner")).toBool() ||
            seen.contains(id)) {
            continue;
        }
        const QString name = res.value(QStringLiteral("document")).toObject().value(QStringLiteral("list")).toObject()
                                 .value(QStringLiteral("name")).toString(res.value(QStringLiteral("title")).toString());
        QVariantMap row;
        row.insert(QStringLiteral("id"), id);
        row.insert(QStringLiteral("name"), name.isEmpty() ? tr("Shared list") : name);
        row.insert(QStringLiteral("isOwner"), false);
        row.insert(QStringLiteral("shared"), true);
        row.insert(QStringLiteral("ownerEmail"), res.value(QStringLiteral("ownerEmail")).toString());
        row.insert(QStringLiteral("memberCount"), res.value(QStringLiteral("members")).toArray().size());
        out.append(row);
    }
    return out;
}

QVariantList Backend::pendingListInvites() const {
    QVariantList out;
    for (const auto &v : m_shareInvites) {
        const auto inv = v.toObject();
        if (inv.value(QStringLiteral("kind")).toString() == QLatin1String("list"))
            out.append(inv.toVariantMap());
    }
    return out;
}

QVariantList Backend::pendingNoteInvites() const {
    QVariantList out;
    for (const auto &v : m_shareInvites) {
        const auto inv = v.toObject();
        if (inv.value(QStringLiteral("kind")).toString() == QLatin1String("note"))
            out.append(inv.toVariantMap());
    }
    return out;
}

QVariantMap Backend::shareSettingsTarget() const {
    QVariantMap out;
    if (m_shareSettingsKind.isEmpty() || m_shareSettingsId.isEmpty())
        return out;
    const auto res = findShareResource(m_shareSettingsId);
    const bool isOwner = res.isEmpty() ? true : res.value(QStringLiteral("isOwner")).toBool();
    QString title;
    if (m_shareSettingsKind == QLatin1String("list")) {
        if (!res.isEmpty()) {
            title = res.value(QStringLiteral("document")).toObject().value(QStringLiteral("list")).toObject()
                        .value(QStringLiteral("name")).toString(res.value(QStringLiteral("title")).toString());
        }
        if (title.isEmpty()) {
            for (const auto &entry : orderedTaskLists(m_doc)) {
                if (entry.value(QStringLiteral("id")).toString() == m_shareSettingsId) {
                    title = entry.value(QStringLiteral("name")).toString();
                    break;
                }
            }
        }
    } else {
        const auto note = isOwner
            ? findItemById(m_doc.value(QStringLiteral("items")).toArray(), m_shareSettingsId)
            : res.value(QStringLiteral("document")).toObject().value(QStringLiteral("note")).toObject();
        title = noteTitle(note.value(QStringLiteral("text")).toString());
    }
    QVariantList members;
    for (const auto &m : res.value(QStringLiteral("members")).toArray())
        members.append(m.toObject().toVariantMap());
    out.insert(QStringLiteral("open"), true);
    out.insert(QStringLiteral("kind"), m_shareSettingsKind);
    out.insert(QStringLiteral("id"), m_shareSettingsId);
    out.insert(QStringLiteral("title"), title);
    out.insert(QStringLiteral("isOwner"), isOwner);
    out.insert(QStringLiteral("ownerEmail"), res.value(QStringLiteral("ownerEmail")).toString());
    out.insert(QStringLiteral("members"), members);
    return out;
}

void Backend::selectTaskList(const QString &id) {
    if (m_activeTaskListId == id)
        return;
    m_activeTaskListId = id;
    m_selected = 0;
    rebuild();
    emit changed();
}

void Backend::createTaskList(const QString &name) {
    const QString trimmed = name.trimmed();
    if (trimmed.isEmpty())
        return;
    QString newListId;
    const auto next = addTaskList(m_doc, trimmed, QDateTime::currentMSecsSinceEpoch(), &newListId);
    if (newListId.isEmpty())
        return;
    m_activeTaskListId = newListId;
    mutate(next);
    emit changed();
}

void Backend::renameTaskList(const QString &id, const QString &name) {
    const QString trimmed = name.trimmed();
    if (id.isEmpty() || trimmed.isEmpty())
        return;
    mutate(::renameTaskList(m_doc, id, trimmed, QDateTime::currentMSecsSinceEpoch()));
    if (isOwnedSharedResource(id))
        scheduleSharePush(id);
    m_shareStatus = tr("Saved.");
    emit changed();
}

void Backend::deleteTaskList(const QString &id) {
    if (id.isEmpty())
        return;
    const bool wasOwnedShared = isOwnedSharedResource(id);
    mutate(::deleteTaskList(m_doc, id, QDateTime::currentMSecsSinceEpoch()));
    if (wasOwnedShared) {
        removeShareResourceLocal(id);
        if (signedIn()) {
            api(QStringLiteral("DELETE"), QStringLiteral("/api/shares/") + encodeSegment(id), {}, true,
                [](QJsonObject, QString) {});
        }
    }
    if (m_activeTaskListId == id)
        m_activeTaskListId.clear();
    if (m_shareSettingsKind == QLatin1String("list") && m_shareSettingsId == id)
        closeShareSettings();
    rebuild();
    emit changed();
}

void Backend::moveTaskToList(const QString &taskId, const QString &targetListId) {
    if (taskId.isEmpty())
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QJsonObject sourceCollab;
    QJsonObject task;
    for (const auto &v : m_shareResources) {
        const auto res = v.toObject();
        if (res.value(QStringLiteral("kind")).toString() != QLatin1String("list") || res.value(QStringLiteral("isOwner")).toBool())
            continue;
        const auto found = findItemById(res.value(QStringLiteral("document")).toObject().value(QStringLiteral("items")).toArray(), taskId);
        if (!found.isEmpty()) {
            sourceCollab = res;
            task = found;
            break;
        }
    }
    if (task.isEmpty())
        task = findItemById(m_doc.value(QStringLiteral("items")).toArray(), taskId);
    if (task.isEmpty())
        return;
    const QString sourceListId = !sourceCollab.isEmpty()
        ? sourceCollab.value(QStringLiteral("id")).toString()
        : task.value(QStringLiteral("listId")).toString();
    if (sourceListId == targetListId)
        return;

    const bool destCollab = isCollaboratorList(targetListId);
    const bool sourceOwnedShared = !sourceListId.isEmpty() && isOwnedSharedResource(sourceListId);
    const bool destOwnedShared = !targetListId.isEmpty() && isOwnedSharedResource(targetListId);
    const bool crossesShared = !sourceCollab.isEmpty() || destCollab || sourceOwnedShared || destOwnedShared;

    if (!crossesShared) {
        mutate(::moveTaskToList(m_doc, taskId, targetListId, now));
        return;
    }

    QJsonObject movedCopy;
    movedCopy.insert(QStringLiteral("id"), newId(now));
    movedCopy.insert(QStringLiteral("kind"), QStringLiteral("todo"));
    movedCopy.insert(QStringLiteral("text"), task.value(QStringLiteral("text")).toString());
    movedCopy.insert(QStringLiteral("listId"), targetListId);
    movedCopy.insert(QStringLiteral("createdAt"), task.value(QStringLiteral("createdAt")).toDouble(double(now)));
    movedCopy.insert(QStringLiteral("completedAt"), task.value(QStringLiteral("completedAt")));
    movedCopy.insert(QStringLiteral("updatedAt"), double(now));
    movedCopy.insert(QStringLiteral("order"), 0);
    movedCopy.insert(QStringLiteral("orderedAt"), 0);

    if (destCollab) {
        auto destRes = findShareResource(targetListId);
        auto doc = destRes.value(QStringLiteral("document")).toObject();
        auto items = doc.value(QStringLiteral("items")).toArray();
        items.prepend(movedCopy);
        doc.insert(QStringLiteral("items"), items);
        destRes.insert(QStringLiteral("document"), doc);
        upsertShareResourceLocal(destRes);
        scheduleSharePush(targetListId);
    } else {
        auto nextDoc = m_doc;
        auto items = nextDoc.value(QStringLiteral("items")).toArray();
        items.prepend(movedCopy);
        nextDoc.insert(QStringLiteral("items"), items);
        mutate(touchExported(nextDoc, now));
        if (destOwnedShared)
            scheduleSharePush(targetListId);
    }

    if (!sourceCollab.isEmpty()) {
        const QString srcId = sourceCollab.value(QStringLiteral("id")).toString();
        auto srcRes = findShareResource(srcId);
        auto doc = srcRes.value(QStringLiteral("document")).toObject();
        QJsonArray kept;
        for (const auto &v : doc.value(QStringLiteral("items")).toArray()) {
            if (v.toObject().value(QStringLiteral("id")).toString() != taskId)
                kept.append(v);
        }
        auto del = doc.value(QStringLiteral("deletedIds")).toArray();
        del.append(taskId);
        doc.insert(QStringLiteral("items"), kept);
        doc.insert(QStringLiteral("deletedIds"), del);
        srcRes.insert(QStringLiteral("document"), doc);
        upsertShareResourceLocal(srcRes);
        scheduleSharePush(srcId);
    } else {
        mutate(deleteItem(m_doc, taskId, now));
        if (sourceOwnedShared) {
            m_pendingShareDeletes[sourceListId].insert(taskId);
            scheduleSharePush(sourceListId);
        }
    }
    rebuild();
    emit changed();
}

void Backend::openListShareSettings(const QString &id) {
    if (id.isEmpty())
        return;
    m_shareSettingsKind = QStringLiteral("list");
    m_shareSettingsId = id;
    m_shareStatus.clear();
    emit changed();
}

void Backend::openNoteShareSettings(const QString &id) {
    if (id.isEmpty())
        return;
    m_shareSettingsKind = QStringLiteral("note");
    m_shareSettingsId = id;
    m_shareStatus.clear();
    emit changed();
}

void Backend::closeShareSettings() {
    m_shareSettingsKind.clear();
    m_shareSettingsId.clear();
    m_shareStatus.clear();
    emit changed();
}

void Backend::inviteShareEmail(const QString &email) {
    const QString clean = email.trimmed();
    if (clean.isEmpty() || m_shareSettingsKind.isEmpty() || m_shareSettingsId.isEmpty())
        return;
    if (!signedIn()) {
        m_shareStatus = tr("Sign in to share.");
        emit changed();
        return;
    }
    const auto docPayload = buildOwnedShareDocument(m_shareSettingsKind, m_shareSettingsId);
    if (docPayload.isEmpty()) {
        m_shareStatus = tr("Item not found.");
        emit changed();
        return;
    }
    QJsonObject body;
    body.insert(QStringLiteral("kind"), m_shareSettingsKind);
    body.insert(QStringLiteral("resourceId"), m_shareSettingsId);
    body.insert(QStringLiteral("email"), clean);
    body.insert(QStringLiteral("document"), docPayload);
    m_shareBusy = true;
    m_shareStatus.clear();
    emit changed();
    const int auth = m_authGen;
    api(QStringLiteral("POST"), QStringLiteral("/api/shares/invite"), body, true,
        [this, auth, clean](QJsonObject reply, QString error) {
            if (auth != m_authGen)
                return;
            m_shareBusy = false;
            if (!error.isEmpty()) {
                m_shareStatus = error;
                emit changed();
                return;
            }
            const auto res = reply.value(QStringLiteral("resource")).toObject();
            if (!res.isEmpty())
                upsertShareResourceLocal(res);
            m_shareStatus = tr("Invited %1.").arg(clean);
            rebuild();
            emit changed();
        });
}

void Backend::revokeShareEmail(const QString &email) {
    const QString clean = email.trimmed();
    if (!signedIn() || clean.isEmpty() || m_shareSettingsId.isEmpty())
        return;
    QJsonObject body;
    body.insert(QStringLiteral("email"), clean);
    m_shareBusy = true;
    m_shareStatus.clear();
    emit changed();
    const int auth = m_authGen;
    const QString rid = m_shareSettingsId;
    api(QStringLiteral("POST"), QStringLiteral("/api/shares/") + encodeSegment(rid) + QStringLiteral("/revoke"), body, true,
        [this, auth, clean](QJsonObject reply, QString error) {
            if (auth != m_authGen)
                return;
            m_shareBusy = false;
            if (!error.isEmpty()) {
                m_shareStatus = error;
                emit changed();
                return;
            }
            const auto res = reply.value(QStringLiteral("resource")).toObject();
            if (!res.isEmpty())
                upsertShareResourceLocal(res);
            m_shareStatus = tr("Removed %1.").arg(clean);
            rebuild();
            emit changed();
        });
}

void Backend::leaveSharedTarget() {
    if (!signedIn() || m_shareSettingsId.isEmpty())
        return;
    const QString rid = m_shareSettingsId;
    const QString kind = m_shareSettingsKind;
    m_shareBusy = true;
    m_shareStatus.clear();
    emit changed();
    const int auth = m_authGen;
    api(QStringLiteral("POST"), QStringLiteral("/api/shares/") + encodeSegment(rid) + QStringLiteral("/leave"), {}, true,
        [this, auth, rid, kind](QJsonObject, QString error) {
            if (auth != m_authGen)
                return;
            m_shareBusy = false;
            if (!error.isEmpty()) {
                m_shareStatus = error;
                emit changed();
                return;
            }
            removeShareResourceLocal(rid);
            if (kind == QLatin1String("list") && m_activeTaskListId == rid)
                m_activeTaskListId.clear();
            if (kind == QLatin1String("note") && m_page == QLatin1String("note") && m_detailId == rid)
                go(QStringLiteral("notes"));
            closeShareSettings();
            rebuild();
            emit changed();
        });
}

void Backend::acceptShareInvite(const QString &shareId) {
    if (!signedIn() || shareId.isEmpty())
        return;
    const int auth = m_authGen;
    api(QStringLiteral("POST"), QStringLiteral("/api/shares/invites/") + encodeSegment(shareId) + QStringLiteral("/accept"), {}, true,
        [this, auth, shareId](QJsonObject reply, QString error) {
            if (auth != m_authGen)
                return;
            if (!error.isEmpty()) {
                setStatus(error);
                return;
            }
            QJsonArray keptInvites;
            for (const auto &v : m_shareInvites) {
                if (v.toObject().value(QStringLiteral("shareId")).toString() != shareId)
                    keptInvites.append(v);
            }
            m_shareInvites = keptInvites;
            const auto res = reply.value(QStringLiteral("resource")).toObject();
            if (!res.isEmpty()) {
                upsertShareResourceLocal(res);
                if (res.value(QStringLiteral("kind")).toString() == QLatin1String("list"))
                    m_activeTaskListId = res.value(QStringLiteral("id")).toString();
            } else {
                saveSharesCache();
            }
            rebuild();
            emit changed();
        });
}

void Backend::declineShareInvite(const QString &shareId) {
    if (!signedIn() || shareId.isEmpty())
        return;
    const int auth = m_authGen;
    api(QStringLiteral("POST"), QStringLiteral("/api/shares/invites/") + encodeSegment(shareId) + QStringLiteral("/decline"), {}, true,
        [this, auth, shareId](QJsonObject, QString error) {
            if (auth != m_authGen)
                return;
            if (!error.isEmpty()) {
                setStatus(error);
                return;
            }
            QJsonArray kept;
            for (const auto &v : m_shareInvites) {
                if (v.toObject().value(QStringLiteral("shareId")).toString() != shareId)
                    kept.append(v);
            }
            m_shareInvites = kept;
            saveSharesCache();
            rebuild();
            emit changed();
        });
}

void Backend::flushDirtyShares(std::function<void()> done) {
    if (!signedIn() || m_dirtyShareIds.isEmpty()) {
        if (done)
            done();
        return;
    }
    const QString id = *m_dirtyShareIds.constBegin();
    const auto res = findShareResource(id);
    if (res.isEmpty()) {
        m_dirtyShareIds.remove(id);
        flushDirtyShares(std::move(done));
        return;
    }
    const bool isOwner = res.value(QStringLiteral("isOwner")).toBool();
    const QString kind = res.value(QStringLiteral("kind")).toString();
    const QJsonObject payload = isOwner ? buildOwnedShareDocument(kind, id) : res.value(QStringLiteral("document")).toObject();
    if (payload.isEmpty()) {
        m_dirtyShareIds.remove(id);
        flushDirtyShares(std::move(done));
        return;
    }
    QJsonObject body;
    body.insert(QStringLiteral("document"), payload);
    const int auth = m_authGen;
    api(QStringLiteral("PUT"), QStringLiteral("/api/shares/") + encodeSegment(id), body, true,
        [this, auth, id, done = std::move(done)](QJsonObject reply, QString error) mutable {
            if (auth != m_authGen)
                return;
            if (error.isEmpty()) {
                m_dirtyShareIds.remove(id);
                m_pendingShareDeletes.remove(id);
                const auto updated = reply.value(QStringLiteral("resource")).toObject();
                if (!updated.isEmpty()) {
                    upsertShareResourceLocal(updated);
                    if (updated.value(QStringLiteral("isOwner")).toBool())
                        mergeOwnedSharesIntoDoc();
                }
            }
            if (error.isEmpty() && !m_dirtyShareIds.isEmpty()) {
                flushDirtyShares(std::move(done));
                return;
            }
            if (done)
                done();
        });
}

void Backend::mergeOwnedSharesIntoDoc() {
    bool changedDoc = false;
    auto nextDoc = m_doc;
    QJsonArray lists = nextDoc.value(QStringLiteral("taskLists")).toArray();
    QJsonArray items = nextDoc.value(QStringLiteral("items")).toArray();
    QSet<QString> deletedLists;
    for (const auto &v : nextDoc.value(QStringLiteral("deletedTaskListIds")).toArray())
        deletedLists.insert(v.toString());
    QSet<QString> deletedItems;
    for (const auto &v : nextDoc.value(QStringLiteral("deletedIds")).toArray())
        deletedItems.insert(v.toString());

    for (const auto &v : m_shareResources) {
        const auto res = v.toObject();
        if (!res.value(QStringLiteral("isOwner")).toBool())
            continue;
        const QString id = res.value(QStringLiteral("id")).toString();
        const QString kind = res.value(QStringLiteral("kind")).toString();
        const auto remoteDoc = res.value(QStringLiteral("document")).toObject();
        if (remoteDoc.isEmpty())
            continue;
        if (kind == QLatin1String("list") && !deletedLists.contains(id)) {
            QJsonObject localList;
            int listIdx = -1;
            for (int i = 0; i < lists.size(); ++i) {
                if (lists.at(i).toObject().value(QStringLiteral("id")).toString() == id) {
                    localList = lists.at(i).toObject();
                    listIdx = i;
                    break;
                }
            }
            QJsonArray localListItems;
            QJsonArray otherItems;
            for (const auto &iv : items) {
                const auto item = iv.toObject();
                if (item.value(QStringLiteral("kind")).toString().compare(QLatin1String("todo"), Qt::CaseInsensitive) == 0 &&
                    item.value(QStringLiteral("listId")).toString() == id) {
                    localListItems.append(item);
                } else {
                    otherItems.append(item);
                }
            }
            QJsonObject localBundle;
            if (!localList.isEmpty())
                localBundle.insert(QStringLiteral("list"), localList);
            localBundle.insert(QStringLiteral("items"), localListItems);
            localBundle.insert(QStringLiteral("deletedIds"), QJsonArray());
            const auto merged = mergeSharedListDoc(localBundle, remoteDoc, id);
            const auto mergedList = merged.value(QStringLiteral("list")).toObject();
            if (listIdx >= 0) {
                if (!jsonEqual(lists.at(listIdx), mergedList)) {
                    lists.replace(listIdx, mergedList);
                    changedDoc = true;
                }
            } else {
                lists.append(mergedList);
                changedDoc = true;
            }
            const auto mergedItems = merged.value(QStringLiteral("items")).toArray();
            if (!jsonEqual(localListItems, mergedItems)) {
                QJsonArray combined = mergedItems;
                for (const auto &ov : otherItems)
                    combined.append(ov);
                items = combined;
                changedDoc = true;
            }
        } else if (kind == QLatin1String("note") && !deletedItems.contains(id)) {
            int idx = -1;
            QJsonObject localNote;
            for (int i = 0; i < items.size(); ++i) {
                if (items.at(i).toObject().value(QStringLiteral("id")).toString() == id) {
                    localNote = items.at(i).toObject();
                    idx = i;
                    break;
                }
            }
            QJsonObject localBundle;
            if (!localNote.isEmpty())
                localBundle.insert(QStringLiteral("note"), localNote);
            const auto merged = mergeSharedNoteDoc(localBundle, remoteDoc, id).value(QStringLiteral("note")).toObject();
            if (idx >= 0) {
                if (!jsonEqual(items.at(idx), merged)) {
                    items.replace(idx, merged);
                    changedDoc = true;
                }
            } else {
                items.prepend(merged);
                changedDoc = true;
            }
        }
    }

    if (changedDoc) {
        nextDoc.insert(QStringLiteral("taskLists"), lists);
        nextDoc.insert(QStringLiteral("items"), items);
        m_doc = nextDoc;
        saveVault();
        rebuild();
        emit changed();
    }
}

void Backend::syncShares() {
    if (!signedIn())
        return;
    const int auth = m_authGen;
    flushDirtyShares([this, auth]() {
        if (auth != m_authGen || !signedIn())
            return;
        api(QStringLiteral("GET"), QStringLiteral("/api/shares"), {}, true, [this, auth](QJsonObject body, QString error) {
            if (auth != m_authGen || !error.isEmpty())
                return;
            m_shareInvites = body.value(QStringLiteral("invites")).toArray();
            m_shareResources = body.value(QStringLiteral("resources")).toArray();
            saveSharesCache();
            mergeOwnedSharesIntoDoc();
            if (!m_activeTaskListId.isEmpty()) {
                bool exists = false;
                for (const auto &entry : taskLists()) {
                    if (entry.toMap().value(QStringLiteral("id")).toString() == m_activeTaskListId) {
                        exists = true;
                        break;
                    }
                }
                if (!exists)
                    m_activeTaskListId.clear();
            }
            rebuild();
            emit changed();
        });
    });
}
