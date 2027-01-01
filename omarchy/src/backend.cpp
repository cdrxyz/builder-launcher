#include "backend.h"

#include "library.h"
#include "merge.h"
#include "translator.h"

#include <QCoreApplication>
#include <QDate>
#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QLocalSocket>
#include <QProcess>
#include <QRegularExpression>
#include <QSaveFile>
#include <QStandardPaths>
#include <QTimeZone>
#include <QUrlQuery>
#include <QVideoSink>
#include <QXmlStreamReader>
#include <algorithm>
#include <cmath>

namespace {

constexpr qint64 kMaxBarLineBytes = 4096;

QString dataDir() {
    return deskDataDir();
}

QLocale deskLocale() {
    return Translator::formatLocale(Translator::readLanguage(QDir::homePath() + QStringLiteral("/.config/omarchy/language")));
}

QVariantMap withQuote(QVariantMap entry, const Quote &quote, const QLocale &locale) {
    if (!quote.ok)
        return entry;
    entry.insert(QStringLiteral("trailing"), formatQuotePrice(quote, locale));
    entry.insert(QStringLiteral("change"), formatQuoteChange(quote, locale));
    entry.insert(QStringLiteral("tone"), quoteTone(quote.percent));
    return entry;
}

bool writePrivate(const QString &path, const QByteArray &bytes) {
    QSaveFile file(path);
    if (!file.open(QIODevice::WriteOnly)) {
        QDir().mkpath(QFileInfo(path).absolutePath());
        if (!file.open(QIODevice::WriteOnly))
            return false;
    }
    file.setPermissions(QFileDevice::ReadOwner | QFileDevice::WriteOwner);
    if (file.write(bytes) != bytes.size())
        return false;
    if (!file.commit())
        return false;
    return true;
}

QJsonObject readObject(const QString &path) {
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return {};
    return QJsonDocument::fromJson(file.readAll()).object();
}

QVariantMap row(const QString &id, const QString &title, const QString &subtitle, const QString &trailing, const QString &kind) {
    return {{QStringLiteral("id"), id},
            {QStringLiteral("title"), title},
            {QStringLiteral("subtitle"), subtitle},
            {QStringLiteral("trailing"), trailing},
            {QStringLiteral("kind"), kind}};
}

QString leadingPrompt(const QString &draft) {
    if (draft.isEmpty())
        return {};
    const QString first = draft.left(1);
    const QStringList glyphs = {QStringLiteral("-"), QStringLiteral("+"), QStringLiteral("$"), QStringLiteral("?"),
                                QStringLiteral("/"), QStringLiteral(">"), QStringLiteral("@"), QStringLiteral("#"),
                                QStringLiteral("*")};
    return glyphs.contains(first) ? first : QString();
}

QString clockText(qint64 ms) {
    const qint64 seconds = qMax<qint64>(0, ms) / 1000;
    if (seconds >= 3600) {
        return QStringLiteral("%1:%2:%3")
            .arg(seconds / 3600)
            .arg((seconds % 3600) / 60, 2, 10, QLatin1Char('0'))
            .arg(seconds % 60, 2, 10, QLatin1Char('0'));
    }
    return QStringLiteral("%1:%2").arg(seconds / 60).arg(seconds % 60, 2, 10, QLatin1Char('0'));
}

QString aqiCategory(int aqi) {
    if (aqi <= 50)
        return QCoreApplication::translate("Backend", "Good");
    if (aqi <= 100)
        return QCoreApplication::translate("Backend", "Moderate");
    if (aqi <= 150)
        return QCoreApplication::translate("Backend", "Sensitive");
    return QCoreApplication::translate("Backend", "Unhealthy");
}

QString normalizeAutoSyncMode(const QString &raw) {
    const QString mode = raw.trimmed().toLower();
    if (mode == QLatin1String("off") || mode == QLatin1String("5m") || mode == QLatin1String("30s") ||
        mode == QLatin1String("save"))
        return mode;
    return QStringLiteral("save");
}

QString normalizeSoundId(const QString &raw) {
    const QString upper = raw.trimmed().toUpper();
    static const QStringList valid = {QStringLiteral("PULSE"),   QStringLiteral("CHIME"),   QStringLiteral("BELL"),
                                      QStringLiteral("SOFT"),    QStringLiteral("CHIRP"),   QStringLiteral("TONE"),
                                      QStringLiteral("ORTHODOX"), QStringLiteral("HUM"),     QStringLiteral("OFF")};
    return valid.contains(upper) ? upper : QStringLiteral("PULSE");
}

QString normalizeDesktopSoundId(const QString &raw) {
    const QString upper = raw.trimmed().toUpper();
    if (upper.isEmpty() || upper == QLatin1String("SYNC") || upper == QLatin1String("SYNCED"))
        return QString();
    static const QStringList valid = {QStringLiteral("PULSE"),   QStringLiteral("CHIME"),   QStringLiteral("BELL"),
                                      QStringLiteral("SOFT"),    QStringLiteral("CHIRP"),   QStringLiteral("TONE"),
                                      QStringLiteral("ORTHODOX"), QStringLiteral("HUM"),     QStringLiteral("OFF")};
    return valid.contains(upper) ? upper : QString();
}

} // namespace

Backend::Backend(QObject *parent)
    : QObject(parent), m_audio(this), m_player(this), m_videoPlayer(this), m_locale(deskLocale()) {
    m_player.setAudioOutput(&m_audio);
    m_videoPlayer.setAudioOutput(nullptr);
    m_videoSyncTimer.setInterval(500);
    connect(&m_videoSyncTimer, &QTimer::timeout, this, &Backend::syncSplitVideo);
    m_syncTimer.setSingleShot(true);
    connect(&m_syncTimer, &QTimer::timeout, this, &Backend::syncIfDue);
    m_backgroundSync.setInterval(int(BACKGROUND_SYNC_MS));
    connect(&m_backgroundSync, &QTimer::timeout, this, &Backend::syncInBackground);
    m_clockTimer.setInterval(15000);
    connect(&m_clockTimer, &QTimer::timeout, this, &Backend::checkAlarms);
    m_clockTimer.start();
    m_secondTimer.setInterval(1000);
    connect(&m_secondTimer, &QTimer::timeout, this, &Backend::tickTimers);
    m_alarmSoundTimer.setInterval(4000);
    connect(&m_alarmSoundTimer, &QTimer::timeout, this, &Backend::playAlarmChime);
    m_noteSaveTimer.setSingleShot(true);
    m_noteSaveTimer.setInterval(500);
    connect(&m_noteSaveTimer, &QTimer::timeout, this, &Backend::flushNoteSave);
    m_barTimer.setSingleShot(true);
    m_barTimer.setInterval(400);
    connect(&m_barTimer, &QTimer::timeout, this, &Backend::publishBar);
    m_barPosTimer.setSingleShot(true);
    m_barPosTimer.setInterval(5000);
    connect(&m_barPosTimer, &QTimer::timeout, this, &Backend::publishBar);
    m_hermesStreamTimer.setSingleShot(true);
    m_hermesStreamTimer.setInterval(33);
    connect(&m_hermesStreamTimer, &QTimer::timeout, this, &Backend::flushHermesStreamNotify);
    m_quoteRebuildTimer.setSingleShot(true);
    m_quoteRebuildTimer.setInterval(50);
    connect(&m_quoteRebuildTimer, &QTimer::timeout, this, &Backend::flushQuoteRebuild);
    m_channelFeedRebuildTimer.setSingleShot(true);
    m_channelFeedRebuildTimer.setInterval(50);
    connect(&m_channelFeedRebuildTimer, &QTimer::timeout, this, &Backend::flushChannelFeedRebuild);
    m_settleTimer.setSingleShot(true);
    connect(&m_settleTimer, &QTimer::timeout, this, &Backend::advanceSettling);
    // Same pause as the phone before a ticker search replaces the watchlist.
    m_stockSearchTimer.setSingleShot(true);
    m_stockSearchTimer.setInterval(280);
    connect(&m_stockSearchTimer, &QTimer::timeout, this, &Backend::runStockSearch);
    connect(&m_player, &QMediaPlayer::playbackStateChanged, this, [this](QMediaPlayer::PlaybackState state) {
        if (m_splitVideo) {
            if (state == QMediaPlayer::PlayingState) {
                if (m_videoPlayer.playbackState() != QMediaPlayer::PlayingState)
                    m_videoPlayer.play();
                if (!m_videoSyncTimer.isActive())
                    m_videoSyncTimer.start();
            } else if (state == QMediaPlayer::PausedState) {
                m_videoPlayer.pause();
                m_videoSyncTimer.stop();
            } else {
                m_videoPlayer.stop();
                m_videoSyncTimer.stop();
            }
        }
        if (state != QMediaPlayer::PlayingState)
            checkpointPlayback(true, false);
        scheduleBar();
        emit playbackChanged();
        emit playbackPositionChanged();
    });
    connect(&m_player, &QMediaPlayer::positionChanged, this, [this](qint64 pos) {
        onVideoPositionTick(pos);
        checkpointPlayback(false, false);
        scheduleBarPosition();
        emit playbackPositionChanged();
    });
    connect(&m_player, &QMediaPlayer::durationChanged, this, [this] {
        emit playbackChanged();
        emit playbackPositionChanged();
    });
    connect(&m_player, &QMediaPlayer::mediaStatusChanged, this, [this](QMediaPlayer::MediaStatus status) {
        if (m_resumeMs > 0 && (status == QMediaPlayer::LoadedMedia || status == QMediaPlayer::BufferedMedia)) {
            const qint64 resume = m_resumeMs;
            m_resumeMs = 0;
            m_player.setPosition(resume);
            if (m_splitVideo)
                m_videoPlayer.setPosition(resume);
        }
        if (status == QMediaPlayer::EndOfMedia) {
            if (!m_articleAudioId.isEmpty()) {
                onArticlePieceEnded();
            } else {
                if (m_splitVideo)
                    stopVideoPlayer();
                checkpointPlayback(true, true);
            }
        }
    });
    connect(&m_player, &QMediaPlayer::errorOccurred, this, [this](QMediaPlayer::Error, const QString &message) {
        setStatus(message.isEmpty() ? tr("Playback failed.") : message);
    });
    connect(&m_videoPlayer, &QMediaPlayer::mediaStatusChanged, this, [this](QMediaPlayer::MediaStatus status) {
        if (!m_splitVideo)
            return;
        if (status == QMediaPlayer::LoadedMedia || status == QMediaPlayer::BufferedMedia) {
            const qint64 pos = m_player.position();
            if (pos > 0 && qAbs(m_videoPlayer.position() - pos) > 250)
                m_videoPlayer.setPosition(pos);
            if (m_player.playbackState() == QMediaPlayer::PlayingState &&
                m_videoPlayer.playbackState() != QMediaPlayer::PlayingState) {
                m_videoPlayer.play();
            }
        }
    });
    loadLocal();
    rebuild();
}

