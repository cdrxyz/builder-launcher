#include "backend.h"

#include "crypto.h"
#include "library.h"
#include "merge.h"
#include "s3.h"

#include <QCoreApplication>
#include <QDate>
#include <QDateTime>
#include <QDir>
#include <QFileDialog>
#include <QGuiApplication>
#include <QJsonArray>
#include <QPrintDialog>
#include <QPrinter>
#include <QSaveFile>
#include <QStandardPaths>
#include <QTextDocument>
#include <QJsonDocument>
#include <QSet>
#include <QProcess>
#include <QUrl>
#include <QUrlQuery>
#include <QWindow>
#include <QXmlStreamReader>
#include <algorithm>

namespace {

QJsonObject objectOf(const QByteArray &body) {
    return QJsonDocument::fromJson(body).object();
}

QString failure(const QByteArray &body, int status, const QString &transport) {
    if (!transport.isEmpty() && status == 0)
        return transport;
    const QString message = objectOf(body).value(QStringLiteral("error")).toString();
    if (!message.isEmpty())
        return message;
    return status == 0 ? QCoreApplication::translate("Backend", "Could not reach builder.cdr.xyz.") : QStringLiteral("HTTP %1").arg(status);
}

// The server copy wins a subscribedAt tie and drops a local feed check.
// Put that stamp back onto the merged show when the desk has one.
void copyLocalShowChecks(QJsonObject &merged, const QJsonObject &local) {
    QHash<QString, QJsonValue> checks;
    const auto localShows = local.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray();
    for (const auto &value : localShows) {
        const auto show = value.toObject();
        const auto stamp = show.value(QStringLiteral("lastCheckedAt"));
        if (!stamp.isDouble() || stamp.toDouble() <= 0)
            continue;
        const QString feed = show.value(QStringLiteral("feedUrl")).toString().toLower();
        if (!feed.isEmpty())
            checks.insert(feed, stamp);
    }
    if (checks.isEmpty())
        return;
    auto pods = merged.value(QStringLiteral("podcasts")).toObject();
    QJsonArray shows;
    bool applied = false;
    for (const auto &value : pods.value(QStringLiteral("shows")).toArray()) {
        auto show = value.toObject();
        const auto found = checks.constFind(show.value(QStringLiteral("feedUrl")).toString().toLower());
        if (found != checks.constEnd()) {
            show.insert(QStringLiteral("lastCheckedAt"), *found);
            applied = true;
        }
        shows.append(show);
    }
    if (!applied)
        return;
    pods.insert(QStringLiteral("shows"), shows);
    merged.insert(QStringLiteral("podcasts"), pods);
}

} // namespace

bool looksLikeUrl(const QString &text);

void Backend::refreshAuth(std::function<void(const QString &)> done) {
    m_refreshWaiters.append(std::move(done));
    if (m_refreshing)
        return;
    m_refreshing = true;
    const int auth = m_authGen;
    QJsonObject refreshBody;
    refreshBody.insert(QStringLiteral("refreshToken"), m_refresh);
    m_http.request(QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/refresh")),
                   QJsonDocument(refreshBody).toJson(QJsonDocument::Compact), {},
                   [this, auth](int code, const QByteArray &raw, const QString &error) {
                       m_refreshing = false;
                       const auto waiters = std::move(m_refreshWaiters);
                       m_refreshWaiters.clear();
                       if (auth != m_authGen) {
                           for (const auto &waiter : waiters)
                               waiter(tr("Signed out."));
                           return;
                       }
                       const auto next = objectOf(raw);
                       if (code == 401) {
                           m_token.clear();
                           m_refresh.clear();
                           saveSession();
                           m_backgroundSync.stop();
                           const QString expired = tr("Session expired. Sign in again.");
                           setStatus(expired);
                           emit changed();
                           for (const auto &waiter : waiters)
                               waiter(expired);
                           return;
                       }
                       if (code < 200 || code >= 300 || next.value(QStringLiteral("token")).toString().isEmpty()) {
                           const QString message = error.isEmpty() ? failure(raw, code, error) : error;
                           for (const auto &waiter : waiters)
                               waiter(message);
                           return;
                       }
                       m_token = next.value(QStringLiteral("token")).toString();
                       if (!next.value(QStringLiteral("refreshToken")).toString().isEmpty())
                           m_refresh = next.value(QStringLiteral("refreshToken")).toString();
                       saveSession();
                       for (const auto &waiter : waiters)
                           waiter({});
                   });
}

void Backend::api(const QString &method, const QString &path, const QJsonObject &body, bool refresh,
                  const std::function<void(QJsonObject, QString)> &done) {
    const QByteArray payload = body.isEmpty() && method == QLatin1String("GET") ? QByteArray() : QJsonDocument(body).toJson(QJsonDocument::Compact);
    m_http.request(method, QUrl(m_api + path), method == QLatin1String("GET") ? QByteArray() : payload, m_token,
                   [this, method, path, body, refresh, done](int status, const QByteArray &bytes, const QString &transport) {
                       if (status == 401 && refresh && !m_refresh.isEmpty()) {
                           refreshAuth([this, method, path, body, done](const QString &refreshError) {
                               if (!refreshError.isEmpty()) {
                                   done({}, refreshError);
                                   return;
                               }
                               api(method, path, body, false, done);
                           });
                           return;
                       }
                       if (status < 200 || status >= 300) {
                           done({}, failure(bytes, status, transport));
                           return;
                       }
                       done(objectOf(bytes), {});
                   });
}

void Backend::apiBytes(const QString &method, const QString &path, const QJsonObject &body, const QByteArray &accept,
                       bool refresh, const std::function<void(QByteArray, QString)> &done) {
    const QByteArray payload = body.isEmpty() && method == QLatin1String("GET") ? QByteArray() : QJsonDocument(body).toJson(QJsonDocument::Compact);
    m_http.request(method, QUrl(m_api + path), method == QLatin1String("GET") ? QByteArray() : payload, m_token, accept,
                   30000, nullptr,
                   [this, method, path, body, accept, refresh, done](int status, const QString &, const QByteArray &bytes,
                                                                     const QString &transport) {
                       if (status == 401 && refresh && !m_refresh.isEmpty()) {
                           refreshAuth([this, method, path, body, accept, done](const QString &refreshError) {
                               if (!refreshError.isEmpty()) {
                                   done({}, refreshError);
                                   return;
                               }
                               apiBytes(method, path, body, accept, false, done);
                           });
                           return;
                       }
                       if (status < 200 || status >= 300) {
                           done({}, failure(bytes, status, transport));
                           return;
                       }
                       done(bytes, {});
                   });
}

void Backend::afterAuth(const QJsonObject &body) {
    ++m_authGen;
    m_sendIsPush = false;
    m_email = body.value(QStringLiteral("email")).toString();
    m_token = body.value(QStringLiteral("token")).toString();
    m_refresh = body.value(QStringLiteral("refreshToken")).toString();
    saveSession();
    emit changed();
    armBackgroundSync();
    pull();
}

void Backend::signIn(const QString &email, const QString &password) {
    QJsonObject body{{QStringLiteral("email"), email.trimmed()}, {QStringLiteral("password"), password}};
    setStatus(tr("Signing in…"));
    // Keep the current session until the new one arrives. A failed login must
    // not sign the desk out, and the login call itself must not send the old token.
    m_http.request(QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/login")),
                   QJsonDocument(body).toJson(QJsonDocument::Compact), {},
                   [this](int status, const QByteArray &bytes, const QString &transport) {
                       if (status < 200 || status >= 300) {
                           setStatus(failure(bytes, status, transport));
                           return;
                       }
                       afterAuth(objectOf(bytes));
                   });
}

void Backend::signUp(const QString &email, const QString &password, const QString &code) {
    if (!signupCodeOpens(code)) {
        joinWaitlist(email);
        return;
    }
    QJsonObject body{{QStringLiteral("email"), email.trimmed()},
                     {QStringLiteral("password"), password},
                     {QStringLiteral("code"), code.trimmed()}};
    setStatus(tr("Creating the account…"));
    m_http.request(QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/signup")),
                   QJsonDocument(body).toJson(QJsonDocument::Compact), {},
                   [this](int status, const QByteArray &bytes, const QString &transport) {
                       if (status < 200 || status >= 300) {
                           setStatus(failure(bytes, status, transport));
                           return;
                       }
                       afterAuth(objectOf(bytes));
                   });
}

