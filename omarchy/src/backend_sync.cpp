#include "backend.h"

#include "crypto.h"
#include "library.h"
#include "merge.h"
#include "s3.h"

#include <QClipboard>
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
#include <QMetaObject>
#include <QProcess>
#include <QRegularExpression>
#include <QSet>
#include <QThread>
#include <QUrl>
#include <QUrlQuery>
#include <QWindow>
#include <QXmlStreamReader>
#include <algorithm>
#include <cmath>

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
                  const std::function<void(QJsonObject, QString)> &done, int timeoutMs) {
    const QByteArray payload = body.isEmpty() && method == QLatin1String("GET") ? QByteArray() : QJsonDocument(body).toJson(QJsonDocument::Compact);
    m_http.request(method, QUrl(m_api + path), method == QLatin1String("GET") ? QByteArray() : payload, m_token,
                   [this, method, path, body, refresh, done, timeoutMs](int status, const QByteArray &bytes, const QString &transport) {
                       if (status == 401 && refresh && !m_refresh.isEmpty()) {
                           refreshAuth([this, method, path, body, done, timeoutMs](const QString &refreshError) {
                               if (!refreshError.isEmpty()) {
                                   done({}, refreshError);
                                   return;
                               }
                               api(method, path, body, false, done, timeoutMs);
                           });
                           return;
                       }
                       if (status < 200 || status >= 300) {
                           done({}, failure(bytes, status, transport));
                           return;
                       }
                       done(objectOf(bytes), {});
                   },
                   timeoutMs);
}