Backend::~Backend() {
    stopAlarmSound();
    m_secondTimer.stop();
    m_videoSyncTimer.stop();
    if (m_ytDlpResolveProc) {
        m_ytDlpResolveProc->disconnect(this);
        m_ytDlpResolveProc->kill();
        m_ytDlpResolveProc->waitForFinished(500);
        m_ytDlpResolveProc = nullptr;
    }
    if (m_ytDlpSearchProc) {
        m_ytDlpSearchProc->disconnect(this);
        m_ytDlpSearchProc->kill();
        m_ytDlpSearchProc->waitForFinished(500);
        m_ytDlpSearchProc = nullptr;
    }
    if (m_ytDlpDownloadProc) {
        m_ytDlpDownloadProc->disconnect(this);
        m_ytDlpDownloadProc->kill();
        m_ytDlpDownloadProc->waitForFinished(500);
        m_ytDlpDownloadProc = nullptr;
    }
    if (m_updateProc) {
        m_updateProc->disconnect(this);
        m_updateProc->kill();
        m_updateProc->waitForFinished(500);
        m_updateProc = nullptr;
    }
    flushNoteSave();
    m_videoPlayer.stop();
    m_videoPlayer.setVideoSink(nullptr);
    m_videoPlayer.setAudioOutput(nullptr);
    m_player.stop();
    m_player.setVideoSink(nullptr);
    m_player.setAudioOutput(nullptr);
    if (m_barServer.isListening()) {
        m_barServer.close();
        QLocalServer::removeServer(barSocketPath());
        QFile::remove(barStatusPath());
    }
}

void Backend::setVideoSink(QObject *sink) {
    QVideoSink *next = qobject_cast<QVideoSink *>(sink);
    if (next == m_activeVideoSink) {
        if (m_splitVideo) {
            if (m_videoPlayer.videoSink() == next && m_player.videoSink() == nullptr)
                return;
        } else {
            if (m_player.videoSink() == next && m_videoPlayer.videoSink() == nullptr)
                return;
        }
    }
    m_activeVideoSink = next;
    if (m_splitVideo) {
        m_player.setVideoSink(nullptr);
        m_videoPlayer.setVideoSink(m_activeVideoSink);
    } else {
        m_videoPlayer.setVideoSink(nullptr);
        m_player.setVideoSink(m_activeVideoSink);
    }
}

void Backend::refreshLocale() {
    m_locale = QLocale();
    rebuild();
    if (m_page == QLatin1String("stock")) {
        refreshStockView();
        emit stockChanged();
        emit stockScrubChanged();
    }
    emit playbackChanged();
    emit playbackPositionChanged();
    publishBar();
}

void Backend::start() {
    // main() may call loadDemo() first. A pull started in the constructor would
    // still finish and write that account over the sample. Demo also stays off
    // the bar socket, so a sample run cannot replace the live desk. A signed-out
    // desk still serves the bar, so the tray can use the local vault.
    if (m_token == QLatin1String("demo"))
        return;
    startBar();
    publishBar();
    if (m_token.isEmpty())
        return;
    armBackgroundSync();
    pull();
    QTimer::singleShot(0, this, [this] { hydrate(); });
}

void Backend::loadDemo() {
    ++m_authGen;
    cancelQuoteRefresh();
    m_newChatDraft = false;
    m_sendIsPush = false;
    m_backgroundSync.stop();
    m_barTimer.stop();
    m_barPosTimer.stop();
    m_hermesStreamTimer.stop();
    m_hermesStreamPending = false;
    m_channelFeedRebuildTimer.stop();
    m_channelFeedRebuildPending = false;
    m_noteSaveTimer.stop();
    m_vaultPending = false;
    m_noteUndoId.clear();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    m_doc = emptyDoc(now);
    m_doc = addTask(m_doc, QStringLiteral("Sketch the joint"), now - 2000);
    m_doc = addTask(m_doc, QStringLiteral("Order cedar"), now - 1000);
    m_doc = addNote(m_doc, QStringLiteral("Shop notes"), now);
    QJsonArray watch;
    QJsonObject up;
    up.insert(QStringLiteral("symbol"), QStringLiteral("ACME"));
    up.insert(QStringLiteral("name"), QStringLiteral("Acme"));
    QJsonObject down;
    down.insert(QStringLiteral("symbol"), QStringLiteral("NOPE"));
    down.insert(QStringLiteral("name"), QStringLiteral("Nope"));
    watch.append(up);
    watch.append(down);
    m_doc.insert(QStringLiteral("watchlist"), watch);
    Quote gained;
    gained.ok = true;
    gained.price = 1234.5;
    gained.percent = 1.24;
    gained.currency = QStringLiteral("USD");
    Quote lost;
    lost.ok = true;
    lost.price = 88;
    lost.percent = -0.4;
    lost.currency = QStringLiteral("USD");
    m_quotes.insert(QStringLiteral("ACME"), gained);
    m_quotes.insert(QStringLiteral("NOPE"), lost);
    m_email = QStringLiteral("builder@example.com");
    m_token = QStringLiteral("demo");
    m_page = QStringLiteral("home");
    rebuild();
}

void Backend::loadLocal() {
    const auto session = readObject(dataDir() + QStringLiteral("/session.json"));
    m_email = session.value(QStringLiteral("email")).toString();
    m_token = session.value(QStringLiteral("token")).toString();
    m_refresh = session.value(QStringLiteral("refreshToken")).toString();
    m_includeAi = session.value(QStringLiteral("includeAi")).toBool();
    m_autoSyncMode = normalizeAutoSyncMode(session.value(QStringLiteral("autoSyncMode")).toString());
    m_backgroundSync.setInterval(m_autoSyncMode == QLatin1String("30s") ? 30000 : int(BACKGROUND_SYNC_MS));
    m_desktopAlarms = !session.contains(QStringLiteral("desktopAlarms")) ||
                      session.value(QStringLiteral("desktopAlarms")).toBool(true);
    m_desktopClockSound = normalizeDesktopSoundId(session.value(QStringLiteral("desktopClockSound")).toString());
    if (session.contains(QStringLiteral("desktopClockVolume")) &&
        session.value(QStringLiteral("desktopClockVolume")).isDouble()) {
        const int v = qRound(session.value(QStringLiteral("desktopClockVolume")).toDouble());
        m_desktopClockVolume = (v < 0) ? -1 : qBound(0, v, 100);
    } else {
        m_desktopClockVolume = -1;
    }
    const QString savedVoice = session.value(QStringLiteral("articleVoice")).toString();
    if (!savedVoice.isEmpty())
        m_articleVoice = normalizeArticleVoice(savedVoice);
    m_s3 = loadS3Config(dataDir() + QStringLiteral("/s3.json"));
    const auto vault = readObject(dataDir() + QStringLiteral("/vault.json"));
    m_doc = vault.value(QStringLiteral("document")).toObject();
    if (m_doc.isEmpty())
        m_doc = emptyDoc(QDateTime::currentMSecsSinceEpoch());
    const QString docVoice = m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("voice")).toString();
    if (!docVoice.isEmpty())
        m_articleVoice = normalizeArticleVoice(docVoice);
    m_revision = vault.value(QStringLiteral("revision")).toInt();
    m_dirty = vault.value(QStringLiteral("dirty")).toBool();
    loadTimers();
    m_lastHomeClockMinute = QDateTime::currentDateTime().toString(QStringLiteral("yyyy-MM-dd HH:mm"));
}

void Backend::saveVault() {
    m_noteSaveTimer.stop();
    m_vaultPending = false;
    QJsonObject payload;
    payload.insert(QStringLiteral("document"), m_doc);
    payload.insert(QStringLiteral("revision"), m_revision);
    payload.insert(QStringLiteral("dirty"), m_dirty);
    writePrivate(dataDir() + QStringLiteral("/vault.json"), QJsonDocument(payload).toJson(QJsonDocument::Compact));
}

void Backend::flushNoteSave() {
    if (!m_vaultPending)
        return;
    saveVault();
}

void Backend::saveSession() {
    QJsonObject payload;
    payload.insert(QStringLiteral("email"), m_email);
    payload.insert(QStringLiteral("token"), m_token);
    payload.insert(QStringLiteral("refreshToken"), m_refresh);
    payload.insert(QStringLiteral("includeAi"), m_includeAi);
    payload.insert(QStringLiteral("autoSyncMode"), m_autoSyncMode);
    payload.insert(QStringLiteral("articleVoice"), articleVoice());
    payload.insert(QStringLiteral("desktopAlarms"), m_desktopAlarms);
    if (!m_desktopClockSound.isEmpty())
        payload.insert(QStringLiteral("desktopClockSound"), m_desktopClockSound);
    if (m_desktopClockVolume >= 0)
        payload.insert(QStringLiteral("desktopClockVolume"), m_desktopClockVolume);
    writePrivate(dataDir() + QStringLiteral("/session.json"), QJsonDocument(payload).toJson(QJsonDocument::Compact));
}

void Backend::scheduleBar() {
    m_barPosTimer.stop();
    if (!m_barTimer.isActive())
        m_barTimer.start();
}

void Backend::scheduleBarPosition() {
    if (!m_barTimer.isActive() && !m_barPosTimer.isActive())
        m_barPosTimer.start();
}

void Backend::syncThemeSignals() {
    const QString theme = uiTheme();
    const QString tone = uiTone();
    const QString accent = accentHex();
    if (theme == m_lastUiTheme && tone == m_lastUiTone && accent == m_lastAccentHex)
        return;
    m_lastUiTheme = theme;
    m_lastUiTone = tone;
    m_lastAccentHex = accent;
    emit themeChanged();
}

QString Backend::taskPhase(const QString &id) const {
    const auto task = m_settling.constFind(id);
    if (task != m_settling.constEnd())
        return task->phase;
    const auto removal = m_removing.constFind(id);
    return removal == m_removing.constEnd() ? QString() : removal->phase;
}

void Backend::noteSettle() {
    ++m_taskSettleTick;
    emit taskSettleChanged();
}

void Backend::pruneSettling() {
    if (m_settling.isEmpty())
        return;
    QSet<QString> doneIds;
    for (const auto &item : doneTodos(m_doc))
        doneIds.insert(item.value(QStringLiteral("id")).toString());
    const auto ids = m_settling.keys();
    bool dropped = false;
    for (const auto &id : ids) {
        if (doneIds.contains(id))
            continue;
        m_settling.remove(id);
        dropped = true;
    }
    if (dropped)
        noteSettle();
}

void Backend::armSettleTimer(qint64 now) {
    qint64 wait = -1;
    const auto consider = [&](const TaskSettleMap &settling) {
        for (auto it = settling.cbegin(); it != settling.cend(); ++it) {
            const qint64 left = it->until - now;
            wait = wait < 0 ? left : qMin(wait, left);
        }
    };
    consider(m_settling);
    consider(m_removing);
    if (wait < 0) {
        m_settleTimer.stop();
        return;
    }
    m_settleTimer.start(static_cast<int>(qBound(qint64(1), wait, qint64(60000))));
}

void Backend::beginRemoval(const QString &id, const QString &kind, int index) {
    if (id.isEmpty())
        return;
    m_removing = beginTaskSettle(m_removing, id, index, QDateTime::currentMSecsSinceEpoch());
    m_removalKind.insert(id, kind);
    noteSettle();
    armSettleTimer(QDateTime::currentMSecsSinceEpoch());
}