void Backend::joinWaitlist(const QString &email) {
    QJsonObject body{{QStringLiteral("email"), email.trimmed()}};
    m_http.request(QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/waitlist")),
                   QJsonDocument(body).toJson(QJsonDocument::Compact), {},
                   [this](int status, const QByteArray &bytes, const QString &transport) {
                       if (status < 200 || status >= 300) {
                           setStatus(failure(bytes, status, transport));
                           return;
                       }
                       setStatus(tr("Joined the waitlist."));
                   });
}

void Backend::signOut() {
    ++m_authGen;
    m_sendIsPush = false;
    QJsonObject body{{QStringLiteral("refreshToken"), m_refresh}};
    const QString token = m_token;
    m_token.clear();
    m_refresh.clear();
    m_email.clear();
    saveSession();
    m_backgroundSync.stop();
    if (!token.isEmpty() && token != QLatin1String("demo")) {
        m_http.request(QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/logout")),
                       QJsonDocument(body).toJson(QJsonDocument::Compact), token,
                       [](int, const QByteArray &, const QString &) {});
    }
    setStatus(tr("Signed out."));
    rebuild();
}

void Backend::setIncludeAi(bool on) {
    m_includeAi = on;
    saveSession();
    emit changed();
}

void Backend::saveApiKey(const QString &key) {
    if (!m_includeAi) {
        setStatus(tr("Turn on Include AI credentials to sync the key."));
        return;
    }
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("apiKey"), key.trimmed());
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    setStatus(key.trimmed().isEmpty() ? tr("Cleared the API key.") : tr("Saved the API key."));
}

void Backend::setWeatherUnits(const QString &units) {
    const QString nextUnit = units.trimmed().toUpper() == QLatin1String("IMPERIAL") ? QStringLiteral("IMPERIAL") : QStringLiteral("METRIC");
    if (weatherUnits() == nextUnit)
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("weatherUnits"), nextUnit);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    publishBar();
}

bool Backend::exportBackupToPath(const QString &path) {
    if (path.trimmed().isEmpty())
        return false;
    flushNoteSave();
    QJsonObject exported = m_doc;
    if (!m_includeAi) {
        auto settings = exported.value(QStringLiteral("settings")).toObject();
        if (!settings.isEmpty()) {
            settings.remove(QStringLiteral("apiKey"));
            settings.remove(QStringLiteral("oauthAccess"));
            settings.remove(QStringLiteral("oauthRefresh"));
            settings.remove(QStringLiteral("oauthAccount"));
            settings.remove(QStringLiteral("oauthExpiresAtEpochMs"));
            exported.insert(QStringLiteral("settings"), settings);
        }
    }
    QSaveFile file(path);
    if (!file.open(QIODevice::WriteOnly)) {
        setStatus(tr("Could not save backup."));
        return false;
    }
    file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    const QByteArray bytes = QJsonDocument(exported).toJson(QJsonDocument::Indented);
    if (file.write(bytes) != bytes.size() || !file.commit()) {
        setStatus(tr("Could not save backup."));
        return false;
    }
    setStatus(tr("Backup saved."));
    return true;
}

void Backend::exportBackup() {
    QString dir = QStandardPaths::writableLocation(QStandardPaths::DownloadLocation);
    if (dir.isEmpty())
        dir = QDir::homePath();
    const QString suggested = dir + QStringLiteral("/builder-launcher-backup-") +
                              QDate::currentDate().toString(Qt::ISODate) + QStringLiteral(".json");
    QFileDialog dialog;
    dialog.setAcceptMode(QFileDialog::AcceptSave);
    dialog.setWindowTitle(tr("Export backup"));
    dialog.setNameFilter(tr("JSON files (*.json)"));
    dialog.selectFile(suggested);
    if (!dialog.windowHandle())
        dialog.winId();
    if (QWindow *window = dialog.windowHandle())
        window->setTransientParent(QGuiApplication::focusWindow());
    if (dialog.exec() != QDialog::Accepted)
        return;
    const QStringList files = dialog.selectedFiles();
    if (!files.isEmpty())
        exportBackupToPath(files.first());
}

void Backend::saveS3Config(const QString &endpoint, const QString &bucket, const QString &accessKey,
                           const QString &secretKey, const QString &encryptionKey) {
    m_s3.endpoint = endpoint.trimmed();
    m_s3.bucket = bucket.trimmed();
    m_s3.accessKey = accessKey.trimmed();
    m_s3.secretKey = secretKey.trimmed();
    m_s3.encryptionKey = encryptionKey;
    if (!::saveS3Config(deskDataDir() + QStringLiteral("/s3.json"), m_s3)) {
        setStatus(tr("Could not save S3 settings."));
        return;
    }
    setStatus(tr("S3 settings saved."));
    emit changed();
}

void Backend::s3Push() {
    if (m_syncing)
        return;
    flushNoteSave();
    if (!signedIn()) {
        setStatus(tr("Sign in to sync."));
        return;
    }
    if (!m_s3.ready()) {
        setStatus(tr("Fill in all S3 fields and the encryption key."));
        return;
    }
    QJsonObject outgoing = slimDoc(m_doc);
    if (!m_includeAi) {
        auto settings = outgoing.value(QStringLiteral("settings")).toObject();
        if (!settings.isEmpty()) {
            settings.remove(QStringLiteral("apiKey"));
            settings.remove(QStringLiteral("oauthAccess"));
            settings.remove(QStringLiteral("oauthRefresh"));
            settings.remove(QStringLiteral("oauthAccount"));
            settings.remove(QStringLiteral("oauthExpiresAtEpochMs"));
            outgoing.insert(QStringLiteral("settings"), settings);
        }
    }
    const QByteArray plain = QJsonDocument(outgoing).toJson(QJsonDocument::Compact);
    QString cryptoErr;
    const QByteArray encrypted = encryptBackup(plain, m_s3.encryptionKey, &cryptoErr);
    if (encrypted.isEmpty()) {
        setStatus(cryptoErr.isEmpty() ? tr("Encryption failed.") : cryptoErr);
        return;
    }
    const int auth = m_authGen;
    m_syncing = true;
    m_quietSync = false;
    setStatus(tr("Uploading S3 backup…"));
    emit changed();
    api(QStringLiteral("POST"), QStringLiteral("/api/s3/put"), s3PutPayload(m_s3, encrypted), true,
        [this, auth](QJsonObject, QString error) {
            m_syncing = false;
            if (auth != m_authGen) {
                emit changed();
                return;
            }
            if (!error.isEmpty()) {
                setStatus(error);
                emit changed();
                return;
            }
            setStatus(tr("S3 backup uploaded."));
            emit changed();
        });
}

void Backend::s3Pull() {
    if (m_syncing)
        return;
    flushNoteSave();
    if (!signedIn()) {
        setStatus(tr("Sign in to sync."));
        return;
    }
    if (!m_s3.ready()) {
        setStatus(tr("Fill in all S3 fields and the encryption key."));
        return;
    }
    const int auth = m_authGen;
    const QString key = m_s3.encryptionKey;
    m_syncing = true;
    m_quietSync = false;
    setStatus(tr("Downloading S3 backup…"));
    emit changed();
    apiBytes(QStringLiteral("POST"), QStringLiteral("/api/s3/get"), s3GetPayload(m_s3),
             QByteArrayLiteral("application/octet-stream, application/json"), true,
             [this, auth, key](QByteArray blob, QString error) {
                 m_syncing = false;
                 if (auth != m_authGen) {
                     emit changed();
                     return;
                 }
                 if (!error.isEmpty()) {
                     setStatus(error);
                     emit changed();
                     return;
                 }
                 QString cryptoErr;
                 const QByteArray plain = decryptBackup(blob, key, &cryptoErr);
                 if (!cryptoErr.isEmpty()) {
                     setStatus(cryptoErr);
                     emit changed();
                     return;
                 }
                 QJsonParseError parseErr;
                 const auto parsed = QJsonDocument::fromJson(plain, &parseErr);
                 if (parseErr.error != QJsonParseError::NoError || !parsed.isObject()) {
                     setStatus(tr("Decrypted backup is not valid JSON."));
                     emit changed();
                     return;
                 }
                 const auto local = m_doc;
                 auto merged = restoreLocalMedia(mergeDocs(local, parsed.object()), local);
                 copyLocalShowChecks(merged, local);
                 m_doc = merged;
                 ++m_editGen;
                 m_dirty = true;
                 saveVault();
                 setStatus(tr("S3 backup restored."));
                 rebuild();
                 scheduleSync({});
                 hydrate();
             });
}