void Backend::apiBytes(const QString &method, const QString &path, const QJsonObject &body, const QByteArray &accept,
                       bool refresh, const std::function<void(QByteArray, QString)> &done, int timeoutMs) {
    const QByteArray payload = body.isEmpty() && method == QLatin1String("GET") ? QByteArray() : QJsonDocument(body).toJson(QJsonDocument::Compact);
    m_http.request(method, QUrl(m_api + path), method == QLatin1String("GET") ? QByteArray() : payload, m_token, accept,
                   timeoutMs, nullptr,
                   [this, method, path, body, accept, refresh, done, timeoutMs](int status, const QString &, const QByteArray &bytes,
                                                                                const QString &transport) {
                       if (status == 401 && refresh && !m_refresh.isEmpty()) {
                           refreshAuth([this, method, path, body, accept, done, timeoutMs](const QString &refreshError) {
                               if (!refreshError.isEmpty()) {
                                   done({}, refreshError);
                                   return;
                               }
                               apiBytes(method, path, body, accept, false, done, timeoutMs);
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

void Backend::afterAuth(const QJsonObject &body, const QString &vaultKeyB64, bool remindRecovery) {
    ++m_authGen;
    m_sendIsPush = false;
    m_email = body.value(QStringLiteral("email")).toString();
    m_token = body.value(QStringLiteral("token")).toString();
    m_refresh = body.value(QStringLiteral("refreshToken")).toString();
    m_authVersion = body.value(QStringLiteral("authVersion")).toInt(1);
    m_hasRecoveryKey = body.value(QStringLiteral("hasRecoveryKey")).toBool(false);
    m_vaultKey = m_authVersion >= 2 ? vaultKeyB64 : QString();
    m_recoveryKeyBanner.clear();
    m_recoveryReminder = remindRecovery && m_authVersion >= 2 && !m_hasRecoveryKey;
    saveSession();
    emit changed();
    armBackgroundSync();
    pull();
}

void Backend::signIn(const QString &email, const QString &password) {
    const QString cleanEmail = email.trimmed();
    if (password.isEmpty()) {
        setStatus(tr("Enter a password (8–128 characters)."));
        return;
    }
    setStatus(tr("Signing in…"));
    QJsonObject paramsBody{{QStringLiteral("email"), cleanEmail}};
    m_http.request(
        QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/params")),
        QJsonDocument(paramsBody).toJson(QJsonDocument::Compact), {},
        [this, cleanEmail, password](int status, const QByteArray &bytes, const QString &transport) {
            if (status < 200 || status >= 300) {
                // Fallback to direct legacy login if an older server does not expose /api/auth/params.
                if (status == 404) {
                    QJsonObject body{{QStringLiteral("email"), cleanEmail}, {QStringLiteral("password"), password}};
                    m_http.request(
                        QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/login")),
                        QJsonDocument(body).toJson(QJsonDocument::Compact), {},
                        [this](int s2, const QByteArray &b2, const QString &t2) {
                            if (s2 < 200 || s2 >= 300) {
                                setStatus(failure(b2, s2, t2));
                                return;
                            }
                            afterAuth(objectOf(b2));
                        });
                    return;
                }
                setStatus(failure(bytes, status, transport));
                return;
            }
            const auto params = objectOf(bytes);
            const int authVer = params.value(QStringLiteral("authVersion")).toInt(1);
            if (authVer >= 2) {
                QString err;
                const auto derived = derivePasswordKeys(
                    password, params.value(QStringLiteral("kdfSalt")).toString(),
                    params.value(QStringLiteral("kdfIterations")).toInt(kVaultKdfIterations), &err);
                if (!derived.ok) {
                    setStatus(err);
                    return;
                }
                QJsonObject loginBody{{QStringLiteral("email"), cleanEmail},
                                      {QStringLiteral("authKey"), derived.authKeyHex}};
                const QByteArray kek = derived.kek;
                m_http.request(
                    QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/login")),
                    QJsonDocument(loginBody).toJson(QJsonDocument::Compact), {},
                    [this, kek](int s2, const QByteArray &b2, const QString &t2) {
                        if (s2 < 200 || s2 >= 300) {
                            setStatus(failure(b2, s2, t2));
                            return;
                        }
                        const auto session = objectOf(b2);
                        QString unwrapErr;
                        const QByteArray vk = unwrapVaultKey(
                            session.value(QStringLiteral("wrappedVaultKey")).toString(), kek, &unwrapErr);
                        if (vk.size() != kVaultKeyLen) {
                            setStatus(unwrapErr.isEmpty() ? tr("Wrong password or recovery key.") : unwrapErr);
                            return;
                        }
                        afterAuth(session, QString::fromLatin1(vk.toBase64()));
                    });
                return;
            }
            // Staged rollout: keep existing v1 accounts on v1 during login so un-updated
            // native clients aren't locked out. Users opt in via "Enable E2EE" once ready.
            QJsonObject loginBody{{QStringLiteral("email"), cleanEmail}, {QStringLiteral("password"), password}};
            m_http.request(
                QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/login")),
                QJsonDocument(loginBody).toJson(QJsonDocument::Compact), {},
                [this](int s2, const QByteArray &b2, const QString &t2) {
                    if (s2 < 200 || s2 >= 300) {
                        setStatus(failure(b2, s2, t2));
                        return;
                    }
                    afterAuth(objectOf(b2));
                });
        });
}

void Backend::signUp(const QString &email, const QString &password, const QString &code) {
    if (!signupCodeOpens(code)) {
        joinWaitlist(email);
        return;
    }
    if (password.isEmpty()) {
        setStatus(tr("Enter a password (8–128 characters)."));
        return;
    }
    QString err;
    const QString kdfSalt = randomVaultSaltHex(&err);
    const QByteArray vk = randomVaultKey(&err);
    const auto derived = derivePasswordKeys(password, kdfSalt, kVaultKdfIterations, &err);
    const QString wrapped = derived.ok ? wrapVaultKey(vk, derived.kek, {}, &err) : QString();
    if (!derived.ok || wrapped.isEmpty()) {
        setStatus(err);
        return;
    }
    QJsonObject body{
        {QStringLiteral("email"), email.trimmed()},
        {QStringLiteral("code"), code.trimmed()},
        {QStringLiteral("authVersion"), 2},
        {QStringLiteral("authKey"), derived.authKeyHex},
        {QStringLiteral("kdfSalt"), kdfSalt},
        {QStringLiteral("kdfIterations"), kVaultKdfIterations},
        {QStringLiteral("wrappedVaultKey"), wrapped},
    };
    const QString vkB64 = QString::fromLatin1(vk.toBase64());
    setStatus(tr("Creating the account…"));
    m_http.request(QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/signup")),
                   QJsonDocument(body).toJson(QJsonDocument::Compact), {},
                   [this, vkB64](int status, const QByteArray &bytes, const QString &transport) {
                       if (status < 200 || status >= 300) {
                           setStatus(failure(bytes, status, transport));
                           return;
                       }
                       afterAuth(objectOf(bytes), vkB64, true);
                   });
}

void Backend::beginE2eeUpgrade() {
    if (!signedIn() || m_authVersion >= 2)
        return;
    QString err;
    const QByteArray vk = randomVaultKey(&err);
    const auto bundle = vk.size() == kVaultKeyLen ? generateRecoveryBundle(vk, {}, {}, &err) : RecoveryBundle{};
    if (!bundle.ok) {
        setStatus(err.isEmpty() ? tr("Encryption failed.") : err);
        return;
    }
    m_upgradeVaultKey = vk;
    m_upgradeRecoveryKey = bundle.recoveryKey;
    m_upgradeRecoveryAuthKey = bundle.recoveryAuthKeyHex;
    m_upgradeRecoveryWrappedKey = bundle.recoveryWrappedKey;
    m_upgradeBackupSaved = false;
    m_upgradeRecoveryCopied = false;
    m_upgradeInProgress = true;
    emit changed();
}

void Backend::saveUpgradeBackup() {
    if (!m_upgradeInProgress)
        return;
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
    if (!files.isEmpty() && exportBackupToPath(files.first())) {
        m_upgradeBackupSaved = true;
        emit changed();
    }
}

void Backend::copyUpgradeRecoveryKey() {
    if (!m_upgradeInProgress || m_upgradeRecoveryKey.isEmpty())
        return;
    if (auto *clip = QGuiApplication::clipboard()) {
        clip->setText(m_upgradeRecoveryKey);
        m_upgradeRecoveryCopied = true;
        setStatus(tr("Recovery key copied. Store it somewhere safe."));
        emit changed();
    }
}

void Backend::cancelE2eeUpgrade() {
    m_upgradeInProgress = false;
    m_upgradeVaultKey.clear();
    m_upgradeRecoveryKey.clear();
    m_upgradeRecoveryAuthKey.clear();
    m_upgradeRecoveryWrappedKey.clear();
    m_upgradeBackupSaved = false;
    m_upgradeRecoveryCopied = false;
    emit changed();
}

void Backend::confirmE2eeUpgrade(const QString &password) {
    if (!signedIn() || !m_upgradeInProgress)
        return;
    if (!m_upgradeBackupSaved) {
        setStatus(tr("Save a backup JSON first before enabling E2EE."));
        return;
    }
    if (!m_upgradeRecoveryCopied) {
        setStatus(tr("Copy your recovery key first before enabling E2EE."));
        return;
    }
    if (password.size() < 8 || password.size() > 128) {
        setStatus(tr("Enter a password (8–128 characters)."));
        return;
    }
    QString err;
    const QString kdfSalt = randomVaultSaltHex(&err);
    const auto derived = derivePasswordKeys(password, kdfSalt, kVaultKdfIterations, &err);
    const QString wrapped = derived.ok ? wrapVaultKey(m_upgradeVaultKey, derived.kek, {}, &err) : QString();
    if (!derived.ok || wrapped.isEmpty()) {
        setStatus(err);
        return;
    }
    QJsonObject body{
        {QStringLiteral("currentPassword"), password},
        {QStringLiteral("authKey"), derived.authKeyHex},
        {QStringLiteral("kdfSalt"), kdfSalt},
        {QStringLiteral("kdfIterations"), kVaultKdfIterations},
        {QStringLiteral("wrappedVaultKey"), wrapped},
        {QStringLiteral("recoveryAuthKey"), m_upgradeRecoveryAuthKey},
        {QStringLiteral("recoveryWrappedKey"), m_upgradeRecoveryWrappedKey},
    };
    const QString vkB64 = QString::fromLatin1(m_upgradeVaultKey.toBase64());
    setStatus(tr("Enabling end-to-end encryption…"));
    api(QStringLiteral("POST"), QStringLiteral("/api/auth/upgrade"), body, true,
        [this, vkB64](QJsonObject upg, QString upgErr) {
            if (!upgErr.isEmpty()) {
                setStatus(upgErr);
                return;
            }
            m_authVersion = upg.value(QStringLiteral("authVersion")).toInt(2);
            m_vaultKey = vkB64;
            m_hasRecoveryKey = upg.value(QStringLiteral("hasRecoveryKey")).toBool(true);
            m_recoveryReminder = false;
            cancelE2eeUpgrade();
            saveSession();
            setStatus(tr("Private vault encrypted."));
            emit changed();
            pull();
        });
}

void Backend::unlockOrUpgrade(const QString &password) {
    if (!signedIn())
        return;
    if (m_authVersion < 2) {
        beginE2eeUpgrade();
        return;
    }
    if (password.size() < 8 || password.size() > 128) {
        setStatus(tr("Enter a password (8–128 characters)."));
        return;
    }
    setStatus(tr("Unlocking encrypted vault…"));
    api(QStringLiteral("GET"), QStringLiteral("/api/auth/me"), {}, true,
        [this, password](QJsonObject me, QString error) {
            if (!error.isEmpty()) {
                setStatus(error);
                return;
            }
            const int ver = me.value(QStringLiteral("authVersion")).toInt(1);
            if (ver >= 2) {
                QString err;
                const auto derived = derivePasswordKeys(
                    password, me.value(QStringLiteral("kdfSalt")).toString(),
                    me.value(QStringLiteral("kdfIterations")).toInt(kVaultKdfIterations), &err);
                if (!derived.ok) {
                    setStatus(err);
                    return;
                }
                const QByteArray vk = unwrapVaultKey(
                    me.value(QStringLiteral("wrappedVaultKey")).toString(), derived.kek, &err);
                if (vk.size() != kVaultKeyLen) {
                    setStatus(err.isEmpty() ? tr("Wrong password or recovery key.") : err);
                    return;
                }
                m_authVersion = 2;
                m_vaultKey = QString::fromLatin1(vk.toBase64());
                m_hasRecoveryKey = me.value(QStringLiteral("hasRecoveryKey")).toBool(false);
                saveSession();
                setStatus(tr("Vault unlocked."));
                emit changed();
                pull();
                return;
            }
            beginE2eeUpgrade();
        });
}

void Backend::generateRecoveryKey() {
    if (!signedIn() || m_vaultKey.isEmpty()) {
        setStatus(tr("Unlock your encrypted vault first."));
        return;
    }
    const QByteArray vk = QByteArray::fromBase64(m_vaultKey.toLatin1());
    QString err;
    const auto bundle = generateRecoveryBundle(vk, {}, {}, &err);
    if (!bundle.ok) {
        setStatus(err);
        return;
    }
    setStatus(tr("Generating recovery key…"));
    QJsonObject body{
        {QStringLiteral("recoveryAuthKey"), bundle.recoveryAuthKeyHex},
        {QStringLiteral("recoveryWrappedKey"), bundle.recoveryWrappedKey},
    };
    const QString keyText = bundle.recoveryKey;
    api(QStringLiteral("POST"), QStringLiteral("/api/auth/recovery-key"), body, true,
        [this, keyText](QJsonObject, QString error) {
            if (!error.isEmpty()) {
                setStatus(error);
                return;
            }
            m_hasRecoveryKey = true;
            m_recoveryReminder = false;
            m_recoveryKeyBanner = keyText;
            saveSession();
            setStatus(tr("Recovery key created. Save it somewhere safe."));
            emit changed();
        });
}

void Backend::dismissRecoveryKeyBanner() {
    m_recoveryKeyBanner.clear();
    emit changed();
}

void Backend::dismissRecoveryReminder() {
    m_recoveryReminder = false;
    emit changed();
}

void Backend::copyRecoveryKeyBanner() {
    if (m_recoveryKeyBanner.isEmpty())
        return;
    if (auto *clip = QGuiApplication::clipboard())
        clip->setText(m_recoveryKeyBanner);
}

void Backend::recoverAccount(const QString &email, const QString &recoveryKey, const QString &newPassword) {
    const QString cleanEmail = email.trimmed();
    if (cleanEmail.isEmpty() || recoveryKey.trimmed().isEmpty()) {
        setStatus(tr("Enter your email and recovery key."));
        return;
    }
    if (newPassword.size() < 8 || newPassword.size() > 128) {
        setStatus(tr("Enter a password (8–128 characters)."));
        return;
    }
    QString err;
    const auto rec = deriveRecoveryKeys(recoveryKey, &err);
    if (!rec.ok) {
        setStatus(err);
        return;
    }
    setStatus(tr("Recovering encrypted account…"));
    QJsonObject paramsBody{
        {QStringLiteral("email"), cleanEmail},
        {QStringLiteral("recoveryAuthKey"), rec.recoveryAuthKeyHex},
    };
    m_http.request(
        QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/recover/params")),
        QJsonDocument(paramsBody).toJson(QJsonDocument::Compact), {},
        [this, cleanEmail, rec, newPassword](int status, const QByteArray &bytes, const QString &transport) {
            if (status < 200 || status >= 300) {
                setStatus(failure(bytes, status, transport));
                return;
            }
            const auto params = objectOf(bytes);
            QString unwrapErr;
            const QByteArray vk = unwrapVaultKey(
                params.value(QStringLiteral("recoveryWrappedKey")).toString(), rec.recoveryKek, &unwrapErr);
            if (vk.size() != kVaultKeyLen) {
                setStatus(unwrapErr.isEmpty() ? tr("Wrong password or recovery key.") : unwrapErr);
                return;
            }
            QString kdfErr;
            const QString salt = randomVaultSaltHex(&kdfErr);
            const auto derived = derivePasswordKeys(newPassword, salt, kVaultKdfIterations, &kdfErr);
            const QString wrapped = derived.ok ? wrapVaultKey(vk, derived.kek, {}, &kdfErr) : QString();
            if (!derived.ok || wrapped.isEmpty()) {
                setStatus(kdfErr);
                return;
            }
            QJsonObject body{
                {QStringLiteral("email"), cleanEmail},
                {QStringLiteral("recoveryAuthKey"), rec.recoveryAuthKeyHex},
                {QStringLiteral("authKey"), derived.authKeyHex},
                {QStringLiteral("kdfSalt"), salt},
                {QStringLiteral("kdfIterations"), kVaultKdfIterations},
                {QStringLiteral("wrappedVaultKey"), wrapped},
            };
            const QString vkB64 = QString::fromLatin1(vk.toBase64());
            m_http.request(
                QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/auth/recover")),
                QJsonDocument(body).toJson(QJsonDocument::Compact), {},
                [this, vkB64](int s2, const QByteArray &b2, const QString &t2) {
                    if (s2 < 200 || s2 >= 300) {
                        setStatus(failure(b2, s2, t2));
                        return;
                    }
                    afterAuth(objectOf(b2), vkB64);
                });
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
    cancelQuoteRefresh();
    m_sendIsPush = false;
    QJsonObject body{{QStringLiteral("refreshToken"), m_refresh}};
    const QString token = m_token;
    m_token.clear();
    m_refresh.clear();
    m_email.clear();
    m_authVersion = 1;
    m_vaultKey.clear();
    m_hasRecoveryKey = false;
    m_recoveryKeyBanner.clear();
    m_recoveryReminder = false;
    m_upgradeInProgress = false;
    m_upgradeVaultKey.clear();
    m_upgradeRecoveryKey.clear();
    m_upgradeRecoveryAuthKey.clear();
    m_upgradeRecoveryWrappedKey.clear();
    m_upgradeBackupSaved = false;
    m_upgradeRecoveryCopied = false;
    saveSession();
    m_backgroundSync.stop();
    clearSharesState();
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

void Backend::setAutoSyncMode(const QString &mode) {
    const QString raw = mode.trimmed().toLower();
    const QString next = (raw == QLatin1String("off") || raw == QLatin1String("5m") || raw == QLatin1String("30s") ||
                          raw == QLatin1String("save"))
                             ? raw
                             : QStringLiteral("save");
    if (m_autoSyncMode == next)
        return;
    m_autoSyncMode = next;
    saveSession();
    if (m_autoSyncMode == QLatin1String("off")) {
        m_syncTimer.stop();
        m_backgroundSync.stop();
    } else if (m_autoSyncMode == QLatin1String("save")) {
        armBackgroundSync();
        if (m_dirty && signedIn())
            scheduleSync({});
    } else {
        m_syncTimer.stop();
        armBackgroundSync();
    }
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

void Backend::clearApiKey() {
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("apiKey"), QString());
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    setStatus(tr("Cleared the API key."));
}

void Backend::setPodcastPlaybackSpeed(double speed) {
    if (!std::isfinite(speed))
        return;
    const double clamped = std::round(std::clamp(speed, 0.5, 3.0) * 100.0) / 100.0;
    auto pods = m_doc.value(QStringLiteral("podcasts")).toObject();
    if (!qFuzzyCompare(podcastPlaybackSpeed(), clamped) || !pods.contains(QStringLiteral("playbackSpeed"))) {
        pods.insert(QStringLiteral("playbackSpeed"), clamped);
        auto next = m_doc;
        next.insert(QStringLiteral("podcasts"), pods);
        mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    }
    if (!m_episodeId.isEmpty())
        setPlaybackRate(clamped);
}

void Backend::setPodcastSkipSilence(bool on) {
    auto pods = m_doc.value(QStringLiteral("podcasts")).toObject();
    if (podcastSkipSilence() == on && pods.contains(QStringLiteral("skipSilence")))
        return;
    pods.insert(QStringLiteral("skipSilence"), on);
    auto next = m_doc;
    next.insert(QStringLiteral("podcasts"), pods);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

QString Backend::exportPodcastOpmlText() const {
    return ::exportPodcastOpml(m_doc);
}

bool Backend::exportPodcastOpmlToPath(const QString &path) {
    if (path.trimmed().isEmpty())
        return false;
    QSaveFile file(path);
    if (!file.open(QIODevice::WriteOnly)) {
        setStatus(tr("Could not export OPML."));
        return false;
    }
    file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    const QByteArray bytes = exportPodcastOpmlText().toUtf8();
    if (file.write(bytes) != bytes.size() || !file.commit()) {
        setStatus(tr("Could not export OPML."));
        return false;
    }
    setStatus(tr("OPML exported."));
    return true;
}

void Backend::exportPodcastOpml() {
    QString dir = QStandardPaths::writableLocation(QStandardPaths::DownloadLocation);
    if (dir.isEmpty())
        dir = QDir::homePath();
    const QString suggested = dir + QStringLiteral("/builder-launcher-podcasts-") +
                              QDate::currentDate().toString(Qt::ISODate) + QStringLiteral(".opml");
    QFileDialog dialog;
    dialog.setAcceptMode(QFileDialog::AcceptSave);
    dialog.setWindowTitle(tr("Export OPML"));
    dialog.setNameFilter(tr("OPML files (*.opml *.xml)"));
    dialog.selectFile(suggested);
    if (!dialog.windowHandle())
        dialog.winId();
    if (QWindow *window = dialog.windowHandle())
        window->setTransientParent(QGuiApplication::focusWindow());
    if (dialog.exec() != QDialog::Accepted)
        return;
    const QStringList files = dialog.selectedFiles();
    if (!files.isEmpty())
        exportPodcastOpmlToPath(files.first());
}

int Backend::importPodcastOpmlText(const QString &xml) {
    const auto parsed = parsePodcastOpml(xml);
    if (parsed.isEmpty()) {
        setStatus(tr("No podcasts found in OPML."));
        return 0;
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    auto pods = m_doc.value(QStringLiteral("podcasts")).toObject();
    auto shows = pods.value(QStringLiteral("shows")).toArray();
    QSet<QString> existing;
    for (const auto &value : shows) {
        const QString url = value.toObject().value(QStringLiteral("feedUrl")).toString().trimmed().toLower();
        if (!url.isEmpty())
            existing.insert(url);
    }
    auto deletedShowAt = pods.value(QStringLiteral("deletedShowAt")).toObject();
    int added = 0;
    for (const auto &entry : parsed) {
        const QString key = entry.feedUrl.trimmed().toLower();
        if (key.isEmpty() || existing.contains(key))
            continue;
        existing.insert(key);
        QJsonObject show;
        show.insert(QStringLiteral("feedUrl"), entry.feedUrl);
        show.insert(QStringLiteral("title"), entry.title);
        show.insert(QStringLiteral("author"), QString());
        show.insert(QStringLiteral("episodeOrder"), QStringLiteral("NEWEST"));
        show.insert(QStringLiteral("subscribedAt"), double(now + added));
        shows.append(show);
        deletedShowAt.remove(key);
        ++added;
    }
    if (added == 0) {
        setStatus(tr("All podcasts are already subscribed."));
        return 0;
    }
    pods.insert(QStringLiteral("shows"), shows);
    pods.insert(QStringLiteral("deletedShowAt"), deletedShowAt);
    auto next = m_doc;
    next.insert(QStringLiteral("podcasts"), pods);
    mutate(touchExported(next, now));
    setStatus(tr("Imported %n podcasts.", "", added));
    refreshPodcastFeeds();
    return added;
}

bool Backend::importPodcastOpmlFromPath(const QString &path) {
    if (path.trimmed().isEmpty())
        return false;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly)) {
        setStatus(tr("Could not read OPML file."));
        return false;
    }
    return importPodcastOpmlText(QString::fromUtf8(file.readAll())) > 0;
}

void Backend::importPodcastOpml() {
    QString dir = QStandardPaths::writableLocation(QStandardPaths::DownloadLocation);
    if (dir.isEmpty())
        dir = QDir::homePath();
    QFileDialog dialog;
    dialog.setAcceptMode(QFileDialog::AcceptOpen);
    dialog.setFileMode(QFileDialog::ExistingFile);
    dialog.setWindowTitle(tr("Import OPML"));
    dialog.setNameFilter(tr("OPML files (*.opml *.xml)"));
    dialog.setDirectory(dir);
    if (!dialog.windowHandle())
        dialog.winId();
    if (QWindow *window = dialog.windowHandle())
        window->setTransientParent(QGuiApplication::focusWindow());
    if (dialog.exec() != QDialog::Accepted)
        return;
    const QStringList files = dialog.selectedFiles();
    if (!files.isEmpty())
        importPodcastOpmlFromPath(files.first());
}

void Backend::setArticleSpeed(double speed) {
    if (!std::isfinite(speed))
        return;
    const double clamped = std::round(std::clamp(speed, 0.5, 2.5) * 100.0) / 100.0;
    auto reads = m_doc.value(QStringLiteral("reads")).toObject();
    if (!qFuzzyCompare(articleSpeed(), clamped) || !reads.contains(QStringLiteral("speed"))) {
        reads.insert(QStringLiteral("speed"), clamped);
        auto next = m_doc;
        next.insert(QStringLiteral("reads"), reads);
        mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    }
    if (!m_articleAudioId.isEmpty())
        setPlaybackRate(clamped);
}

void Backend::setStockInsert(const QString &position) {
    const QString nextPos = position.trimmed().toUpper() == QLatin1String("BOTTOM")
                                ? QStringLiteral("BOTTOM")
                                : QStringLiteral("TOP");
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    if (stockInsert() == nextPos && settings.contains(QStringLiteral("stockInsert")))
        return;
    settings.insert(QStringLiteral("stockInsert"), nextPos);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

QString Backend::watchlistCsv() const {
    return exportWatchlistCsv(m_doc);
}

void Backend::copyWatchlistCsv() {
    if (auto *clip = QGuiApplication::clipboard())
        clip->setText(watchlistCsv());
    setStatus(tr("Copied watchlist CSV."));
}

int Backend::importWatchlistCsvText(const QString &csv) {
    const auto parsed = parseWatchlistCsv(csv);
    if (parsed.isEmpty()) {
        setStatus(tr("No tickers found in CSV."));
        return 0;
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QJsonObject next = m_doc;
    int added = 0;
    const int beforeSize = next.value(QStringLiteral("watchlist")).toArray().size();
    int prevSize = beforeSize;
    for (const auto &hit : parsed) {
        next = addTicker(next, hit.symbol, hit.name, hit.exchange, now + added);
        const int curSize = next.value(QStringLiteral("watchlist")).toArray().size();
        if (curSize > prevSize) {
            ++added;
            prevSize = curSize;
        }
    }
    if (added == 0) {
        setStatus(beforeSize >= 100 ? tr("The watchlist is full.") : tr("No new tickers to import."));
        return 0;
    }
    mutate(next);
    setStatus(tr("Imported %n tickers.", "", added));
    refreshQuotes();
    return added;
}

bool Backend::importWatchlistCsvFromPath(const QString &path) {
    if (path.trimmed().isEmpty())
        return false;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly)) {
        setStatus(tr("Could not read CSV file."));
        return false;
    }
    return importWatchlistCsvText(QString::fromUtf8(file.readAll())) > 0;
}

void Backend::importWatchlistCsv() {
    QString dir = QStandardPaths::writableLocation(QStandardPaths::DownloadLocation);
    if (dir.isEmpty())
        dir = QDir::homePath();
    QFileDialog dialog;
    dialog.setAcceptMode(QFileDialog::AcceptOpen);
    dialog.setFileMode(QFileDialog::ExistingFile);
    dialog.setWindowTitle(tr("Import watchlist CSV"));
    dialog.setNameFilter(tr("CSV files (*.csv *.txt)"));
    dialog.setDirectory(dir);
    if (!dialog.windowHandle())
        dialog.winId();
    if (QWindow *window = dialog.windowHandle())
        window->setTransientParent(QGuiApplication::focusWindow());
    if (dialog.exec() != QDialog::Accepted)
        return;
    const QStringList files = dialog.selectedFiles();
    if (!files.isEmpty())
        importWatchlistCsvFromPath(files.first());
}

void Backend::pasteWatchlistCsv() {
    const QString text = QGuiApplication::clipboard() ? QGuiApplication::clipboard()->text() : QString();
    if (text.trimmed().isEmpty()) {
        setStatus(tr("Clipboard is empty."));
        return;
    }
    importWatchlistCsvText(text);
}

void Backend::setClockSound(const QString &sound) {
    const QString upper = sound.trimmed().toUpper();
    static const QStringList valid = {QStringLiteral("PULSE"),    QStringLiteral("CHIME"),   QStringLiteral("BELL"),
                                      QStringLiteral("SOFT"),     QStringLiteral("CHIRP"),   QStringLiteral("TONE"),
                                      QStringLiteral("ORTHODOX"), QStringLiteral("HUM"),     QStringLiteral("OFF")};
    const QString name = valid.contains(upper) ? upper : QStringLiteral("PULSE");
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    if (settings.value(QStringLiteral("clockSound")).toString() != name) {
        settings.insert(QStringLiteral("clockSound"), name);
        auto next = m_doc;
        next.insert(QStringLiteral("settings"), settings);
        mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    }
}

void Backend::setClockVolume(int percent) {
    const int clamped = qBound(0, percent, 100);
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    if (clockVolume() == clamped && settings.contains(QStringLiteral("clockVolume")))
        return;
    settings.insert(QStringLiteral("clockVolume"), clamped);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

void Backend::testAlarmSound() {
    playAlarmChime();
    setStatus(tr("Testing alarm sound."));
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

void Backend::setUiTheme(const QString &theme) {
    const QString raw = theme.trimmed().toUpper();
    const QString nextTheme = (raw == QLatin1String("PLAIN") || raw == QLatin1String("MINIMAL") || raw == QLatin1String("MINIMAL_OS"))
        ? QStringLiteral("PLAIN")
        : raw == QLatin1String("MATERIAL") ? QStringLiteral("MATERIAL")
        : raw == QLatin1String("IOS") ? QStringLiteral("IOS")
        : QStringLiteral("CYBERPUNK");
    const QString defaultTone = (nextTheme == QLatin1String("MATERIAL") || nextTheme == QLatin1String("IOS"))
        ? QStringLiteral("LIGHT")
        : QStringLiteral("DARK");
    if (uiTheme() == nextTheme && uiTone() == defaultTone)
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("uiTheme"), nextTheme);
    settings.insert(QStringLiteral("uiTone"), defaultTone);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

void Backend::setUiTone(const QString &tone) {
    const QString nextTone = tone.trimmed().toUpper() == QLatin1String("LIGHT")
        ? QStringLiteral("LIGHT")
        : QStringLiteral("DARK");
    if (uiTone() == nextTone)
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("uiTone"), nextTone);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

void Backend::setAccentHex(const QString &hex) {
    QString clean = hex.trimmed();
    if (!clean.isEmpty()) {
        if (!clean.startsWith(QLatin1Char('#')))
            clean.prepend(QLatin1Char('#'));
        static const QRegularExpression hexRe(QStringLiteral("^#[0-9A-Fa-f]{6}$"));
        if (!hexRe.match(clean).hasMatch()) {
            setStatus(tr("Enter a 6-digit hex color like #E04828."));
            return;
        }
        clean = clean.toUpper();
    }
    if (clean == accentHex())
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("accentHex"), clean);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    setStatus(clean.isEmpty() ? tr("Reset accent color.") : tr("Saved accent color."));
}

void Backend::setClockFace(const QString &face) {
    const QString nextFace = face.trimmed().toUpper() == QLatin1String("DIGITAL")
        ? QStringLiteral("DIGITAL")
        : QStringLiteral("ANALOG");
    if (nextFace == clockFace())
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("clockFace"), nextFace);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

void Backend::setHomeTodoCount(int count) {
    const int clamped = qBound(0, count, 5);
    if (clamped == homeTodoCount())
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("homeTodoCount"), clamped);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

void Backend::setVideoResolverUrl(const QString &url) {
    QString clean = url.trimmed();
    while (clean.endsWith(QLatin1Char('/')))
        clean.chop(1);
    if (!clean.isEmpty()) {
        const QUrl parsed(clean);
        const QString scheme = parsed.scheme().toLower();
        if (!parsed.isValid() || (scheme != QLatin1String("http") && scheme != QLatin1String("https")) ||
            parsed.host().trimmed().isEmpty()) {
            setStatus(tr("Enter a valid http:// or https:// URL."));
            return;
        }
    }
    if (clean == videoResolverUrl())
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("videoResolverUrl"), clean);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    setStatus(clean.isEmpty() ? tr("Cleared video resolver.") : tr("Saved video resolver."));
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

bool Backend::importBackupFromPath(const QString &path) {
    if (path.trimmed().isEmpty())
        return false;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly)) {
        setStatus(tr("Could not read backup."));
        return false;
    }
    QJsonParseError parseErr;
    const auto parsed = QJsonDocument::fromJson(file.readAll(), &parseErr);
    if (parseErr.error != QJsonParseError::NoError || !parsed.isObject()) {
        setStatus(tr("Backup file is not valid JSON."));
        return false;
    }
    flushNoteSave();
    const auto local = m_doc;
    auto merged = restoreLocalMedia(mergeDocs(local, parsed.object()), local);
    copyLocalShowChecks(merged, local);
    mutate(touchExported(merged, QDateTime::currentMSecsSinceEpoch()));
    setStatus(tr("Backup imported."));
    hydrate();
    return true;
}

void Backend::importBackup() {
    QString dir = QStandardPaths::writableLocation(QStandardPaths::DownloadLocation);
    if (dir.isEmpty())
        dir = QDir::homePath();
    QFileDialog dialog;
    dialog.setAcceptMode(QFileDialog::AcceptOpen);
    dialog.setFileMode(QFileDialog::ExistingFile);
    dialog.setWindowTitle(tr("Import backup"));
    dialog.setNameFilter(tr("JSON files (*.json)"));
    dialog.setDirectory(dir);
    if (!dialog.windowHandle())
        dialog.winId();
    if (QWindow *window = dialog.windowHandle())
        window->setTransientParent(QGuiApplication::focusWindow());
    if (dialog.exec() != QDialog::Accepted)
        return;
    const QStringList files = dialog.selectedFiles();
    if (!files.isEmpty())
        importBackupFromPath(files.first());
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

void Backend::forgetS3Config() {
    ++m_s3Gen;
    m_s3Syncing = false;
    m_s3 = {};
    deleteS3Config(deskDataDir() + QStringLiteral("/s3.json"));
    setStatus(tr("Forgot S3 settings."));
    emit changed();
}

void Backend::s3Push() {
    if (m_s3Syncing)
        return;
    flushNoteSave();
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
    const S3Config cfg = m_s3;
    const int s3Gen = ++m_s3Gen;
    m_s3Syncing = true;
    setStatus(tr("Uploading S3 backup…"));
    emit changed();

    QPointer<Backend> self(this);
    QThread *worker = QThread::create([self, plain, cfg, s3Gen]() {
        QString cryptoErr;
        const QByteArray encrypted = encryptBackup(plain, cfg.encryptionKey, &cryptoErr);
        if (!self)
            return;
        QMetaObject::invokeMethod(
            self,
            [self, encrypted, cryptoErr, cfg, s3Gen]() {
                if (!self || s3Gen != self->m_s3Gen)
                    return;
                if (encrypted.isEmpty()) {
                    self->m_s3Syncing = false;
                    self->setStatus(cryptoErr.isEmpty() ? tr("Encryption failed.") : cryptoErr);
                    emit self->changed();
                    return;
                }
                const QString url = s3ObjectUrl(cfg.endpoint, cfg.bucket);
                const QString region = s3RegionFor(cfg.endpoint);
                const QString amzDate = s3AmzDateUtc(QDateTime::currentDateTimeUtc());
                const auto signedHeaders =
                    s3SignRequest(QStringLiteral("PUT"), url, cfg.accessKey, cfg.secretKey, region, encrypted, amzDate,
                                  {{QStringLiteral("content-type"), QStringLiteral("application/octet-stream")}});
                Http::HeaderList headers;
                for (auto it = signedHeaders.constBegin(); it != signedHeaders.constEnd(); ++it) {
                    if (it.key() == QLatin1String("host"))
                        continue;
                    const QByteArray name = it.key() == QLatin1String("authorization") ? QByteArrayLiteral("Authorization")
                        : it.key() == QLatin1String("content-type")                    ? QByteArrayLiteral("Content-Type")
                                                                                       : it.key().toUtf8();
                    headers.append({name, it.value().toUtf8()});
                }
                self->m_http.request(
                    QStringLiteral("PUT"), QUrl(url), encrypted, {}, QByteArrayLiteral("*/*"), 60000, nullptr,
                    [self, s3Gen](int status, const QString &, const QByteArray &body, const QString &transport) {
                        if (!self || s3Gen != self->m_s3Gen)
                            return;
                        self->m_s3Syncing = false;
                        if (status < 200 || status >= 300) {
                            self->setStatus(!transport.isEmpty() && status == 0 ? transport
                                                                                : s3HttpError(status, body, true));
                            emit self->changed();
                            return;
                        }
                        self->setStatus(tr("S3 backup uploaded."));
                        emit self->changed();
                    },
                    {}, headers);
            },
            Qt::QueuedConnection);
    });
    connect(worker, &QThread::finished, worker, &QObject::deleteLater);
    worker->start();
}

void Backend::s3Pull() {
    if (m_s3Syncing)
        return;
    flushNoteSave();
    if (!m_s3.ready()) {
        setStatus(tr("Fill in all S3 fields and the encryption key."));
        return;
    }
    const int auth = m_authGen;
    const int s3Gen = ++m_s3Gen;
    const S3Config cfg = m_s3;
    m_s3Syncing = true;
    setStatus(tr("Downloading S3 backup…"));
    emit changed();

    const QString url = s3ObjectUrl(cfg.endpoint, cfg.bucket);
    const QString region = s3RegionFor(cfg.endpoint);
    const QString amzDate = s3AmzDateUtc(QDateTime::currentDateTimeUtc());
    const auto signedHeaders =
        s3SignRequest(QStringLiteral("GET"), url, cfg.accessKey, cfg.secretKey, region, QByteArray(), amzDate);
    Http::HeaderList headers;
    for (auto it = signedHeaders.constBegin(); it != signedHeaders.constEnd(); ++it) {
        if (it.key() == QLatin1String("host"))
            continue;
        const QByteArray name =
            it.key() == QLatin1String("authorization") ? QByteArrayLiteral("Authorization") : it.key().toUtf8();
        headers.append({name, it.value().toUtf8()});
    }
    m_http.request(
        QStringLiteral("GET"), QUrl(url), {}, {}, QByteArrayLiteral("application/octet-stream, */*"), 60000, nullptr,
        [this, auth, s3Gen, cfg](int status, const QString &, const QByteArray &blob, const QString &transport) {
            if (s3Gen != m_s3Gen)
                return;
            if (auth != m_authGen) {
                m_s3Syncing = false;
                emit changed();
                return;
            }
            if (status < 200 || status >= 300) {
                m_s3Syncing = false;
                setStatus(!transport.isEmpty() && status == 0 ? transport : s3HttpError(status, blob, false));
                emit changed();
                return;
            }
            QPointer<Backend> self(this);
            QThread *worker = QThread::create([self, blob, key = cfg.encryptionKey, auth, s3Gen]() {
                QString cryptoErr;
                const QByteArray plain = decryptBackup(blob, key, &cryptoErr);
                if (!self)
                    return;
                QMetaObject::invokeMethod(
                    self,
                    [self, plain, cryptoErr, auth, s3Gen]() {
                        if (!self || s3Gen != self->m_s3Gen)
                            return;
                        self->m_s3Syncing = false;
                        if (auth != self->m_authGen) {
                            emit self->changed();
                            return;
                        }
                        if (!cryptoErr.isEmpty()) {
                            self->setStatus(cryptoErr);
                            emit self->changed();
                            return;
                        }
                        QJsonParseError parseErr;
                        const auto parsed = QJsonDocument::fromJson(plain, &parseErr);
                        if (parseErr.error != QJsonParseError::NoError || !parsed.isObject()) {
                            self->setStatus(tr("Decrypted backup is not valid JSON."));
                            emit self->changed();
                            return;
                        }
                        const auto local = self->m_doc;
                        auto merged = restoreLocalMedia(mergeDocs(local, parsed.object()), local);
                        copyLocalShowChecks(merged, local);
                        self->m_doc = merged;
                        ++self->m_editGen;
                        self->m_dirty = true;
                        self->saveVault();
                        self->setStatus(tr("S3 backup restored."));
                        self->rebuild();
                        self->scheduleSync({});
                        self->hydrate();
                    },
                    Qt::QueuedConnection);
            });
            connect(worker, &QThread::finished, worker, &QObject::deleteLater);
            worker->start();
        },
        {}, headers);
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

bool Backend::decodeRemoteVaultEnvelope(const QJsonObject &body, QJsonObject *outDoc, bool *outExisted,
                                        QString *outError) const {
    if (body.value(QStringLiteral("encrypted")).toBool(false)) {
        if (m_vaultKey.isEmpty()) {
            if (outError)
                *outError = tr("Vault is end-to-end encrypted. Enter your password in Settings to unlock.");
            return false;
        }
        const QString ct = body.value(QStringLiteral("ciphertext")).toString();
        if (ct.isEmpty()) {
            *outDoc = {};
            *outExisted = false;
            return true;
        }
        const QByteArray vk = QByteArray::fromBase64(m_vaultKey.toLatin1());
        const QByteArray plain = decryptVaultText(ct, vk, outError);
        if (plain.isEmpty() && outError && !outError->isEmpty())
            return false;
        const auto parsed = QJsonDocument::fromJson(plain);
        if (!parsed.isObject()) {
            if (outError)
                *outError = tr("Could not decrypt vault. Unlock with your password.");
            return false;
        }
        *outDoc = parsed.object();
        *outExisted = true;
        return true;
    }
    const auto docVal = body.value(QStringLiteral("document"));
    *outExisted = !docVal.isNull() && docVal.isObject();
    *outDoc = *outExisted ? docVal.toObject() : QJsonObject{};
    return true;
}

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
        m_revision = body.value(QStringLiteral("revision")).toInt();
        const bool isEncrypted = body.value(QStringLiteral("encrypted")).toBool(false);
        QJsonObject remoteDoc;
        bool existed = false;
        QString decErr;
        if (!decodeRemoteVaultEnvelope(body, &remoteDoc, &existed, &decErr)) {
            m_sendIsPush = false;
            noteSyncFailure(quiet, decErr);
            return;
        }
        const bool forceEncryptUpgrade = !isEncrypted && !m_vaultKey.isEmpty();
        applyRemote(remoteDoc, existed, quiet, forceEncryptUpgrade);
        syncShares();
        // applyRemote may have started a push, which is now the newest send.
        if (send == m_sendId)
            m_sendIsPush = false;
    },
    60000);
}

void Backend::pushEncryptedAttempt(const QJsonObject &working, const QJsonObject &local, int expectedRev, int attempt,
                                   int generation, bool quiet, int auth, int send) {
    QJsonObject outgoing = slimDoc(working);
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
    const QByteArray vk = QByteArray::fromBase64(m_vaultKey.toLatin1());
    QString encErr;
    const QString ct = encryptVaultText(QJsonDocument(outgoing).toJson(QJsonDocument::Compact), vk, {}, &encErr);
    if (ct.isEmpty()) {
        m_syncing = false;
        m_quietSync = false;
        m_sendIsPush = false;
        noteSyncFailure(quiet, encErr);
        return;
    }
    QJsonObject body{
        {QStringLiteral("ciphertext"), ct},
        {QStringLiteral("format"), QStringLiteral("BLV1")},
        {QStringLiteral("expectedRevision"), expectedRev},
    };
    const QByteArray payload = QJsonDocument(body).toJson(QJsonDocument::Compact);
    m_http.request(
        QStringLiteral("PUT"), QUrl(m_api + QStringLiteral("/api/vault")), payload, m_token,
        [this, outgoing, working, local, expectedRev, attempt, generation, quiet, auth, send](
            int status, const QByteArray &bytes, const QString &transport) {
            if (send != m_sendId)
                return;
            if (status == 401 && !m_refresh.isEmpty()) {
                refreshAuth([this, working, local, expectedRev, attempt, generation, quiet, auth, send](const QString &refreshError) {
                    if (send != m_sendId || auth != m_authGen)
                        return;
                    if (!refreshError.isEmpty()) {
                        m_syncing = false;
                        m_quietSync = false;
                        m_sendIsPush = false;
                        noteSyncFailure(quiet, refreshError);
                        return;
                    }
                    pushEncryptedAttempt(working, local, expectedRev, attempt, generation, quiet, auth, send);
                });
                return;
            }
            if (auth != m_authGen) {
                m_syncing = false;
                m_quietSync = false;
                m_sendIsPush = false;
                emit changed();
                return;
            }
            const auto resp = objectOf(bytes);
            if (status == 409 && resp.value(QStringLiteral("conflict")).toBool(false) && attempt < 2) {
                const int nextRev = resp.value(QStringLiteral("revision")).toInt();
                m_revision = nextRev;
                QJsonObject conflictDoc;
                bool existed = false;
                QString decErr;
                if (!decodeRemoteVaultEnvelope(resp, &conflictDoc, &existed, &decErr)) {
                    m_syncing = false;
                    m_quietSync = false;
                    m_sendIsPush = false;
                    noteSyncFailure(quiet, decErr);
                    return;
                }
                const auto merged = existed ? mergeDocs(working, conflictDoc) : working;
                pushEncryptedAttempt(merged, local, nextRev, attempt + 1, generation, quiet, auth, send);
                return;
            }
            m_syncing = false;
            m_quietSync = false;
            m_sendIsPush = false;
            if (status < 200 || status >= 300) {
                noteSyncFailure(quiet, failure(bytes, status, transport));
                return;
            }
            noteSyncSuccess();
            m_revision = resp.value(QStringLiteral("revision")).toInt(expectedRev + 1);
            if (generation != m_editGen) {
                const auto currentLocal = m_doc;
                m_doc = restoreLocalMedia(mergeDocs(m_doc, outgoing), currentLocal);
                copyLocalShowChecks(m_doc, currentLocal);
                m_dirty = true;
                saveVault();
                rebuild();
                if (!m_syncTimer.isActive())
                    scheduleSync({});
                return;
            }
            m_doc = restoreLocalMedia(outgoing, local);
            copyLocalShowChecks(m_doc, local);
            m_dirty = false;
            saveVault();
            if (!quiet)
                setStatus(tr("Synced."));
            rebuild();
            syncShares();
            hydrate();
        },
        60000);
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
    if (!m_vaultKey.isEmpty()) {
        pushEncryptedAttempt(local, local, m_revision, 0, generation, quiet, auth, send);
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
            syncShares();
            hydrate();
        },
        60000);
}

void Backend::applyRemote(const QJsonObject &remote, bool existed, bool quiet, bool forceUpload) {
    if (!existed) {
        const bool failed = m_quietFailed;
        noteSyncSuccess();
        if ((m_dirty || forceUpload) && signedIn())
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
    const bool upload = m_dirty || forceUpload || slimDiffers(merged, remote);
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
        kind == QLatin1String("video-hit") || kind == QLatin1String("channel-video") || kind == QLatin1String("hit") ||
        kind == QLatin1String("link") || kind == QLatin1String("stock"))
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
        const QString targetListId = (m_page == QLatin1String("tasks")) ? m_activeTaskListId : QString();
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        if (!targetListId.isEmpty() && isCollaboratorList(targetListId)) {
            auto res = findShareResource(targetListId);
            auto doc = res.value(QStringLiteral("document")).toObject();
            res.insert(QStringLiteral("document"), addTask(doc, text, now, targetListId));
            upsertShareResourceLocal(res);
            scheduleSharePush(targetListId);
            clearDraft();
            rebuild();
            emit changed();
            return;
        }
        mutate(addTask(m_doc, text, now, targetListId));
        if (!targetListId.isEmpty() && isOwnedSharedResource(targetListId))
            scheduleSharePush(targetListId);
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
            if (VideoExtractor::looksLikeYouTubeChannelUrl(text)) {
                subscribeChannelUrl(text);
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
    for (const auto &v : m_shareResources) {
        auto res = v.toObject();
        if (res.value(QStringLiteral("kind")).toString() != QLatin1String("list") || res.value(QStringLiteral("isOwner")).toBool())
            continue;
        auto doc = res.value(QStringLiteral("document")).toObject();
        bool found = false;
        for (const auto &iv : doc.value(QStringLiteral("items")).toArray()) {
            if (iv.toObject().value(QStringLiteral("id")).toString() == id) {
                found = true;
                break;
            }
        }
        if (!found)
            continue;
        res.insert(QStringLiteral("document"), updateItemText(doc, id, clean, QDateTime::currentMSecsSinceEpoch()));
        upsertShareResourceLocal(res);
        scheduleSharePush(res.value(QStringLiteral("id")).toString());
        rebuild();
        emit changed();
        return;
    }
    for (const auto &value : m_doc.value(QStringLiteral("items")).toArray()) {
        const auto item = value.toObject();
        if (item.value(QStringLiteral("id")).toString() != id)
            continue;
        if (item.value(QStringLiteral("kind")).toString().compare(QLatin1String("todo"), Qt::CaseInsensitive) != 0)
            return;
        if (item.value(QStringLiteral("text")).toString() == clean)
            return;
        const QString lid = item.value(QStringLiteral("listId")).toString();
        mutate(updateItemText(m_doc, id, clean, QDateTime::currentMSecsSinceEpoch()), QStringLiteral("text"));
        if (!lid.isEmpty() && isOwnedSharedResource(lid))
            scheduleSharePush(lid);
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
        if (isOwnedSharedResource(id)) {
            removeShareResourceLocal(id);
            if (signedIn()) {
                api(QStringLiteral("DELETE"), QStringLiteral("/api/shares/") + QString::fromUtf8(QUrl::toPercentEncoding(id)), {}, true,
                    [](QJsonObject, QString) {});
            }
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
    if (kind == QLatin1String("note")) {
        if (isCollaboratorNote(id)) {
            openNoteShareSettings(id);
            return;
        }
        beginRemoval(id, kind, m_selected);
        return;
    }
    if (kind == QLatin1String("show")) {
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
    else if (kind == QLatin1String("todo") || kind == QLatin1String("done")) {
        for (const auto &v : m_shareResources) {
            auto res = v.toObject();
            if (res.value(QStringLiteral("kind")).toString() != QLatin1String("list") || res.value(QStringLiteral("isOwner")).toBool())
                continue;
            auto doc = res.value(QStringLiteral("document")).toObject();
            bool hasItem = false;
            for (const auto &iv : doc.value(QStringLiteral("items")).toArray()) {
                if (iv.toObject().value(QStringLiteral("id")).toString() == id) {
                    hasItem = true;
                    break;
                }
            }
            if (!hasItem)
                continue;
            res.insert(QStringLiteral("document"), deleteItem(doc, id, now));
            upsertShareResourceLocal(res);
            scheduleSharePush(res.value(QStringLiteral("id")).toString());
            rebuild();
            emit changed();
            return;
        }
        QString lid;
        for (const auto &iv : m_doc.value(QStringLiteral("items")).toArray()) {
            if (iv.toObject().value(QStringLiteral("id")).toString() == id) {
                lid = iv.toObject().value(QStringLiteral("listId")).toString();
                break;
            }
        }
        if (isOwnedSharedResource(id)) {
            removeShareResourceLocal(id);
            if (signedIn()) {
                api(QStringLiteral("DELETE"), QStringLiteral("/api/shares/") + QString::fromUtf8(QUrl::toPercentEncoding(id)), {}, true,
                    [](QJsonObject, QString) {});
            }
        }
        mutate(deleteItem(m_doc, id, now));
        if (!lid.isEmpty() && isOwnedSharedResource(lid)) {
            m_pendingShareDeletes[lid].insert(id);
            scheduleSharePush(lid);
        }
    }
    else if (kind == QLatin1String("stock"))
        removeWatched(id);
    else if (kind == QLatin1String("channel"))
        unsubscribeChannel(id);
    else if (kind == QLatin1String("article") || kind == QLatin1String("video")) {
        if (kind == QLatin1String("video")) {
            const QString cachedVideo = localVideoPath(id);
            const QString yt = youtubeIdOf(id);
            if (m_videoDownloading && (m_downloadingVideoId == id || (!yt.isEmpty() && m_downloadingVideoId == yt)))
                cancelVideoDownload();
            if (!cachedVideo.isEmpty()) {
                QFile::remove(cachedVideo);
                QFile::remove(cachedVideo + QStringLiteral(".part"));
                QFile::remove(cachedVideo + QStringLiteral(".part.mp4"));
            }
            if (m_videoId == id)
                closeFloatingVideo();
        } else {
            const QString audioDir = deskDataDir() + QStringLiteral("/article-audio");
            QDir dir(audioDir);
            if (dir.exists()) {
                const QString safeId = sanitizeArticleCacheId(id);
                const QStringList filters = {safeId + QStringLiteral("-*.mp3")};
                for (const QString &fileName : dir.entryList(filters, QDir::Files))
                    dir.remove(fileName);
            }
            if (m_articleAudioId == id) {
                ++m_articleAudioGen;
                m_player.stop();
                m_player.setSource(QUrl());
                m_articleAudioId.clear();
                m_articleAudioStatus.clear();
                m_articleAudioError.clear();
                m_articleReadyPieces.clear();
                m_nowPlaying.clear();
                emit playbackChanged();
                scheduleBar();
            }
            if (m_page == QLatin1String("article") && m_detailId == id) {
                m_detailId.clear();
                m_detail.clear();
            }
        }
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
    if (isCollaboratorNote(m_detailId)) {
        openNoteShareSettings(m_detailId);
        return;
    }
    if (isOwnedSharedResource(m_detailId)) {
        const QString rid = m_detailId;
        removeShareResourceLocal(rid);
        if (signedIn()) {
            api(QStringLiteral("DELETE"), QStringLiteral("/api/shares/") + QString::fromUtf8(QUrl::toPercentEncoding(rid)), {}, true,
                [](QJsonObject, QString) {});
        }
    }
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
    if (kind == QLatin1String("video-hit") || kind == QLatin1String("channel-video")) {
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
    if (isCollaboratorNote(m_detailId)) {
        auto res = findShareResource(m_detailId);
        auto doc = res.value(QStringLiteral("document")).toObject();
        auto note = doc.value(QStringLiteral("note")).toObject();
        if (text == note.value(QStringLiteral("text")).toString())
            return;
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        note.insert(QStringLiteral("id"), m_detailId);
        note.insert(QStringLiteral("kind"), QStringLiteral("note"));
        note.insert(QStringLiteral("text"), text);
        note.insert(QStringLiteral("updatedAt"), double(now));
        doc.insert(QStringLiteral("note"), note);
        res.insert(QStringLiteral("document"), doc);
        res.insert(QStringLiteral("title"), noteTitle(text));
        m_detail = text;
        upsertShareResourceLocal(res);
        scheduleSharePush(m_detailId);
        emit changed();
        return;
    }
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
    if (isOwnedSharedResource(m_detailId))
        scheduleSharePush(m_detailId);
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
    m_captionCues.clear();
    m_videoCaptionLang.clear();
    m_activeCaptionText.clear();
    m_sponsorSegments.clear();
    m_skippedSponsorIndices.clear();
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
    if (!episodeId.isEmpty())
        m_playbackRate = podcastPlaybackSpeed();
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
    const QString name = clockSound();
    const int vol = clockVolume();
    if (name == QLatin1String("OFF") || vol <= 0)
        return;
    const QString event = name == QLatin1String("CHIME")  ? QStringLiteral("complete")
        : name == QLatin1String("BELL")                   ? QStringLiteral("bell")
        : name == QLatin1String("SOFT")                   ? QStringLiteral("message-new-instant")
        : name == QLatin1String("CHIRP")                  ? QStringLiteral("phone-incoming-call")
        : name == QLatin1String("TONE")                   ? QStringLiteral("audio-volume-change")
        : name == QLatin1String("ORTHODOX")               ? QStringLiteral("dialog-information")
        : name == QLatin1String("HUM")                    ? QStringLiteral("audio-volume-change")
                                                          : QStringLiteral("alarm-clock-elapsed");
    const double db = 20.0 * std::log10(std::max(0.01, double(vol) / 100.0));
    QProcess::startDetached(QStringLiteral("canberra-gtk-play"),
                            {QStringLiteral("-i"), event, QStringLiteral("-V"), QString::number(db, 'f', 1)});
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

void Backend::saveTimers() {
    if (m_token == QLatin1String("demo"))
        return;
    QJsonArray arr;
    for (const auto &t : m_timers) {
        QJsonObject obj;
        obj.insert(QStringLiteral("id"), t.id);
        obj.insert(QStringLiteral("label"), t.label);
        obj.insert(QStringLiteral("durationMs"), double(t.durationMs));
        obj.insert(QStringLiteral("remainingMs"), double(t.remainingMs));
        obj.insert(QStringLiteral("endAtMs"), double(t.endAtMs));
        obj.insert(QStringLiteral("running"), t.running);
        arr.append(obj);
    }
    const QString dir = deskDataDir();
    QDir().mkpath(dir);
    QSaveFile file(dir + QStringLiteral("/timers.json"));
    if (!file.open(QIODevice::WriteOnly))
        return;
    file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    const QByteArray bytes = QJsonDocument(arr).toJson(QJsonDocument::Compact);
    if (file.write(bytes) == bytes.size())
        file.commit();
}

void Backend::loadTimers() {
    m_timers.clear();
    QFile file(deskDataDir() + QStringLiteral("/timers.json"));
    if (!file.open(QIODevice::ReadOnly))
        return;
    const auto arr = QJsonDocument::fromJson(file.readAll()).array();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    for (const auto &value : arr) {
        const auto obj = value.toObject();
        CountdownTimer t;
        t.id = obj.value(QStringLiteral("id")).toString();
        t.label = obj.value(QStringLiteral("label")).toString();
        t.durationMs = qint64(obj.value(QStringLiteral("durationMs")).toDouble());
        t.remainingMs = qint64(obj.value(QStringLiteral("remainingMs")).toDouble());
        t.endAtMs = qint64(obj.value(QStringLiteral("endAtMs")).toDouble());
        t.running = obj.value(QStringLiteral("running")).toBool();
        if (t.id.isEmpty() || t.durationMs <= 0)
            continue;
        if (t.running) {
            const qint64 left = t.endAtMs - now;
            if (left <= 0)
                continue;
            t.remainingMs = left;
        } else if (t.remainingMs <= 0) {
            t.remainingMs = t.durationMs;
        }
        m_timers.append(t);
    }
    updateSecondTimer();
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
    saveTimers();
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
    saveTimers();
    updateSecondTimer();
    if (m_page == QLatin1String("clock"))
        rebuild();
}

void Backend::resetTimer(const QString &id) {
    bool found = false;
    for (auto &timer : m_timers) {
        if (timer.id != id)
            continue;
        found = true;
        timer.running = false;
        timer.remainingMs = timer.durationMs;
        timer.endAtMs = 0;
        break;
    }
    if (!found)
        return;
    saveTimers();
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
    saveTimers();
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
    if (fired)
        saveTimers();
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
    const QString nowMinute = QDateTime::currentDateTime().toString(QStringLiteral("yyyy-MM-dd HH:mm"));
    const bool minuteChanged = (nowMinute != m_lastHomeClockMinute);
    m_lastHomeClockMinute = nowMinute;
    if (alarmFired) {
        saveVault();
        rebuild();
        scheduleSync({});
        emit changed();
    } else if (m_page == QLatin1String("clock")) {
        rebuild();
    } else if (m_page == QLatin1String("home") && minuteChanged) {
        emit changed();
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
        : name == QLatin1String("SOFT")                  ? QStringLiteral("message-new-instant")
        : name == QLatin1String("CHIRP")                 ? QStringLiteral("phone-incoming-call")
        : name == QLatin1String("TONE")                  ? QStringLiteral("audio-volume-change")
        : name == QLatin1String("ORTHODOX")              ? QStringLiteral("dialog-information")
        : name == QLatin1String("HUM")                   ? QStringLiteral("audio-volume-change")
                                                         : QStringLiteral("message");
    QProcess::startDetached(QStringLiteral("canberra-gtk-play"), {QStringLiteral("-i"), event});
}

void Backend::setHabitSound(const QString &sound) {
    const QString upper = sound.trimmed().toUpper();
    static const QStringList valid = {QStringLiteral("PULSE"),    QStringLiteral("CHIME"),   QStringLiteral("BELL"),
                                      QStringLiteral("SOFT"),     QStringLiteral("CHIRP"),   QStringLiteral("TONE"),
                                      QStringLiteral("ORTHODOX"), QStringLiteral("HUM"),     QStringLiteral("OFF")};
    const QString name = valid.contains(upper) ? upper : QStringLiteral("PULSE");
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