void Backend::cancelRemoval(const QString &id) {
    m_removing = cancelTaskSettle(m_removing, id);
    m_removalKind.remove(id);
    noteSettle();
    armSettleTimer(QDateTime::currentMSecsSinceEpoch());
}

void Backend::cancelRemovals() {
    if (m_removing.isEmpty())
        return;
    m_removing.clear();
    m_removalKind.clear();
    noteSettle();
    armSettleTimer(QDateTime::currentMSecsSinceEpoch());
}

void Backend::advanceSettling() {
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const auto tasksBefore = m_settling;
    m_settling = advanceTaskSettle(m_settling, now);
    const auto removalBefore = m_removing;
    m_removing = advanceTaskSettle(m_removing, now);
    if (m_settling == tasksBefore && m_removing == removalBefore) {
        armSettleTimer(now);
        return;
    }
    QSet<QString> removedIds;
    for (auto it = tasksBefore.cbegin(); it != tasksBefore.cend(); ++it) {
        if (!m_settling.contains(it.key()))
            removedIds.insert(it.key());
    }
    QStringList finishedRemovals;
    for (auto it = removalBefore.cbegin(); it != removalBefore.cend(); ++it) {
        if (!m_removing.contains(it.key()))
            finishedRemovals.append(it.key());
    }
    // A phase change keeps the row. Clearing the phase before the row is
    // removed would play the leave backwards. Publish the bar snapshot right
    // away so DeskBar receives leaveAt and plays the 700ms fade-out.
    if (removedIds.isEmpty() && finishedRemovals.isEmpty()) {
        noteSettle();
        if (m_settling != tasksBefore)
            publishBar();
        armSettleTimer(now);
        return;
    }
    const QString keep = selectedId();
    const int slot = m_selected;
    if (!finishedRemovals.isEmpty()) {
        for (const auto &id : finishedRemovals) {
            removedIds.insert(id);
            commitRemoval(id);
        }
    } else {
        noteSettle();
        rebuild();
    }
    publishBar();
    const auto rows = visibleRows();
    if (rows.isEmpty())
        return;
    auto idAt = [&](int index) {
        if (index < 0 || index >= rows.size())
            return QString();
        return rows.at(index).toMap().value(QStringLiteral("id")).toString();
    };
    auto kindAt = [&](int index) {
        if (index < 0 || index >= rows.size())
            return QString();
        return rows.at(index).toMap().value(QStringLiteral("kind")).toString();
    };
    int index = -1;
    if (removedIds.contains(keep)) {
        // The finished row left this slot, so the next row has slid up into it.
        // That copy also reappears at the top of the completed section. Stay
        // with the row now in the slot, and step up if the slot is that section.
        index = qBound(0, slot, static_cast<int>(rows.size()) - 1);
        if (idAt(index) == keep || kindAt(index) == QLatin1String("done")) {
            int above = index - 1;
            while (above >= 0 && (removedIds.contains(idAt(above)) || kindAt(above) == QLatin1String("done")))
                --above;
            if (above >= 0)
                index = above;
        }
    } else {
        for (int i = 0; i < rows.size(); ++i) {
            if (idAt(i) != keep)
                continue;
            index = i;
            break;
        }
    }
    if (index >= 0 && m_selected != index) {
        m_selected = index;
        emit changed();
    }
}

void Backend::toggleTodo(const QString &id) {
    const auto item = findById(m_doc.value(QStringLiteral("items")).toArray(), id);
    if (item.value(QStringLiteral("kind")).toString().compare(QLatin1String("todo"), Qt::CaseInsensitive) != 0)
        return;
    const auto completed = item.value(QStringLiteral("completedAt"));
    const bool done = !completed.isUndefined() && !completed.isNull();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (done) {
        // A second click during the pause or the leave restores the task.
        m_settling = cancelTaskSettle(m_settling, id);
        noteSettle();
        mutate(toggleTask(m_doc, id, now));
        publishBar();
        return;
    }
    int index = 0;
    const auto shown = displayOpenTodos(m_doc, m_settling);
    for (int i = 0; i < shown.size(); ++i) {
        if (shown.at(i).value(QStringLiteral("id")).toString() == id) {
            index = i;
            break;
        }
    }
    m_settling = beginTaskSettle(m_settling, id, index, now);
    noteSettle();
    mutate(toggleTask(m_doc, id, now));
    publishBar();
}

void Backend::publishBar() {
    if (m_token == QLatin1String("demo"))
        return;
    BarMedia media;
    if (!m_nowPlaying.isEmpty()) {
        const int split = m_nowPlaying.indexOf(QStringLiteral(" — "));
        media.title = split < 0 ? m_nowPlaying : m_nowPlaying.left(split);
        media.detail = split < 0 ? QString() : m_nowPlaying.mid(split + 3);
        if (!m_articleAudioId.isEmpty()) {
            media.id = m_articleAudioId;
            media.kind = QStringLiteral("article");
        } else if (!m_videoId.isEmpty()) {
            media.id = m_videoId;
            media.kind = QStringLiteral("video");
        } else {
            media.id = m_episodeId;
            media.kind = QStringLiteral("episode");
        }
        media.playing = playing();
        media.position = positionLabel();
    }
    BarMedia reading;
    if (m_page == QLatin1String("article") && !m_detailId.isEmpty() && m_detailId != m_articleAudioId) {
        const auto article =
            findById(m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray(), m_detailId);
        reading.id = m_detailId;
        reading.title = article.value(QStringLiteral("title")).toString();
        reading.detail = article.value(QStringLiteral("publication")).toString();
        reading.kind = QStringLiteral("article");
        reading.position = articlePlace(article);
    }
    QString temp;
    const auto current = m_forecast.value(QStringLiteral("current")).toObject();
    if (current.contains(QStringLiteral("temperature_2m")))
        temp = tr("%1°").arg(displayTemp(current.value(QStringLiteral("temperature_2m")).toDouble()));
    const auto status = barStatus(m_doc, m_quotes, media, reading, temp, m_locale, m_settling);
    const QByteArray payload = QJsonDocument(status).toJson(QJsonDocument::Compact);
    const QString path = barStatusPath();
    const bool fileExists = QFile::exists(path);
    if (payload == m_lastBarPayload && fileExists)
        return;
    QJsonObject structural = status;
    if (structural.contains(QStringLiteral("media"))) {
        auto m = structural.value(QStringLiteral("media")).toObject();
        m.remove(QStringLiteral("position"));
        structural.insert(QStringLiteral("media"), m);
    }
    const QByteArray structuralPayload = QJsonDocument(structural).toJson(QJsonDocument::Compact);
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (structuralPayload == m_lastBarStructuralPayload && fileExists && (now - m_lastBarWriteMs) < 5000)
        return;
    if (writePrivate(path, payload)) {
        m_barPosTimer.stop();
        m_lastBarPayload = payload;
        m_lastBarStructuralPayload = structuralPayload;
        m_lastBarWriteMs = now;
    }
}

void Backend::startBar() {
    m_lastBarPayload.clear();
    m_lastBarStructuralPayload.clear();
    m_lastBarWriteMs = 0;
    m_barServer.setSocketOptions(QLocalServer::UserAccessOption);
    QLocalServer::removeServer(barSocketPath());
    if (!m_barServer.listen(barSocketPath()))
        return;
    connect(&m_barServer, &QLocalServer::newConnection, this, [this] {
        while (auto *socket = m_barServer.nextPendingConnection()) {
            auto *idleTimer = new QTimer(socket);
            idleTimer->setSingleShot(true);
            idleTimer->setInterval(2000);
            connect(idleTimer, &QTimer::timeout, socket, [socket] { socket->abort(); });
            idleTimer->start();
            connect(socket, &QLocalSocket::readyRead, this, [this, socket, idleTimer] {
                idleTimer->start();
                if (socket->bytesAvailable() > kMaxBarLineBytes && !socket->canReadLine()) {
                    idleTimer->stop();
                    socket->write(QByteArrayLiteral("{\"ok\":false}\n"));
                    socket->flush();
                    socket->disconnectFromServer();
                    return;
                }
                if (!socket->canReadLine())
                    return;
                idleTimer->stop();
                const QByteArray line = socket->readLine(kMaxBarLineBytes + 1);
                if (line.size() > kMaxBarLineBytes || !line.endsWith('\n')) {
                    socket->write(QByteArrayLiteral("{\"ok\":false}\n"));
                    socket->flush();
                    socket->disconnectFromServer();
                    return;
                }
                QJsonParseError err;
                const auto doc = QJsonDocument::fromJson(line, &err);
                const bool ok = err.error == QJsonParseError::NoError && doc.isObject() && handleBar(doc.object());
                socket->write(ok ? QByteArrayLiteral("{\"ok\":true}\n") : QByteArrayLiteral("{\"ok\":false}\n"));
                socket->flush();
                socket->disconnectFromServer();
                return;
            });
            connect(socket, &QLocalSocket::disconnected, socket, &QObject::deleteLater);
        }
    });
}

bool Backend::handleBar(const QJsonObject &command) {
    const QString name = command.value(QStringLiteral("cmd")).toString();
    if (name == QLatin1String("ping"))
        return true;
    if (name == QLatin1String("theme")) {
        const QString theme = command.value(QStringLiteral("theme")).toString().trimmed();
        if (theme.isEmpty())
            return false;
        setUiTheme(theme);
        return true;
    }
    if (name == QLatin1String("tone")) {
        const QString tone = command.value(QStringLiteral("tone")).toString().trimmed();
        if (tone.isEmpty())
            return false;
        setUiTone(tone);
        return true;
    }
    if (name == QLatin1String("play-pause")) {
        if (m_nowPlaying.isEmpty())
            return false;
        playPause();
        return true;
    }
    if (name == QLatin1String("seek")) {
        if (m_nowPlaying.isEmpty())
            return false;
        const int delta = qBound(-300000, command.value(QStringLiteral("ms")).toInt(), 300000);
        skipPlayback(delta);
        return true;
    }
    if (name == QLatin1String("toggle")) {
        const QString id = command.value(QStringLiteral("id")).toString();
        const auto item = findById(m_doc.value(QStringLiteral("items")).toArray(), id);
        if (id.isEmpty() || item.value(QStringLiteral("kind")).toString().compare(QLatin1String("todo"), Qt::CaseInsensitive) != 0)
            return false;
        toggleTodo(id);
        return true;
    }
    if (name == QLatin1String("add")) {
        if (m_token == QLatin1String("demo"))
            return false;
        const QString text = barTaskText(command.value(QStringLiteral("text")).toString());
        if (text.isEmpty())
            return false;
        mutate(addTask(m_doc, text, QDateTime::currentMSecsSinceEpoch()));
        return true;
    }
    if (name != QLatin1String("open"))
        return false;
    static const QRegularExpression pageOk(
        QStringLiteral("^(home|tasks|habits|notes|stocks|stock|podcasts|show|articles|article|videos|video|weather|clock|chat|settings)$"));
    const QString page = command.value(QStringLiteral("page")).toString();
    const QString id = command.value(QStringLiteral("id")).toString();
    if (!page.isEmpty() && !pageOk.match(page).hasMatch())
        return false;
    if (page == QLatin1String("stock") || (page == QLatin1String("stocks") && !id.isEmpty())) {
        go(QStringLiteral("stocks"));
        if (!id.isEmpty())
            openStock(id);
    } else if (page == QLatin1String("article")) {
        // Opening an article from the list leaves Back on the list.
        go(QStringLiteral("articles"));
        if (!id.isEmpty()) {
            m_detailId = id;
            m_page = QStringLiteral("article");
            rebuild();
            probeArticleAudio(id, false);
        }
    } else if (page == QLatin1String("video")) {
        if (!id.isEmpty() && id == m_videoId) {
            dockVideo();
        } else if (!id.isEmpty()) {
            go(QStringLiteral("videos"));
            resolveVideo(id);
        } else if (!m_videoId.isEmpty()) {
            dockVideo();
        } else {
            go(QStringLiteral("videos"));
        }
    } else if (page == QLatin1String("show")) {
        go(QStringLiteral("podcasts"));
        if (!id.isEmpty()) {
            m_detailId = id;
            m_page = QStringLiteral("show");
            rebuild();
        }
    } else if (page == QLatin1String("chat")) {
        go(QStringLiteral("chat"));
        if (!id.isEmpty())
            selectChat(id);
    } else if (!page.isEmpty()) {
        go(page);
    }
    emit raiseRequested();
    return true;
}