void Backend::pull() { pull(false); }

void Backend::push() { push(false); }

void Backend::noteSyncFailure(bool quiet, const QString &error) {
    if (!quiet) {
        setStatus(error);
        emit changed();
        return;
    }
    // The header says the sync failed. The transport text stays off it.
    if (m_quietFailed)
        return;
    m_quietFailed = true;
    emit changed();
}

void Backend::noteSyncSuccess() { m_quietFailed = false; }

void Backend::pull(bool quiet) {
    flushNoteSave();
    if (m_token.isEmpty() || m_token == QLatin1String("demo")) {
        if (!quiet)
            setStatus(tr("Sign in to sync."));
        return;
    }
    const int send = ++m_sendId;
    const int auth = m_authGen;
    m_syncing = true;
    m_quietSync = quiet;
    if (!quiet)
        emit changed();
    api(QStringLiteral("GET"), QStringLiteral("/api/vault"), {}, true, [this, quiet, auth, send](QJsonObject body, QString error) {
        if (send != m_sendId)
            return;
        m_syncing = false;
        m_quietSync = false;
        // Sign-out, a new sign-in, or the sample desk. Refresh keeps this generation.
        if (auth != m_authGen) {
            m_sendIsPush = false;
            emit changed();
            return;
        }
        if (!error.isEmpty()) {
            m_sendIsPush = false;
            noteSyncFailure(quiet, error);
            return;
        }
        const bool existed = !body.value(QStringLiteral("document")).isNull() && body.value(QStringLiteral("document")).isObject();
        applyRemote(body.value(QStringLiteral("document")).toObject(), existed, quiet);
        // applyRemote may have started a push, which is now the newest send.
        if (send == m_sendId)
            m_sendIsPush = false;
    });
}

void Backend::push(bool quiet) {
    flushNoteSave();
    if (m_token.isEmpty() || m_token == QLatin1String("demo")) {
        if (!quiet)
            setStatus(tr("Sign in to sync."));
        return;
    }
    const int send = ++m_sendId;
    const int auth = m_authGen;
    const int generation = m_editGen;
    m_sendIsPush = true;
    m_syncing = true;
    m_quietSync = quiet;
    if (!quiet)
        emit changed();
    const auto local = m_doc;
    QJsonObject outgoing = slimDoc(m_doc);
    if (!m_includeAi) {
        auto settings = outgoing.value(QStringLiteral("settings")).toObject();
        if (!settings.isEmpty()) {
            settings.remove(QStringLiteral("apiKey"));
            settings.remove(QStringLiteral("oauthAccess"));
            settings.remove(QStringLiteral("oauthRefresh"));
            settings.remove(QStringLiteral("oauthAccount"));
            settings.remove(QStringLiteral("oauthExpiresAtEpochMs"));
            outgoing.insert(QStringLiteral("settings"), settings);
        }
    }
    QJsonObject body;
    body.insert(QStringLiteral("document"), outgoing);
    api(QStringLiteral("PUT"), QStringLiteral("/api/vault"), body, true,
        [this, local, generation, quiet, auth, send](QJsonObject body, QString error) {
            if (send != m_sendId)
                return;
            m_syncing = false;
            m_quietSync = false;
            m_sendIsPush = false;
            if (auth != m_authGen) {
                emit changed();
                return;
            }
            if (!error.isEmpty()) {
                noteSyncFailure(quiet, error);
                return;
            }
            noteSyncSuccess();
            m_revision = body.value(QStringLiteral("revision")).toInt();
            const auto remote = body.value(QStringLiteral("document")).toObject();
            // Undo or another edit landed while this upload was in flight. Join it
            // with the saved copy and send that, instead of putting the check back.
            if (generation != m_editGen) {
                const auto currentLocal = m_doc;
                m_doc = restoreLocalMedia(mergeDocs(m_doc, remote), currentLocal);
                copyLocalShowChecks(m_doc, currentLocal);
                m_dirty = true;
                saveVault();
                rebuild();
                // The later edit already armed the hold. Do not shorten it to 2 seconds.
                if (!m_syncTimer.isActive())
                    scheduleSync({});
                return;
            }
            m_doc = restoreLocalMedia(remote, local);
            copyLocalShowChecks(m_doc, local);
            m_dirty = false;
            saveVault();
            if (!quiet)
                setStatus(tr("Synced."));
            rebuild();
            hydrate();
        });
}

void Backend::applyRemote(const QJsonObject &remote, bool existed, bool quiet) {
    if (!existed) {
        const bool failed = m_quietFailed;
        noteSyncSuccess();
        if (m_dirty && signedIn())
            push(quiet);
        else if (!quiet)
            setStatus(tr("Signed in. Nothing in the account yet."));
        if (!quiet || failed)
            emit changed();
        return;
    }
    const auto local = m_doc;
    auto merged = mergeDocs(local, remote);
    // lastCheckedAt is not a synced edit. Judge the vault first, then put the
    // desk's feed check back so a matching quiet pull does not repaint.
    const bool upload = m_dirty || slimDiffers(merged, remote);
    copyLocalShowChecks(merged, local);
    if (upload) {
        if (!signedIn()) {
            emit changed();
            return;
        }
        // A push still in flight captured m_editGen. This merge has to count
        // so that reply cannot mark the desk clean.
        if (m_sendIsPush)
            ++m_editGen;
        m_doc = merged;
        m_revision = 0;
        m_dirty = true;
        saveVault();
        push(quiet);
        return;
    }
    // A background pull that already matches the desk should not repaint the
    // list, replace the status line, or drop the stored revision.
    if (quiet && !slimDiffers(merged, local)) {
        const bool failed = m_quietFailed;
        noteSyncSuccess();
        if (failed)
            emit changed();
        return;
    }
    // Signed out there is nothing to upload. Leave the local vault, the
    // revision, and the status line alone. A push still in flight captured
    // its edit generation and still has to lose the race.
    if (!signedIn()) {
        if (m_sendIsPush)
            ++m_editGen;
        emit changed();
        return;
    }
    if (m_sendIsPush)
        ++m_editGen;
    m_revision = 0;
    m_doc = restoreLocalMedia(merged, local);
    noteSyncSuccess();
    m_dirty = false;
    saveVault();
    if (!quiet)
        setStatus(tr("Synced."));
    rebuild();
    hydrate();
}

void Backend::runSlash(const QString &name) {
    const QString key = slashCommand(name);
    clearDraft();
    if (key == QLatin1String("pull")) {
        m_prompt = QStringLiteral("-");
        pull();
        rebuild();
        return;
    }
    if (key == QLatin1String("push")) {
        m_prompt = QStringLiteral("-");
        push();
        rebuild();
        return;
    }
    if (key == QLatin1String("help") || key == QLatin1String("keybindings")) {
        m_prompt = QStringLiteral("-");
        showHelp();
        rebuild();
        return;
    }
    if (key.isEmpty()) {
        setStatus(tr("Unknown slash command."));
        rebuild();
        return;
    }
    go(key);
}

void Backend::openSelection() {
    const auto rows = visibleRows();
    if (m_selected < 0 || m_selected >= rows.size())
        return;
    const QString kind = rows.at(m_selected).toMap().value(QStringLiteral("kind")).toString();
    if (kind == QLatin1String("slash") || kind == QLatin1String("note") || kind == QLatin1String("show") ||
        kind == QLatin1String("episode") || kind == QLatin1String("article") || kind == QLatin1String("video") ||
        kind == QLatin1String("video-hit") || kind == QLatin1String("hit") || kind == QLatin1String("link") ||
        kind == QLatin1String("stock"))
        activateSelection();
}

void Backend::submit() {
    const QString text = m_draft.trimmed();
    if (m_prompt == QLatin1String("@") || m_prompt == QLatin1String("#") || m_prompt == QLatin1String("*")) {
        setStatus(tr("Use the Android app for text and calls."));
        return;
    }
    if (text.isEmpty()) {
        if (m_prompt == QLatin1String("/")) {
            runSlash(selectedId());
            return;
        }
        if (m_prompt == QLatin1String("+")) {
            // From anywhere else, an empty note prompt opens the list.
            // On the list, it opens the selected note.
            if (m_page == QLatin1String("notes"))
                openSelection();
            else
                go(QStringLiteral("notes"));
            return;
        }
        if (m_prompt == QLatin1String("$")) {
            // On the list, Enter opens the selected ticker. Anywhere else it
            // shows the list, including from a chart already on screen.
            if (m_page == QLatin1String("stocks"))
                openSelection();
            else
                go(QStringLiteral("stocks"));
            return;
        }
        openSelection();
        return;
    }
    if (m_prompt == QLatin1String("/")) {
        runSlash(text);
        return;
    }
    if (m_prompt == QLatin1String("-") && m_page == QLatin1String("habits")) {
        const auto draft = parseHabit(text);
        if (draft.isEmpty()) {
            setStatus(tr("stretch daily · daily at noon Vitamin D · water every 4 hours"));
            return;
        }
        const QString editId = m_editingHabitId;
        m_editingHabitId.clear();
        clearDraft();
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (editId.isEmpty())
            mutate(addHabit(m_doc, draft, now));
        else
            mutate(updateHabit(m_doc, editId, draft, now));
        return;
    }
    if (m_prompt == QLatin1String("-")) {
        if (m_page == QLatin1String("clock")) {
            const auto alarms = parseAlarmInputs(text);
            if (!alarms.isEmpty()) {
                mutate(addAlarms(m_doc, alarms, QDateTime::currentMSecsSinceEpoch()));
                clearDraft();
                setStatus(tr("Alarm saved."));
                return;
            }
            const auto timer = parseTimerInput(text);
            if (timer.durationSec > 0) {
                startTimer(timer.durationSec, timer.label);
                clearDraft();
                setStatus(tr("Timer started."));
                return;
            }
            const bool explicitZone = text.startsWith(QLatin1String("zone "), Qt::CaseInsensitive) ||
                                      text.startsWith(QLatin1String("tz "), Qt::CaseInsensitive);
            if (explicitZone || !looksLikeMath(text)) {
                QString label;
                const QString cleaned = explicitZone ? text.section(QLatin1Char(' '), 1).trimmed() : text;
                if (!resolveTimeZoneId(cleaned, &label).isEmpty()) {
                    addWorldClock(cleaned);
                    clearDraft();
                    return;
                }
                if (explicitZone) {
                    setStatus(tr("Unknown time zone."));
                    return;
                }
            }
        }
        if (looksLikeMath(text)) {
            setStatus(evaluateMath(text));
            clearDraft();
            return;
        }
        if (text.isEmpty())
            return;
        mutate(addTask(m_doc, text, QDateTime::currentMSecsSinceEpoch()));
        clearDraft();
        return;
    }
    if (m_prompt == QLatin1String("+")) {
        if (text.isEmpty()) {
            go(QStringLiteral("notes"));
            return;
        }
        const auto next = addNote(m_doc, text, QDateTime::currentMSecsSinceEpoch());
        m_detailId = next.value(QStringLiteral("items")).toArray().first().toObject().value(QStringLiteral("id")).toString();
        // Set the page before mutate rebuilds, or history records the old page
        // with this note's id and Back stops on a blank extra step.
        m_page = QStringLiteral("note");
        mutate(next);
        clearDraft();
        rebuild();
        return;
    }
    if (m_prompt == QLatin1String("$")) {
        if (text.isEmpty()) {
            go(QStringLiteral("stocks"));
            return;
        }
        // A match list is already on screen. Enter adds the highlighted row
        // instead of looking the query up again and taking the first hit.
        if (m_page == QLatin1String("stocks") && m_showStockHits) {
            const auto rows = visibleRows();
            if (m_selected >= 0 && m_selected < rows.size() &&
                rows.at(m_selected).toMap().value(QStringLiteral("kind")).toString() == QLatin1String("stock-hit")) {
                activateSelection();
                return;
            }
        }
        searchStock(text);
        clearDraft();
        return;
    }
    if (m_prompt == QLatin1String("?")) {
        if (text.isEmpty())
            return;
        ask(text);
        clearDraft();
        return;
    }
    if (m_prompt == QLatin1String(">")) {
        if (m_page == QLatin1String("articles")) {
            bool ok = false;
            const int index = text.toInt(&ok);
            if (ok) {
                if (index >= 1 && index <= m_rows.size()) {
                    m_detailId = m_rows.at(index - 1).toMap().value(QStringLiteral("id")).toString();
                    m_page = QStringLiteral("article");
                    clearDraft();
                    rebuild();
                    probeArticleAudio(m_detailId, false);
                } else {
                    setStatus(tr("No article %1.").arg(text));
                }
                return;
            }
            if (!looksLikeUrl(text)) {
                setStatus(tr("Paste an article URL."));
                return;
            }
            saveArticle(text);
            clearDraft();
            return;
        }
        if (m_page == QLatin1String("videos")) {
            if (!youtubeIdOf(text).isEmpty()) {
                saveVideo(text);
                clearDraft();
                return;
            }
            searchVideos(text);
            clearDraft();
            return;
        }
        if (!youtubeIdOf(text).isEmpty())
            saveVideo(text);
        else if (looksLikeUrl(text))
            saveArticle(text);
        else
            searchPodcast(text);
        clearDraft();
        return;
    }
}

bool Backend::signupOpens(const QString &code) const {
    return signupCodeOpens(code);
}

void Backend::undo() {
    m_noteUndoId.clear();
    if (!m_removing.isEmpty()) {
        cancelRemovals();
        return;
    }
    if (m_undo.isEmpty())
        return;
    const auto restored = stampUndo(m_doc, m_undo.takeLast(), QDateTime::currentMSecsSinceEpoch());
    m_redo.append(m_doc);
    m_doc = restored;
    ++m_editGen;
    m_dirty = true;
    saveVault();
    rebuild();
    scheduleSync({});
}

void Backend::redo() {
    m_noteUndoId.clear();
    if (!m_removing.isEmpty()) {
        cancelRemovals();
        return;
    }
    if (m_redo.isEmpty())
        return;
    const auto restored = stampUndo(m_doc, m_redo.takeLast(), QDateTime::currentMSecsSinceEpoch());
    m_undo.append(m_doc);
    m_doc = restored;
    ++m_editGen;
    m_dirty = true;
    saveVault();
    rebuild();
    scheduleSync({});
}

void Backend::editSelection() {
    const QString id = selectedId();
    if (id.isEmpty() || m_page != QLatin1String("habits"))
        return;
    const auto habit = findById(m_doc.value(QStringLiteral("habits")).toArray(), id);
    if (habit.isEmpty())
        return;
    m_editingHabitId = id;
    m_prompt = QStringLiteral("-");
    m_draft = habitPhrase(habit);
    emit changed();
}

void Backend::toggleSelection() {
    const QString id = selectedId();
    if (id.isEmpty())
        return;
    const auto rows = visibleRows();
    const QString kind = rows.at(m_selected).toMap().value(QStringLiteral("kind")).toString();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (kind == QLatin1String("habit-reminders")) {
        const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
        const bool on = !settings.contains(QStringLiteral("habitReminders")) || settings.value(QStringLiteral("habitReminders")).toBool();
        setHabitReminders(!on);
    } else if (kind == QLatin1String("habit-sound")) {
        setHabitSound(id.mid(QStringLiteral("habit-sound-").size()));
    } else if (kind == QLatin1String("habit")) {
        const qint64 slot = openHabitSlot(findById(m_doc.value(QStringLiteral("habits")).toArray(), id), now);
        mutate(toggleHabit(m_doc, id, slot, now));
    } else if (kind == QLatin1String("todo") || kind == QLatin1String("done"))
        toggleTodo(id);
    else if (kind == QLatin1String("alarm"))
        mutate(toggleAlarm(m_doc, id, now));
    else if (kind == QLatin1String("timer"))
        toggleTimer(id);
}

void Backend::renameTask(const QString &id, const QString &text) {
    const QString clean = barTaskText(text);
    if (id.isEmpty() || clean.isEmpty())
        return;
    for (const auto &value : m_doc.value(QStringLiteral("items")).toArray()) {
        const auto item = value.toObject();
        if (item.value(QStringLiteral("id")).toString() != id)
            continue;
        if (item.value(QStringLiteral("kind")).toString().compare(QLatin1String("todo"), Qt::CaseInsensitive) != 0)
            return;
        if (item.value(QStringLiteral("text")).toString() == clean)
            return;
        mutate(updateItemText(m_doc, id, clean, QDateTime::currentMSecsSinceEpoch()), QStringLiteral("text"));
        return;
    }
}