void Backend::setStatus(const QString &status) {
    if (m_status == status)
        return;
    m_status = status;
    emit changed();
}

void Backend::clearDraft() {
    const bool hits = m_showStockHits;
    stopStockSearch();
    if (m_draft.isEmpty()) {
        if (hits)
            rebuild();
        return;
    }
    m_draft.clear();
    if (hits)
        rebuild();
    else
        emit changed();
}

void Backend::setDraft(const QString &draft) {
    QString next = draft;
    const QString glyph = leadingPrompt(next);
    if (!glyph.isEmpty())
        next = next.mid(1);
    const bool promptChanged = !glyph.isEmpty() && glyph != m_prompt;
    if (promptChanged)
        m_prompt = glyph;
    if (m_draft == next && !promptChanged)
        return;
    m_draft = next;
    if (promptChanged || m_prompt == QLatin1String("/"))
        rebuild();
    else
        emit changed();
    scheduleStockSearch();
}

QVariantList Backend::visibleRows() const {
    return menuOpen() ? m_menu : m_rows;
}

void Backend::showHelp() {
    emit helpRequested();
}

void Backend::hydrate() {
    if (m_token == QLatin1String("demo"))
        return;
    refreshWeather(true);
    refreshQuotes();
    refreshPodcastFeeds();
}

double Backend::readingFraction() const {
    if (m_page != QLatin1String("article"))
        return 0;
    return articleReadingFraction(m_doc, m_detailId);
}

int Backend::displayTemp(double celsius) const {
    const double value = weatherUnits() == QLatin1String("IMPERIAL") ? celsius * 9.0 / 5.0 + 32.0 : celsius;
    return qRound(value);
}

QString Backend::weatherUnits() const {
    const QString units = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("weatherUnits")).toString().toUpper();
    return units == QLatin1String("IMPERIAL") ? QStringLiteral("IMPERIAL") : QStringLiteral("METRIC");
}

QString Backend::uiTheme() const {
    const QString raw = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("uiTheme")).toString().trimmed().toUpper();
    if (raw == QLatin1String("MINIMAL") || raw == QLatin1String("MINIMAL_OS") || raw == QLatin1String("PLAIN"))
        return QStringLiteral("PLAIN");
    if (raw == QLatin1String("MATERIAL"))
        return QStringLiteral("MATERIAL");
    if (raw == QLatin1String("IOS"))
        return QStringLiteral("IOS");
    return QStringLiteral("CYBERPUNK");
}

QString Backend::uiTone() const {
    const QString raw = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("uiTone")).toString().trimmed().toUpper();
    if (raw == QLatin1String("LIGHT"))
        return QStringLiteral("LIGHT");
    if (raw == QLatin1String("DARK"))
        return QStringLiteral("DARK");
    const QString theme = uiTheme();
    return (theme == QLatin1String("MATERIAL") || theme == QLatin1String("IOS"))
        ? QStringLiteral("LIGHT")
        : QStringLiteral("DARK");
}

QString Backend::accentHex() const {
    QString raw = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("accentHex")).toString().trimmed();
    if (raw.isEmpty())
        return {};
    if (!raw.startsWith(QLatin1Char('#')))
        raw.prepend(QLatin1Char('#'));
    static const QRegularExpression hexRe(QStringLiteral("^#[0-9A-Fa-f]{6}$"));
    return hexRe.match(raw).hasMatch() ? raw.toUpper() : QString();
}

QString Backend::clockFace() const {
    const QString raw = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("clockFace")).toString().trimmed().toUpper();
    return raw == QLatin1String("DIGITAL") ? QStringLiteral("DIGITAL") : QStringLiteral("ANALOG");
}

int Backend::homeTodoCount() const {
    const auto val = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("homeTodoCount"));
    if (!val.isDouble())
        return 3;
    return qBound(0, qRound(val.toDouble()), 5);
}

QString Backend::videoResolverUrl() const {
    return m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("videoResolverUrl")).toString().trimmed();
}

int Backend::openTaskCount() const {
    return countOpenTodos(m_doc);
}

QString Backend::homeWeather() const {
    const auto current = m_forecast.value(QStringLiteral("current")).toObject();
    if (current.contains(QStringLiteral("temperature_2m"))) {
        const QString temp = tr("%1°").arg(displayTemp(current.value(QStringLiteral("temperature_2m")).toDouble()));
        if (current.contains(QStringLiteral("weather_code"))) {
            const QString desc = weatherCode(current.value(QStringLiteral("weather_code")).toInt());
            if (!desc.isEmpty())
                return temp + QLatin1Char(' ') + desc;
        }
        return temp;
    }
    if (m_token == QLatin1String("demo"))
        return QStringLiteral("18° ") + tr("cloud");
    return weatherPlace();
}

QString Backend::peekDate() const {
    if (m_token == QLatin1String("demo"))
        return QStringLiteral("monday, september 7");
    return m_locale.toString(QDate::currentDate(), QStringLiteral("dddd, MMMM d")).toLower();
}

QString Backend::peekTime() const {
    if (m_token == QLatin1String("demo"))
        return QStringLiteral("15:42");
    return QTime::currentTime().toString(QStringLiteral("HH:mm"));
}

QVariantList Backend::dayDots() const {
    const int currentHour = (m_token == QLatin1String("demo")) ? 15 : QTime::currentTime().hour();
    QVariantList dots;
    dots.reserve(24);
    for (int hour = 0; hour < 24; ++hour) {
        if (hour < currentHour)
            dots.append(QStringLiteral("done"));
        else if (hour == currentHour)
            dots.append(QStringLiteral("accent"));
        else
            dots.append(QStringLiteral("idle"));
    }
    return dots;
}

QString Backend::formatWind(double kmh) const {
    if (weatherUnits() == QLatin1String("IMPERIAL"))
        return tr("%1 mph").arg(qRound(kmh * 0.621371));
    return tr("%1 km/h").arg(qRound(kmh));
}

QString Backend::showEpisodeOrder() const {
    if (m_page != QLatin1String("show") || m_detailId.isEmpty())
        return QStringLiteral("NEWEST");
    for (const auto &value : m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray()) {
        const auto show = value.toObject();
        if (show.value(QStringLiteral("feedUrl")).toString().compare(m_detailId, Qt::CaseInsensitive) == 0) {
            const QString order = show.value(QStringLiteral("episodeOrder")).toString().toUpper();
            return order == QLatin1String("OLDEST") ? QStringLiteral("OLDEST") : QStringLiteral("NEWEST");
        }
    }
    return QStringLiteral("NEWEST");
}

double Backend::playbackPosition() const {
    const qint64 dur = m_player.duration();
    if (dur <= 0)
        return 0.0;
    return std::clamp(double(m_player.position()) / double(dur), 0.0, 1.0);
}

QString Backend::placeLabel(qint64 positionMs, qint64 durationMs) const {
    if (positionMs <= 0 || durationMs <= 0)
        return {};
    return tr("%1 of %2").arg(clockText(positionMs), clockText(durationMs));
}

QString Backend::articlePlace(const QJsonObject &article) const {
    const QString id = article.value(QStringLiteral("id")).toString();
    const qint64 pos = articlePositionMs(m_doc, id);
    if (pos <= 0)
        return {};
    return placeLabel(pos, speechDurationMs(article.value(QStringLiteral("text")).toString()));
}

QString Backend::episodePlace(const QJsonObject &episode) const {
    const QString id = episode.value(QStringLiteral("id")).toString();
    for (const auto &value : m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("progress")).toArray()) {
        const auto row = value.toObject();
        if (row.value(QStringLiteral("episodeId")).toString() != id)
            continue;
        const qint64 duration = qint64(row.value(QStringLiteral("durationMs")).toDouble(episode.value(QStringLiteral("durationMs")).toDouble()));
        return placeLabel(qint64(row.value(QStringLiteral("positionMs")).toDouble()), duration);
    }
    return {};
}

QString Backend::videoPlace(const QJsonObject &video) const {
    const QString id = video.value(QStringLiteral("id")).toString();
    const qint64 savedDuration = qint64(video.value(QStringLiteral("durationMs")).toDouble());
    for (const auto &value : m_doc.value(QStringLiteral("videos")).toObject().value(QStringLiteral("progress")).toArray()) {
        const auto row = value.toObject();
        if (row.value(QStringLiteral("videoId")).toString() != id)
            continue;
        const qint64 duration = qint64(row.value(QStringLiteral("durationMs")).toDouble(double(savedDuration)));
        const qint64 pos = qint64(row.value(QStringLiteral("positionMs")).toDouble());
        if (pos > 0 && duration > 0)
            return placeLabel(pos, duration);
    }
    return savedDuration > 0 ? clockText(savedDuration) : QString();
}

QVariantList Backend::videoQualities() const {
    QVariantList list;
    for (const auto &q : m_resolvedVideo.qualities) {
        list.append(QVariantMap{{QStringLiteral("label"), q.label}, {QStringLiteral("height"), q.height}});
    }
    return list;
}

QVariantList Backend::videoChapters() const {
    QVariantList list;
    for (const auto &ch : m_resolvedVideo.chapters) {
        list.append(QVariantMap{{QStringLiteral("title"), ch.title},
                                {QStringLiteral("startMs"), double(ch.startMs)},
                                {QStringLiteral("timeLabel"), clockText(ch.startMs)}});
    }
    return list;
}

QString Backend::articleVoice() const {
    const QString docVoice = m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("voice")).toString();
    if (!docVoice.isEmpty())
        return normalizeArticleVoice(docVoice);
    return normalizeArticleVoice(m_articleVoice);
}

double Backend::articleSpeed() const {
    const double raw = m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("speed")).toDouble(1.0);
    if (!std::isfinite(raw) || raw <= 0.0)
        return 1.0;
    return std::clamp(raw, 0.5, 2.5);
}