void Backend::commitRemoval(const QString &id) {
    const QString kind = m_removalKind.take(id);
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (kind == QLatin1String("note")) {
        dropNoteHistory(id);
        if (m_page == QLatin1String("note") && m_detailId == id) {
            m_composing = false;
            m_page = QStringLiteral("notes");
            m_detailId.clear();
            m_detail.clear();
            m_selected = 0;
            applyPrompt(m_page);
            clearDraft();
            m_status.clear();
        }
        mutate(deleteItem(m_doc, id, now));
        return;
    }
    if (kind != QLatin1String("show"))
        return;
    if (m_page == QLatin1String("show") && m_detailId.compare(id, Qt::CaseInsensitive) == 0) {
        m_page = QStringLiteral("podcasts");
        m_detailId.clear();
        m_selected = 0;
        applyPrompt(m_page);
        clearDraft();
    }
    auto pods = m_doc.value(QStringLiteral("podcasts")).toObject();
    QJsonArray shows;
    for (const auto &value : pods.value(QStringLiteral("shows")).toArray())
        if (value.toObject().value(QStringLiteral("feedUrl")).toString().compare(id, Qt::CaseInsensitive) != 0)
            shows.append(value);
    QJsonArray episodes;
    QSet<QString> dropped;
    for (const auto &value : pods.value(QStringLiteral("episodes")).toArray()) {
        const auto episode = value.toObject();
        const QString showId = episode.value(QStringLiteral("showId")).toString(episode.value(QStringLiteral("feedUrl")).toString());
        if (showId.compare(id, Qt::CaseInsensitive) == 0)
            dropped.insert(episode.value(QStringLiteral("id")).toString());
        else
            episodes.append(episode);
    }
    QJsonArray progress;
    for (const auto &value : pods.value(QStringLiteral("progress")).toArray())
        if (!dropped.contains(value.toObject().value(QStringLiteral("episodeId")).toString()))
            progress.append(value);
    auto deletedShowAt = pods.value(QStringLiteral("deletedShowAt")).toObject();
    deletedShowAt.insert(id.toLower(), double(now));
    pods.insert(QStringLiteral("shows"), shows);
    pods.insert(QStringLiteral("episodes"), episodes);
    pods.insert(QStringLiteral("progress"), progress);
    pods.insert(QStringLiteral("deletedShowAt"), deletedShowAt);
    auto next = m_doc;
    next.insert(QStringLiteral("podcasts"), pods);
    mutate(touchExported(next, now));
}

void Backend::deleteOpenStock() {
    const QString symbol = m_detailId;
    removeWatched(symbol);
    // The chart is the current page. Drop it so Back does not open a ticker
    // that just left the watchlist, then show the page that was under it.
    for (int index = m_history.size() - 1; index >= 0; --index) {
        const Place place = m_history.at(index);
        if (place.page != QLatin1String("stock") || place.detailId.compare(symbol, Qt::CaseInsensitive) != 0)
            continue;
        m_history.removeAt(index);
        if (index <= m_historyIndex)
            --m_historyIndex;
    }
    if (m_history.isEmpty()) {
        m_historyIndex = 0;
        go(QStringLiteral("stocks"));
        return;
    }
    if (m_historyIndex >= m_history.size())
        m_historyIndex = m_history.size() - 1;
    if (m_historyIndex < 0)
        m_historyIndex = 0;
    travel(0);
    if (m_page == QLatin1String("stock"))
        go(QStringLiteral("stocks"));
}