double Backend::podcastPlaybackSpeed() const {
    const double raw = m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("playbackSpeed")).toDouble(1.0);
    if (!std::isfinite(raw) || raw <= 0.0)
        return 1.0;
    return std::clamp(raw, 0.5, 3.0);
}

bool Backend::podcastSkipSilence() const {
    return m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("skipSilence")).toBool(false);
}

QString Backend::stockInsert() const {
    const QString raw = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("stockInsert")).toString().trimmed().toUpper();
    return raw == QLatin1String("BOTTOM") ? QStringLiteral("BOTTOM") : QStringLiteral("TOP");
}

QString Backend::clockSound() const {
    return normalizeSoundId(m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("clockSound")).toString());
}

int Backend::clockVolume() const {
    const auto val = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("clockVolume"));
    if (!val.isDouble())
        return 50;
    return qBound(0, qRound(val.toDouble()), 100);
}

QString Backend::effectiveClockSound() const {
    return m_desktopClockSound.isEmpty() ? clockSound() : m_desktopClockSound;
}

int Backend::effectiveClockVolume() const {
    return m_desktopClockVolume >= 0 ? m_desktopClockVolume : clockVolume();
}

bool Backend::habitReminders() const {
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    return !settings.contains(QStringLiteral("habitReminders")) || settings.value(QStringLiteral("habitReminders")).toBool(true);
}

QString Backend::habitSound() const {
    return normalizeSoundId(m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("habitSound")).toString());
}

void Backend::toggleNotePreview() {
    setNotePreview(!m_notePreview);
}

void Backend::setNotePreview(bool on) {
    if (m_notePreview == on)
        return;
    if (on) {
        flushNoteSave();
        setComposing(false);
    }
    m_notePreview = on;
    emit changed();
}

QString Backend::title() const {
    const QString page = m_page;
    if (page == QLatin1String("home"))
        return tr("Home");
    if (page == QLatin1String("tasks"))
        return tr("Tasks");
    if (page == QLatin1String("habits"))
        return tr("Habits");
    if (page == QLatin1String("notes") || page == QLatin1String("note"))
        return tr("Notes");
    if (page == QLatin1String("stocks") || page == QLatin1String("stock"))
        return page == QLatin1String("stock") && !m_detailId.isEmpty() ? m_detailId : tr("Stocks");
    if (page == QLatin1String("podcasts") || page == QLatin1String("show") || page == QLatin1String("episode"))
        return tr("Podcasts");
    if (page == QLatin1String("articles") || page == QLatin1String("article"))
        return tr("Articles");
    if (page == QLatin1String("videos") || page == QLatin1String("video"))
        return tr("Videos");
    if (page == QLatin1String("weather"))
        return tr("Weather");
    if (page == QLatin1String("clock"))
        return tr("Clock");
    if (page == QLatin1String("chat"))
        return tr("Ask");
    if (page == QLatin1String("settings"))
        return tr("Settings");
    return tr("Builder Launcher");
}

QString Backend::syncLabel() const {
    if (m_syncing && !m_quietSync)
        return tr("Syncing…");
    if (m_token.isEmpty() || m_token == QLatin1String("demo"))
        return tr("Not signed in");
    if (m_dirty)
        return tr("Waiting to sync");
    if (m_quietFailed)
        return tr("Sync failed");
    return tr("Synced");
}

QString Backend::weatherPlace() const {
    return m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("weatherPlace")).toString();
}

QString Backend::commandHint() const {
    if (m_prompt == QLatin1String("-")) {
        if (m_page == QLatin1String("clock"))
            return tr("7:30 alarm · 5m timer · zone Tokyo");
        if (m_page == QLatin1String("habits") || (m_page == QLatin1String("home") && m_homePane == 1))
            return tr("Add a habit");
        return tr("Add a task");
    }
    if (m_prompt == QLatin1String("+"))
        return tr("New note");
    if (m_prompt == QLatin1String("$"))
        return tr("Ticker or name");
    if (m_prompt == QLatin1String("?"))
        return tr("Ask");
    if (m_prompt == QLatin1String("/"))
        return tr("Command");
    if (m_prompt == QLatin1String(">")) {
        if (m_page == QLatin1String("videos"))
            return tr("Search YouTube or paste URL");
        return tr("Search");
    }
    return {};
}

QString Backend::positionLabel() const {
    const qint64 pos = m_player.position() / 1000;
    const qint64 dur = m_player.duration() / 1000;
    if (dur <= 0)
        return formatPlaybackSeconds(pos);
    return formatPlaybackSeconds(pos) + QStringLiteral(" / ") + formatPlaybackSeconds(dur);
}

QStringList Backend::shortcutRows() const {
    return {tr("Space completes or reopens the selected task, or toggles an alarm, when the bar is empty"),
            tr("Click a task title to rename it. Enter saves the title. Esc cancels the edit"),
            tr("Ctrl+Z undoes a local edit. Ctrl+Shift+Z or Ctrl+Y redoes it. Both stay off while a title is open"),
            tr("Enter submits the bar. An empty bar opens or plays the selection"),
            tr("Delete or Backspace removes the selected row when the bar is empty. X does that when the list has focus. A note or a podcast holds first"),
            tr("Up and Down move the selection. J and K do that when the list has focus"),
            tr("Tab cycles the prompt. A leading - + $ ? / switches mode"),
            tr("/keybindings shows these shortcuts. /keys and /shortcuts do too. Ctrl+/ toggles them"),
            tr("? in the bar asks. On the list, ? toggles these shortcuts"),
            tr("Cmd+[ or Alt+Left goes back. Cmd+] or Alt+Right goes forward."),
            tr("Esc steps up one level or closes overlays. Ctrl+Q quits"),
            tr("On a stock chart, 1–6 switch range and Left/Right scrub points"),
            tr("Drag a row on Tasks, Notes, or Stocks to reorder it. The circle completes or restores a task. A click renames a task or opens the row"),
            tr("The × on a note or a podcast holds the row, then removes it. Press it again to keep the row"),
            tr("Ctrl+P prints the open note, with headings, lists, and emphasis"),
            tr("Ctrl+E toggles Markdown preview on the open note")};
}

bool Backend::Place::operator==(const Place &other) const {
    if (page != other.page || detailId != other.detailId || podcastHits != other.podcastHits)
        return false;
    if (!podcastHits)
        return true;
    if (hits.size() != other.hits.size())
        return false;
    for (int index = 0; index < hits.size(); ++index) {
        if (hits.at(index).toMap().value(QStringLiteral("id")).toString() !=
            other.hits.at(index).toMap().value(QStringLiteral("id")).toString())
            return false;
    }
    return true;
}

void Backend::applyPrompt(const QString &page) {
    if (page == QLatin1String("notes") || page == QLatin1String("note"))
        m_prompt = QStringLiteral("+");
    else if (page == QLatin1String("stocks") || page == QLatin1String("stock"))
        m_prompt = QStringLiteral("$");
    else if (page == QLatin1String("podcasts") || page == QLatin1String("articles") || page == QLatin1String("videos") ||
             page == QLatin1String("show"))
        m_prompt = QStringLiteral(">");
    else if (page == QLatin1String("chat"))
        m_prompt = QStringLiteral("?");
    else
        m_prompt = QStringLiteral("-");
}

Backend::Place Backend::capture() const {
    Place place;
    place.page = m_page;
    place.detailId = m_detailId;
    place.podcastHits = m_showPodcastHits;
    if (m_showPodcastHits)
        place.hits = m_podcastHits;
    if (m_page == QLatin1String("stock"))
        place.stockRange = m_stockRange;
    return place;
}

void Backend::visit() {
    // Page changes that skip go() still finish here. Playback and status
    // updates do not rebuild, so they do not push a history entry.
    if (m_restoring)
        return;
    const Place here = capture();
    if (!m_history.isEmpty() && m_history.at(m_historyIndex) == here)
        return;
    if (m_historyIndex + 1 < m_history.size())
        m_history.resize(m_historyIndex + 1);
    m_history.append(here);
    m_historyIndex = m_history.size() - 1;
    while (m_history.size() > 40) {
        m_history.removeFirst();
        --m_historyIndex;
    }
    emit historyChanged();
}

void Backend::travel(int delta) {
    const int index = m_historyIndex + delta;
    if (index < 0 || index >= m_history.size())
        return;
    m_noteUndoId.clear();
    flushNoteSave();
    const Place place = m_history.at(index);
    m_historyIndex = index;
    // Recording this restore would drop the pages still ahead of it.
    m_restoring = true;
    ++m_searchGen;
    stopStockSearch();
    m_showPodcastHits = place.podcastHits;
    m_podcastHits = place.podcastHits ? place.hits : QVariantList{};
    m_showVideoHits = false;
    m_videoHits.clear();
    ++m_weatherSearchGen;
    m_weatherPlaceHits.clear();
    m_notePreview = false;
    m_page = place.page;
    m_selected = 0;
    m_detailId = place.detailId;
    m_detail.clear();
    applyPrompt(place.page);
    m_status.clear();
    clearDraft();
    rebuild();
    m_restoring = false;
    emit historyChanged();
    if (place.page == QLatin1String("weather"))
        refreshWeather();
    if (place.page == QLatin1String("stocks"))
        refreshQuotes();
    if (place.page == QLatin1String("stock")) {
        if (!place.stockRange.isEmpty())
            m_stockRange = place.stockRange;
        beginStockLoad();
    }
    if (place.page == QLatin1String("article") && !m_detailId.isEmpty())
        probeArticleAudio(m_detailId, false);
}

void Backend::dropNoteHistory(const QString &id) {
    bool removed = false;
    for (int i = m_history.size() - 1; i >= 0; --i) {
        const Place place = m_history.at(i);
        if (place.page != QLatin1String("note") || place.detailId != id)
            continue;
        m_history.removeAt(i);
        if (i < m_historyIndex)
            --m_historyIndex;
        removed = true;
    }
    // The list can now sit on both sides of where the note was. Drop the
    // earlier of two equal places: a slot before the cursor moves the cursor
    // back, and dropping the current slot leaves the index on the page that
    // slides into it.
    for (int i = 1; i < m_history.size();) {
        if (!(m_history.at(i) == m_history.at(i - 1))) {
            ++i;
            continue;
        }
        const int drop = i - 1;
        m_history.removeAt(drop);
        if (drop < m_historyIndex)
            --m_historyIndex;
        removed = true;
    }
    if (m_history.isEmpty())
        m_historyIndex = 0;
    else if (m_historyIndex >= m_history.size())
        m_historyIndex = m_history.size() - 1;
    else if (m_historyIndex < 0)
        m_historyIndex = 0;
    if (removed)
        emit historyChanged();
}

void Backend::back() { travel(-1); }

void Backend::forward() { travel(1); }

void Backend::remember() {
    m_undo.append(m_doc);
    if (m_undo.size() > 40)
        m_undo.removeFirst();
    m_redo.clear();
}

void Backend::mutate(const QJsonObject &next, const QString &hold) {
    m_noteUndoId.clear();
    remember();
    m_doc = next;
    ++m_editGen;
    m_dirty = true;
    saveVault();
    rebuild();
    scheduleSync(hold);
}