void Backend::deleteSelection() {
    if (m_page == QLatin1String("stock") && m_draft.trimmed().isEmpty() && !m_detailId.isEmpty()) {
        deleteOpenStock();
        return;
    }
    const QString id = selectedId();
    if (id.isEmpty())
        return;
    if (m_removing.contains(id)) {
        cancelRemoval(id);
        return;
    }
    const auto rows = visibleRows();
    const QString kind = rows.at(m_selected).toMap().value(QStringLiteral("kind")).toString();
    if (kind == QLatin1String("note") || kind == QLatin1String("show")) {
        beginRemoval(id, kind, m_selected);
        return;
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (kind == QLatin1String("habit"))
        mutate(deleteHabit(m_doc, id, now));
    else if (kind == QLatin1String("alarm"))
        mutate(deleteAlarm(m_doc, id, now));
    else if (kind == QLatin1String("timer"))
        deleteTimer(id);
    else if (kind == QLatin1String("zone"))
        mutate(deleteZone(m_doc, id, now));
    else if (kind == QLatin1String("todo") || kind == QLatin1String("done"))
        mutate(deleteItem(m_doc, id, now));
    else if (kind == QLatin1String("stock"))
        removeWatched(id);
    else if (kind == QLatin1String("article") || kind == QLatin1String("video")) {
        const QString bagName = kind == QLatin1String("article") ? QStringLiteral("reads") : QStringLiteral("videos");
        const QString listName = kind == QLatin1String("article") ? QStringLiteral("articles") : QStringLiteral("videos");
        const QString progressKey = kind == QLatin1String("article") ? QStringLiteral("articleId") : QStringLiteral("videoId");
        auto bag = m_doc.value(bagName).toObject();
        QJsonArray kept;
        for (const auto &value : bag.value(listName).toArray())
            if (value.toObject().value(QStringLiteral("id")).toString() != id)
                kept.append(value);
        QJsonArray progress;
        for (const auto &value : bag.value(QStringLiteral("progress")).toArray())
            if (value.toObject().value(progressKey).toString() != id)
                progress.append(value);
        QJsonArray deleted = bag.value(QStringLiteral("deletedIds")).toArray();
        deleted.append(id);
        auto deletedAt = bag.value(QStringLiteral("deletedAt")).toObject();
        deletedAt.insert(id, double(now));
        bag.insert(listName, kept);
        bag.insert(QStringLiteral("progress"), progress);
        bag.insert(QStringLiteral("deletedIds"), deleted);
        bag.insert(QStringLiteral("deletedAt"), deletedAt);
        auto next = m_doc;
        next.insert(bagName, bag);
        mutate(touchExported(next, now));
    }
}

void Backend::deleteOpenNote() {
    if (m_page != QLatin1String("note") || m_detailId.isEmpty())
        return;
    m_noteUndoId.clear();
    flushNoteSave();
    const QString id = m_detailId;
    if (m_removing.contains(id)) {
        cancelRemoval(id);
        return;
    }
    int index = 0;
    const auto notes = notesOf(m_doc);
    for (int i = 0; i < notes.size(); ++i) {
        if (notes.at(i).value(QStringLiteral("id")).toString() == id) {
            index = i;
            break;
        }
    }
    // Every visit to this note has to go, including one opened again after Back.
    // The row itself stays until the leave finishes, so a second press can keep it.
    dropNoteHistory(id);
    m_composing = false;
    m_page = QStringLiteral("notes");
    m_detailId.clear();
    m_detail.clear();
    m_selected = 0;
    applyPrompt(m_page);
    clearDraft();
    m_status.clear();
    // A page that was ahead of the note slides into the cursor. Step onto the
    // previous entry so visit() records this list there and leaves that page
    // ahead, instead of appending the list behind it.
    if (m_historyIndex > 0 && m_historyIndex < m_history.size()) {
        Place notes;
        notes.page = QStringLiteral("notes");
        if (!(m_history.at(m_historyIndex) == notes)) {
            --m_historyIndex;
            emit historyChanged();
        }
    }
    beginRemoval(id, QStringLiteral("note"), index);
    rebuild();
}

void Backend::printOpenNote() {
    if (m_page != QLatin1String("note"))
        return;
    const QString text = m_detail;
    if (text.trimmed().isEmpty()) {
        setStatus(tr("Nothing to print."));
        return;
    }
    QTextDocument document;
    prepareNoteDocument(document, text);
    QPrinter printer(QPrinter::HighResolution);
    printer.setDocName(noteTitle(text));
    QPrintDialog dialog(&printer);
    dialog.setWindowTitle(tr("Print note"));
    // Wayland ignores a parentless dialog. Create the window, then parent it
    // to the desk that currently has focus.
    if (!dialog.windowHandle())
        dialog.winId();
    if (QWindow *window = dialog.windowHandle())
        window->setTransientParent(QGuiApplication::focusWindow());
    if (dialog.exec() != QDialog::Accepted)
        return;
    document.print(&printer);
}

void Backend::activateSelection() {
    const QString id = selectedId();
    if (id.isEmpty())
        return;
    if (m_removing.contains(id))
        cancelRemoval(id);
    const auto rows = visibleRows();
    const QString kind = rows.at(m_selected).toMap().value(QStringLiteral("kind")).toString();
    if (kind == QLatin1String("todo") || kind == QLatin1String("done") || kind == QLatin1String("habit") ||
        kind == QLatin1String("habit-reminders") || kind == QLatin1String("habit-sound") || kind == QLatin1String("timer")) {
        toggleSelection();
        return;
    }
    if (kind == QLatin1String("note")) {
        m_detailId = id;
        m_page = QStringLiteral("note");
        rebuild();
        return;
    }
    if (kind == QLatin1String("show")) {
        m_detailId = id;
        m_page = QStringLiteral("show");
        rebuild();
        return;
    }
    if (kind == QLatin1String("episode")) {
        const auto pods = m_doc.value(QStringLiteral("podcasts")).toObject();
        const auto episode = findById(pods.value(QStringLiteral("episodes")).toArray(), id);
        const QString showId = episode.value(QStringLiteral("showId")).toString(episode.value(QStringLiteral("feedUrl")).toString());
        QString showTitle;
        for (const auto &value : pods.value(QStringLiteral("shows")).toArray()) {
            const auto show = value.toObject();
            if (show.value(QStringLiteral("feedUrl")).toString().compare(showId, Qt::CaseInsensitive) == 0) {
                showTitle = show.value(QStringLiteral("title")).toString();
                break;
            }
        }
        playUrl(episode.value(QStringLiteral("enclosureUrl")).toString(), episode.value(QStringLiteral("title")).toString(),
                showTitle.isEmpty() ? tr("Podcasts") : showTitle, id);
        return;
    }
    if (kind == QLatin1String("article")) {
        m_detailId = id;
        m_page = QStringLiteral("article");
        rebuild();
        probeArticleAudio(id, false);
        return;
    }
    if (kind == QLatin1String("video")) {
        resolveVideo(id);
        return;
    }
    if (kind == QLatin1String("video-hit")) {
        const auto map = rows.at(m_selected).toMap();
        m_showVideoHits = false;
        m_videoHits.clear();
        saveVideoWithMeta(map.value(QStringLiteral("url")).toString(), map.value(QStringLiteral("title")).toString(),
                          map.value(QStringLiteral("subtitle")).toString(),
                          qint64(map.value(QStringLiteral("durationMs")).toDouble()));
        return;
    }
    if (kind == QLatin1String("hit")) {
        const auto map = rows.at(m_selected).toMap();
        subscribeShow(id, map.value(QStringLiteral("title")).toString(), map.value(QStringLiteral("subtitle")).toString());
        return;
    }
    if (kind == QLatin1String("stock-hit")) {
        const auto map = rows.at(m_selected).toMap();
        addWatched(id, map.value(QStringLiteral("subtitle")).toString(), map.value(QStringLiteral("trailing")).toString());
        return;
    }
    if (kind == QLatin1String("stock")) {
        openStock(id);
        return;
    }
    if (kind == QLatin1String("link"))
        go(id);
    if (kind == QLatin1String("slash"))
        runSlash(id);
}

void Backend::setComposing(bool on) {
    m_composing = on;
    if (!on) {
        m_noteUndoId.clear();
        flushNoteSave();
    }
}

void Backend::saveDetail(const QString &text) {
    if (m_detailId.isEmpty() || m_page != QLatin1String("note"))
        return;
    if (text == findById(m_doc.value(QStringLiteral("items")).toArray(), m_detailId).value(QStringLiteral("text")).toString())
        return;
    // Coalesce consecutive keystrokes on the same note into one undo snapshot
    // and debounce the disk write so typing does not churn vault.json.
    if (m_noteUndoId != m_detailId) {
        remember();
        m_noteUndoId = m_detailId;
    }
    // Keep the editor's text. rebuild() leaves it alone while composing, and a
    // binding back to the previous detail would eat the keystroke.
    m_detail = text;
    m_doc = updateItemText(m_doc, m_detailId, text, QDateTime::currentMSecsSinceEpoch());
    ++m_editGen;
    m_dirty = true;
    m_vaultPending = true;
    m_noteSaveTimer.start();
    scheduleSync(QStringLiteral("text"));
    scheduleBar();
    emit changed();
}

void Backend::saveReadingProgress(double fraction) {
    if (m_detailId.isEmpty() || m_page != QLatin1String("article"))
        return;
    const auto article = findById(m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray(), m_detailId);
    if (article.isEmpty())
        return;
    const qint64 duration = speechDurationMs(article.value(QStringLiteral("text")).toString());
    if (duration <= 0)
        return;
    const double clamped = std::clamp(fraction, 0.0, 1.0);
    const qint64 pos = qRound64(clamped * double(duration));
    if (pos == articlePositionMs(m_doc, m_detailId))
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    m_doc = saveArticleProgress(m_doc, m_detailId, pos, now);
    ++m_editGen;
    const bool wasDirty = m_dirty;
    m_dirty = true;
    m_vaultPending = true;
    m_noteSaveTimer.start();
    scheduleSync({});
    scheduleBar();
    if (!wasDirty)
        emit changed();
}

void Backend::playPause() {
    if (m_player.playbackState() == QMediaPlayer::PlayingState) {
        m_player.pause();
        if (m_splitVideo)
            m_videoPlayer.pause();
    } else {
        m_player.play();
        if (m_splitVideo)
            m_videoPlayer.play();
    }
}

void Backend::seekToMs(qint64 ms) {
    if (m_nowPlaying.isEmpty())
        return;
    qint64 target = qMax<qint64>(0, ms);
    const qint64 dur = m_player.duration();
    if (dur > 0 && target > dur)
        target = dur;
    m_player.setPosition(target);
    if (m_splitVideo)
        m_videoPlayer.setPosition(target);
    checkpointPlayback(true, false);
    emit playbackChanged();
}

void Backend::seekPlayback(double fraction) {
    const qint64 dur = m_player.duration();
    if (dur <= 0)
        return;
    const qint64 target = qRound64(std::clamp(fraction, 0.0, 1.0) * double(dur));
    seekToMs(target);
}

void Backend::skipPlayback(int deltaMs) {
    if (m_nowPlaying.isEmpty())
        return;
    seekToMs(m_player.position() + deltaMs);
}

void Backend::setPlaybackRate(double rate) {
    const double clamped = std::clamp(rate, 0.5, 3.0);
    if (qFuzzyCompare(m_playbackRate, clamped))
        return;
    m_playbackRate = clamped;
    m_player.setPlaybackRate(m_playbackRate);
    if (m_splitVideo)
        m_videoPlayer.setPlaybackRate(m_playbackRate);
    emit playbackChanged();
}

void Backend::stopVideoPlayer() {
    m_videoSyncTimer.stop();
    m_splitVideo = false;
    m_videoPlayer.stop();
    m_videoPlayer.setVideoSink(nullptr);
    m_videoPlayer.setSource(QUrl());
}

void Backend::syncSplitVideo() {
    if (!m_splitVideo) {
        m_videoSyncTimer.stop();
        return;
    }
    if (m_player.playbackState() != QMediaPlayer::PlayingState)
        return;
    if (m_videoPlayer.playbackState() != QMediaPlayer::PlayingState)
        m_videoPlayer.play();
    const qint64 audioPos = m_player.position();
    const qint64 videoPos = m_videoPlayer.position();
    if (qAbs(videoPos - audioPos) > 350)
        m_videoPlayer.setPosition(audioPos);
}

void Backend::selectVideoQuality(const QString &label) {
    if (m_videoId.isEmpty() || m_resolvedVideo.qualities.isEmpty())
        return;
    for (const auto &q : m_resolvedVideo.qualities) {
        if (q.label.compare(label.trimmed(), Qt::CaseInsensitive) != 0)
            continue;
        const qint64 currentPos = qMax<qint64>(0, m_player.position());
        m_resolvedVideo.videoUrl = q.videoUrl;
        m_resolvedVideo.videoType = q.videoType;
        m_resolvedVideo.muxed = q.muxed;
        if (!q.audioUrl.isEmpty()) {
            m_resolvedVideo.audioUrl = q.audioUrl;
            m_resolvedVideo.audioType = q.audioType;
        }
        m_videoQuality = q.label;
        m_videoAudioOnly = false;
        startVideoPlayback(currentPos, m_page == QLatin1String("video"));
        return;
    }
}

void Backend::toggleVideoAudioOnly() {
    if (m_videoId.isEmpty())
        return;
    const qint64 currentPos = qMax<qint64>(0, m_player.position());
    m_videoAudioOnly = !m_videoAudioOnly;
    if (m_videoAudioOnly)
        m_videoPoppedOut = false;
    startVideoPlayback(currentPos, false);
}

void Backend::popOutVideo() {
    if (m_videoId.isEmpty() || !m_videoHasPicture || m_videoAudioOnly)
        return;
    if (m_videoPoppedOut)
        return;
    m_videoPoppedOut = true;
    m_lastVideoVisible = videoVisible();
    m_lastVideoFloating = videoFloatingActive();
    emit playbackChanged();
}

void Backend::dockVideo() {
    const bool wasPopped = m_videoPoppedOut;
    m_videoPoppedOut = false;
    if (!m_videoId.isEmpty() && m_page != QLatin1String("video")) {
        m_detailId = m_videoId;
        m_page = QStringLiteral("video");
        rebuild();
    }
    m_lastVideoVisible = videoVisible();
    m_lastVideoFloating = videoFloatingActive();
    if (wasPopped || !m_videoId.isEmpty())
        emit playbackChanged();
}

void Backend::closeFloatingVideo() {
    if (!m_videoId.isEmpty())
        checkpointPlayback(true, false);
    stopVideoPlayer();
    m_player.stop();
    m_player.setVideoSink(nullptr);
    m_player.setSource(QUrl());
    m_videoId.clear();
    m_videoQuality.clear();
    m_resolvedVideo = {};
    m_videoHasPicture = false;
    m_videoAudioOnly = false;
    m_videoPoppedOut = false;
    m_nowPlaying.clear();
    m_lastVideoVisible = videoVisible();
    m_lastVideoFloating = videoFloatingActive();
    emit playbackChanged();
    scheduleBar();
}

void Backend::toggleShowEpisodeOrder() {
    if (m_page != QLatin1String("show") || m_detailId.isEmpty())
        return;
    const QString nextOrder = showEpisodeOrder() == QLatin1String("OLDEST") ? QStringLiteral("NEWEST") : QStringLiteral("OLDEST");
    auto pods = m_doc.value(QStringLiteral("podcasts")).toObject();
    QJsonArray shows;
    bool updated = false;
    for (const auto &value : pods.value(QStringLiteral("shows")).toArray()) {
        auto show = value.toObject();
        if (show.value(QStringLiteral("feedUrl")).toString().compare(m_detailId, Qt::CaseInsensitive) == 0) {
            show.insert(QStringLiteral("episodeOrder"), nextOrder);
            updated = true;
        }
        shows.append(show);
    }
    if (!updated)
        return;
    pods.insert(QStringLiteral("shows"), shows);
    auto next = m_doc;
    next.insert(QStringLiteral("podcasts"), pods);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

void Backend::playUrl(const QString &url, const QString &title, const QString &show, const QString &episodeId, bool hasVideo) {
    if (url.isEmpty()) {
        stopVideoPlayer();
        m_videoHasPicture = false;
        m_lastVideoVisible = videoVisible();
        m_lastVideoFloating = videoFloatingActive();
        emit playbackChanged();
        setStatus(tr("Nothing to play."));
        return;
    }
    if (!m_episodeId.isEmpty() || !m_videoId.isEmpty() || !m_articleAudioId.isEmpty())
        checkpointPlayback(true, false);
    stopVideoPlayer();
    m_episodeId = episodeId;
    m_videoId.clear();
    m_videoQuality.clear();
    m_resolvedVideo = {};
    m_videoAudioOnly = false;
    m_videoPoppedOut = false;
    m_articleAudioId.clear();
    m_resumeMs = episodeId.isEmpty() ? 0 : savedResumeMs(m_doc, episodeId);
    m_playSavedAt = 0;
    m_playSavedPos = 0;
    m_videoHasPicture = hasVideo;
    m_lastVideoVisible = videoVisible();
    m_lastVideoFloating = videoFloatingActive();
    m_player.setVideoSink(hasVideo ? m_activeVideoSink : nullptr);
    m_player.setSource(QUrl(url));
    m_player.setPlaybackRate(m_playbackRate);
    m_player.play();
    m_nowPlaying = title + QStringLiteral(" — ") + show;
    emit playbackChanged();
    scheduleBar();
    setStatus(tr("Playing."));
}

void Backend::checkpointPlayback(bool force, bool ended) {
    if (!m_episodeId.isEmpty()) {
        // The player reports 0 until the saved place is applied. Writing that
        // would wipe the place the next play is about to seek to.
        if (m_resumeMs > 0 && !ended)
            return;
        const qint64 pos = qMax<qint64>(0, m_player.position());
        qint64 dur = m_player.duration();
        if (dur < 0)
            dur = 0;
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (!playbackDue(m_playSavedAt, now, m_playSavedPos, pos, force))
            return;
        m_playSavedAt = now;
        m_playSavedPos = pos;
        // A moving playhead is not an edit Ctrl+Z should undo.
        m_doc = saveEpisodeProgress(m_doc, m_episodeId, pos, dur, now, ended);
        // The counter still moves so a push that started earlier cannot write this tick away.
        ++m_editGen;
        m_dirty = true;
        saveVault();
        scheduleSync({});
        if (m_page == QLatin1String("show"))
            rebuild();
        else
            emit changed();
        return;
    }
    if (!m_videoId.isEmpty()) {
        if (m_resumeMs > 0 && !ended)
            return;
        const qint64 pos = qMax<qint64>(0, m_player.position());
        qint64 dur = m_player.duration();
        if (dur <= 0)
            dur = m_resolvedVideo.durationMs;
        if (dur < 0)
            dur = 0;
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (!force && m_playSavedAt > 0 && (now - m_playSavedAt) < 5000)
            return;
        if (!force && qAbs(pos - m_playSavedPos) < 1000 && !ended)
            return;
        m_playSavedAt = now;
        m_playSavedPos = pos;
        const qint64 savePos = (ended && dur > 0) ? dur : pos;
        m_doc = saveVideoProgress(m_doc, m_videoId, savePos, dur, now);
        ++m_editGen;
        m_dirty = true;
        saveVault();
        scheduleSync({});
        if (m_page == QLatin1String("videos"))
            rebuild();
        else
            emit changed();
        return;
    }
    if (!m_articleAudioId.isEmpty()) {
        if (m_resumeMs > 0 && !ended)
            return;
        if (m_articlePieceIndex < 0 || m_articlePieceIndex >= m_articlePieceStartsMs.size())
            return;
        const qint64 pos = qMax<qint64>(0, m_player.position());
        const qint64 audioDur = m_player.duration();
        const qint64 pieceStart = m_articlePieceStartsMs.at(m_articlePieceIndex);
        const qint64 pieceTextDur = m_articlePieceDurationsMs.at(m_articlePieceIndex);
        qint64 mappedInto = pos;
        if (audioDur > 0 && pieceTextDur > 0)
            mappedInto = qMin(pieceTextDur, qRound64((double(pieceTextDur) * double(pos)) / double(audioDur)));
        const qint64 mappedMs = ended ? (pieceStart + pieceTextDur) : (pieceStart + mappedInto);
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (!force && m_playSavedAt > 0 && (now - m_playSavedAt) < 5000)
            return;
        if (!force && qAbs(mappedMs - m_playSavedPos) < 1000 && !ended)
            return;
        m_playSavedAt = now;
        m_playSavedPos = mappedMs;
        m_doc = saveArticleProgress(m_doc, m_articleAudioId, mappedMs, now);
        ++m_editGen;
        m_dirty = true;
        saveVault();
        scheduleSync({});
        scheduleBar();
        emit changed();
    }
}

void Backend::playAlarmChime() {
    QProcess::startDetached(QStringLiteral("canberra-gtk-play"), {QStringLiteral("-i"), QStringLiteral("alarm-clock-elapsed")});
}

void Backend::startAlarmSound() {
    playAlarmChime();
    if (!m_alarmSoundTimer.isActive())
        m_alarmSoundTimer.start();
}

void Backend::stopAlarmSound() {
    m_alarmSoundTimer.stop();
}

void Backend::showNextAlert() {
    if (m_pendingAlerts.isEmpty()) {
        stopAlarmSound();
        return;
    }
    const PendingAlert next = m_pendingAlerts.takeFirst();
    m_alertId = next.id;
    m_alert = next.title;
    m_alertTime = next.time;
    m_alertIsTimer = next.isTimer;
    startAlarmSound();
    emit changed();
    emit raiseRequested();
}

void Backend::startTimer(int seconds, const QString &label) {
    if (seconds <= 0)
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const qint64 ms = qint64(seconds) * 1000;
    CountdownTimer timer;
    timer.id = QStringLiteral("t") + newId(now + m_timers.size());
    timer.label = label.trimmed();
    timer.durationMs = ms;
    timer.remainingMs = ms;
    timer.endAtMs = now + ms;
    timer.running = true;
    m_timers.prepend(timer);
    updateSecondTimer();
    if (m_page == QLatin1String("clock"))
        rebuild();
}

void Backend::toggleTimer(const QString &id) {
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    bool found = false;
    for (auto &timer : m_timers) {
        if (timer.id != id)
            continue;
        found = true;
        if (timer.running) {
            timer.remainingMs = qMax<qint64>(0, timer.endAtMs - now);
            timer.running = false;
        } else if (timer.remainingMs > 0) {
            timer.endAtMs = now + timer.remainingMs;
            timer.running = true;
        }
        break;
    }
    if (!found)
        return;
    updateSecondTimer();
    if (m_page == QLatin1String("clock"))
        rebuild();
}

void Backend::deleteTimer(const QString &id) {
    bool removed = false;
    for (int i = m_timers.size() - 1; i >= 0; --i) {
        if (m_timers.at(i).id == id) {
            m_timers.removeAt(i);
            removed = true;
        }
    }
    if (!removed)
        return;
    updateSecondTimer();
    if (m_page == QLatin1String("clock"))
        rebuild();
}

bool Backend::addWorldClock(const QString &query) {
    QString clean = query.trimmed();
    if (clean.startsWith(QLatin1String("zone "), Qt::CaseInsensitive))
        clean = clean.mid(5).trimmed();
    else if (clean.startsWith(QLatin1String("tz "), Qt::CaseInsensitive))
        clean = clean.mid(3).trimmed();
    QString label;
    const QString zoneId = resolveTimeZoneId(clean, &label);
    if (zoneId.isEmpty()) {
        setStatus(tr("Unknown time zone."));
        return false;
    }
    mutate(addZone(m_doc, zoneId, label, QDateTime::currentMSecsSinceEpoch()));
    setStatus(tr("World clock saved."));
    return true;
}

void Backend::updateSecondTimer() {
    bool anyRunning = false;
    for (const auto &timer : m_timers) {
        if (timer.running) {
            anyRunning = true;
            break;
        }
    }
    if (anyRunning) {
        if (!m_secondTimer.isActive())
            m_secondTimer.start();
    } else {
        m_secondTimer.stop();
    }
}

void Backend::tickTimers() {
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    bool fired = false;
    for (int i = m_timers.size() - 1; i >= 0; --i) {
        auto &timer = m_timers[i];
        if (!timer.running)
            continue;
        const qint64 left = timer.endAtMs - now;
        if (left > 0) {
            timer.remainingMs = left;
            continue;
        }
        const QString title = timer.label.isEmpty() ? tr("Timer") : timer.label;
        const QString id = timer.id;
        m_timers.removeAt(i);
        fired = true;
        notify(title, QStringLiteral("0:00"));
        if (m_alertId.isEmpty()) {
            m_alertId = id;
            m_alert = title;
            m_alertTime = QStringLiteral("0:00");
            m_alertIsTimer = true;
            startAlarmSound();
            emit changed();
            emit raiseRequested();
        } else {
            m_pendingAlerts.append(PendingAlert{id, title, QStringLiteral("0:00"), true});
        }
    }
    updateSecondTimer();
    if (m_page == QLatin1String("clock") || fired)
        rebuild();
}

void Backend::dismissAlert() {
    if (m_alertId.isEmpty())
        return;
    const QString id = m_alertId;
    const bool isTimer = m_alertIsTimer;
    m_alert.clear();
    m_alertTime.clear();
    m_alertId.clear();
    m_alertIsTimer = false;
    stopAlarmSound();
    if (!isTimer)
        mutate(acknowledgeAlarm(m_doc, id, QDateTime::currentMSecsSinceEpoch()));
    else
        rebuild();
    showNextAlert();
}

void Backend::snoozeAlert() {
    if (m_alertId.isEmpty())
        return;
    const QString id = m_alertId;
    const QString title = m_alert;
    const bool isTimer = m_alertIsTimer;
    m_alert.clear();
    m_alertTime.clear();
    m_alertId.clear();
    m_alertIsTimer = false;
    stopAlarmSound();
    if (isTimer)
        startTimer(8 * 60, title);
    else
        mutate(snoozeAlarm(m_doc, id, QDateTime::currentMSecsSinceEpoch()));
    setStatus(tr("Snoozed 8 min."));
    showNextAlert();
}

void Backend::checkAlarms() {
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    bool alarmFired = false;
    const auto alarms = m_doc.value(QStringLiteral("alarms")).toArray();
    for (const auto &value : alarms) {
        const auto alarm = value.toObject();
        if (!alarmDue(alarm, now))
            continue;
        const QString id = alarm.value(QStringLiteral("id")).toString();
        QString label = alarm.value(QStringLiteral("label")).toString();
        if (label.isEmpty())
            label = tr("Alarm");
        const QString timeText = formatAlarmTime(alarm.value(QStringLiteral("hour")).toInt(), alarm.value(QStringLiteral("minute")).toInt());
        // Automated alarm firing updates lastFiredAt without pushing an undo entry.
        m_doc = stampAlarmFired(m_doc, id, now);
        ++m_editGen;
        m_dirty = true;
        alarmFired = true;
        notify(label, timeText);
        if (m_alertId.isEmpty()) {
            m_alertId = id;
            m_alert = label;
            m_alertTime = timeText;
            m_alertIsTimer = false;
            startAlarmSound();
            // The desk may be hidden for the bar. The alarm screen lives on the window.
            emit raiseRequested();
        } else {
            bool alreadyQueued = (m_alertId == id);
            for (const auto &pending : m_pendingAlerts) {
                if (pending.id == id)
                    alreadyQueued = true;
            }
            if (!alreadyQueued)
                m_pendingAlerts.append(PendingAlert{id, label, timeText, false});
        }
    }
    if (alarmFired) {
        saveVault();
        rebuild();
        scheduleSync({});
        emit changed();
    } else if (m_page == QLatin1String("clock")) {
        rebuild();
    }
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    const bool reminders = !settings.contains(QStringLiteral("habitReminders")) || settings.value(QStringLiteral("habitReminders")).toBool();
    if (!reminders)
        return;
    const auto due = dueHabit(m_doc, now, m_habitReminded);
    if (!due.isEmpty()) {
        m_habitReminded.insert(due.value(QStringLiteral("key")).toString());
        notify(due.value(QStringLiteral("name")).toString(), due.value(QStringLiteral("body")).toString());
        playHabitSound(settings.value(QStringLiteral("habitSound")).toString(QStringLiteral("PULSE")));
    }
}

void Backend::setHabitReminders(bool on) {
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("habitReminders"), on);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

void Backend::playHabitSound(const QString &sound) {
    const QString name = sound.toUpper();
    if (name == QLatin1String("OFF"))
        return;
    const QString event = name == QLatin1String("CHIME") ? QStringLiteral("complete")
        : name == QLatin1String("BELL")                  ? QStringLiteral("bell")
        : name == QLatin1String("ORTHODOX")              ? QStringLiteral("dialog-information")
        : name == QLatin1String("HUM")                   ? QStringLiteral("audio-volume-change")
                                                         : QStringLiteral("message");
    QProcess::startDetached(QStringLiteral("canberra-gtk-play"), {QStringLiteral("-i"), event});
}

void Backend::setHabitSound(const QString &sound) {
    const QString name = sound.toUpper();
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    if (settings.value(QStringLiteral("habitSound")).toString() != name) {
        settings.insert(QStringLiteral("habitSound"), name);
        auto next = m_doc;
        next.insert(QStringLiteral("settings"), settings);
        mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    }
    playHabitSound(name);
}

void Backend::notify(const QString &title, const QString &body) {
    QProcess::startDetached(QStringLiteral("notify-send"), {QStringLiteral("--urgency=critical"), title, body});
}

bool looksLikeUrl(const QString &text) {
    return text.contains(QLatin1String("://")) || (text.contains('.') && !text.contains(' '));
}