void Backend::scheduleSync(const QString &hold) {
    if (m_autoSyncMode != QLatin1String("save")) {
        m_syncTimer.stop();
        return;
    }
    const int wait = hold == QLatin1String("text") ? 8000 : hold == QLatin1String("order") ? 5000 : 2000;
    m_holdUntil = QDateTime::currentMSecsSinceEpoch() + wait;
    m_syncTimer.start(wait);
}

void Backend::syncIfDue() {
    if (m_autoSyncMode != QLatin1String("save"))
        return;
    // One vault request at a time. The edit timer comes back when it finishes.
    if (m_syncing) {
        m_syncTimer.start(1000);
        return;
    }
    if (m_composing && QDateTime::currentMSecsSinceEpoch() < m_holdUntil) {
        m_syncTimer.start(1000);
        return;
    }
    if (m_dirty && !m_token.isEmpty() && m_token != QLatin1String("demo"))
        push();
}

void Backend::armBackgroundSync() {
    if (!signedIn() || m_autoSyncMode == QLatin1String("off")) {
        m_backgroundSync.stop();
        return;
    }
    const int interval = m_autoSyncMode == QLatin1String("30s") ? 30000 : int(BACKGROUND_SYNC_MS);
    if (m_backgroundSync.interval() != interval || !m_backgroundSync.isActive()) {
        m_backgroundSync.setInterval(interval);
        m_backgroundSync.start();
    }
}

void Backend::syncInBackground() {
    if (m_autoSyncMode == QLatin1String("off"))
        return;
    const auto action = backgroundSyncAction(signedIn(), m_syncing, m_syncTimer.isActive(), m_composing, m_dirty,
                                              QDateTime::currentMSecsSinceEpoch(), m_holdUntil);
    if (action == BackgroundSync::Pull)
        pull(true);
    else if (action == BackgroundSync::Push)
        push(true);
}

void Backend::nudgeHomePane(int dx) {
    if (m_page != QLatin1String("home"))
        return;
    const int next = dx < -48 ? 1 : dx > 48 ? 0 : m_homePane;
    if (next == m_homePane)
        return;
    m_homePane = next;
    rebuild();
}

void Backend::navigateUp() {
    if (menuOpen()) {
        setPrompt(QStringLiteral("-"));
        return;
    }
    if (m_page == QLatin1String("stock") && m_stockScrub >= 0) {
        clearStockScrub();
        return;
    }
    if (m_page == QLatin1String("note")) {
        go(QStringLiteral("notes"));
        return;
    }
    if (m_page == QLatin1String("article")) {
        go(QStringLiteral("articles"));
        return;
    }
    if (m_page == QLatin1String("stock")) {
        go(QStringLiteral("stocks"));
        return;
    }
    if (m_page == QLatin1String("show")) {
        go(QStringLiteral("podcasts"));
        return;
    }
    if (m_page == QLatin1String("videos") && m_showVideoHits) {
        m_showVideoHits = false;
        m_videoHits.clear();
        rebuild();
        return;
    }
    if (m_page == QLatin1String("video")) {
        go(QStringLiteral("videos"));
        return;
    }
    if (m_page != QLatin1String("home"))
        go(QStringLiteral("home"));
}

void Backend::go(const QString &page) {
    m_noteUndoId.clear();
    flushNoteSave();
    ++m_searchGen;
    stopStockSearch();
    m_showPodcastHits = false;
    m_podcastHits.clear();
    m_showVideoHits = false;
    m_videoHits.clear();
    ++m_weatherSearchGen;
    m_weatherPlaceHits.clear();
    m_notePreview = false;
    m_newChatDraft = false;
    m_page = page;
    m_selected = 0;
    m_editingHabitId.clear();
    m_detailId.clear();
    m_detail.clear();
    applyPrompt(page);
    // A page change drops the previous result. Callers that navigate to show
    // a message set the status after go().
    m_status.clear();
    clearDraft();
    rebuild();
    if (page == QLatin1String("weather"))
        refreshWeather();
    if (page == QLatin1String("stocks"))
        refreshQuotes();
    if (page == QLatin1String("videos") && m_token != QLatin1String("demo") &&
        !m_doc.value(QStringLiteral("videos")).toObject().value(QStringLiteral("channels")).toArray().isEmpty() &&
        m_channelFeedVideos.isEmpty()) {
        refreshChannelFeed();
    }
}

void Backend::setPrompt(const QString &glyph) {
    if (glyph.isEmpty())
        return;
    ++m_searchGen;
    stopStockSearch();
    m_showPodcastHits = false;
    m_podcastHits.clear();
    m_prompt = glyph.left(1);
    clearDraft();
    rebuild();
}

void Backend::moveSelection(int delta) {
    const auto rows = visibleRows();
    if (rows.isEmpty())
        return;
    m_selected = qBound(0, m_selected + delta, rows.size() - 1);
    emit changed();
}

int Backend::reorderCount() const {
    if (menuOpen())
        return 0;
    if (m_page == QLatin1String("tasks")) {
        // A leaving row is still on screen, and its index is not an openTodos
        // index. A drag there would move a different task.
        if (!m_settling.isEmpty())
            return 0;
        return countOpenTodos(m_doc);
    }
    if (m_page == QLatin1String("notes")) {
        if (!m_removing.isEmpty())
            return 0;
        return countNotes(m_doc);
    }
    if (m_page == QLatin1String("stocks")) {
        if (m_showStockHits)
            return 0;
        return m_doc.value(QStringLiteral("watchlist")).toArray().size();
    }
    return 0;
}

void Backend::moveRow(int from, int to) {
    if (from == to)
        return;
    if (m_page == QLatin1String("tasks") && !m_settling.isEmpty())
        return;
    if (m_page == QLatin1String("notes") && !m_removing.isEmpty())
        return;
    // Search rows are not the watchlist. A drag there would reorder a hidden list.
    if (m_page == QLatin1String("stocks") && m_showStockHits)
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QJsonObject next;
    if (m_page == QLatin1String("tasks"))
        next = moveOpenTask(m_doc, from, to, now);
    else if (m_page == QLatin1String("notes"))
        next = moveNotes(m_doc, from, to, now);
    else if (m_page == QLatin1String("stocks"))
        next = moveWatch(m_doc, from, to, now);
    else
        return;
    if (next == m_doc)
        return;
    m_selected = to;
    mutate(next, QStringLiteral("order"));
}

QString Backend::selectedId() const {
    const auto rows = visibleRows();
    if (m_selected < 0 || m_selected >= rows.size())
        return {};
    return rows.at(m_selected).toMap().value(QStringLiteral("id")).toString();
}

void Backend::rebuild() {
    pruneSettling();
    m_rows.clear();
    m_menu.clear();
    m_habitGraph.clear();
    const auto add = [this](const QVariantMap &entry) { m_rows.append(entry); };
    if (m_prompt == QLatin1String("/")) {
        const QString query = m_draft.trimmed().toLower();
        const QHash<QString, QString> labels = {
            {QStringLiteral("articles"), tr("saved articles")}, {QStringLiteral("clock"), tr("alarms")},
            {QStringLiteral("habits"), tr("habit tracker")}, {QStringLiteral("help"), tr("commands")},
            {QStringLiteral("home"), tr("home")},               {QStringLiteral("keybindings"), tr("shortcuts")},
            {QStringLiteral("notes"), tr("all notes")},         {QStringLiteral("podcasts"), tr("all podcasts")},
            {QStringLiteral("pull"), tr("sync down")},          {QStringLiteral("push"), tr("sync up")},
            {QStringLiteral("settings"), tr("settings")},       {QStringLiteral("stocks"), tr("watchlist")},
            {QStringLiteral("tasks"), tr("all tasks")},         {QStringLiteral("update"), tr("force update")},
            {QStringLiteral("videos"), tr("saved videos")},
            {QStringLiteral("weather"), tr("forecast")}};
        for (const auto &name : slashNames()) {
            if (!query.isEmpty() && !name.startsWith(query) && slashCommand(query) != name)
                continue;
            m_menu.append(row(name, name, labels.value(name), {}, QStringLiteral("slash")));
        }
    }
    if (m_page == QLatin1String("home")) {
        const auto open = displayOpenTodos(m_doc, m_settling);
        if (m_homePane == 1) {
            const qint64 now = QDateTime::currentMSecsSinceEpoch();
            const QSet<QString> doneMarks = doneHabitMarkKeys(m_doc);
            add(row(QStringLiteral("graph"), habitDayLabel(m_doc, now, doneMarks), tr("today"), {}, QStringLiteral("label")));
            const auto habits = m_doc.value(QStringLiteral("habits")).toArray();
            int shown = 0;
            for (const auto &value : habits) {
                const auto habit = value.toObject();
                const QString hid = habit.value(QStringLiteral("id")).toString();
                const qint64 slot = openHabitSlot(habit, now);
                if (slot == 0)
                    continue;
                if (shown++ >= 3)
                    break;
                const bool done = !doneMarks.isEmpty() && doneMarks.contains(habitMarkKey(hid, slot));
                add(row(hid, habit.value(QStringLiteral("name")).toString(),
                        habitSchedule(habit), done ? tr("done") : tr("check"), QStringLiteral("habit")));
            }
            add(row(QStringLiteral("habits"), tr("All habits"), tr("%n habits", "", habits.size()), {},
                    QStringLiteral("link")));
        } else {
            const int todoLimit = homeTodoCount();
            int shown = 0;
            for (const auto &item : open) {
                if (shown++ >= todoLimit)
                    break;
                add(row(item.value(QStringLiteral("id")).toString(), item.value(QStringLiteral("text")).toString(), tr("task"), {},
                        QStringLiteral("todo")));
            }
        }
        if (m_homePane != 1 && open.size() > homeTodoCount()) {
            const int openCount = m_settling.isEmpty() ? static_cast<int>(open.size()) : countOpenTodos(m_doc);
            add(row(QStringLiteral("tasks"), tr("All tasks"), tr("%n open tasks", "", openCount), {},
                    QStringLiteral("link")));
        }
        if (!weatherPlace().isEmpty()) {
            const auto current = m_forecast.value(QStringLiteral("current")).toObject();
            QString trailing;
            if (current.contains(QStringLiteral("temperature_2m")))
                trailing = tr("%1°").arg(displayTemp(current.value(QStringLiteral("temperature_2m")).toDouble()));
            add(row(QStringLiteral("weather"), weatherPlace(), tr("weather"), trailing, QStringLiteral("link")));
        }
        const auto watch = m_doc.value(QStringLiteral("watchlist")).toArray();
        if (!watch.isEmpty()) {
            const QString symbol = watch.first().toObject().value(QStringLiteral("symbol")).toString();
            add(withQuote(row(QStringLiteral("stocks"), symbol, tr("stock"), {}, QStringLiteral("link")),
                          m_quotes.value(symbol.trimmed().toUpper()), m_locale));
        }
        for (const auto &value : m_doc.value(QStringLiteral("alarms")).toArray()) {
            const auto alarm = value.toObject();
            if (alarm.value(QStringLiteral("enabled")).isBool() && !alarm.value(QStringLiteral("enabled")).toBool())
                continue;
            add(row(alarm.value(QStringLiteral("id")).toString(),
                    formatAlarmTime(alarm.value(QStringLiteral("hour")).toInt(), alarm.value(QStringLiteral("minute")).toInt()),
                    alarm.value(QStringLiteral("label")).toString(), formatAlarmDays(alarmDays(alarm)), QStringLiteral("alarm")));
            break;
        }
    } else if (m_page == QLatin1String("tasks")) {
        for (const auto &item : displayOpenTodos(m_doc, m_settling))
            add(row(item.value(QStringLiteral("id")).toString(), item.value(QStringLiteral("text")).toString(), {}, {},
                    QStringLiteral("todo")));
        for (const auto &item : displayDoneTodos(m_doc, m_settling))
            add(row(item.value(QStringLiteral("id")).toString(), item.value(QStringLiteral("text")).toString(), tr("done"), {},
                    QStringLiteral("done")));
    } else if (m_page == QLatin1String("habits")) {
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        const QSet<QString> doneMarks = doneHabitMarkKeys(m_doc);
        m_habitGraph = habitHistory14(m_doc, now, m_locale, doneMarks);
        const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
        const bool reminders = !settings.contains(QStringLiteral("habitReminders")) || settings.value(QStringLiteral("habitReminders")).toBool();
        const QString sound = settings.value(QStringLiteral("habitSound")).toString(QStringLiteral("PULSE")).toUpper();
        add(row(QStringLiteral("habit-reminders"), tr("alarms"), reminders ? tr("on") : tr("off"), {}, QStringLiteral("habit-reminders")));
        const QStringList tones = {QStringLiteral("PULSE"), QStringLiteral("CHIME"), QStringLiteral("BELL"),
                                   QStringLiteral("ORTHODOX"), QStringLiteral("HUM"), QStringLiteral("OFF")};
        for (const auto &tone : tones)
            add(row(QStringLiteral("habit-sound-") + tone, tone.toLower(), tone == sound ? tr("selected") : QString(), {},
                    QStringLiteral("habit-sound")));
        add(row(QStringLiteral("graph"), habitDayLabel(m_doc, now, doneMarks), tr("today"), {}, QStringLiteral("label")));
        for (const auto &value : m_doc.value(QStringLiteral("habits")).toArray()) {
            const auto habit = value.toObject();
            const QString hid = habit.value(QStringLiteral("id")).toString();
            const qint64 slot = openHabitSlot(habit, now);
            const bool done = slot != 0 && !doneMarks.isEmpty() && doneMarks.contains(habitMarkKey(hid, slot));
            const QString trail = slot == 0 ? QString() : (done ? tr("done") : tr("check"));
            add(row(hid, habit.value(QStringLiteral("name")).toString(),
                    habitSchedule(habit), trail, QStringLiteral("habit")));
        }
    } else if (m_page == QLatin1String("notes")) {
        for (const auto &item : notesOf(m_doc))
            add(row(item.value(QStringLiteral("id")).toString(), noteTitle(item.value(QStringLiteral("text")).toString()), {}, {},
                    QStringLiteral("note")));
    } else if (m_page == QLatin1String("note")) {
        const auto item = findById(m_doc.value(QStringLiteral("items")).toArray(), m_detailId);
        if (!m_composing)
            m_detail = item.value(QStringLiteral("text")).toString();
    } else if (m_page == QLatin1String("clock")) {
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        for (const auto &timer : m_timers) {
            const qint64 left = timer.running ? qMax<qint64>(0, timer.endAtMs - now) : timer.remainingMs;
            const QString label = timer.label.isEmpty() ? tr("Timer") : timer.label;
            add(row(timer.id, clockText(left), label, timer.running ? tr("running") : tr("paused"), QStringLiteral("timer")));
        }
        for (const auto &value : m_doc.value(QStringLiteral("alarms")).toArray()) {
            const auto alarm = value.toObject();
            const bool on = !alarm.value(QStringLiteral("enabled")).isBool() || alarm.value(QStringLiteral("enabled")).toBool();
            add(row(alarm.value(QStringLiteral("id")).toString(),
                    formatAlarmTime(alarm.value(QStringLiteral("hour")).toInt(), alarm.value(QStringLiteral("minute")).toInt()),
                    alarm.value(QStringLiteral("label")).toString(),
                    (on ? tr("on") : tr("off")) + QStringLiteral("  ") + formatAlarmDays(alarmDays(alarm)), QStringLiteral("alarm")));
        }
        for (const auto &value : m_doc.value(QStringLiteral("zones")).toArray()) {
            const auto zone = value.toObject();
            const QDateTime there = QDateTime::currentDateTimeUtc().toTimeZone(QTimeZone(zone.value(QStringLiteral("zoneId")).toString().toUtf8()));
            add(row(zone.value(QStringLiteral("id")).toString(), zone.value(QStringLiteral("label")).toString(),
                    zone.value(QStringLiteral("zoneId")).toString(), there.toString(QStringLiteral("HH:mm")), QStringLiteral("zone")));
        }
    } else if (m_page == QLatin1String("stocks") && m_showStockHits) {
        if (m_stockHits.isEmpty())
            add(row(QStringLiteral("none"), tr("No ticker matches."), {}, {}, QStringLiteral("label")));
        else {
            for (const auto &hit : m_stockHits)
                add(hit.toMap());
        }
    } else if (m_page == QLatin1String("stocks")) {
        for (const auto &value : m_doc.value(QStringLiteral("watchlist")).toArray()) {
            const auto item = value.toObject();
            const QString symbol = item.value(QStringLiteral("symbol")).toString();
            add(withQuote(row(symbol, symbol, item.value(QStringLiteral("name")).toString(), {}, QStringLiteral("stock")),
                          m_quotes.value(symbol.trimmed().toUpper()), m_locale));
        }
    } else if (m_page == QLatin1String("weather")) {
        const auto current = m_forecast.value(QStringLiteral("current")).toObject();
        const auto daily = m_forecast.value(QStringLiteral("daily")).toObject();
        const auto hourly = m_forecast.value(QStringLiteral("hourly")).toObject();
        if (current.contains(QStringLiteral("temperature_2m"))) {
            const int code = current.value(QStringLiteral("weather_code")).toInt();
            add(row(QStringLiteral("now"), tr("%1°").arg(displayTemp(current.value(QStringLiteral("temperature_2m")).toDouble())),
                    weatherCode(code), weatherPlace(), QStringLiteral("forecast")));
        }
        QStringList detailLeft;
        QStringList detailRight;
        if (current.contains(QStringLiteral("apparent_temperature")))
            detailLeft.append(tr("Feels like %1°").arg(displayTemp(current.value(QStringLiteral("apparent_temperature")).toDouble())));
        if (current.contains(QStringLiteral("relative_humidity_2m")))
            detailRight.append(tr("Humidity %1%").arg(qRound(current.value(QStringLiteral("relative_humidity_2m")).toDouble())));
        if (!detailLeft.isEmpty() || !detailRight.isEmpty()) {
            add(row(QStringLiteral("weather-feels"), detailLeft.join(QStringLiteral(" · ")),
                    detailRight.join(QStringLiteral(" · ")), {}, QStringLiteral("forecast")));
        }
        QString windText;
        if (current.contains(QStringLiteral("wind_speed_10m")))
            windText = tr("Wind %1").arg(formatWind(current.value(QStringLiteral("wind_speed_10m")).toDouble()));
        QString uvText;
        const auto uvMax = daily.value(QStringLiteral("uv_index_max")).toArray();
        if (current.contains(QStringLiteral("uv_index")))
            uvText = tr("UV %1").arg(QString::number(current.value(QStringLiteral("uv_index")).toDouble(), 'f', 1));
        else if (!uvMax.isEmpty() && uvMax.first().isDouble())
            uvText = tr("UV %1").arg(QString::number(uvMax.first().toDouble(), 'f', 1));
        if (!windText.isEmpty() || !uvText.isEmpty()) {
            add(row(QStringLiteral("weather-wind"), windText.isEmpty() ? uvText : windText,
                    windText.isEmpty() ? QString() : uvText, {}, QStringLiteral("forecast")));
        }
        const auto sunrises = daily.value(QStringLiteral("sunrise")).toArray();
        const auto sunsets = daily.value(QStringLiteral("sunset")).toArray();
        if (!sunrises.isEmpty() || !sunsets.isEmpty()) {
            const auto fmtSun = [](const QString &iso) -> QString {
                const QDateTime dt = QDateTime::fromString(iso, Qt::ISODate);
                return dt.isValid() ? dt.toString(QStringLiteral("HH:mm")) : iso;
            };
            const QString rise = !sunrises.isEmpty() ? fmtSun(sunrises.first().toString()) : QString();
            const QString set = !sunsets.isEmpty() ? fmtSun(sunsets.first().toString()) : QString();
            if (!rise.isEmpty() || !set.isEmpty()) {
                add(row(QStringLiteral("weather-sun"), rise.isEmpty() ? QString() : tr("Sunrise %1").arg(rise), {},
                        set.isEmpty() ? QString() : tr("Sunset %1").arg(set), QStringLiteral("forecast")));
            }
        }
        const auto airCurrent = m_airQuality.value(QStringLiteral("current")).toObject();
        double aqiVal = -1;
        if (airCurrent.contains(QStringLiteral("us_aqi")) && airCurrent.value(QStringLiteral("us_aqi")).isDouble())
            aqiVal = airCurrent.value(QStringLiteral("us_aqi")).toDouble();
        else if (current.contains(QStringLiteral("us_aqi")) && current.value(QStringLiteral("us_aqi")).isDouble())
            aqiVal = current.value(QStringLiteral("us_aqi")).toDouble();
        if (aqiVal >= 0) {
            const int aqiInt = qRound(aqiVal);
            add(row(QStringLiteral("weather-aqi"), tr("AQI %1").arg(aqiInt), aqiCategory(aqiInt), {},
                    QStringLiteral("forecast")));
        }
        const auto hTimes = hourly.value(QStringLiteral("time")).toArray();
        const auto hTemps = hourly.value(QStringLiteral("temperature_2m")).toArray();
        const auto hCodes = hourly.value(QStringLiteral("weather_code")).toArray();
        const auto hPrecip = hourly.value(QStringLiteral("precipitation_probability")).toArray();
        if (!hTimes.isEmpty()) {
            const QDateTime nowLocal = QDateTime::currentDateTime();
            int startIdx = 0;
            for (int i = 0; i < hTimes.size(); ++i) {
                const QDateTime dt = QDateTime::fromString(hTimes.at(i).toString(), Qt::ISODate);
                if (dt.isValid() && dt >= nowLocal.addSecs(-3599)) {
                    startIdx = i;
                    break;
                }
            }
            const int endIdx = qMin(static_cast<int>(hTimes.size()), startIdx + 8);
            for (int i = startIdx; i < endIdx; ++i) {
                const QString raw = hTimes.at(i).toString();
                const QDateTime dt = QDateTime::fromString(raw, Qt::ISODate);
                const QString clock = dt.isValid() ? dt.toString(QStringLiteral("HH:mm")) : raw;
                QString sub = hCodes.size() > i ? weatherCode(hCodes.at(i).toInt()) : QString();
                if (hPrecip.size() > i && hPrecip.at(i).toInt() > 0) {
                    const QString pop = tr("%1%").arg(hPrecip.at(i).toInt());
                    sub = sub.isEmpty() ? pop : sub + QStringLiteral(" · ") + pop;
                }
                const QString temp = hTemps.size() > i ? tr("%1°").arg(displayTemp(hTemps.at(i).toDouble())) : QString();
                add(row(QStringLiteral("hour-") + raw, clock, sub, temp, QStringLiteral("forecast")));
            }
        }
        const auto times = daily.value(QStringLiteral("time")).toArray();
        const auto highs = daily.value(QStringLiteral("temperature_2m_max")).toArray();
        const auto lows = daily.value(QStringLiteral("temperature_2m_min")).toArray();
        const auto codes = daily.value(QStringLiteral("weather_code")).toArray();
        const QDate today = QDate::currentDate();
        for (int index = 0; index < times.size() && index < 7; ++index) {
            const QDate date = QDate::fromString(times.at(index).toString(), Qt::ISODate);
            const QString name = date == today ? tr("Today") : m_locale.dayName(date.dayOfWeek(), QLocale::ShortFormat);
            const QString high = highs.size() > index ? QString::number(displayTemp(highs.at(index).toDouble())) : QString();
            const QString low = lows.size() > index ? QString::number(displayTemp(lows.at(index).toDouble())) : QString();
            const QString kind = codes.size() > index ? weatherCode(codes.at(index).toInt()) : QString();
            add(row(times.at(index).toString(), name, kind, tr("%1°  %2°").arg(high, low), QStringLiteral("forecast")));
        }
    } else if (m_page == QLatin1String("podcasts") && m_showPodcastHits) {
        m_rows = m_podcastHits;
    } else if (m_page == QLatin1String("podcasts")) {
        for (const auto &value : m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray()) {
            const auto show = value.toObject();
            add(row(show.value(QStringLiteral("feedUrl")).toString(), show.value(QStringLiteral("title")).toString(),
                    show.value(QStringLiteral("author")).toString(), {}, QStringLiteral("show")));
        }
    } else if (m_page == QLatin1String("show")) {
        const bool oldestFirst = showEpisodeOrder() == QLatin1String("OLDEST");
        const auto pods = m_doc.value(QStringLiteral("podcasts")).toObject();
        const auto progressArr = pods.value(QStringLiteral("progress")).toArray();
        QHash<QString, QJsonObject> progressMap;
        progressMap.reserve(progressArr.size());
        for (const auto &value : progressArr) {
            const auto pRow = value.toObject();
            const QString eid = pRow.value(QStringLiteral("episodeId")).toString();
            if (!eid.isEmpty() && !progressMap.contains(eid))
                progressMap.insert(eid, pRow);
        }
        QVector<QJsonObject> episodes;
        for (const auto &value : pods.value(QStringLiteral("episodes")).toArray()) {
            const auto episode = value.toObject();
            const QString showId = episode.value(QStringLiteral("showId")).toString(episode.value(QStringLiteral("feedUrl")).toString());
            if (showId.compare(m_detailId, Qt::CaseInsensitive) != 0)
                continue;
            episodes.append(episode);
        }
        std::stable_sort(episodes.begin(), episodes.end(), [oldestFirst](const QJsonObject &a, const QJsonObject &b) {
            const double da = a.value(QStringLiteral("pubDate")).toDouble();
            const double db = b.value(QStringLiteral("pubDate")).toDouble();
            return oldestFirst ? da < db : da > db;
        });
        for (const auto &episode : episodes) {
            const QString eid = episode.value(QStringLiteral("id")).toString();
            QString trailing;
            const auto pit = progressMap.constFind(eid);
            if (pit != progressMap.constEnd()) {
                const auto &pRow = pit.value();
                const qint64 duration = qint64(pRow.value(QStringLiteral("durationMs")).toDouble(episode.value(QStringLiteral("durationMs")).toDouble()));
                trailing = placeLabel(qint64(pRow.value(QStringLiteral("positionMs")).toDouble()), duration);
            }
            add(row(eid, episode.value(QStringLiteral("title")).toString(),
                    episode.value(QStringLiteral("description")).toString(), trailing, QStringLiteral("episode")));
        }
    } else if (m_page == QLatin1String("articles")) {
        const auto reads = m_doc.value(QStringLiteral("reads")).toObject();
        const auto progressArr = reads.value(QStringLiteral("progress")).toArray();
        QHash<QString, qint64> posMap;
        posMap.reserve(progressArr.size());
        for (const auto &value : progressArr) {
            const auto pRow = value.toObject();
            const QString aid = pRow.value(QStringLiteral("articleId")).toString();
            if (!aid.isEmpty() && !posMap.contains(aid))
                posMap.insert(aid, qMax<qint64>(0, qint64(pRow.value(QStringLiteral("positionMs")).toDouble())));
        }
        for (const auto &value : reads.value(QStringLiteral("articles")).toArray()) {
            const auto article = value.toObject();
            const QString aid = article.value(QStringLiteral("id")).toString();
            const qint64 pos = posMap.value(aid, 0);
            const QString trailing = pos > 0 ? placeLabel(pos, speechDurationMs(article.value(QStringLiteral("text")).toString())) : QString();
            add(row(aid, article.value(QStringLiteral("title")).toString(),
                    article.value(QStringLiteral("publication")).toString(), trailing, QStringLiteral("article")));
        }
    } else if (m_page == QLatin1String("article")) {
        const auto article = findById(m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray(), m_detailId);
        m_detail = article.value(QStringLiteral("text")).toString();
    } else if (m_page == QLatin1String("videos") && m_showVideoHits) {
        m_rows = m_videoHits;
    } else if (m_page == QLatin1String("videos")) {
        const auto videosBag = m_doc.value(QStringLiteral("videos")).toObject();
        const auto progressArr = videosBag.value(QStringLiteral("progress")).toArray();
        QHash<QString, QJsonObject> progressMap;
        progressMap.reserve(progressArr.size());
        for (const auto &value : progressArr) {
            const auto pRow = value.toObject();
            const QString pvid = pRow.value(QStringLiteral("videoId")).toString();
            if (!pvid.isEmpty() && !progressMap.contains(pvid))
                progressMap.insert(pvid, pRow);
        }
        QSet<QString> offlineYtIds;
        const QDir videosDir(deskDataDir() + QStringLiteral("/videos"));
        if (videosDir.exists()) {
            const auto files = videosDir.entryInfoList(QStringList{QStringLiteral("*.mp4")}, QDir::Files);
            offlineYtIds.reserve(files.size());
            for (const auto &fi : files) {
                if (fi.size() > 0)
                    offlineYtIds.insert(fi.completeBaseName());
            }
        }
        const QString offlineTag = tr("Offline");
        for (const auto &value : videosBag.value(QStringLiteral("videos")).toArray()) {
            const auto video = value.toObject();
            const QString vid = video.value(QStringLiteral("id")).toString();
            const qint64 savedDuration = qint64(video.value(QStringLiteral("durationMs")).toDouble());
            QString trailing;
            const auto pit = progressMap.constFind(vid);
            if (pit != progressMap.constEnd()) {
                const auto &pRow = pit.value();
                const qint64 duration = qint64(pRow.value(QStringLiteral("durationMs")).toDouble(double(savedDuration)));
                const qint64 pos = qint64(pRow.value(QStringLiteral("positionMs")).toDouble());
                if (pos > 0 && duration > 0)
                    trailing = placeLabel(pos, duration);
            }
            if (trailing.isEmpty() && savedDuration > 0)
                trailing = clockText(savedDuration);
            if (!offlineYtIds.isEmpty()) {
                QString yt;
                if (vid.size() == 12 && vid.startsWith(QLatin1Char('v')))
                    yt = youtubeIdOf(vid.mid(1));
                if (yt.isEmpty())
                    yt = youtubeIdOf(video.value(QStringLiteral("url")).toString());
                if (yt.isEmpty())
                    yt = youtubeIdOf(vid);
                if (!yt.isEmpty() && offlineYtIds.contains(yt))
                    trailing = trailing.isEmpty() ? offlineTag : trailing + QStringLiteral(" · ") + offlineTag;
            }
            add(row(vid, video.value(QStringLiteral("title")).toString(),
                    video.value(QStringLiteral("author")).toString(), trailing, QStringLiteral("video")));
        }
        const auto channels = videosBag.value(QStringLiteral("channels")).toArray();
        if (!channels.isEmpty()) {
            add(row(QStringLiteral("channels-hdr"), tr("Channels"), tr("%n channels", "", channels.size()), {},
                    QStringLiteral("label")));
            for (const auto &value : channels) {
                const auto ch = value.toObject();
                const QString cid = ch.value(QStringLiteral("channelId")).toString();
                add(row(cid, ch.value(QStringLiteral("title")).toString(cid), tr("Subscribed channel"), {},
                        QStringLiteral("channel")));
            }
        }
        if (!m_channelFeedVideos.isEmpty()) {
            add(row(QStringLiteral("channel-feed-hdr"), tr("Channel feed"), {}, {}, QStringLiteral("label")));
            for (const auto &entry : m_channelFeedVideos)
                add(entry.toMap());
        }
    } else if (m_page == QLatin1String("chat")) {
        const auto chats = m_doc.value(QStringLiteral("chats")).toArray();
        QJsonObject thread = m_detailId.isEmpty() ? QJsonObject() : findById(chats, m_detailId);
        if (thread.isEmpty() && !m_newChatDraft && !chats.isEmpty()) {
            thread = chats.first().toObject();
            double best = qMax(docNum(thread, "updatedAt"), docNum(thread, "createdAt"));
            for (int i = 1; i < chats.size(); ++i) {
                const auto candidate = chats.at(i).toObject();
                const double stamp = qMax(docNum(candidate, "updatedAt"), docNum(candidate, "createdAt"));
                if (stamp > best) {
                    best = stamp;
                    thread = candidate;
                }
            }
        }
        if (!thread.isEmpty())
            m_detailId = thread.value(QStringLiteral("id")).toString();
        for (const auto &value : thread.value(QStringLiteral("messages")).toArray()) {
            const auto message = value.toObject();
            add(row(message.value(QStringLiteral("id")).toString(), message.value(QStringLiteral("content")).toString(),
                    message.value(QStringLiteral("role")).toString(), {}, QStringLiteral("message")));
        }
    }
    const int count = menuOpen() ? m_menu.size() : m_rows.size();
    if (count == 0)
        m_selected = 0;
    else if (m_selected >= count)
        m_selected = count - 1;
    else if (m_selected < 0)
        m_selected = 0;
    visit();
    syncThemeSignals();
    emit rowsChanged();
    emit changed();
    const bool nextVideoVisible = videoVisible();
    const bool nextVideoFloating = videoFloatingActive();
    if (nextVideoVisible != m_lastVideoVisible || nextVideoFloating != m_lastVideoFloating) {
        m_lastVideoVisible = nextVideoVisible;
        m_lastVideoFloating = nextVideoFloating;
        emit playbackChanged();
    }
    scheduleBar();
    armSettleTimer(QDateTime::currentMSecsSinceEpoch());
}
