#include <QDateTime>
#include <QFile>
#include <QFileInfo>
#include <QHostAddress>
#include <QJsonArray>
#include <QJsonDocument>
#include <QLocalServer>
#include <QLocalSocket>
#include <QMetaProperty>
#include <QMouseEvent>
#include <QPointingDevice>
#include <QQmlApplicationEngine>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQmlEngine>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSignalSpy>
#include <QStandardPaths>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QTimeZone>
#include <QWheelEvent>
#include <QtTest>

#include "backend.h"
#include "crypto.h"
#include "hermes.h"
#include "library.h"
#include "merge.h"
#include "s3.h"
#include "theme.h"
#include "translator.h"
#include "video_captions.h"
#include "video_extractor.h"

namespace {

QJsonObject vaultWithShow(double lastCheckedAt) {
    QJsonObject show;
    show.insert(QStringLiteral("feedUrl"), QStringLiteral("https://example.com/a"));
    show.insert(QStringLiteral("title"), QStringLiteral("Show"));
    show.insert(QStringLiteral("subscribedAt"), 50);
    if (lastCheckedAt > 0)
        show.insert(QStringLiteral("lastCheckedAt"), lastCheckedAt);
    auto doc = emptyDoc(1000);
    auto pods = doc.value(QStringLiteral("podcasts")).toObject();
    QJsonArray shows;
    shows.append(show);
    pods.insert(QStringLiteral("shows"), shows);
    doc.insert(QStringLiteral("podcasts"), pods);
    return mergeDocs(doc, doc);
}

double showCheckedAt(const QJsonObject &doc) {
    const auto shows = doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray();
    if (shows.isEmpty())
        return 0;
    return shows.at(0).toObject().value(QStringLiteral("lastCheckedAt")).toDouble();
}

struct MockHttpRequest {
    QString method;
    QString path;
    QHash<QString, QString> headers;
    QByteArray body;
};

struct MockHttpResponse {
    int status = 200;
    QByteArray contentType = QByteArrayLiteral("application/json");
    QByteArray body;
    QList<QByteArray> chunks;
};

class MockHttpServer : public QObject {
public:
    explicit MockHttpServer(QObject *parent = nullptr) : QObject(parent) {
        QObject::connect(&m_server, &QTcpServer::newConnection, this, [this] {
            while (auto *socket = m_server.nextPendingConnection())
                attach(socket);
        });
    }

    bool listen() { return m_server.listen(QHostAddress::LocalHost, 0); }

    QString url() const { return QStringLiteral("http://127.0.0.1:%1").arg(m_server.serverPort()); }

    std::function<MockHttpResponse(const MockHttpRequest &)> handler;
    QVector<MockHttpRequest> requests;

private:
    void attach(QTcpSocket *socket) {
        auto buffer = std::make_shared<QByteArray>();
        auto handled = std::make_shared<bool>(false);
        QObject::connect(socket, &QTcpSocket::readyRead, socket, [this, socket, buffer, handled] {
            if (*handled)
                return;
            buffer->append(socket->readAll());
            const int headerEnd = buffer->indexOf("\r\n\r\n");
            if (headerEnd < 0)
                return;
            const QByteArray head = buffer->left(headerEnd);
            const QList<QByteArray> lines = head.split('\n');
            if (lines.isEmpty())
                return;
            const QList<QByteArray> reqLine = lines.first().trimmed().split(' ');
            MockHttpRequest req;
            if (reqLine.size() >= 2) {
                req.method = QString::fromLatin1(reqLine.at(0));
                req.path = QString::fromLatin1(reqLine.at(1));
            }
            int contentLength = 0;
            for (int i = 1; i < lines.size(); ++i) {
                const QByteArray line = lines.at(i).trimmed();
                const int colon = line.indexOf(':');
                if (colon <= 0)
                    continue;
                const QString key = QString::fromLatin1(line.left(colon)).trimmed().toLower();
                const QString val = QString::fromLatin1(line.mid(colon + 1)).trimmed();
                req.headers.insert(key, val);
                if (key == QLatin1String("content-length"))
                    contentLength = val.toInt();
            }
            const int bodyStart = headerEnd + 4;
            if (buffer->size() < bodyStart + contentLength)
                return;
            req.body = buffer->mid(bodyStart, contentLength);
            *handled = true;
            requests.append(req);

            MockHttpResponse res = handler ? handler(req) : MockHttpResponse{};
            const QByteArray reason = res.status == 200 ? "OK" : res.status == 401 ? "Unauthorized" : "Error";
            if (!res.chunks.isEmpty()) {
                QByteArray header = "HTTP/1.1 " + QByteArray::number(res.status) + " " + reason + "\r\n";
                header += "Content-Type: " + res.contentType + "\r\n";
                header += "Connection: close\r\n\r\n";
                socket->write(header);
                socket->flush();
                const auto chunks = res.chunks;
                for (int i = 0; i < chunks.size(); ++i) {
                    const QByteArray piece = chunks.at(i);
                    const bool last = (i == chunks.size() - 1);
                    QTimer::singleShot((i + 1) * 15, socket, [socket, piece, last] {
                        socket->write(piece);
                        socket->flush();
                        if (last)
                            socket->disconnectFromHost();
                    });
                }
            } else {
                QByteArray out = "HTTP/1.1 " + QByteArray::number(res.status) + " " + reason + "\r\n";
                out += "Content-Type: " + res.contentType + "\r\n";
                out += "Content-Length: " + QByteArray::number(res.body.size()) + "\r\n";
                out += "Connection: close\r\n\r\n";
                out += res.body;
                socket->write(out);
                socket->flush();
                socket->disconnectFromHost();
            }
        });
        QObject::connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
    }

    QTcpServer m_server;
};

} // namespace

class BuilderLauncherTests : public QObject {
    Q_OBJECT
private slots:
    void mergeMatchesTheWebClient();
    void signupCodeIsTrimmed();
    void reopenKeepsANewerStamp();
    void deleteRecordsTheId();
    void mathDoesNotStealABareNumber();
    void alarmParsesAWeekdayTime();
    void videoIdMatchesThePhone();
    void videoChannelsUpsertDeleteAndMerge();
    void slashResolvesAUniquePrefix();
    void feedEpisodesUseShowId();
    void playbackWaitsTenSeconds();
    void backgroundSyncPullsEveryFiveMinutes();
    void playbackMarksNearlyFinished();
    void playbackProgressRoundTrips();
    void feedsRefreshEmptyShowsFirst();
    void readingFractionUsesSavedPlace();
    void themeFallsBack();
    void translatorFallsBackToEnglish();
    void historyWalksPagesAndNotes();
    void deleteNoteLeavesTheList();
    void removalOfANoteOrShowHoldsThenLeaves();
    void notePrintsAsMarkdown();
    void quotesUseCurrencyAndDailyColor();
    void barStatusKeepsPlainGlanceables();
    void barAddKeepsTheTypedTask();
    void habitParsesNoonAndEditsInPlace();
    void taskSettleHoldsThenLeaves();
    void checkedTaskStaysUntilItLeaves();
    void undoOfACheckStaysOpenAfterSync();
    void quietPullKeepsALocalFeedCheck();
    void syncWaitsWhileARequestIsInFlight();
    void quietFailureDoesNotReadAsSynced();
    void stockDetailMatchesThePhone();
    void stockSearchListsMatchesAndDeleteRemoves();
    void dragReordersOpenTasksNotesAndStocks();
    void editKeepsTheTaskOpenOrDone();
    void aiChatParsesSseAndJsonAndRefreshesOauth();
    void habitsSlashBarDraftAndReminders();
    void authSyncSignOutRefreshQueueAndAiStrip();
    void noteCoalescingAndFullStampUndo();
    void videoResolveMuxedAndAudioFallback();
    void barSettlePublishesLeaveAndIpcRouting();
    void evaluateMathHandles64BitIntegers();
    void themeHyprSocketAndHttpDestructorSafety();
    void articleReadingProgressSavesWithoutUndo();
    void articleFetchStrategiesMatchThePhoneAndWeb();
    void podcastAtomOrderShowTitleAndSavedAt();
    void stockPreserves1dStatsFormattingAndScrub();
    void weatherUnitsAndRichForecastDetails();
    void clockAlarmsWordBoundariesTimersZonesAndNonBlocking();
    void habits14DayGraphBackupExportAndNavigateUp();
    void liveLanguageSwitchUpdatesBackendStrings();
    void videoExtractorYtDlpAndInnerTubeParsing();
    void videoFloatingPopOutQualityChaptersAndProgress();
    void articleSpeechHashTtsDownloadPlaybackAndVoice();
    void backupCryptoAndS3PushPullMerge();
    void noteMarkdownPreviewToggle();
    void videoCaptionsWebVttXmlAndActiveCue();
    void sponsorBlockParsingAutoSkipAndNoScrubLoop();
    void youtubeChannelFeedSubscribeAndPlayback();
    void offlineVideoDownloadAndLocalPlaybackPriority();
    void hermesUrlsDirectLanChatAndProbe();
    void uiThemeAndToneSettingsPersistInVault();
    void mergeSettingsProviderSwitchDropsOldCredentials();
    void parseTimerInputMmSsBareMinutesAndPersistence();
    void positionLabelFormatsOneHourPlus();
    void articleIdPathSanitization();
    void directS3SigV4Vector();
    void parseHermesSseReplyErrorHandling();
    void settingsParityPodcastsArticlesAndStocks();
    void settingsParityClockHabitsCaptionsAutoSyncAiAndWeather();
    void translatorLanguageOverrideSwitchesLive();
    void qmlComponentsCompileCleanly();
    void slashUpdateForceUpdatesAndHandlesErrors();
    void articleLinksHtmlAndPreview();
    void listViewMouseScrollDragReorderAndTaskEdit();
    void quoteRefreshSkipsFreshSymbols();
    void desktopAlarmSettingsStayLocalAndOverrideSyncedSound();

private:
    static void finishRemovals(Backend &backend) {
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        auto settling = backend.m_removing;
        const auto ids = settling.keys();
        for (const auto &id : ids) {
            auto entry = settling.value(id);
            entry.phase = QStringLiteral("hold");
            entry.until = now - kTaskCompleteHoldMs - kTaskCompleteLeaveMs - 5;
            settling.insert(id, entry);
        }
        backend.m_removing = settling;
        backend.advanceSettling();
    }
    static void write(const QString &path, const QByteArray &contents) {
        QFile file(path);
        QVERIFY(file.open(QIODevice::WriteOnly));
        file.write(contents);
    }
};

void BuilderLauncherTests::mergeMatchesTheWebClient() {
    QFile file(QStringLiteral(QT_TESTCASE_BUILDDIR "/../../tests/fixtures/merge.json"));
    if (!file.exists())
        file.setFileName(QStringLiteral("fixtures/merge.json"));
    QVERIFY(file.open(QIODevice::ReadOnly));
    for (const auto &value : QJsonDocument::fromJson(file.readAll()).array()) {
        const auto row = value.toObject();
        const auto name = row.value(QStringLiteral("name")).toString();
        QVERIFY2(jsonEqual(mergeDocs(row.value(QStringLiteral("a")).toObject(), row.value(QStringLiteral("b")).toObject()),
                           row.value(QStringLiteral("ab"))),
                 qPrintable(name));
        QVERIFY2(jsonEqual(mergeDocs(row.value(QStringLiteral("b")).toObject(), row.value(QStringLiteral("a")).toObject()),
                           row.value(QStringLiteral("ba"))),
                 qPrintable(name + " reverse"));
        QVERIFY2(jsonEqual(slimDoc(row.value(QStringLiteral("a")).toObject()), row.value(QStringLiteral("slimA"))),
                 qPrintable(name + " slim"));
    }
}

void BuilderLauncherTests::signupCodeIsTrimmed() {
    QVERIFY(signupCodeOpens(QStringLiteral("  TimeToBuild ")));
    QVERIFY(signupCodeOpens(QStringLiteral("rotated-code-2026")));
    QVERIFY(!signupCodeOpens(QString()));
    QVERIFY(!signupCodeOpens(QStringLiteral("   ")));
}

void BuilderLauncherTests::reopenKeepsANewerStamp() {
    QJsonObject item;
    item.insert(QStringLiteral("id"), QStringLiteral("abc"));
    item.insert(QStringLiteral("kind"), QStringLiteral("todo"));
    item.insert(QStringLiteral("text"), QStringLiteral("buy screws"));
    item.insert(QStringLiteral("createdAt"), 10);
    item.insert(QStringLiteral("completedAt"), 20);
    item.insert(QStringLiteral("updatedAt"), 20);
    QJsonObject doc;
    QJsonArray items;
    items.append(item);
    doc.insert(QStringLiteral("items"), items);
    const auto next = toggleTask(doc, QStringLiteral("abc"), 40);
    QCOMPARE(next.value(QStringLiteral("items")).toArray().first().toObject().value(QStringLiteral("completedAt")).isNull(), true);
    QCOMPARE(next.value(QStringLiteral("items")).toArray().first().toObject().value(QStringLiteral("updatedAt")).toDouble(), 40.0);
}

void BuilderLauncherTests::deleteRecordsTheId() {
    const auto added = addTask(emptyDoc(1), QStringLiteral("keep"), 2);
    const QString id = added.value(QStringLiteral("items")).toArray().first().toObject().value(QStringLiteral("id")).toString();
    const auto deleted = deleteItem(added, id, 3);
    QCOMPARE(deleted.value(QStringLiteral("items")).toArray().size(), 0);
    QCOMPARE(deleted.value(QStringLiteral("deletedIds")).toArray().first().toString(), id);
}

void BuilderLauncherTests::mathDoesNotStealABareNumber() {
    QVERIFY(!looksLikeMath(QStringLiteral("500")));
    QCOMPARE(evaluateMath(QStringLiteral("2+2")), QStringLiteral("4"));
}

void BuilderLauncherTests::alarmParsesAWeekdayTime() {
    const auto alarms = parseAlarmInputs(QStringLiteral("weekdays 7:30 stand up"));
    QCOMPARE(alarms.size(), 1);
    QCOMPARE(alarms.first().hour, 7);
    QCOMPARE(alarms.first().minute, 30);
    QCOMPARE(alarms.first().days, QVector<int>({1, 2, 3, 4, 5}));
}

void BuilderLauncherTests::videoIdMatchesThePhone() {
    QCOMPARE(savedVideoId(QStringLiteral("https://www.youtube.com/watch?v=dQw4w9WgXcQ")), QStringLiteral("vdQw4w9WgXcQ"));
    QCOMPARE(savedVideoId(QStringLiteral("https://youtu.be/dQw4w9WgXcQ")), QStringLiteral("vdQw4w9WgXcQ"));
    QCOMPARE(savedVideoId(QStringLiteral("not a video")), QString());
}

void BuilderLauncherTests::videoChannelsUpsertDeleteAndMerge() {
    QCOMPARE(videoChannelFeedUrl(QStringLiteral("UC_x5XG1OV2P6uZZ5FSM9Ttw")),
             QStringLiteral("https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw"));
    QCOMPARE(videoChannelFeedUrl(QStringLiteral("   ")), QString());

    auto doc = emptyDoc(100);
    doc = upsertVideoChannel(doc, QStringLiteral("UC_B"), QStringLiteral("Beta"), QString(), 200, 210);
    doc = upsertVideoChannel(doc, QStringLiteral("UC_A"), QStringLiteral("Alpha"), QString(), 200, 0);
    const auto channels = doc.value(QStringLiteral("videos")).toObject().value(QStringLiteral("channels")).toArray();
    QCOMPARE(channels.size(), 2);
    QCOMPARE(channels.at(0).toObject().value(QStringLiteral("channelId")).toString(), QStringLiteral("UC_A"));
    QCOMPARE(channels.at(1).toObject().value(QStringLiteral("channelId")).toString(), QStringLiteral("UC_B"));
    QCOMPARE(channels.at(1).toObject().value(QStringLiteral("lastCheckedAt")).toDouble(), 210.0);

    const auto removed = deleteVideoChannel(doc, QStringLiteral("UC_A"), 300);
    const auto remVideos = removed.value(QStringLiteral("videos")).toObject();
    QCOMPARE(remVideos.value(QStringLiteral("channels")).toArray().size(), 1);
    QCOMPARE(remVideos.value(QStringLiteral("deletedChannelIds")).toArray().first().toString(), QStringLiteral("UC_A"));
    QCOMPARE(remVideos.value(QStringLiteral("deletedChannelsAt")).toObject().value(QStringLiteral("UC_A")).toDouble(), 300.0);

    const auto mergedDrop = mergeDocs(removed, doc);
    QCOMPARE(mergedDrop.value(QStringLiteral("videos")).toObject().value(QStringLiteral("channels")).toArray().size(), 1);

    const auto revived = upsertVideoChannel(removed, QStringLiteral("UC_A"), QStringLiteral("Alpha Back"), QString(), 400, 410);
    const auto mergedRevive = mergeDocs(removed, revived);
    const auto revChannels = mergedRevive.value(QStringLiteral("videos")).toObject().value(QStringLiteral("channels")).toArray();
    QCOMPARE(revChannels.size(), 2);
    QCOMPARE(revChannels.at(0).toObject().value(QStringLiteral("channelId")).toString(), QStringLiteral("UC_A"));
    QCOMPARE(mergedRevive.value(QStringLiteral("videos")).toObject().value(QStringLiteral("deletedChannelIds")).toArray().size(), 0);
}

void BuilderLauncherTests::slashResolvesAUniquePrefix() {
    QCOMPARE(slashCommand(QStringLiteral("notes")), QStringLiteral("notes"));
    QCOMPARE(slashCommand(QStringLiteral("no")), QStringLiteral("notes"));
    QCOMPARE(slashCommand(QStringLiteral("pods")), QStringLiteral("podcasts"));
    QCOMPARE(slashCommand(QStringLiteral("ai")), QStringLiteral("chat"));
    QCOMPARE(slashCommand(QStringLiteral("s")), QString());
    QCOMPARE(slashCommand(QString()), QString());
}

void BuilderLauncherTests::feedEpisodesUseShowId() {
    const auto episodes = parseFeedEpisodes(
        QByteArray("<rss><channel><item><title>Ep</title><guid>g1</guid><duration>1:30</duration>"
                   "<enclosure url=\"https://example.com/a.mp3\"/></item></channel></rss>"),
        QStringLiteral("https://example.com/feed"));
    QCOMPARE(episodes.size(), 1);
    const auto episode = episodes.first().toObject();
    QCOMPARE(episode.value(QStringLiteral("showId")).toString(), QStringLiteral("https://example.com/feed"));
    QCOMPARE(episode.value(QStringLiteral("id")).toString(), QStringLiteral("g1"));
    QCOMPARE(episode.value(QStringLiteral("enclosureUrl")).toString(), QStringLiteral("https://example.com/a.mp3"));
    QCOMPARE(episode.value(QStringLiteral("durationMs")).toDouble(), 90000.0);
}

void BuilderLauncherTests::playbackWaitsTenSeconds() {
    QVERIFY(!playbackDue(0, 5000, 0, 1000, false));
    QVERIFY(playbackDue(0, 5000, 0, 20000, false));
    QVERIFY(playbackDue(0, 11000, 0, 1000, false));
    QVERIFY(playbackDue(1000, 1500, 0, 0, true));
}

void BuilderLauncherTests::backgroundSyncPullsEveryFiveMinutes() {
    QStandardPaths::setTestModeEnabled(true);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QVERIFY(!dir.contains(QStringLiteral("/cdr/builder-launcher")));
    Backend backend;
    QVERIFY(backend.metaObject()->indexOfMethod("pull()") >= 0);
    QVERIFY(backend.metaObject()->indexOfMethod("push()") >= 0);
    QCOMPARE(BACKGROUND_SYNC_MS, 5LL * 60 * 1000);
    const qint64 now = 1000000;
    QCOMPARE(backgroundSyncAction(false, false, false, false, false, now, 0), BackgroundSync::Wait);
    QCOMPARE(backgroundSyncAction(true, true, false, false, false, now, 0), BackgroundSync::Wait);
    QCOMPARE(backgroundSyncAction(true, false, true, false, true, now, 0), BackgroundSync::Wait);
    QCOMPARE(backgroundSyncAction(true, false, false, true, true, now, now + 1000), BackgroundSync::Wait);
    QCOMPARE(backgroundSyncAction(true, false, false, true, false, now, 0), BackgroundSync::Wait);
    QCOMPARE(backgroundSyncAction(true, false, false, true, true, now, now - 1), BackgroundSync::Push);
    QCOMPARE(backgroundSyncAction(true, false, false, false, true, now, 0), BackgroundSync::Push);
    QCOMPARE(backgroundSyncAction(true, false, false, false, false, now, 0), BackgroundSync::Pull);
}

void BuilderLauncherTests::playbackMarksNearlyFinished() {
    QVERIFY(!playbackFinished(10, 0));
    QVERIFY(!playbackFinished(10000, 3600000));
    QVERIFY(playbackFinished(95, 100));
    QVERIFY(playbackFinished(3580000, 3600000));
}

void BuilderLauncherTests::playbackProgressRoundTrips() {
    const auto saved = saveEpisodeProgress(emptyDoc(1), QStringLiteral("ep"), 12000, 90000, 50, false);
    QCOMPARE(savedResumeMs(saved, QStringLiteral("ep")), 12000);
    const auto row = saved.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("progress")).toArray().first().toObject();
    QCOMPARE(row.value(QStringLiteral("episodeId")).toString(), QStringLiteral("ep"));
    QCOMPARE(row.value(QStringLiteral("lastPlayedAt")).toDouble(), 50.0);
    QCOMPARE(row.value(QStringLiteral("finished")).toBool(), false);
    QCOMPARE(row.value(QStringLiteral("skipped")).toBool(), false);
    const auto again = saveEpisodeProgress(saved, QStringLiteral("ep"), 88000, 90000, 60, false);
    QCOMPARE(again.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("progress")).toArray().size(), 1);
    QVERIFY(again.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("progress")).toArray().first().toObject().value(QStringLiteral("finished")).toBool());
    QCOMPARE(savedResumeMs(again, QStringLiteral("ep")), 0);

    const auto videoSaved = saveVideoProgress(emptyDoc(1), QStringLiteral("vdQw4w9WgXcQ"), 12000, 60000, 70);
    QCOMPARE(videoResumeMs(videoSaved, QStringLiteral("vdQw4w9WgXcQ")), 12000);
    const auto vRow = videoSaved.value(QStringLiteral("videos")).toObject().value(QStringLiteral("progress")).toArray().first().toObject();
    QCOMPARE(vRow.value(QStringLiteral("videoId")).toString(), QStringLiteral("vdQw4w9WgXcQ"));
    QCOMPARE(vRow.value(QStringLiteral("positionMs")).toDouble(), 12000.0);
    QCOMPARE(vRow.value(QStringLiteral("durationMs")).toDouble(), 60000.0);
    QCOMPARE(vRow.value(QStringLiteral("lastPlayedAt")).toDouble(), 70.0);
    const auto videoDone = saveVideoProgress(videoSaved, QStringLiteral("vdQw4w9WgXcQ"), 59000, 60000, 80);
    QCOMPARE(videoDone.value(QStringLiteral("videos")).toObject().value(QStringLiteral("progress")).toArray().size(), 1);
    QCOMPARE(videoResumeMs(videoDone, QStringLiteral("vdQw4w9WgXcQ")), 0);
}

void BuilderLauncherTests::feedsRefreshEmptyShowsFirst() {
    QJsonObject showA;
    showA.insert(QStringLiteral("feedUrl"), QStringLiteral("https://example.com/a"));
    showA.insert(QStringLiteral("lastCheckedAt"), 1000000);
    QJsonObject showB;
    showB.insert(QStringLiteral("feedUrl"), QStringLiteral("https://example.com/b"));
    QJsonObject episode;
    episode.insert(QStringLiteral("id"), QStringLiteral("1"));
    episode.insert(QStringLiteral("showId"), QStringLiteral("https://example.com/a"));
    QJsonArray shows;
    shows.append(showA);
    shows.append(showB);
    QJsonArray episodes;
    episodes.append(episode);
    QJsonObject pods;
    pods.insert(QStringLiteral("shows"), shows);
    pods.insert(QStringLiteral("episodes"), episodes);
    QJsonObject doc;
    doc.insert(QStringLiteral("podcasts"), pods);
    const auto due = feedsToRefresh(doc, 1001000, QStringLiteral("https://example.com/b"));
    QCOMPARE(due, QStringList({QStringLiteral("https://example.com/b")}));
    const auto later = feedsToRefresh(doc, 1000000 + 31LL * 60 * 1000, {});
    QCOMPARE(later, QStringList({QStringLiteral("https://example.com/a"), QStringLiteral("https://example.com/b")}));
    const auto openFirst = feedsToRefresh(doc, 1000000 + 31LL * 60 * 1000, QStringLiteral("https://example.com/b"));
    QCOMPARE(openFirst, QStringList({QStringLiteral("https://example.com/b"), QStringLiteral("https://example.com/a")}));
}

void BuilderLauncherTests::readingFractionUsesSavedPlace() {
    QJsonObject article;
    article.insert(QStringLiteral("id"), QStringLiteral("r1"));
    article.insert(QStringLiteral("text"), QStringLiteral("one two three four"));
    QJsonObject progress;
    progress.insert(QStringLiteral("articleId"), QStringLiteral("r1"));
    progress.insert(QStringLiteral("positionMs"), 750);
    QJsonArray articles;
    articles.append(article);
    QJsonArray rows;
    rows.append(progress);
    QJsonObject reads;
    reads.insert(QStringLiteral("articles"), articles);
    reads.insert(QStringLiteral("progress"), rows);
    QJsonObject doc;
    doc.insert(QStringLiteral("reads"), reads);
    QCOMPARE(speechDurationMs(QStringLiteral("one two three four")), 1500);
    QCOMPARE(articleReadingFraction(doc, QStringLiteral("r1")), 0.5);
    QVERIFY(articleReadingFraction(doc, QStringLiteral("missing")) == 0.0);
}

void BuilderLauncherTests::themeFallsBack() {
    QTemporaryDir dir;
    Theme theme(dir.path());
    QCOMPARE(theme.accent(), QStringLiteral("#FFD60A"));
    QCOMPARE(theme.accentForeground(), QStringLiteral("black"));
}

void BuilderLauncherTests::translatorFallsBackToEnglish() {
    QTemporaryDir dir;
    Translator translator(dir.path() + QStringLiteral("/language"), dir.path());
    QCOMPARE(translator.language(), QStringLiteral("en"));
    QVERIFY(translator.translate("Main", "Save").isNull());
}

void BuilderLauncherTests::historyWalksPagesAndNotes() {
    QStandardPaths::setTestModeEnabled(true);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QVERIFY(!dir.contains(QStringLiteral("/cdr/builder-launcher")));
    Backend backend;
    QCOMPARE(backend.page(), QStringLiteral("home"));
    QVERIFY(!backend.canBack());
    QVERIFY(!backend.canForward());
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("home"));

    backend.loadDemo();
    backend.go(QStringLiteral("tasks"));
    backend.go(QStringLiteral("tasks"));
    backend.setPrompt(QStringLiteral("/"));
    QVERIFY(backend.canBack());
    QVERIFY(!backend.canForward());
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("home"));
    QVERIFY(backend.canForward());

    backend.forward();
    QCOMPARE(backend.page(), QStringLiteral("tasks"));
    backend.go(QStringLiteral("notes"));
    backend.back();
    backend.go(QStringLiteral("stocks"));
    QVERIFY(!backend.canForward());
    QCOMPARE(backend.page(), QStringLiteral("stocks"));
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("tasks"));

    backend.go(QStringLiteral("notes"));
    backend.activateSelection();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    QCOMPARE(backend.detail(), QStringLiteral("# Shop notes"));
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    backend.forward();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    QCOMPARE(backend.detail(), QStringLiteral("# Shop notes"));
    // Note ids are the clock, so a second note in the same millisecond would
    // share the first note's id and look like the same page.
    QTest::qWait(2);
    backend.setDraft(QStringLiteral("Second note"));
    backend.submit();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    QCOMPARE(backend.detail(), QStringLiteral("# Second note"));
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    QCOMPARE(backend.detail(), QStringLiteral("# Shop notes"));
    QVERIFY(backend.canForward());
}

void BuilderLauncherTests::deleteNoteLeavesTheList() {
    QStandardPaths::setTestModeEnabled(true);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QVERIFY(!dir.contains(QStringLiteral("/cdr/builder-launcher")));
    Backend backend;
    backend.loadDemo();
    backend.go(QStringLiteral("notes"));
    QCOMPARE(backend.rows().size(), 1);
    QCOMPARE(backend.rows().first().toMap().value(QStringLiteral("title")).toString(), QStringLiteral("Shop notes"));
    const QString shopId = backend.rows().first().toMap().value(QStringLiteral("id")).toString();
    backend.deleteSelection();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    QCOMPARE(backend.taskPhase(shopId), QStringLiteral("hold"));
    QCOMPARE(backend.rows().size(), 1);
    finishRemovals(backend);
    QCOMPARE(backend.rows().size(), 0);
    backend.undo();
    QCOMPARE(backend.rows().size(), 1);

    backend.activateSelection();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    QVERIFY(backend.canBack());
    backend.deleteOpenNote();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    QCOMPARE(backend.rows().size(), 1);
    finishRemovals(backend);
    QCOMPARE(backend.rows().size(), 0);
    backend.back();
    // Nothing was ahead of the note, so this Back leaves the list for home.
    QCOMPARE(backend.page(), QStringLiteral("home"));

    backend.undo();
    backend.go(QStringLiteral("notes"));
    QCOMPARE(backend.rows().size(), 1);
    backend.activateSelection();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    backend.go(QStringLiteral("notes"));
    backend.activateSelection();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    backend.deleteOpenNote();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    finishRemovals(backend);
    backend.back();
    // The note was opened twice, so the list sat on both sides of it. One
    // Back leaves that list instead of landing on the duplicate.
    QCOMPARE(backend.page(), QStringLiteral("home"));

    backend.undo();
    backend.go(QStringLiteral("notes"));
    QCOMPARE(backend.rows().size(), 1);
    backend.activateSelection();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    backend.deleteSelection();
    finishRemovals(backend);
    QCOMPARE(backend.rows().size(), 0);
    backend.forward();
    QVERIFY(backend.page() != QLatin1String("note"));

    backend.undo();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    QCOMPARE(backend.rows().size(), 1);
    backend.activateSelection();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    backend.go(QStringLiteral("tasks"));
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    backend.deleteOpenNote();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    finishRemovals(backend);
    // Tasks was ahead of the note. The first Back from the list reaches home,
    // the page under the note, and leaves tasks forward.
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("home"));
    QVERIFY(backend.canForward());
    backend.forward();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    backend.forward();
    QCOMPARE(backend.page(), QStringLiteral("tasks"));
}

void BuilderLauncherTests::removalOfANoteOrShowHoldsThenLeaves() {
    QStandardPaths::setTestModeEnabled(true);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QVERIFY(!dir.contains(QStringLiteral("/cdr/builder-launcher")));
    Backend backend;
    backend.loadDemo();
    backend.go(QStringLiteral("notes"));
    const QString noteId = backend.rows().first().toMap().value(QStringLiteral("id")).toString();
    const int undoSize = backend.m_undo.size();

    backend.deleteSelection();
    QCOMPARE(backend.taskPhase(noteId), QStringLiteral("hold"));
    QCOMPARE(backend.rows().size(), 1);
    backend.deleteSelection();
    QCOMPARE(backend.taskPhase(noteId), QString());
    QCOMPARE(backend.rows().size(), 1);
    QCOMPARE(backend.m_undo.size(), undoSize);

    backend.deleteSelection();
    backend.undo();
    QCOMPARE(backend.taskPhase(noteId), QString());
    QCOMPARE(backend.m_undo.size(), undoSize);

    backend.deleteSelection();
    backend.activateSelection();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    QCOMPARE(backend.taskPhase(noteId), QString());
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    QCOMPARE(backend.rows().first().toMap().value(QStringLiteral("id")).toString(), noteId);

    backend.deleteSelection();
    QCOMPARE(backend.taskPhase(noteId), QStringLiteral("hold"));
    QTest::qWait(kTaskCompleteHoldMs + 200);
    QCOMPARE(backend.taskPhase(noteId), QStringLiteral("leave"));
    QCOMPARE(backend.rows().first().toMap().value(QStringLiteral("id")).toString(), noteId);
    QTest::qWait(kTaskCompleteLeaveMs + 200);
    QCOMPARE(backend.taskPhase(noteId), QString());
    QCOMPARE(backend.rows().size(), 0);

    const QString feed = QStringLiteral("https://example.com/feed");
    QJsonObject show;
    show.insert(QStringLiteral("feedUrl"), feed);
    show.insert(QStringLiteral("title"), QStringLiteral("Shop talk"));
    show.insert(QStringLiteral("author"), QStringLiteral("Ada"));
    show.insert(QStringLiteral("subscribedAt"), 50);
    QJsonObject episode;
    episode.insert(QStringLiteral("id"), QStringLiteral("ep1"));
    episode.insert(QStringLiteral("showId"), feed);
    episode.insert(QStringLiteral("title"), QStringLiteral("One"));
    QJsonObject progress;
    progress.insert(QStringLiteral("episodeId"), QStringLiteral("ep1"));
    progress.insert(QStringLiteral("positionMs"), 1000);
    auto pods = backend.m_doc.value(QStringLiteral("podcasts")).toObject();
    QJsonArray shows;
    shows.append(show);
    QJsonArray episodes;
    episodes.append(episode);
    QJsonArray progresses;
    progresses.append(progress);
    pods.insert(QStringLiteral("shows"), shows);
    pods.insert(QStringLiteral("episodes"), episodes);
    pods.insert(QStringLiteral("progress"), progresses);
    backend.m_doc.insert(QStringLiteral("podcasts"), pods);
    backend.go(QStringLiteral("podcasts"));
    QCOMPARE(backend.rows().size(), 1);

    backend.deleteSelection();
    QCOMPARE(backend.taskPhase(feed), QStringLiteral("hold"));
    QCOMPARE(backend.rows().size(), 1);
    backend.deleteSelection();
    QCOMPARE(backend.taskPhase(feed), QString());
    QCOMPARE(backend.m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray().size(), 1);

    backend.deleteSelection();
    finishRemovals(backend);
    QCOMPARE(backend.rows().size(), 0);
    const auto left = backend.m_doc.value(QStringLiteral("podcasts")).toObject();
    QCOMPARE(left.value(QStringLiteral("shows")).toArray().size(), 0);
    QCOMPARE(left.value(QStringLiteral("episodes")).toArray().size(), 0);
    QCOMPARE(left.value(QStringLiteral("progress")).toArray().size(), 0);
}

void BuilderLauncherTests::notePrintsAsMarkdown() {
    const QString markdown = QStringLiteral("# Shop notes\n\n**bold** and *italic* and `code`\n\n- first\n- second\n");
    const QString html = noteMarkdownHtml(markdown);
    QVERIFY(html.contains(QStringLiteral("Shop notes")));
    QVERIFY(!html.contains(QStringLiteral("# Shop")));
    QVERIFY(!html.contains(QStringLiteral("**bold**")));
    QVERIFY(!html.contains(QStringLiteral("*italic*")));
    QVERIFY(!html.contains(QStringLiteral("`code`")));
    QVERIFY(html.contains(QStringLiteral("bold")));
    QVERIFY(html.contains(QStringLiteral("italic")));
    QVERIFY(html.contains(QStringLiteral("code")));
    QVERIFY(html.contains(QStringLiteral("<h1")));
    QVERIFY(html.contains(QStringLiteral("<li")));
    QVERIFY(html.contains(QStringLiteral("first")));
    QVERIFY(html.contains(QStringLiteral("second")));

    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    const QString path = dir.filePath(QStringLiteral("note.pdf"));
    QVERIFY(writeNotePdf(markdown, path));
    QFile file(path);
    QVERIFY(file.open(QIODevice::ReadOnly));
    const QByteArray pdf = file.readAll();
    QVERIFY(pdf.startsWith("%PDF"));
    QVERIFY(pdf.size() > 500);
}

void BuilderLauncherTests::quotesUseCurrencyAndDailyColor() {
    const QLocale en(QLocale::English, QLocale::UnitedStates);
    Quote gained;
    gained.ok = true;
    gained.price = 1234.5;
    gained.percent = 1.24;
    gained.currency = QStringLiteral("USD");
    QCOMPARE(formatQuotePrice(gained, en), QStringLiteral("$1,234.50"));
    QCOMPARE(formatQuoteChange(gained, en), QStringLiteral("+1.2%"));
    QCOMPARE(quoteTone(gained.percent), QStringLiteral("up"));

    Quote lost;
    lost.ok = true;
    lost.price = 88;
    lost.percent = -1.26;
    lost.currency = QStringLiteral("USD");
    QCOMPARE(formatQuotePrice(lost, en), QStringLiteral("$88.00"));
    QCOMPARE(formatQuoteChange(lost, en), QStringLiteral("-1.3%"));
    QCOMPARE(quoteTone(lost.percent), QStringLiteral("down"));

    Quote flat;
    flat.ok = true;
    flat.price = 10;
    flat.percent = 0.04;
    flat.currency = QStringLiteral("USD");
    QCOMPARE(formatQuoteChange(flat, en), QStringLiteral("0.0%"));
    QCOMPARE(quoteTone(flat.percent), QStringLiteral("flat"));

    Quote kroner;
    kroner.ok = true;
    kroner.price = 1234.5;
    kroner.percent = 0.2;
    kroner.currency = QStringLiteral("DKK");
    const QString dkk = formatQuotePrice(kroner, QLocale(QLocale::Danish, QLocale::Denmark));
    QVERIFY(dkk.contains(QStringLiteral("kr")));
    QVERIFY(dkk.contains(QLatin1Char(',')));

    const auto missing = quoteFromChart(QJsonObject());
    QVERIFY(!missing.ok);
    const auto parsed = quoteFromChart(QJsonDocument::fromJson(
        R"({"chart":{"result":[{"meta":{"regularMarketPrice":190.5,"chartPreviousClose":180,"currency":"USD"}}]}})")
                                            .object());
    QVERIFY(parsed.ok);
    QCOMPARE(parsed.currency, QStringLiteral("USD"));
    QCOMPARE(quoteTone(parsed.percent), QStringLiteral("up"));
    QCOMPARE(formatQuoteChange(parsed, en), QStringLiteral("+5.8%"));
}

void BuilderLauncherTests::barStatusKeepsPlainGlanceables() {
    QJsonObject doc = emptyDoc(1000);
    doc = addTask(doc, QStringLiteral("one"), 1000);
    doc = addTask(doc, QStringLiteral("two"), 2000);
    doc = addTask(doc, QStringLiteral("three"), 3000);
    doc = addTask(doc, QStringLiteral("four"), 4000);
    doc = addTask(doc, QStringLiteral("<img src='https://example.invalid/t'>"), 5000);
    auto settings = doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("apiKey"), QStringLiteral("secret-token"));
    settings.insert(QStringLiteral("weatherPlace"), QStringLiteral("Harbor"));
    doc.insert(QStringLiteral("settings"), settings);
    QJsonObject listed;
    listed.insert(QStringLiteral("symbol"), QStringLiteral("ACME"));
    QJsonArray watch;
    watch.append(listed);
    doc.insert(QStringLiteral("watchlist"), watch);
    QJsonObject alarm;
    alarm.insert(QStringLiteral("hour"), 7);
    alarm.insert(QStringLiteral("minute"), 30);
    alarm.insert(QStringLiteral("label"), QStringLiteral("Breakfast"));
    alarm.insert(QStringLiteral("enabled"), true);
    QJsonArray alarms;
    alarms.append(alarm);
    doc.insert(QStringLiteral("alarms"), alarms);

    Quote gained;
    gained.ok = true;
    gained.price = 10;
    gained.percent = 1;
    gained.currency = QStringLiteral("USD");
    QHash<QString, Quote> quotes;
    quotes.insert(QStringLiteral("ACME"), gained);
    BarMedia media;
    media.title = QStringLiteral("Episode <b>");
    media.detail = QStringLiteral("Show");
    media.kind = QStringLiteral("episode");
    media.playing = true;
    media.position = QStringLiteral("1:02");
    const QLocale en(QLocale::English, QLocale::UnitedStates);
    const auto status = barStatus(doc, quotes, media, BarMedia(), QStringLiteral("12°"), en);
    const auto body = QJsonDocument(status).toJson(QJsonDocument::Compact);
    QVERIFY(!body.contains("secret-token"));
    QVERIFY(!body.contains("<img"));
    QVERIFY(!body.contains("<b>"));
    QCOMPARE(status.value(QStringLiteral("todos")).toArray().size(), 3);
    QCOMPARE(status.value(QStringLiteral("todos")).toArray().first().toObject().value(QStringLiteral("title")).toString(),
             QStringLiteral("img src='https://example.invalid/t'"));
    QCOMPARE(status.value(QStringLiteral("media")).toObject().value(QStringLiteral("title")).toString(), QStringLiteral("Episode b"));
    QCOMPARE(status.value(QStringLiteral("media")).toObject().value(QStringLiteral("playing")).toBool(), true);
    const auto quote = status.value(QStringLiteral("quotes")).toArray().first().toObject();
    QCOMPARE(quote.value(QStringLiteral("price")).toString(), QStringLiteral("$10.00"));
    QCOMPARE(quote.value(QStringLiteral("change")).toString(), QStringLiteral("+1.0%"));
    QCOMPARE(quote.value(QStringLiteral("tone")).toString(), QStringLiteral("up"));
    QCOMPARE(status.value(QStringLiteral("weather")).toObject().value(QStringLiteral("temp")).toString(), QStringLiteral("12°"));
    QCOMPARE(status.value(QStringLiteral("alarm")).toObject().value(QStringLiteral("time")).toString(), QStringLiteral("07:30"));
}

void BuilderLauncherTests::barAddKeepsTheTypedTask() {
    QCOMPARE(barTaskText(QString()), QString());
    QCOMPARE(barTaskText(QStringLiteral("   \n\t  ")), QString());
    QCOMPARE(barTaskText(QStringLiteral("  buy <cedar> & oil  ")), QStringLiteral("buy <cedar> & oil"));
    QString noisy = QStringLiteral("line\rone\ttwo");
    noisy.append(QChar(7));
    QCOMPARE(barTaskText(noisy), QStringLiteral("line one two"));
    QCOMPARE(barTaskText(QString(500, QLatin1Char('n'))).size(), 400);

    const auto doc = addTask(emptyDoc(1), barTaskText(QStringLiteral("  buy <cedar> & oil  ")), 2);
    const auto item = doc.value(QStringLiteral("items")).toArray().first().toObject();
    QCOMPARE(item.value(QStringLiteral("text")).toString(), QStringLiteral("buy <cedar> & oil"));
    QCOMPARE(item.value(QStringLiteral("kind")).toString(), QStringLiteral("todo"));
    QVERIFY(item.value(QStringLiteral("completedAt")).isNull());
    QCOMPARE(openTodos(doc).size(), 1);

    const QLocale en(QLocale::English, QLocale::UnitedStates);
    const auto status = barStatus(doc, {}, BarMedia(), BarMedia(), {}, en);
    QCOMPARE(status.value(QStringLiteral("todos")).toArray().first().toObject().value(QStringLiteral("title")).toString(),
             QStringLiteral("buy cedar oil"));
}

void BuilderLauncherTests::habitParsesNoonAndEditsInPlace() {
    const auto draft = parseHabit(QStringLiteral("daily at noon Vitamin D"));
    QCOMPARE(draft.value(QStringLiteral("name")).toString(), QStringLiteral("Vitamin D"));
    QCOMPARE(draft.value(QStringLiteral("kind")).toString(), QStringLiteral("daily"));
    QCOMPARE(draft.value(QStringLiteral("times")).toArray().first().toInt(), 12 * 60);
    QCOMPARE(parseHabit(QStringLiteral("Vitamin D at noon")).value(QStringLiteral("times")).toArray().first().toInt(), 12 * 60);
    QCOMPARE(parseHabit(QStringLiteral("afternoon walk daily")).value(QStringLiteral("name")).toString(), QStringLiteral("afternoon walk"));
    const auto again = parseHabit(habitPhrase(draft));
    QCOMPARE(again.value(QStringLiteral("name")).toString(), QStringLiteral("Vitamin D"));
    QCOMPARE(again.value(QStringLiteral("times")).toArray().first().toInt(), 12 * 60);

    QJsonObject habit = draft;
    habit.insert(QStringLiteral("id"), QStringLiteral("d"));
    habit.insert(QStringLiteral("createdAt"), 1);
    habit.insert(QStringLiteral("updatedAt"), 1);
    habit.insert(QStringLiteral("enabled"), true);
    QJsonObject doc;
    doc.insert(QStringLiteral("habits"), QJsonArray{habit});
    const auto edited = updateHabit(doc, QStringLiteral("d"), parseHabit(QStringLiteral("Vitamin D daily at 9pm")), 9);
    const auto saved = edited.value(QStringLiteral("habits")).toArray().first().toObject();
    QCOMPARE(saved.value(QStringLiteral("id")).toString(), QStringLiteral("d"));
    QCOMPARE(saved.value(QStringLiteral("createdAt")).toInt(), 1);
    QCOMPARE(saved.value(QStringLiteral("times")).toArray().first().toInt(), 21 * 60);
    QCOMPARE(saved.value(QStringLiteral("updatedAt")).toInt(), 9);

    // Weekly on Tuesday, monthly on the 1st, yearly every Feb 28, and startDate edits
    const qint64 sunNoon = QDateTime(QDate(2026, 11, 15), QTime(12, 0)).toMSecsSinceEpoch();
    const auto weekly = parseHabit(QStringLiteral("trash weekly on Tuesday"), sunNoon);
    QCOMPARE(weekly.value(QStringLiteral("name")).toString(), QStringLiteral("trash"));
    QCOMPARE(weekly.value(QStringLiteral("kind")).toString(), QStringLiteral("weekly"));
    QCOMPARE(weekly.value(QStringLiteral("startDate")).toString(), QStringLiteral("2026-11-17"));
    QCOMPARE(habitSchedule(weekly), QStringLiteral("weekly on Tuesday"));
    QCOMPARE(habitPhrase(weekly), QStringLiteral("trash weekly on Tuesday"));

    const auto monthly = parseHabit(QStringLiteral("rent monthly on the 1st at 9am"), sunNoon);
    QCOMPARE(monthly.value(QStringLiteral("name")).toString(), QStringLiteral("rent"));
    QCOMPARE(monthly.value(QStringLiteral("kind")).toString(), QStringLiteral("monthly"));
    QCOMPARE(monthly.value(QStringLiteral("startDate")).toString(), QStringLiteral("2026-12-01"));
    QCOMPARE(monthly.value(QStringLiteral("times")).toArray().first().toInt(), 9 * 60);
    QCOMPARE(habitSchedule(monthly), QStringLiteral("monthly on the 1st at 9am"));

    const auto yearly = parseHabit(QStringLiteral("taxes yearly every Feb 28"), sunNoon);
    QCOMPARE(yearly.value(QStringLiteral("name")).toString(), QStringLiteral("taxes"));
    QCOMPARE(yearly.value(QStringLiteral("kind")).toString(), QStringLiteral("yearly"));
    QCOMPARE(yearly.value(QStringLiteral("startDate")).toString(), QStringLiteral("2027-02-28"));
    QCOMPARE(habitSchedule(yearly), QStringLiteral("yearly on Feb 28"));

    const auto isoStart = parseHabit(QStringLiteral("rent monthly starting 2027-01-01"), sunNoon);
    QCOMPARE(isoStart.value(QStringLiteral("startDate")).toString(), QStringLiteral("2027-01-01"));

    // Slots only open on matching dates
    QJsonObject wHabit = weekly;
    wHabit.insert(QStringLiteral("id"), QStringLiteral("w1"));
    wHabit.insert(QStringLiteral("createdAt"), QDateTime(QDate(2026, 1, 1), QTime(0, 0)).toMSecsSinceEpoch());
    wHabit.insert(QStringLiteral("enabled"), true);
    QCOMPARE(openHabitSlot(wHabit, QDateTime(QDate(2026, 11, 16), QTime(10, 0)).toMSecsSinceEpoch()), qint64(0));
    QVERIFY(openHabitSlot(wHabit, QDateTime(QDate(2026, 11, 17), QTime(10, 0)).toMSecsSinceEpoch()) > 0);
    QCOMPARE(openHabitSlot(wHabit, QDateTime(QDate(2026, 11, 18), QTime(10, 0)).toMSecsSinceEpoch()), qint64(0));
    QVERIFY(openHabitSlot(wHabit, QDateTime(QDate(2026, 11, 24), QTime(10, 0)).toMSecsSinceEpoch()) > 0);

    // Updating startDate changes recurrence anchor
    QJsonObject wDoc;
    wDoc.insert(QStringLiteral("habits"), QJsonArray{wHabit});
    const auto wEdited = updateHabit(wDoc, QStringLiteral("w1"), parseHabit(QStringLiteral("trash weekly starting 2026-11-19"), sunNoon), 99);
    const auto wSaved = wEdited.value(QStringLiteral("habits")).toArray().first().toObject();
    QCOMPARE(wSaved.value(QStringLiteral("startDate")).toString(), QStringLiteral("2026-11-19"));
    QCOMPARE(habitSchedule(wSaved), QStringLiteral("weekly on Thursday"));
    QCOMPARE(openHabitSlot(wSaved, QDateTime(QDate(2026, 11, 17), QTime(10, 0)).toMSecsSinceEpoch()), qint64(0));
    QVERIFY(openHabitSlot(wSaved, QDateTime(QDate(2026, 11, 19), QTime(10, 0)).toMSecsSinceEpoch()) > 0);

    // Natural recurring phrasing
    const auto filter = parseHabit(QStringLiteral("Change furnace filter every month"), sunNoon);
    QCOMPARE(filter.value(QStringLiteral("name")).toString(), QStringLiteral("Change furnace filter"));
    QCOMPARE(filter.value(QStringLiteral("kind")).toString(), QStringLiteral("monthly"));
    QCOMPARE(filter.value(QStringLiteral("startDate")).toString(), QStringLiteral("2026-11-15"));
    QCOMPARE(parseHabit(QStringLiteral("Change furnace filter once a month"), sunNoon).value(QStringLiteral("kind")).toString(),
             QStringLiteral("monthly"));
    QCOMPARE(parseHabit(QStringLiteral("Change furnace filter every 1 month"), sunNoon).value(QStringLiteral("kind")).toString(),
             QStringLiteral("monthly"));
    QCOMPARE(parseHabit(QStringLiteral("Clean desk each week"), sunNoon).value(QStringLiteral("kind")).toString(),
             QStringLiteral("weekly"));
    QCOMPARE(parseHabit(QStringLiteral("Renew license once a year"), sunNoon).value(QStringLiteral("kind")).toString(),
             QStringLiteral("yearly"));
}

void BuilderLauncherTests::taskSettleHoldsThenLeaves() {
    QVERIFY(newId(1000) != newId(1000));
    QJsonObject doc = emptyDoc(1);
    doc = addTask(doc, QStringLiteral("one"), 10);
    doc = addTask(doc, QStringLiteral("two"), 20);
    doc = addTask(doc, QStringLiteral("three"), 30);
    const auto initialOpen = openTodos(doc);
    QCOMPARE(initialOpen.size(), 3);
    const QString three = initialOpen.at(0).value(QStringLiteral("id")).toString();
    const QString two = initialOpen.at(1).value(QStringLiteral("id")).toString();
    QVERIFY(three.startsWith(QString::number(30, 36)));
    QVERIFY(two.startsWith(QString::number(20, 36)));
    QCOMPARE(openTodos(doc).first().value(QStringLiteral("id")).toString(), three);

    const auto marked = toggleTask(doc, three, 40);
    const auto settling = beginTaskSettle({}, three, 0, 40);
    QCOMPARE(settling.value(three).phase, QStringLiteral("hold"));
    QCOMPARE(settling.value(three).until, qint64(40 + kTaskCompleteHoldMs));
    const auto held = displayOpenTodos(marked, settling);
    QCOMPARE(held.size(), 3);
    QCOMPARE(held.at(0).value(QStringLiteral("id")).toString(), three);
    QCOMPARE(held.at(1).value(QStringLiteral("id")).toString(), two);
    QCOMPARE(displayDoneTodos(marked, settling).size(), 0);

    const auto early = advanceTaskSettle(settling, 40 + kTaskCompleteHoldMs - 1);
    QCOMPARE(early.value(three).phase, QStringLiteral("hold"));
    const auto leaving = advanceTaskSettle(settling, 40 + kTaskCompleteHoldMs);
    QCOMPARE(leaving.value(three).phase, QStringLiteral("leave"));
    QCOMPARE(leaving.value(three).leaveAt, qint64(40 + kTaskCompleteHoldMs));
    QCOMPARE(displayOpenTodos(marked, leaving).first().value(QStringLiteral("id")).toString(), three);

    const auto gone = advanceTaskSettle(leaving, leaving.value(three).until);
    QVERIFY(!gone.contains(three));
    QCOMPARE(displayOpenTodos(marked, gone).size(), 2);
    QCOMPARE(displayDoneTodos(marked, gone).first().value(QStringLiteral("id")).toString(), three);

    const auto cancelled = cancelTaskSettle(leaving, three);
    QVERIFY(cancelled.isEmpty());
    const auto reopened = toggleTask(marked, three, 50);
    QCOMPARE(displayOpenTodos(reopened, cancelled).size(), 3);
    QVERIFY(displayDoneTodos(reopened, cancelled).isEmpty());

    const QLocale en(QLocale::English, QLocale::UnitedStates);
    const auto status = barStatus(marked, {}, BarMedia(), BarMedia(), {}, en, leaving);
    const auto todos = status.value(QStringLiteral("todos")).toArray();
    QCOMPARE(todos.size(), 3);
    QCOMPARE(todos.first().toObject().value(QStringLiteral("title")).toString(), QStringLiteral("three"));
    QCOMPARE(todos.first().toObject().value(QStringLiteral("phase")).toString(), QStringLiteral("leave"));
    QCOMPARE(qint64(todos.first().toObject().value(QStringLiteral("leaveAt")).toDouble()), leaving.value(three).leaveAt);
    QCOMPARE(status.value(QStringLiteral("taskLeaveMs")).toInt(), kTaskCompleteLeaveMs);

    const auto slept = advanceTaskSettle(settling, 40 + kTaskCompleteHoldMs + kTaskCompleteLeaveMs);
    QVERIFY(!slept.contains(three));
}

void BuilderLauncherTests::checkedTaskStaysUntilItLeaves() {
    QStandardPaths::setTestModeEnabled(true);
    Backend backend;
    backend.loadDemo();
    backend.go(QStringLiteral("tasks"));
    QCOMPARE(backend.rows().size(), 2);
    const QString id = backend.rows().at(0).toMap().value(QStringLiteral("id")).toString();
    const QString other = backend.rows().at(1).toMap().value(QStringLiteral("id")).toString();

    backend.toggleSelection();
    QCOMPARE(backend.taskPhase(id), QStringLiteral("hold"));
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), id);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("todo"));

    backend.toggleSelection();
    QCOMPARE(backend.taskPhase(id), QString());
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), id);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("todo"));

    backend.toggleSelection();
    QCOMPARE(backend.taskPhase(id), QStringLiteral("hold"));
    QTest::qWait(kTaskCompleteHoldMs + 200);
    QCOMPARE(backend.taskPhase(id), QStringLiteral("leave"));
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), id);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("todo"));

    QTest::qWait(kTaskCompleteLeaveMs + 200);
    QCOMPARE(backend.taskPhase(id), QString());
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), other);
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("id")).toString(), id);
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("done"));
    // The highlight stays on the row that was underneath. It does not follow
    // the finished task into the completed section.
    QCOMPARE(backend.selected(), 0);

    backend.setDraft(QStringLiteral("Plane the edge"));
    backend.submit();
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("id")).toString(), other);
    backend.moveSelection(1);
    backend.toggleSelection();
    QCOMPARE(backend.taskPhase(other), QStringLiteral("hold"));
    QCOMPARE(backend.selected(), 1);
    QTest::qWait(kTaskCompleteHoldMs + kTaskCompleteLeaveMs + 300);
    QCOMPARE(backend.taskPhase(other), QString());
    QCOMPARE(backend.selected(), 0);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("todo"));
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("id")).toString(), other);
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("done"));
}

void BuilderLauncherTests::undoOfACheckStaysOpenAfterSync() {
    QJsonObject open = addTask(emptyDoc(1), QStringLiteral("buy screws"), 1000);
    const QString id = open.value(QStringLiteral("items")).toArray().first().toObject().value(QStringLiteral("id")).toString();
    open = addTask(open, QStringLiteral("leave this"), 1100);
    const auto checked = toggleTask(open, id, 2000);
    const auto undone = stampUndo(checked, open, 2000);
    const auto checkItem = [&](const QJsonObject &doc) {
        for (const auto &value : doc.value(QStringLiteral("items")).toArray()) {
            const auto item = value.toObject();
            if (item.value(QStringLiteral("id")).toString() == id)
                return item;
        }
        return QJsonObject();
    };
    const auto reopened = checkItem(undone);
    QVERIFY(reopened.value(QStringLiteral("completedAt")).isNull());
    QCOMPARE(reopened.value(QStringLiteral("updatedAt")).toDouble(), 2001.0);
    QCOMPARE(reopened.value(QStringLiteral("text")).toString(), QStringLiteral("buy screws"));
    // The task that was not part of the undo keeps its own stamp.
    QCOMPARE(openTodos(undone).at(0).value(QStringLiteral("text")).toString(), QStringLiteral("leave this"));
    QCOMPARE(openTodos(undone).at(0).value(QStringLiteral("updatedAt")).toDouble(), 0.0);

    for (const auto &merged : {mergeDocs(undone, checked), mergeDocs(checked, undone)}) {
        const auto item = checkItem(merged);
        QVERIFY(item.value(QStringLiteral("completedAt")).isNull());
        QCOMPARE(item.value(QStringLiteral("updatedAt")).toDouble(), 2001.0);
    }

    const auto again = stampUndo(undone, checked, 3000);
    for (const auto &merged : {mergeDocs(again, undone), mergeDocs(undone, again)}) {
        QCOMPARE(checkItem(merged).value(QStringLiteral("completedAt")).toDouble(), 2000.0);
        QCOMPARE(checkItem(merged).value(QStringLiteral("updatedAt")).toDouble(), 3000.0);
    }

    const auto added = addTask(open, QStringLiteral("extra"), 4000);
    // addTask puts the new row first.
    const QString extra = added.value(QStringLiteral("items")).toArray().first().toObject().value(QStringLiteral("id")).toString();
    const auto dropped = stampUndo(added, open, 4000);
    bool extraLive = false;
    bool extraTombstone = false;
    for (const auto &value : dropped.value(QStringLiteral("items")).toArray())
        if (value.toObject().value(QStringLiteral("id")).toString() == extra)
            extraLive = true;
    for (const auto &value : dropped.value(QStringLiteral("deletedIds")).toArray())
        if (value.toString() == extra)
            extraTombstone = true;
    QVERIFY(!extraLive);
    QVERIFY(extraTombstone);
    const auto keptAway = mergeDocs(dropped, added);
    for (const auto &value : keptAway.value(QStringLiteral("items")).toArray())
        QVERIFY(value.toObject().value(QStringLiteral("id")).toString() != extra);
}

void BuilderLauncherTests::quietPullKeepsALocalFeedCheck() {
    QStandardPaths::setTestModeEnabled(true);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QVERIFY(!dir.contains(QStringLiteral("/cdr/builder-launcher")));
    Backend backend;
    const auto remote = vaultWithShow(0);
    const auto local = vaultWithShow(5000);
    QCOMPARE(showCheckedAt(local), 5000.0);
    QCOMPARE(showCheckedAt(remote), 0.0);

    // Demo never opens a socket. A mistaken upload returns before the request.
    backend.m_token = QStringLiteral("demo");
    backend.m_doc = local;
    backend.m_dirty = false;
    backend.m_revision = 7;
    backend.m_status = QStringLiteral("Playing.");
    QSignalSpy changed(&backend, &Backend::changed);
    QSignalSpy rows(&backend, &Backend::rowsChanged);
    backend.applyRemote(remote, true, true);
    QCOMPARE(changed.count(), 0);
    QCOMPARE(rows.count(), 0);
    QCOMPARE(backend.m_revision, 7);
    QCOMPARE(backend.status(), QStringLiteral("Playing."));
    QCOMPARE(showCheckedAt(backend.m_doc), 5000.0);
    QVERIFY(!backend.syncing());

    backend.m_quietFailed = true;
    backend.applyRemote(remote, true, true);
    QVERIFY(!backend.m_quietFailed);
    QCOMPARE(changed.count(), 1);
    QCOMPARE(rows.count(), 0);
    QCOMPARE(backend.m_revision, 7);
    QCOMPARE(backend.status(), QStringLiteral("Playing."));

    auto edited = remote;
    auto pods = edited.value(QStringLiteral("podcasts")).toObject();
    auto shows = pods.value(QStringLiteral("shows")).toArray();
    auto show = shows.at(0).toObject();
    show.insert(QStringLiteral("title"), QStringLiteral("Other"));
    shows.replace(0, show);
    pods.insert(QStringLiteral("shows"), shows);
    edited.insert(QStringLiteral("podcasts"), pods);
    backend.m_doc = local;
    backend.m_revision = 7;
    backend.m_status = QStringLiteral("Playing.");
    const int before = changed.count();
    backend.applyRemote(edited, true, true);
    QVERIFY(changed.count() > before);
    QCOMPARE(rows.count(), 0);
    QCOMPARE(backend.m_revision, 7);
    QCOMPARE(backend.status(), QStringLiteral("Playing."));
    QCOMPARE(showCheckedAt(backend.m_doc), 5000.0);
}

void BuilderLauncherTests::syncWaitsWhileARequestIsInFlight() {
    QStandardPaths::setTestModeEnabled(true);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QVERIFY(!dir.contains(QStringLiteral("/cdr/builder-launcher")));
    Backend backend;
    backend.m_token = QStringLiteral("demo");
    backend.m_dirty = true;
    backend.m_syncing = true;
    backend.m_sendId = 3;
    const QString status = backend.status();
    backend.syncIfDue();
    QCOMPARE(backend.status(), status);
    QCOMPARE(backend.m_sendId, 3);
    QVERIFY(backend.syncing());
    QVERIFY(backend.m_syncTimer.isActive());
    QCOMPARE(backend.m_syncTimer.interval(), 1000);

    backend.m_syncing = false;
    backend.m_syncTimer.stop();
    backend.syncIfDue();
    // The timer does not upload a demo vault, and it does not borrow the
    // manual sign-in message. That message belongs to an explicit push.
    QCOMPARE(backend.status(), QString());
    QCOMPARE(backend.m_sendId, 3);
    QVERIFY(!backend.syncing());
    backend.push();
    QCOMPARE(backend.status(), QStringLiteral("Sign in to sync."));
    QCOMPARE(backend.m_sendId, 3);

    // A merge while that push is still the newest send has to count as an edit.
    backend.m_token = QStringLiteral("demo");
    backend.m_doc = vaultWithShow(5000);
    backend.m_sendIsPush = true;
    backend.m_syncing = true;
    backend.m_editGen = 4;
    backend.m_dirty = false;
    backend.applyRemote(vaultWithShow(0), true, false);
    QCOMPARE(backend.m_editGen, 5);
}

void BuilderLauncherTests::quietFailureDoesNotReadAsSynced() {
    QStandardPaths::setTestModeEnabled(true);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QVERIFY(!dir.contains(QStringLiteral("/cdr/builder-launcher")));
    Backend backend;
    backend.m_token = QStringLiteral("session");
    backend.m_dirty = false;
    backend.m_syncing = false;
    QCOMPARE(backend.syncLabel(), QStringLiteral("Synced"));

    const QString status = backend.status();
    backend.noteSyncFailure(true, QStringLiteral("Could not reach builder.cdr.xyz."));
    QCOMPARE(backend.status(), status);
    QCOMPARE(backend.syncLabel(), QStringLiteral("Sync failed"));
    backend.m_dirty = true;
    QCOMPARE(backend.syncLabel(), QStringLiteral("Waiting to sync"));
    backend.m_dirty = false;
    QCOMPARE(backend.syncLabel(), QStringLiteral("Sync failed"));

    backend.noteSyncFailure(false, QStringLiteral("HTTP 500"));
    QCOMPARE(backend.status(), QStringLiteral("HTTP 500"));

    backend.noteSyncSuccess();
    QCOMPARE(backend.syncLabel(), QStringLiteral("Synced"));
}

void BuilderLauncherTests::stockDetailMatchesThePhone() {
    QCOMPARE(formatStockPrice(319.97, QStringLiteral("USD")), QStringLiteral("$319.97"));
    QCOMPARE(formatStockPrice(1234.5, {}), QStringLiteral("$1,234.50"));
    QCOMPARE(formatStockPrice(12.5, QStringLiteral("EUR")), QStringLiteral("12.50 EUR"));
    QCOMPARE(formatStockPercent(1.24), QStringLiteral("+1.24%"));
    QCOMPARE(formatStockPercent(-2.5), QStringLiteral("-2.50%"));
    QCOMPARE(formatStockChange(8.24), QStringLiteral("+8.24"));
    QCOMPARE(formatStockVolume(39600000, true), QStringLiteral("39.6M"));
    QCOMPARE(formatStockNumber(0, false), QStringLiteral("—"));
    QCOMPARE(formatStockNumber(328.21, true), QStringLiteral("328.21"));
    QCOMPARE(formatStockRatio(36.61, true), QStringLiteral("36.61"));
    QCOMPARE(formatStockMarketCap(4.67e12, true), QStringLiteral("$4.7T"));
    QCOMPARE(formatStockYield(0.0034, true), QStringLiteral("0.34%"));
    QCOMPARE(formatStockYield(0, false), QStringLiteral("—"));
    bool averageOk = false;
    QCOMPARE(stockAvgVolume(QVector<qint64>{50000000, 57600000}, &averageOk), qint64(53800000));
    QVERIFY(averageOk);
    QCOMPARE(formatStockVolume(stockAvgVolume(QVector<qint64>{50000000, 57600000}, &averageOk), true), QStringLiteral("53.8M"));
    QCOMPARE(stockAvgVolume(QVector<qint64>{1, 2}, &averageOk), qint64(1));
    QCOMPARE(stockAvgVolume({}, &averageOk), qint64(0));
    QVERIFY(!averageOk);

    QCOMPARE(stockIndexAt(0, 100, 3), 0);
    QCOMPARE(stockIndexAt(50, 100, 3), 1);
    QCOMPARE(stockIndexAt(100, 100, 3), 2);
    QCOMPARE(stockIndexAt(-10, 100, 3), 0);
    QCOMPARE(stockIndexAt(999, 100, 3), 2);
    QCOMPARE(stockIndexAt(0, 0, 3), 0);
    const QVector<StockPoint> scrubPoints{{1700000000, 100.0}, {1700000300, 110.0}, {1700000600, 90.0}};
    double baseline = 0;
    QVERIFY(stockScrubBaseline(scrubPoints, QStringLiteral("1M"), 95.0, &baseline));
    QCOMPARE(baseline, 100.0);
    QVERIFY(stockScrubBaseline(scrubPoints, QStringLiteral("1D"), 95.0, &baseline));
    QCOMPARE(baseline, 95.0);
    const auto clock = [](const QString &text) {
        QString out = text;
        out.replace(QChar(0x202F), QLatin1Char(' '));
        out.replace(QChar(0x00A0), QLatin1Char(' '));
        return out;
    };
    const QTimeZone utc = QTimeZone::utc();
    QCOMPARE(clock(formatStockChartTime(1700000000, QStringLiteral("1D"), utc)), QStringLiteral("10:13 PM"));
    QCOMPARE(clock(formatStockChartTime(1700000000, QStringLiteral("1W"), utc)), QStringLiteral("Tue 10:13 PM"));
    QCOMPARE(clock(formatStockChartTime(1700000000, QStringLiteral("1M"), utc)), QStringLiteral("Nov 14"));
    QCOMPARE(clock(formatStockChartTime(1700000000, QStringLiteral("1Y"), utc)), QStringLiteral("Nov 14, 2023"));

    QString range;
    QString interval;
    QVERIFY(stockRangeQuery(QStringLiteral("1D"), &range, &interval));
    QCOMPARE(range, QStringLiteral("1d"));
    QCOMPARE(interval, QStringLiteral("5m"));
    QVERIFY(stockRangeQuery(QStringLiteral("1W"), &range, &interval));
    QCOMPARE(range, QStringLiteral("5d"));
    QCOMPARE(interval, QStringLiteral("15m"));
    QVERIFY(stockRangeQuery(QStringLiteral("1M"), &range, &interval));
    QCOMPARE(range, QStringLiteral("1mo"));
    QCOMPARE(interval, QStringLiteral("1d"));
    QVERIFY(stockRangeQuery(QStringLiteral("3M"), &range, &interval));
    QCOMPARE(range, QStringLiteral("3mo"));
    QVERIFY(stockRangeQuery(QStringLiteral("1Y"), &range, &interval));
    QCOMPARE(range, QStringLiteral("1y"));
    QCOMPARE(interval, QStringLiteral("1d"));
    QVERIFY(stockRangeQuery(QStringLiteral("5Y"), &range, &interval));
    QCOMPARE(range, QStringLiteral("5y"));
    QCOMPARE(interval, QStringLiteral("1wk"));
    QVERIFY(!stockRangeQuery(QStringLiteral("2D"), &range, &interval));

    const qint64 year = qint64(365.25 * 86400.0);
    const qint64 now = 1800000000;
    const QVector<StockPoint> history{{now - 10 * year, 46.65}, {now - 5 * year, 75.13}, {now - 3 * year, 90.96},
                                      {now - year, 110.0},      {now, 121.0}};
    const StockCagr cagr = stockPerformance(history, 121.0, now);
    QVERIFY(cagr.has1);
    QVERIFY(cagr.has3);
    QVERIFY(cagr.has5);
    QVERIFY(cagr.has10);
    QVERIFY(qAbs(cagr.y1 - 10.0) < 0.2);
    QVERIFY(qAbs(cagr.y3 - 10.0) < 0.2);
    QVERIFY(qAbs(cagr.y5 - 10.0) < 0.2);
    QVERIFY(qAbs(cagr.y10 - 10.0) < 0.2);
    const auto cagrRows = stockCagrStats(cagr);
    QCOMPARE(cagrRows.first().leftLabel, QStringLiteral("1Y"));
    QCOMPARE(cagrRows.first().rightLabel, QStringLiteral("3Y"));
    QCOMPARE(cagrRows.last().rightLabel, QStringLiteral("10Y"));

    StockChart day;
    day.hasOpen = true;
    day.open = 328.0;
    StockFundamentals funds;
    funds.hasPe = true;
    funds.pe = 36.61;
    funds.hasMarketCap = true;
    funds.marketCap = 4.67e12;
    funds.hasYield = true;
    funds.dividendYield = 0.0034;
    funds.hasEps = true;
    funds.eps = 8.74;
    const auto stats = stockQuoteStats(day, funds, true, 1.09, true, 53800000);
    QCOMPARE(stats.at(2).leftLabel, QStringLiteral("P/E"));
    QCOMPARE(stats.at(2).leftValue, QStringLiteral("36.61"));
    QCOMPARE(stats.at(2).rightValue, QStringLiteral("$4.7T"));
    QCOMPARE(stats.at(3).leftValue, QStringLiteral("8.74"));
    QCOMPARE(stats.at(3).rightValue, QStringLiteral("0.34%"));
    QCOMPARE(stats.at(4).leftValue, QStringLiteral("1.09"));
    QCOMPARE(stats.at(4).rightValue, QStringLiteral("53.8M"));

    const qint64 week = 7 * 86400;
    QVector<StockPoint> market;
    QVector<StockPoint> doubled;
    for (int i = 0; i <= 40; ++i) {
        market.append(StockPoint{now - (40 - i) * week, 100.0 + i});
        doubled.append(StockPoint{market.last().time, market.last().close * 2.0});
    }
    double beta = 0;
    QVERIFY(stockBeta(doubled, market, now, &beta));
    QVERIFY(qAbs(beta - 1.0) < 0.05);

    const auto chartBody = QJsonDocument::fromJson(QStringLiteral(
        R"({"chart":{"result":[{"meta":{"currency":"USD","symbol":"AAPL","shortName":"Apple Inc.","regularMarketPrice":319.97,"chartPreviousClose":328.21,"regularMarketDayHigh":328.93,"regularMarketDayLow":317.86,"regularMarketVolume":39606884,"fiftyTwoWeekHigh":344.57,"fiftyTwoWeekLow":225.95,"regularMarketOpen":328.00},"timestamp":[1,2,3,4],"indicators":{"quote":[{"close":[328.0,322.5,null,319.97],"open":[328.0,327.0,null,320.0],"high":[329.0,328.0,null,321.0],"low":[327.0,321.0,null,317.86],"volume":[100,200,null,300]}]}}],"error":null}})").toUtf8()).object();
    const StockChart chart = stockChartFromYahoo(chartBody, 0);
    QVERIFY(chart.ok);
    QCOMPARE(chart.symbol, QStringLiteral("AAPL"));
    QCOMPARE(chart.name, QStringLiteral("Apple Inc."));
    QCOMPARE(chart.price, 319.97);
    QCOMPARE(chart.previousClose, 328.21);
    QVERIFY(chart.change < 0);
    QVERIFY(chart.hasOpen);
    QCOMPARE(chart.open, 328.0);
    QVERIFY(chart.hasHigh);
    QCOMPARE(chart.high, 328.93);
    QVERIFY(chart.hasLow);
    QCOMPARE(chart.low, 317.86);
    QVERIFY(chart.hasVolume);
    QCOMPARE(chart.volume, qint64(39606884));
    QVERIFY(chart.hasWeek52High);
    QCOMPARE(chart.week52High, 344.57);
    QVERIFY(chart.hasWeek52Low);
    QCOMPARE(chart.week52Low, 225.95);
    QCOMPARE(chart.points.size(), 3);
    QCOMPARE(chart.points.at(0).close, 328.0);
    QCOMPARE(chart.points.at(1).close, 322.5);
    QCOMPARE(chart.points.at(2).close, 319.97);
    QCOMPARE(chart.points.at(0).time, qint64(1));
    QCOMPARE(chart.points.at(1).time, qint64(2));
    QCOMPARE(chart.points.at(2).time, qint64(4));
    QCOMPARE(chart.volumes, (QVector<qint64>{100, 200, 300}));
    QVERIFY(chart.extendedLabel.isEmpty());

    const auto sessionBody = QJsonDocument::fromJson(QStringLiteral(
        R"({"chart":{"result":[{"meta":{"currency":"USD","symbol":"AAPL","shortName":"Apple Inc.","regularMarketPrice":319.97,"chartPreviousClose":328.21,"hasPrePostMarketData":true,"fulldayPrice":318.55,"fulldayChange":-1.42,"fulldayChangePercent":-0.444,"currentTradingPeriod":{"pre":{"start":100,"end":200},"regular":{"start":200,"end":300},"post":{"start":300,"end":400}}},"timestamp":[1,2],"indicators":{"quote":[{"close":[319.97,318.55]}]}}],"error":null}})").toUtf8()).object();
    const StockChart pre = stockChartFromYahoo(sessionBody, 150);
    QCOMPARE(pre.extendedLabel, QStringLiteral("Pre-Market"));
    QVERIFY(pre.hasExtendedPrice);
    QCOMPARE(pre.extendedPrice, 318.55);
    QCOMPARE(formatStockExtended(pre), QStringLiteral("Pre-Market $318.55 -1.42 (-0.44%)"));
    const StockChart after = stockChartFromYahoo(sessionBody, 350);
    QCOMPARE(after.extendedLabel, QStringLiteral("After Hours"));
    QCOMPARE(formatStockExtended(after), QStringLiteral("After Hours $318.55 -1.42 (-0.44%)"));
    const StockChart regular = stockChartFromYahoo(sessionBody, 250);
    QVERIFY(regular.extendedLabel.isEmpty());
    QVERIFY(formatStockExtended(regular).isEmpty());

    const auto shel = QJsonDocument::fromJson(QStringLiteral(
        R"({"chart":{"result":[{"meta":{"currency":"GBp","symbol":"SHEL.L","shortName":"Shell PLC","regularMarketPrice":3494.5,"chartPreviousClose":3483.0,"hasPrePostMarketData":false,"fulldayPrice":3494.5,"fulldayChange":11.5,"fulldayChangePercent":0.33,"currentTradingPeriod":{"pre":{"start":100,"end":200},"regular":{"start":200,"end":300},"post":{"start":300,"end":400}}},"timestamp":[1],"indicators":{"quote":[{"close":[3494.5]}]}}],"error":null}})").toUtf8()).object();
    const StockChart london = stockChartFromYahoo(shel, 150);
    QVERIFY(london.extendedLabel.isEmpty());
    QVERIFY(formatStockExtended(london).isEmpty());

    const auto fundsBody = QJsonDocument::fromJson(QStringLiteral(
        R"({"timeseries":{"result":[{"meta":{"symbol":["AAPL"],"type":["trailingDividendYield"]},"trailingDividendYield":[{"dataValue":0.0033}]},{"meta":{"symbol":["AAPL"],"type":["trailingMarketCap"]},"trailingMarketCap":[{"reportedValue":{"raw":4669700046848.0,"fmt":"4.67T"}}]},{"meta":{"symbol":["AAPL"],"type":["trailingPeRatio"]},"trailingPeRatio":[{"reportedValue":{"raw":36.61,"fmt":"36.61"}}]},{"meta":{"symbol":["AAPL"],"type":["trailingDilutedEPS"]},"trailingDilutedEPS":[{"reportedValue":{"raw":8.74,"fmt":"8.74"}}]}],"error":null}})").toUtf8()).object();
    const StockFundamentals parsed = stockFundamentalsFromYahoo(fundsBody);
    QVERIFY(parsed.hasPe);
    QCOMPARE(parsed.pe, 36.61);
    QVERIFY(parsed.hasMarketCap);
    QCOMPARE(parsed.marketCap, 4669700046848.0);
    QVERIFY(parsed.hasYield);
    QCOMPARE(parsed.dividendYield, 0.0033);
    QVERIFY(parsed.hasEps);
    QCOMPARE(parsed.eps, 8.74);
    const StockFundamentals junk = stockFundamentalsFromYahoo(QJsonDocument::fromJson("not-json").object());
    QVERIFY(!junk.hasPe);
    QVERIFY(!junk.hasMarketCap);

    QVERIFY(!stockChartFromYahoo(QJsonDocument::fromJson(QStringLiteral(R"({"chart":{"result":null,"error":{"code":"Not Found"}}})").toUtf8()).object(), 0).ok);
    QVERIFY(!stockChartFromYahoo(QJsonDocument::fromJson("not-json").object(), 0).ok);

    Quote absent;
    Quote held;
    QHash<QString, Quote> quotes;
    if (quoteForShownRange(absent, QStringLiteral("1W"), 200.0, 4.5, QStringLiteral("USD"), &held))
        quotes.insert(QStringLiteral("ACME"), held);
    QJsonObject doc = emptyDoc(1);
    QJsonObject listed;
    listed.insert(QStringLiteral("symbol"), QStringLiteral("ACME"));
    QJsonArray watch;
    watch.append(listed);
    doc.insert(QStringLiteral("watchlist"), watch);
    const QLocale en(QLocale::English, QLocale::UnitedStates);
    const auto status = barStatus(doc, quotes, BarMedia(), BarMedia(), {}, en);
    const auto published = status.value(QStringLiteral("quotes")).toArray().first().toObject();
    QCOMPARE(published.value(QStringLiteral("symbol")).toString(), QStringLiteral("ACME"));
    QVERIFY(!published.contains(QStringLiteral("change")));
    QVERIFY(!published.contains(QStringLiteral("price")));
    QVERIFY(!QJsonDocument(status).toJson(QJsonDocument::Compact).contains("0.0%"));
    QVERIFY(!quotes.contains(QStringLiteral("ACME")));

    QVERIFY(quoteForShownRange(absent, QStringLiteral("1D"), 190.5, 1.24, QStringLiteral("USD"), &held));
    QVERIFY(held.ok);
    QCOMPARE(held.price, 190.5);
    QCOMPARE(held.percent, 1.24);
    QCOMPARE(held.currency, QStringLiteral("USD"));
    Quote kept;
    QVERIFY(quoteForShownRange(held, QStringLiteral("1M"), 210.0, 9.0, QStringLiteral("EUR"), &kept));
    QVERIFY(kept.ok);
    QCOMPARE(kept.price, 210.0);
    QCOMPARE(kept.percent, 1.24);
    QCOMPARE(kept.currency, QStringLiteral("EUR"));
}

void BuilderLauncherTests::stockSearchListsMatchesAndDeleteRemoves() {
    QVERIFY(stockLooksLikeSymbol(QStringLiteral("AAPL")));
    QVERIFY(stockLooksLikeSymbol(QStringLiteral("BRK.B")));
    QVERIFY(stockLooksLikeSymbol(QStringLiteral("^GSPC")));
    QVERIFY(!stockLooksLikeSymbol(QStringLiteral("apple inc")));
    QVERIFY(!stockLooksLikeSymbol(QString()));
    QVERIFY(!stockLooksLikeSymbol(QStringLiteral("TOOLONG12")));

    const auto quote = [](const QString &symbol, const QString &shortName, const QString &longName, const QString &exchange) {
        QJsonObject obj;
        obj.insert(QStringLiteral("symbol"), symbol);
        if (!shortName.isEmpty())
            obj.insert(QStringLiteral("shortname"), shortName);
        if (!longName.isEmpty())
            obj.insert(QStringLiteral("longname"), longName);
        if (!exchange.isEmpty())
            obj.insert(QStringLiteral("exchDisp"), exchange);
        return obj;
    };
    QJsonArray quotes;
    quotes.append(quote(QStringLiteral("aapl"), QStringLiteral("Apple Inc."), QStringLiteral("Apple Inc. Long"), QStringLiteral("NasdaqGS")));
    quotes.append(quote(QStringLiteral("AAPL"), QStringLiteral("dup"), {}, QStringLiteral("X")));
    quotes.append(quote(QStringLiteral("appl"), {}, QStringLiteral("Apple Hospitality"), QStringLiteral("NasdaqGS")));
    quotes.append(quote({}, QStringLiteral("blank"), {}, {}));
    QJsonObject shortField;
    shortField.insert(QStringLiteral("symbol"), QStringLiteral("xyz"));
    shortField.insert(QStringLiteral("shortName"), QStringLiteral("Short Name Field"));
    shortField.insert(QStringLiteral("exchange"), QStringLiteral("NYSE"));
    quotes.append(shortField);
    for (int index = 0; index < 6; ++index) {
        QJsonObject extra;
        extra.insert(QStringLiteral("symbol"), QStringLiteral("E%1").arg(index));
        extra.insert(QStringLiteral("shortname"), QStringLiteral("extra"));
        quotes.append(extra);
    }
    QJsonObject body;
    body.insert(QStringLiteral("quotes"), quotes);
    const auto hits = stockHitsFromYahoo(body);
    QCOMPARE(hits.size(), 8);
    QCOMPARE(hits.at(0).symbol, QStringLiteral("AAPL"));
    QCOMPARE(hits.at(0).name, QStringLiteral("Apple Inc."));
    QCOMPARE(hits.at(0).exchange, QStringLiteral("NasdaqGS"));
    QCOMPARE(hits.at(1).symbol, QStringLiteral("APPL"));
    QCOMPARE(hits.at(1).name, QStringLiteral("Apple Hospitality"));
    QCOMPARE(hits.at(2).symbol, QStringLiteral("XYZ"));
    QCOMPARE(hits.at(2).name, QStringLiteral("Short Name Field"));
    QCOMPARE(hits.at(2).exchange, QStringLiteral("NYSE"));
    QCOMPARE(hits.at(7).symbol, QStringLiteral("E4"));
    QCOMPARE(stockHitsFromYahoo(QJsonObject()).size(), 0);

    QStandardPaths::setTestModeEnabled(true);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QVERIFY(!dir.contains(QStringLiteral("/cdr/builder-launcher")));
    Backend backend;
    backend.loadDemo();
    backend.go(QStringLiteral("stocks"));
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), QStringLiteral("ACME"));
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("id")).toString(), QStringLiteral("NOPE"));
    backend.deleteSelection();
    QCOMPARE(backend.rows().size(), 1);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), QStringLiteral("NOPE"));
    backend.undo();
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), QStringLiteral("ACME"));

    backend.m_page = QStringLiteral("stock");
    backend.m_detailId = QStringLiteral("ACME");
    backend.rebuild();
    QCOMPARE(backend.page(), QStringLiteral("stock"));
    backend.deleteSelection();
    QCOMPARE(backend.page(), QStringLiteral("stocks"));
    QCOMPARE(backend.rows().size(), 1);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), QStringLiteral("NOPE"));
    QVERIFY(!backend.canForward());
    backend.back();
    QCOMPARE(backend.page(), QStringLiteral("home"));
    QVERIFY(backend.canForward());
    backend.forward();
    QCOMPARE(backend.page(), QStringLiteral("stocks"));
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), QStringLiteral("NOPE"));
    backend.undo();
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), QStringLiteral("ACME"));

    backend.setDraft(QStringLiteral("app"));
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("stock"));
    QVERIFY(backend.m_stockSearchTimer.isActive());
    backend.m_stockSearchTimer.stop();
    ++backend.m_stockSearchGen;

    QJsonArray found;
    found.append(quote(QStringLiteral("APPL"), {}, QStringLiteral("Apple Hospitality"), QStringLiteral("NasdaqGS")));
    found.append(quote(QStringLiteral("AAPL"), QStringLiteral("Apple Inc."), {}, QStringLiteral("NasdaqGS")));
    QJsonObject matches;
    matches.insert(QStringLiteral("quotes"), found);
    backend.setDraft(QStringLiteral("AAPL"));
    backend.m_stockSearchTimer.stop();
    ++backend.m_stockSearchGen;
    backend.applyStockSearch(matches);
    QCOMPARE(backend.rows().size(), 2);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("stock-hit"));
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("title")).toString(), QStringLiteral("AAPL"));
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("subtitle")).toString(), QStringLiteral("Apple Inc."));
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("trailing")).toString(), QStringLiteral("NasdaqGS"));
    QCOMPARE(backend.selected(), 1);
    QCOMPARE(backend.reorderCount(), 0);
    backend.moveRow(0, 1);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("title")).toString(), QStringLiteral("APPL"));
    const int before = backend.m_doc.value(QStringLiteral("watchlist")).toArray().size();
    backend.deleteSelection();
    QCOMPARE(backend.m_doc.value(QStringLiteral("watchlist")).toArray().size(), before);

    // The highlighted row is AAPL, the second match, so Enter must not take APPL.
    backend.submit();
    QCOMPARE(backend.draft(), QString());
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("stock"));
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), QStringLiteral("AAPL"));
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("subtitle")).toString(), QStringLiteral("Apple Inc."));

    backend.setDraft(QStringLiteral("AAPL"));
    backend.m_stockSearchTimer.stop();
    ++backend.m_stockSearchGen;
    backend.applyStockSearch(matches);
    backend.submit();
    QCOMPARE(backend.status(), QStringLiteral("AAPL is already on the list."));
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("stock"));
    QCOMPARE(backend.m_doc.value(QStringLiteral("watchlist")).toArray().size(), before + 1);

    QJsonArray full;
    for (int index = 0; index < 100; ++index) {
        QJsonObject item;
        item.insert(QStringLiteral("symbol"), QStringLiteral("S%1").arg(index));
        item.insert(QStringLiteral("name"), QStringLiteral("Name"));
        full.append(item);
    }
    backend.m_doc.insert(QStringLiteral("watchlist"), full);
    QVERIFY(!backend.addWatched(QStringLiteral("MSFT"), QStringLiteral("Microsoft"), QStringLiteral("NasdaqGS")));
    QCOMPARE(backend.status(), QStringLiteral("The watchlist is full."));
    QCOMPARE(backend.m_doc.value(QStringLiteral("watchlist")).toArray().size(), 100);
}

void BuilderLauncherTests::dragReordersOpenTasksNotesAndStocks() {
    QJsonObject doc = emptyDoc(1);
    doc = addTask(doc, QStringLiteral("shelved"), 100);
    const QString shelved = doc.value(QStringLiteral("items")).toArray().first().toObject().value(QStringLiteral("id")).toString();
    doc = toggleTask(doc, shelved, 200);
    doc = addTask(doc, QStringLiteral("one"), 1000);
    doc = addTask(doc, QStringLiteral("two"), 2000);
    doc = addTask(doc, QStringLiteral("three"), 3000);
    QCOMPARE(openTodos(doc).at(0).value(QStringLiteral("text")).toString(), QStringLiteral("three"));
    QCOMPARE(openTodos(doc).at(1).value(QStringLiteral("text")).toString(), QStringLiteral("two"));
    QCOMPARE(openTodos(doc).at(2).value(QStringLiteral("text")).toString(), QStringLiteral("one"));

    QCOMPARE(moveOpenTask(doc, 0, 0, 3900), doc);
    QCOMPARE(moveOpenTask(doc, -1, 0, 3900), doc);
    doc = moveOpenTask(doc, 0, 2, 4000);
    QCOMPARE(openTodos(doc).at(0).value(QStringLiteral("text")).toString(), QStringLiteral("two"));
    QCOMPARE(openTodos(doc).at(1).value(QStringLiteral("text")).toString(), QStringLiteral("one"));
    QCOMPARE(openTodos(doc).at(2).value(QStringLiteral("text")).toString(), QStringLiteral("three"));
    QCOMPARE(openTodos(doc).at(0).value(QStringLiteral("order")).toDouble(), 3999.0);
    QCOMPARE(openTodos(doc).at(0).value(QStringLiteral("orderedAt")).toDouble(), 4000.0);
    QCOMPARE(openTodos(doc).at(2).value(QStringLiteral("orderedAt")).toDouble(), 4000.0);
    QCOMPARE(doneTodos(doc).size(), 1);
    QCOMPARE(doneTodos(doc).first().value(QStringLiteral("text")).toString(), QStringLiteral("shelved"));
    QCOMPARE(doneTodos(doc).first().value(QStringLiteral("orderedAt")).toDouble(), 0.0);

    doc = addNote(doc, QStringLiteral("older"), 5000);
    doc = addNote(doc, QStringLiteral("newer"), 6000);
    QCOMPARE(noteTitle(notesOf(doc).at(0).value(QStringLiteral("text")).toString()), QStringLiteral("newer"));
    const QString olderId = notesOf(doc).at(1).value(QStringLiteral("id")).toString();
    doc = updateItemText(doc, olderId, QStringLiteral("# older"), 7000);
    QCOMPARE(noteTitle(notesOf(doc).at(0).value(QStringLiteral("text")).toString()), QStringLiteral("older"));
    QCOMPARE(noteTitle(notesOf(doc).at(1).value(QStringLiteral("text")).toString()), QStringLiteral("newer"));
    QCOMPARE(notesOf(doc).at(0).value(QStringLiteral("order")).toDouble(), 0.0);

    QCOMPARE(moveNotes(doc, 3, 0, 7900), doc);
    doc = moveNotes(doc, 0, 1, 8000);
    QCOMPARE(noteTitle(notesOf(doc).at(0).value(QStringLiteral("text")).toString()), QStringLiteral("newer"));
    QCOMPARE(noteTitle(notesOf(doc).at(1).value(QStringLiteral("text")).toString()), QStringLiteral("older"));
    QCOMPARE(notesOf(doc).at(0).value(QStringLiteral("order")).toDouble(), 7999.0);
    QCOMPARE(notesOf(doc).at(1).value(QStringLiteral("order")).toDouble(), 7998.0);
    QCOMPARE(notesOf(doc).at(0).value(QStringLiteral("orderedAt")).toDouble(), 8000.0);
    QCOMPARE(notesOf(doc).at(1).value(QStringLiteral("orderedAt")).toDouble(), 8000.0);
    QCOMPARE(openTodos(doc).at(0).value(QStringLiteral("orderedAt")).toDouble(), 4000.0);

    doc = addNote(doc, QStringLiteral("fresh"), 9000);
    QCOMPARE(noteTitle(notesOf(doc).at(0).value(QStringLiteral("text")).toString()), QStringLiteral("fresh"));
    QCOMPARE(noteTitle(notesOf(doc).at(1).value(QStringLiteral("text")).toString()), QStringLiteral("newer"));
    QCOMPARE(noteTitle(notesOf(doc).at(2).value(QStringLiteral("text")).toString()), QStringLiteral("older"));
    QCOMPARE(notesOf(doc).at(0).value(QStringLiteral("order")).toDouble(), 0.0);
    QCOMPARE(openTodos(doc).at(0).value(QStringLiteral("text")).toString(), QStringLiteral("two"));
    QCOMPARE(openTodos(doc).at(1).value(QStringLiteral("text")).toString(), QStringLiteral("one"));
    QCOMPARE(openTodos(doc).at(2).value(QStringLiteral("text")).toString(), QStringLiteral("three"));

    QJsonArray watch;
    const auto symbol = [](const char *name) {
        QJsonObject entry;
        entry.insert(QStringLiteral("symbol"), QString::fromLatin1(name));
        entry.insert(QStringLiteral("name"), QString::fromLatin1(name));
        return entry;
    };
    watch.append(symbol("AAA"));
    watch.append(symbol("BBB"));
    watch.append(symbol("CCC"));
    doc.insert(QStringLiteral("watchlist"), watch);
    QCOMPARE(moveWatch(doc, 0, 0, 8900), doc);
    QCOMPARE(moveWatch(doc, 2, 9, 8900), doc);
    doc = moveWatch(doc, 2, 0, 9000);
    const auto moved = doc.value(QStringLiteral("watchlist")).toArray();
    QCOMPARE(moved.at(0).toObject().value(QStringLiteral("symbol")).toString(), QStringLiteral("CCC"));
    QCOMPARE(moved.at(1).toObject().value(QStringLiteral("symbol")).toString(), QStringLiteral("AAA"));
    QCOMPARE(moved.at(2).toObject().value(QStringLiteral("symbol")).toString(), QStringLiteral("BBB"));
    QCOMPARE(doc.value(QStringLiteral("exportedAt")).toDouble(), 9000.0);
    QCOMPARE(moveWatch(doc, -1, 0, 9100), doc);
    QCOMPARE(openTodos(doc).at(0).value(QStringLiteral("text")).toString(), QStringLiteral("two"));

    QStandardPaths::setTestModeEnabled(true);
    const QString dir = QStandardPaths::writableLocation(QStandardPaths::AppDataLocation);
    QVERIFY(!dir.contains(QStringLiteral("/cdr/builder-launcher")));
    Backend backend;
    backend.loadDemo();
    backend.go(QStringLiteral("tasks"));
    QVERIFY(backend.reorderCount() >= 2);
    const QString first = backend.rows().at(0).toMap().value(QStringLiteral("id")).toString();
    const QString second = backend.rows().at(1).toMap().value(QStringLiteral("id")).toString();
    backend.toggleSelection();
    QCOMPARE(backend.reorderCount(), 0);
    backend.moveRow(0, 1);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("id")).toString(), first);
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("id")).toString(), second);
}

void BuilderLauncherTests::editKeepsTheTaskOpenOrDone() {
    QJsonObject doc = addTask(emptyDoc(1), QStringLiteral("buy screws"), 1000);
    const QString id = doc.value(QStringLiteral("items")).toArray().first().toObject().value(QStringLiteral("id")).toString();
    doc = addTask(doc, QStringLiteral("leave this"), 1100);
    const auto itemById = [](const QJsonObject &source, const QString &itemId) {
        for (const auto &value : source.value(QStringLiteral("items")).toArray()) {
            const auto item = value.toObject();
            if (item.value(QStringLiteral("id")).toString() == itemId)
                return item;
        }
        return QJsonObject();
    };
    const QString sibling = doc.value(QStringLiteral("items")).toArray().first().toObject().value(QStringLiteral("id")).toString();
    QVERIFY(sibling != id);

    doc = updateItemText(doc, id, QStringLiteral("buy bolts"), 3000);
    const auto open = itemById(doc, id);
    QCOMPARE(open.value(QStringLiteral("text")).toString(), QStringLiteral("buy bolts"));
    QVERIFY(open.value(QStringLiteral("completedAt")).isNull());
    QCOMPARE(open.value(QStringLiteral("updatedAt")).toDouble(), 3000.0);
    QCOMPARE(itemById(doc, sibling).value(QStringLiteral("text")).toString(), QStringLiteral("leave this"));
    QCOMPARE(itemById(doc, sibling).value(QStringLiteral("updatedAt")).toDouble(), 0.0);
    QVERIFY(itemById(doc, sibling).value(QStringLiteral("completedAt")).isNull());
    QCOMPARE(openTodos(doc).size(), 2);

    doc = toggleTask(doc, id, 4000);
    doc = updateItemText(doc, id, QStringLiteral("buy washers"), 5000);
    const auto done = itemById(doc, id);
    QCOMPARE(done.value(QStringLiteral("text")).toString(), QStringLiteral("buy washers"));
    QCOMPARE(done.value(QStringLiteral("completedAt")).toDouble(), 4000.0);
    QCOMPARE(done.value(QStringLiteral("updatedAt")).toDouble(), 5000.0);
    QCOMPARE(itemById(doc, sibling).value(QStringLiteral("text")).toString(), QStringLiteral("leave this"));
    QCOMPARE(itemById(doc, sibling).value(QStringLiteral("updatedAt")).toDouble(), 0.0);
    QCOMPARE(doneTodos(doc).size(), 1);
    QCOMPARE(openTodos(doc).size(), 1);
}

void BuilderLauncherTests::aiChatParsesSseAndJsonAndRefreshesOauth() {
    QStandardPaths::setTestModeEnabled(true);
    MockHttpServer server;
    QVERIFY(server.listen());

    QString observedSearchStatus;
    server.handler = [](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.path == QLatin1String("/api/ai/refresh")) {
            const auto body = QJsonDocument::fromJson(req.body).object();
            if (body.value(QStringLiteral("provider")).toString() == QLatin1String("XAI") &&
                body.value(QStringLiteral("refreshToken")).toString() == QLatin1String("xai-ref-1")) {
                QJsonObject tokens;
                tokens.insert(QStringLiteral("accessToken"), QStringLiteral("xai-access-fresh"));
                tokens.insert(QStringLiteral("refreshToken"), QStringLiteral("xai-ref-2"));
                tokens.insert(QStringLiteral("expiresAtEpochMs"),
                              double(QDateTime::currentMSecsSinceEpoch() + 3600LL * 1000));
                tokens.insert(QStringLiteral("account"), QStringLiteral("builder@x.ai"));
                res.body = QJsonDocument(tokens).toJson(QJsonDocument::Compact);
                return res;
            }
            res.status = 502;
            res.body = QByteArrayLiteral("{\"error\":\"OAuth refresh failed\"}");
            return res;
        }
        const auto plan = QJsonDocument::fromJson(req.body).object();
        const QString provider = plan.value(QStringLiteral("provider")).toString();
        if (provider == QLatin1String("GEMINI")) {
            res.contentType = QByteArrayLiteral("text/event-stream; charset=utf-8");
            res.chunks = {
                QByteArrayLiteral("event: search\ndata: {\"lines\":[\"Searching\",\"qt6\"]}\n\n"),
                QByteArrayLiteral("event: done\ndata: {\"text\":\"Qt 6 SSE reply\"}\n\n"),
            };
            return res;
        }
        if (provider == QLatin1String("MISTRAL")) {
            res.contentType = QByteArrayLiteral("application/json");
            res.body = QByteArrayLiteral("{\"text\":\"Mistral JSON reply\"}");
            return res;
        }
        if (provider == QLatin1String("DEEPSEEK")) {
            res.status = 400;
            res.contentType = QByteArrayLiteral("application/json");
            res.body = QByteArrayLiteral("{\"error\":\"Bad model\"}");
            return res;
        }
        res.contentType = QByteArrayLiteral("text/event-stream; charset=utf-8");
        res.body = QByteArray("event: done\ndata: {\"text\":\"Reply for ") + provider.toUtf8() + QByteArray("\"}\n\n");
        return res;
    };

    Backend backend;
    backend.loadDemo();
    backend.m_api = server.url();
    backend.m_includeAi = true;

    // 1. SSE streaming with search progress + re-entrancy guard + GEMINI provider
    QJsonObject settings;
    settings.insert(QStringLiteral("provider"), QStringLiteral("GEMINI"));
    settings.insert(QStringLiteral("apiKey"), QStringLiteral("gem-key"));
    settings.insert(QStringLiteral("model"), QStringLiteral("gemini-2.5-flash"));
    backend.m_doc.insert(QStringLiteral("settings"), settings);

    QObject::connect(&backend, &Backend::changed, &backend, [&] {
        if (backend.status().contains(QStringLiteral("Searching")))
            observedSearchStatus = backend.status();
    });

    backend.ask(QStringLiteral("What is Qt 6?"));
    QVERIFY(backend.asking());
    QCOMPARE(backend.status(), QStringLiteral("Thinking…"));
    // Re-entrancy guard must ignore concurrent ask while m_asking is true.
    backend.ask(QStringLiteral("ignored while asking"));
    QTRY_VERIFY_WITH_TIMEOUT(!backend.asking(), 3000);
    QCOMPARE(server.requests.size(), 1);
    QVERIFY(server.requests.at(0).headers.value(QStringLiteral("accept")).contains(QStringLiteral("text/event-stream")));
    QVERIFY(server.requests.at(0).headers.value(QStringLiteral("accept")).contains(QStringLiteral("application/json")));
    const auto geminiPlan = QJsonDocument::fromJson(server.requests.at(0).body).object();
    QCOMPARE(geminiPlan.value(QStringLiteral("base")).toString(),
             QStringLiteral("https://generativelanguage.googleapis.com/v1beta/openai"));
    QCOMPARE(observedSearchStatus, QStringLiteral("Searching  qt6"));
    QCOMPARE(backend.status(), QString());

    const auto firstThread = backend.m_doc.value(QStringLiteral("chats")).toArray().first().toObject();
    const QString firstThreadId = firstThread.value(QStringLiteral("id")).toString();
    QCOMPARE(firstThread.value(QStringLiteral("messages")).toArray().size(), 2);
    QCOMPARE(firstThread.value(QStringLiteral("messages")).toArray().at(1).toObject().value(QStringLiteral("content")).toString(),
             QStringLiteral("Qt 6 SSE reply"));
    QVERIFY(firstThread.value(QStringLiteral("updatedAt")).toDouble() >= firstThread.value(QStringLiteral("createdAt")).toDouble());

    // 2. JSON fallback on MISTRAL + new thread prepended and shown by go("chat")
    settings.insert(QStringLiteral("provider"), QStringLiteral("MISTRAL"));
    backend.m_doc.insert(QStringLiteral("settings"), settings);
    backend.m_detailId.clear();
    QTest::qWait(5);
    backend.ask(QStringLiteral("Hello Mistral"));
    QTRY_VERIFY_WITH_TIMEOUT(!backend.asking(), 3000);
    const auto mistralPlan = QJsonDocument::fromJson(server.requests.last().body).object();
    QCOMPARE(mistralPlan.value(QStringLiteral("base")).toString(), QStringLiteral("https://api.mistral.ai/v1"));
    const auto chatsAfterSecond = backend.m_doc.value(QStringLiteral("chats")).toArray();
    QCOMPARE(chatsAfterSecond.size(), 2);
    const QString newestThreadId = chatsAfterSecond.first().toObject().value(QStringLiteral("id")).toString();
    QVERIFY(newestThreadId != firstThreadId);
    QCOMPARE(chatsAfterSecond.first().toObject().value(QStringLiteral("messages")).toArray().at(1).toObject().value(QStringLiteral("content")).toString(),
             QStringLiteral("Mistral JSON reply"));

    // Navigating to chat clears m_detailId and must display the newest thread, not chats.last()!
    backend.go(QStringLiteral("chat"));
    QCOMPARE(backend.m_detailId, newestThreadId);
    QCOMPARE(backend.rows().last().toMap().value(QStringLiteral("title")).toString(), QStringLiteral("Mistral JSON reply"));

    // 3. DEEPSEEK provider + HTTP 400 JSON error does not save error as synced assistant message
    settings.insert(QStringLiteral("provider"), QStringLiteral("DEEPSEEK"));
    backend.m_doc.insert(QStringLiteral("settings"), settings);
    backend.ask(QStringLiteral("Test error"));
    QTRY_VERIFY_WITH_TIMEOUT(!backend.asking(), 3000);
    const auto deepseekPlan = QJsonDocument::fromJson(server.requests.last().body).object();
    QCOMPARE(deepseekPlan.value(QStringLiteral("base")).toString(), QStringLiteral("https://api.deepseek.com"));
    QCOMPARE(backend.status(), QStringLiteral("Bad model"));
    QCOMPARE(backend.rows().last().toMap().value(QStringLiteral("title")).toString(), QStringLiteral("Test error"));

    // 4. GENERIC / OLLAMA LAN connects directly on desktop + HERMES / GENERIC public HTTPS via Worker
    MockHttpServer lanOpenAi;
    QVERIFY(lanOpenAi.listen());
    int lanHits = 0;
    lanOpenAi.handler = [&](const MockHttpRequest &req) {
        ++lanHits;
        MockHttpResponse res;
        if (req.path == QLatin1String("/v1/chat/completions"))
            res.body = QByteArrayLiteral("{\"choices\":[{\"message\":{\"content\":\"Direct LAN OpenAI reply\"}}]}");
        return res;
    };
    QJsonObject genericLan;
    genericLan.insert(QStringLiteral("provider"), QStringLiteral("GENERIC"));
    genericLan.insert(QStringLiteral("hermesBaseUrl"), lanOpenAi.url());
    backend.m_doc.insert(QStringLiteral("settings"), genericLan);
    const int beforeLan = server.requests.size();
    backend.ask(QStringLiteral("LAN check"));
    QTRY_VERIFY_WITH_TIMEOUT(!backend.asking(), 3000);
    QCOMPARE(server.requests.size(), beforeLan);
    QCOMPARE(lanHits, 1);
    QCOMPARE(backend.rows().last().toMap().value(QStringLiteral("title")).toString(),
             QStringLiteral("Direct LAN OpenAI reply"));

    QJsonObject hermesPublic;
    hermesPublic.insert(QStringLiteral("provider"), QStringLiteral("HERMES"));
    hermesPublic.insert(QStringLiteral("hermesWebUrl"), QStringLiteral("https://hermes.example.com"));
    backend.m_doc.insert(QStringLiteral("settings"), hermesPublic);
    backend.ask(QStringLiteral("Hermes public"));
    QTRY_VERIFY_WITH_TIMEOUT(!backend.asking(), 3000);
    const auto hermesPlan = QJsonDocument::fromJson(server.requests.last().body).object();
    QCOMPARE(hermesPlan.value(QStringLiteral("kind")).toString(), QStringLiteral("hermes"));
    QCOMPARE(hermesPlan.value(QStringLiteral("base")).toString(), QStringLiteral("https://hermes.example.com"));
    QCOMPARE(hermesPlan.value(QStringLiteral("webUrl")).toString(), QStringLiteral("https://hermes.example.com"));

    QJsonObject genericPublic;
    genericPublic.insert(QStringLiteral("provider"), QStringLiteral("GENERIC"));
    genericPublic.insert(QStringLiteral("hermesBaseUrl"), QStringLiteral("https://llm.example.com/v1"));
    genericPublic.insert(QStringLiteral("apiKey"), QStringLiteral("gen-key"));
    backend.m_doc.insert(QStringLiteral("settings"), genericPublic);
    backend.ask(QStringLiteral("Generic public"));
    QTRY_VERIFY_WITH_TIMEOUT(!backend.asking(), 3000);
    const auto genericPlan = QJsonDocument::fromJson(server.requests.last().body).object();
    QCOMPARE(genericPlan.value(QStringLiteral("kind")).toString(), QStringLiteral("openai"));
    QCOMPARE(genericPlan.value(QStringLiteral("base")).toString(), QStringLiteral("https://llm.example.com/v1"));

    // 5. Expired XAI OAuth triggers POST /api/ai/refresh before chat and updates m_doc.settings
    QJsonObject xaiExpired;
    xaiExpired.insert(QStringLiteral("provider"), QStringLiteral("XAI"));
    xaiExpired.insert(QStringLiteral("oauthAccess"), QStringLiteral("xai-old-access"));
    xaiExpired.insert(QStringLiteral("oauthRefresh"), QStringLiteral("xai-ref-1"));
    xaiExpired.insert(QStringLiteral("oauthExpiresAtEpochMs"), double(QDateTime::currentMSecsSinceEpoch() - 5000));
    backend.m_doc.insert(QStringLiteral("settings"), xaiExpired);
    const int beforeXai = server.requests.size();
    backend.ask(QStringLiteral("Refresh me"));
    QTRY_VERIFY_WITH_TIMEOUT(!backend.asking(), 3000);
    QCOMPARE(server.requests.size(), beforeXai + 2);
    QCOMPARE(server.requests.at(beforeXai).path, QStringLiteral("/api/ai/refresh"));
    QCOMPARE(server.requests.at(beforeXai + 1).path, QStringLiteral("/api/ai/chat"));
    const auto xaiPlan = QJsonDocument::fromJson(server.requests.at(beforeXai + 1).body).object();
    QCOMPARE(xaiPlan.value(QStringLiteral("bearer")).toString(), QStringLiteral("xai-access-fresh"));
    QCOMPARE(xaiPlan.value(QStringLiteral("oauth")).toBool(), true);
    const auto savedSettings = backend.m_doc.value(QStringLiteral("settings")).toObject();
    QCOMPARE(savedSettings.value(QStringLiteral("oauthAccess")).toString(), QStringLiteral("xai-access-fresh"));
    QCOMPARE(savedSettings.value(QStringLiteral("oauthRefresh")).toString(), QStringLiteral("xai-ref-2"));
    QCOMPARE(savedSettings.value(QStringLiteral("oauthAccount")).toString(), QStringLiteral("builder@x.ai"));
}

void BuilderLauncherTests::habitsSlashBarDraftAndReminders() {
    QStandardPaths::setTestModeEnabled(true);
    QVERIFY(slashNames().contains(QStringLiteral("habits")));
    QCOMPARE(slashCommand(QStringLiteral("habits")), QStringLiteral("habits"));
    QCOMPARE(slashCommand(QStringLiteral("habit")), QStringLiteral("habits"));
    QCOMPARE(slashCommand(QStringLiteral("ha")), QStringLiteral("habits"));

    // habitSchedule uses habitMinuteLabel (12pm, 8:30am and 9pm) matching habits.js
    QCOMPARE(habitSchedule(parseHabit(QStringLiteral("daily at noon Vitamin D"))), QStringLiteral("daily at 12pm"));
    QCOMPARE(habitSchedule(parseHabit(QStringLiteral("meds 8:30am and 9pm"))), QStringLiteral("8:30am and 9pm"));
    QCOMPARE(habitSchedule(parseHabit(QStringLiteral("stretch daily"))), QStringLiteral("daily"));
    QCOMPARE(habitSchedule(parseHabit(QStringLiteral("water every 4 hours"))), QStringLiteral("every 4 hours"));

    Backend backend;
    backend.loadDemo();

    // handleBar accepts habits page
    QJsonObject barCmd;
    barCmd.insert(QStringLiteral("cmd"), QStringLiteral("open"));
    barCmd.insert(QStringLiteral("page"), QStringLiteral("habits"));
    backend.handleBar(barCmd);
    QCOMPARE(backend.page(), QStringLiteral("habits"));

    // Home pane 1 exposes "All habits" link row and allows adding a habit directly
    backend.go(QStringLiteral("home"));
    backend.nudgeHomePane(-80);
    QCOMPARE(backend.homePane(), 1);
    const int beforeHomeAddHabits = backend.m_doc.value(QStringLiteral("habits")).toArray().size();
    backend.setDraft(QStringLiteral("Change furnace filter every month"));
    backend.submit();
    QCOMPARE(backend.draft(), QString());
    QCOMPARE(backend.m_doc.value(QStringLiteral("habits")).toArray().size(), beforeHomeAddHabits + 1);
    QCOMPARE(backend.m_doc.value(QStringLiteral("habits")).toArray().first().toObject().value(QStringLiteral("name")).toString(),
             QStringLiteral("Change furnace filter"));
    int allHabitsIdx = -1;
    for (int i = 0; i < backend.rows().size(); ++i) {
        const auto row = backend.rows().at(i).toMap();
        if (row.value(QStringLiteral("id")).toString() == QLatin1String("habits") &&
            row.value(QStringLiteral("kind")).toString() == QLatin1String("link")) {
            allHabitsIdx = i;
            break;
        }
    }
    QVERIFY(allHabitsIdx >= 0);
    backend.moveSelection(allHabitsIdx - backend.selected());
    backend.activateSelection();
    QCOMPARE(backend.page(), QStringLiteral("habits"));

    // Submitting a habit clears draft() and emits changed()
    backend.setDraft(QStringLiteral("daily at noon Vitamin D"));
    QSignalSpy changedSpy(&backend, &Backend::changed);
    backend.submit();
    QCOMPARE(backend.draft(), QString());
    QVERIFY(changedSpy.count() > 0);
    QCOMPARE(backend.m_doc.value(QStringLiteral("habits")).toArray().size(), 2);

    // setHabitReminders and setHabitSound bump exportedAt
    backend.m_doc.insert(QStringLiteral("exportedAt"), 100.0);
    backend.setHabitReminders(false);
    QVERIFY(backend.m_doc.value(QStringLiteral("exportedAt")).toDouble() > 100.0);
    backend.m_doc.insert(QStringLiteral("exportedAt"), 200.0);
    backend.setHabitSound(QStringLiteral("OFF"));
    QVERIFY(backend.m_doc.value(QStringLiteral("exportedAt")).toDouble() > 200.0);

    // Firing a due habit reminder NEVER mutates m_doc, m_undo, or m_dirty!
    QJsonObject habitDoc = emptyDoc(1000);
    QJsonObject h = parseHabit(QStringLiteral("stretch daily"));
    h.insert(QStringLiteral("id"), QStringLiteral("h1"));
    h.insert(QStringLiteral("createdAt"), double(QDateTime::currentMSecsSinceEpoch() - 24LL * 3600 * 1000));
    h.insert(QStringLiteral("updatedAt"), 1000.0);
    h.insert(QStringLiteral("enabled"), true);
    h.insert(QStringLiteral("times"), QJsonArray{0}); // midnight = always due today
    habitDoc.insert(QStringLiteral("habits"), QJsonArray{h});
    // Explicitly leave settings.habitSound unset (the old bug wrote "PULSE" into m_doc!)
    QJsonObject remSettings;
    remSettings.insert(QStringLiteral("habitReminders"), true);
    habitDoc.insert(QStringLiteral("settings"), remSettings);

    backend.m_doc = habitDoc;
    backend.m_undo.clear();
    backend.m_dirty = false;
    backend.m_habitReminded.clear();
    backend.m_alertId.clear();
    const QJsonObject docBefore = backend.m_doc;
    backend.checkAlarms();
    QVERIFY(!backend.m_habitReminded.isEmpty());
    QCOMPARE(backend.m_doc, docBefore);
    QVERIFY(backend.m_undo.isEmpty());
    QVERIFY(!backend.dirty());

    // Firing a due alarm updates lastFiredAt without pushing onto m_undo
    const QDateTime oneMinAgo = QDateTime::currentDateTime().addSecs(-60);
    QJsonObject alarm;
    alarm.insert(QStringLiteral("id"), QStringLiteral("a1"));
    alarm.insert(QStringLiteral("hour"), oneMinAgo.time().hour());
    alarm.insert(QStringLiteral("minute"), oneMinAgo.time().minute());
    alarm.insert(QStringLiteral("enabled"), true);
    alarm.insert(QStringLiteral("label"), QStringLiteral("Stand up"));
    alarm.insert(QStringLiteral("days"), QJsonArray{});
    alarm.insert(QStringLiteral("snoozeUntil"), QJsonValue(QJsonValue::Null));
    alarm.insert(QStringLiteral("lastFiredAt"), QJsonValue(QJsonValue::Null));
    alarm.insert(QStringLiteral("updatedAt"), 1000.0);
    QJsonObject alarmDoc = emptyDoc(1000);
    alarmDoc.insert(QStringLiteral("alarms"), QJsonArray{alarm});
    backend.m_doc = alarmDoc;
    backend.m_undo.clear();
    backend.m_alertId.clear();
    backend.checkAlarms();
    QCOMPARE(backend.m_alertId, QStringLiteral("a1"));
    QVERIFY(backend.m_undo.isEmpty());
    QVERIFY(backend.m_doc.value(QStringLiteral("alarms")).toArray().first().toObject().value(QStringLiteral("lastFiredAt")).toDouble() > 0);
}

void BuilderLauncherTests::authSyncSignOutRefreshQueueAndAiStrip() {
    QStandardPaths::setTestModeEnabled(true);
    MockHttpServer server;
    QVERIFY(server.listen());

    int refreshCalls = 0;
    bool failRefreshWith401 = false;
    bool failPushWith500 = false;

    server.handler = [&](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.path == QLatin1String("/api/auth/logout")) {
            res.body = QByteArrayLiteral("{\"ok\":true}");
            return res;
        }
        if (req.path == QLatin1String("/api/auth/signup")) {
            res.body = QByteArrayLiteral("{\"email\":\"new@example.com\",\"token\":\"tok-new\",\"refreshToken\":\"ref-new\"}");
            return res;
        }
        if (req.path == QLatin1String("/api/waitlist")) {
            res.body = QByteArrayLiteral("{\"ok\":true}");
            return res;
        }
        if (req.path == QLatin1String("/api/auth/refresh")) {
            ++refreshCalls;
            if (failRefreshWith401) {
                res.status = 401;
                res.body = QByteArrayLiteral("{\"error\":\"Invalid refresh token\"}");
                return res;
            }
            res.body = QByteArrayLiteral("{\"token\":\"tok-fresh\",\"refreshToken\":\"ref-fresh\"}");
            return res;
        }
        if (req.path == QLatin1String("/api/test1") || req.path == QLatin1String("/api/test2")) {
            if (req.headers.value(QStringLiteral("authorization")) != QLatin1String("Bearer tok-fresh")) {
                res.status = 401;
                res.body = QByteArrayLiteral("{\"error\":\"Expired\"}");
                return res;
            }
            res.body = QByteArrayLiteral("{\"ok\":true}");
            return res;
        }
        if (req.path == QLatin1String("/api/vault") && req.method == QLatin1String("PUT")) {
            if (failPushWith500) {
                res.status = 500;
                res.body = QByteArrayLiteral("{\"error\":\"Server down\"}");
                return res;
            }
            const auto sent = QJsonDocument::fromJson(req.body).object().value(QStringLiteral("document")).toObject();
            // Simulate server dropping local lastCheckedAt on shows
            auto echoed = sent;
            auto pods = echoed.value(QStringLiteral("podcasts")).toObject();
            QJsonArray shows;
            for (const auto &v : pods.value(QStringLiteral("shows")).toArray()) {
                auto show = v.toObject();
                show.remove(QStringLiteral("lastCheckedAt"));
                shows.append(show);
            }
            pods.insert(QStringLiteral("shows"), shows);
            echoed.insert(QStringLiteral("podcasts"), pods);
            QJsonObject out;
            out.insert(QStringLiteral("revision"), 42);
            out.insert(QStringLiteral("document"), echoed);
            res.body = QJsonDocument(out).toJson(QJsonDocument::Compact);
            return res;
        }
        if (req.path == QLatin1String("/api/vault") && req.method == QLatin1String("GET")) {
            if (req.headers.value(QStringLiteral("authorization")) != QLatin1String("Bearer tok-fresh")) {
                res.status = 401;
                res.body = QByteArrayLiteral("{\"error\":\"Expired\"}");
                return res;
            }
            res.body = QByteArrayLiteral("{\"document\":null}");
            return res;
        }
        res.body = QByteArrayLiteral("{}");
        return res;
    };

    Backend backend;
    backend.m_api = server.url();
    backend.m_email = QStringLiteral("user@example.com");
    backend.m_token = QStringLiteral("tok-old");
    backend.m_refresh = QStringLiteral("ref-old");

    // 1. signOut sends saved Bearer token to /api/auth/logout
    backend.signOut();
    QTRY_COMPARE_WITH_TIMEOUT(server.requests.size(), 1, 2000);
    QCOMPARE(server.requests.last().path, QStringLiteral("/api/auth/logout"));
    QCOMPARE(server.requests.last().headers.value(QStringLiteral("authorization")), QStringLiteral("Bearer tok-old"));
    QCOMPARE(QJsonDocument::fromJson(server.requests.last().body).object().value(QStringLiteral("refreshToken")).toString(),
             QStringLiteral("ref-old"));
    QVERIFY(backend.m_token.isEmpty());
    QVERIFY(backend.m_refresh.isEmpty());

    // 2. signUp and joinWaitlist must NOT send stale m_token
    backend.m_token = QStringLiteral("stale-token");
    const int beforeWait = server.requests.size();
    backend.joinWaitlist(QStringLiteral("wait@example.com"));
    QTRY_COMPARE_WITH_TIMEOUT(server.requests.size(), beforeWait + 1, 2000);
    QCOMPARE(server.requests.last().path, QStringLiteral("/api/waitlist"));
    QVERIFY(!server.requests.last().headers.contains(QStringLiteral("authorization")));

    const int beforeSignup = server.requests.size();
    backend.signUp(QStringLiteral("new@example.com"), QStringLiteral("pw"), QStringLiteral("timetobuild"));
    QTRY_VERIFY_WITH_TIMEOUT(server.requests.size() >= beforeSignup + 1, 2000);
    QCOMPARE(server.requests.at(beforeSignup).path, QStringLiteral("/api/auth/signup"));
    QVERIFY(!server.requests.at(beforeSignup).headers.contains(QStringLiteral("authorization")));
    // Let any post-signup pull settle
    QTRY_VERIFY_WITH_TIMEOUT(!backend.syncing(), 2000);

    // 3. push() strips AI creds when !m_includeAi, preserves local lastCheckedAt, respects quiet flag
    backend.m_token = QStringLiteral("tok-fresh");
    backend.m_refresh = QStringLiteral("ref-fresh");
    backend.m_includeAi = false;
    backend.m_doc = vaultWithShow(9876);
    QJsonObject settings;
    settings.insert(QStringLiteral("weatherPlace"), QStringLiteral("Austin"));
    settings.insert(QStringLiteral("apiKey"), QStringLiteral("secret-key"));
    settings.insert(QStringLiteral("oauthAccess"), QStringLiteral("secret-access"));
    settings.insert(QStringLiteral("oauthRefresh"), QStringLiteral("secret-refresh"));
    settings.insert(QStringLiteral("oauthAccount"), QStringLiteral("a@b.com"));
    settings.insert(QStringLiteral("oauthExpiresAtEpochMs"), 9999999.0);
    backend.m_doc.insert(QStringLiteral("settings"), settings);
    backend.m_status = QStringLiteral("Playing.");
    const int beforePush = server.requests.size();
    backend.push(true); // quiet push
    QTRY_VERIFY_WITH_TIMEOUT(!backend.syncing(), 2000);
    int putIndex = -1;
    for (int i = beforePush; i < server.requests.size(); ++i) {
        if (server.requests.at(i).path == QLatin1String("/api/vault") &&
            server.requests.at(i).method == QLatin1String("PUT")) {
            putIndex = i;
            break;
        }
    }
    QVERIFY(putIndex >= 0);
    const auto uploadedSettings = QJsonDocument::fromJson(server.requests.at(putIndex).body)
                                      .object()
                                      .value(QStringLiteral("document"))
                                      .toObject()
                                      .value(QStringLiteral("settings"))
                                      .toObject();
    QCOMPARE(uploadedSettings.value(QStringLiteral("weatherPlace")).toString(), QStringLiteral("Austin"));
    QVERIFY(!uploadedSettings.contains(QStringLiteral("apiKey")));
    QVERIFY(!uploadedSettings.contains(QStringLiteral("oauthAccess")));
    QVERIFY(!uploadedSettings.contains(QStringLiteral("oauthRefresh")));
    QVERIFY(!uploadedSettings.contains(QStringLiteral("oauthAccount")));
    QVERIFY(!uploadedSettings.contains(QStringLiteral("oauthExpiresAtEpochMs")));
    // Quiet push must NOT overwrite status with "Synced." and MUST preserve lastCheckedAt
    QCOMPARE(backend.status(), QStringLiteral("Playing."));
    QCOMPARE(showCheckedAt(backend.m_doc), 9876.0);

    // Non-quiet push with m_includeAi = true includes apiKey and sets "Synced."
    backend.m_includeAi = true;
    backend.m_doc.insert(QStringLiteral("settings"), settings);
    const int beforePush2 = server.requests.size();
    backend.push(false);
    QTRY_VERIFY_WITH_TIMEOUT(!backend.syncing(), 2000);
    int putIndex2 = -1;
    for (int i = beforePush2; i < server.requests.size(); ++i) {
        if (server.requests.at(i).path == QLatin1String("/api/vault") &&
            server.requests.at(i).method == QLatin1String("PUT")) {
            putIndex2 = i;
            break;
        }
    }
    QVERIFY(putIndex2 >= 0);
    const auto uploadedSettings2 = QJsonDocument::fromJson(server.requests.at(putIndex2).body)
                                       .object()
                                       .value(QStringLiteral("document"))
                                       .toObject()
                                       .value(QStringLiteral("settings"))
                                       .toObject();
    QCOMPARE(uploadedSettings2.value(QStringLiteral("apiKey")).toString(), QStringLiteral("secret-key"));
    QCOMPARE(backend.status(), QStringLiteral("Synced."));

    // 4. applyRemote() sets m_dirty = true and saves vault BEFORE push(quiet), and guards "Synced." on quiet pull
    failPushWith500 = true;
    backend.m_doc = addTask(emptyDoc(100), QStringLiteral("local task"), 200);
    backend.m_dirty = false;
    const auto remoteDifferent = addTask(emptyDoc(100), QStringLiteral("remote task"), 300);
    backend.applyRemote(remoteDifferent, true, true);
    QVERIFY(backend.dirty());
    QTRY_VERIFY_WITH_TIMEOUT(!backend.syncing(), 2000);
    {
        QFile vaultFile(deskDataDir() + QStringLiteral("/vault.json"));
        QVERIFY(vaultFile.open(QIODevice::ReadOnly));
        const auto stored = QJsonDocument::fromJson(vaultFile.readAll()).object();
        QCOMPARE(stored.value(QStringLiteral("dirty")).toBool(), true);
        QCOMPARE(stored.value(QStringLiteral("document")).toObject().value(QStringLiteral("items")).toArray().size(), 2);
        // writePrivate() sets owner-only permissions
        const auto perms = QFileInfo(vaultFile).permissions();
        QVERIFY(perms.testFlag(QFileDevice::ReadOwner));
        QVERIFY(perms.testFlag(QFileDevice::WriteOwner));
        QVERIFY(!perms.testFlag(QFileDevice::ReadGroup));
        QVERIFY(!perms.testFlag(QFileDevice::WriteGroup));
        QVERIFY(!perms.testFlag(QFileDevice::ReadOther));
        QVERIFY(!perms.testFlag(QFileDevice::WriteOther));
    }
    failPushWith500 = false;

    // Quiet applyRemote with remote changes must NOT overwrite status with "Synced."
    backend.m_doc = emptyDoc(100);
    backend.m_dirty = false;
    backend.m_status = QStringLiteral("Playing.");
    backend.applyRemote(remoteDifferent, true, true);
    QCOMPARE(backend.status(), QStringLiteral("Playing."));

    // 5. Concurrent 401 refresh race: two requests fail 401, only ONE refresh fires, both replay and succeed!
    refreshCalls = 0;
    backend.m_token = QStringLiteral("tok-expired");
    backend.m_refresh = QStringLiteral("ref-valid");
    int done1 = 0;
    int done2 = 0;
    QString err1, err2;
    backend.api(QStringLiteral("GET"), QStringLiteral("/api/test1"), {}, true, [&](QJsonObject body, QString err) {
        err1 = err;
        done1 = body.value(QStringLiteral("ok")).toBool() ? 1 : -1;
    });
    backend.api(QStringLiteral("GET"), QStringLiteral("/api/test2"), {}, true, [&](QJsonObject body, QString err) {
        err2 = err;
        done2 = body.value(QStringLiteral("ok")).toBool() ? 1 : -1;
    });
    QTRY_VERIFY_WITH_TIMEOUT(done1 != 0 && done2 != 0, 3000);
    QCOMPARE(err1, QString());
    QCOMPARE(err2, QString());
    QCOMPARE(done1, 1);
    QCOMPARE(done2, 1);
    QCOMPARE(refreshCalls, 1);
    QCOMPARE(backend.m_token, QStringLiteral("tok-fresh"));
    QCOMPARE(backend.m_refresh, QStringLiteral("ref-fresh"));

    // 6. Refresh returning 401 clears token & refresh, keeps email, saves session, surfaces expiry message
    failRefreshWith401 = true;
    backend.m_email = QStringLiteral("keepme@example.com");
    backend.m_token = QStringLiteral("tok-expired");
    backend.m_refresh = QStringLiteral("ref-dead");
    QString expiredErr;
    backend.api(QStringLiteral("GET"), QStringLiteral("/api/vault"), {}, true, [&](QJsonObject, QString err) {
        expiredErr = err;
    });
    QTRY_VERIFY_WITH_TIMEOUT(!expiredErr.isEmpty(), 3000);
    QCOMPARE(expiredErr, QStringLiteral("Session expired. Sign in again."));
    QCOMPARE(backend.status(), QStringLiteral("Session expired. Sign in again."));
    QVERIFY(backend.m_token.isEmpty());
    QVERIFY(backend.m_refresh.isEmpty());
    QCOMPARE(backend.email(), QStringLiteral("keepme@example.com"));
    {
        QFile sessionFile(deskDataDir() + QStringLiteral("/session.json"));
        QVERIFY(sessionFile.open(QIODevice::ReadOnly));
        const auto saved = QJsonDocument::fromJson(sessionFile.readAll()).object();
        QCOMPARE(saved.value(QStringLiteral("email")).toString(), QStringLiteral("keepme@example.com"));
        QCOMPARE(saved.value(QStringLiteral("token")).toString(), QString());
        QCOMPARE(saved.value(QStringLiteral("refreshToken")).toString(), QString());
        const auto perms = QFileInfo(sessionFile).permissions();
        QVERIFY(!perms.testFlag(QFileDevice::ReadGroup));
        QVERIFY(!perms.testFlag(QFileDevice::ReadOther));
    }
}

void BuilderLauncherTests::noteCoalescingAndFullStampUndo() {
    QStandardPaths::setTestModeEnabled(true);
    Backend backend;
    backend.loadDemo();
    const auto notes = notesOf(backend.m_doc);
    QVERIFY(!notes.isEmpty());
    const QString noteId = notes.first().value(QStringLiteral("id")).toString();
    const QString initialText = notes.first().value(QStringLiteral("text")).toString();

    backend.m_page = QStringLiteral("note");
    backend.m_detailId = noteId;
    backend.m_detail = initialText;
    backend.saveVault();
    backend.m_undo.clear();
    backend.setComposing(true);

    // 5 consecutive keystrokes coalesce into 1 undo entry and debounce disk writes
    const QStringList steps = {initialText + QStringLiteral("\na"), initialText + QStringLiteral("\nab"),
                               initialText + QStringLiteral("\nabc"), initialText + QStringLiteral("\nabcd"),
                               initialText + QStringLiteral("\nabcde")};
    for (const QString &step : steps)
        backend.saveDetail(step);
    QCOMPARE(backend.m_undo.size(), 1);
    QVERIFY(backend.m_noteSaveTimer.isActive());
    QVERIFY(backend.m_vaultPending);
    {
        // Disk still has the pre-edit snapshot until debounce or focus loss flushes it
        QFile vaultFile(deskDataDir() + QStringLiteral("/vault.json"));
        QVERIFY(vaultFile.open(QIODevice::ReadOnly));
        const auto stored = QJsonDocument::fromJson(vaultFile.readAll()).object().value(QStringLiteral("document")).toObject();
        QCOMPARE(findById(stored.value(QStringLiteral("items")).toArray(), noteId).value(QStringLiteral("text")).toString(),
                 initialText);
    }

    // Leaving focus flushes the pending disk save and closes the coalescing burst
    backend.setComposing(false);
    QVERIFY(!backend.m_vaultPending);
    QVERIFY(!backend.m_noteSaveTimer.isActive());
    {
        QFile vaultFile(deskDataDir() + QStringLiteral("/vault.json"));
        QVERIFY(vaultFile.open(QIODevice::ReadOnly));
        const auto stored = QJsonDocument::fromJson(vaultFile.readAll()).object().value(QStringLiteral("document")).toObject();
        QCOMPARE(findById(stored.value(QStringLiteral("items")).toArray(), noteId).value(QStringLiteral("text")).toString(),
                 steps.last());
    }

    // Single undo restores the pre-edit text
    backend.undo();
    QCOMPARE(findById(backend.m_doc.value(QStringLiteral("items")).toArray(), noteId).value(QStringLiteral("text")).toString(),
             initialText);

    // stampUndo() full entity & tombstone coverage across sync merges
    // 1. Alarms: toggle undo + add undo
    QJsonObject base = emptyDoc(100);
    base = addAlarms(base, parseAlarmInputs(QStringLiteral("7:30 stand up")), 200);
    const QString alarmId = base.value(QStringLiteral("alarms")).toArray().first().toObject().value(QStringLiteral("id")).toString();
    const QJsonObject toggledAlarm = toggleAlarm(base, alarmId, 300);
    const QJsonObject undoneAlarm = stampUndo(toggledAlarm, base, 300);
    QVERIFY(undoneAlarm.value(QStringLiteral("exportedAt")).toDouble() > 300.0);
    for (const auto &merged : {mergeDocs(undoneAlarm, toggledAlarm), mergeDocs(toggledAlarm, undoneAlarm)})
        QCOMPARE(findById(merged.value(QStringLiteral("alarms")).toArray(), alarmId).value(QStringLiteral("enabled")).toBool(), true);

    const QJsonObject addedAlarm = addAlarms(base, parseAlarmInputs(QStringLiteral("9:00 stretch")), 400);
    const QJsonObject undoneAddAlarm = stampUndo(addedAlarm, base, 400);
    for (const auto &merged : {mergeDocs(undoneAddAlarm, addedAlarm), mergeDocs(addedAlarm, undoneAddAlarm)})
        QCOMPARE(merged.value(QStringLiteral("alarms")).toArray().size(), 1);

    // 2. Habits & habitMarks: edit undo + first check undo + add undo
    QJsonObject withHabit = addHabit(emptyDoc(100), parseHabit(QStringLiteral("stretch daily")), 200);
    const QString habitId = withHabit.value(QStringLiteral("habits")).toArray().first().toObject().value(QStringLiteral("id")).toString();
    const QJsonObject editedHabit = updateHabit(withHabit, habitId, parseHabit(QStringLiteral("stretch daily at 9pm")), 300);
    const QJsonObject undoneHabitEdit = stampUndo(editedHabit, withHabit, 300);
    for (const auto &merged : {mergeDocs(undoneHabitEdit, editedHabit), mergeDocs(editedHabit, undoneHabitEdit)})
        QCOMPARE(findById(merged.value(QStringLiteral("habits")).toArray(), habitId).value(QStringLiteral("times")).toArray().first().toInt(),
                 8 * 60);

    const qint64 slot = 1700000000000LL;
    const QJsonObject checkedHabit = toggleHabit(withHabit, habitId, slot, 400);
    QVERIFY(habitDone(checkedHabit, habitId, slot));
    const QJsonObject undoneHabitCheck = stampUndo(checkedHabit, withHabit, 400);
    for (const auto &merged : {mergeDocs(undoneHabitCheck, checkedHabit), mergeDocs(checkedHabit, undoneHabitCheck)})
        QVERIFY(!habitDone(merged, habitId, slot));

    const QJsonObject addedHabit = addHabit(withHabit, parseHabit(QStringLiteral("walk daily")), 500);
    const QJsonObject undoneAddHabit = stampUndo(addedHabit, withHabit, 500);
    for (const auto &merged : {mergeDocs(undoneAddHabit, addedHabit), mergeDocs(addedHabit, undoneAddHabit)})
        QCOMPARE(merged.value(QStringLiteral("habits")).toArray().size(), 1);

    // 3. Watchlist: delete undo & add undo via deletedWatchAt
    QJsonObject watchDoc = emptyDoc(100);
    QJsonObject aapl;
    aapl.insert(QStringLiteral("symbol"), QStringLiteral("AAPL"));
    aapl.insert(QStringLiteral("name"), QStringLiteral("Apple"));
    aapl.insert(QStringLiteral("addedAt"), 200.0);
    watchDoc.insert(QStringLiteral("watchlist"), QJsonArray{aapl});
    QJsonObject watchRemoved = watchDoc;
    watchRemoved.insert(QStringLiteral("watchlist"), QJsonArray{});
    watchRemoved.insert(QStringLiteral("deletedWatchAt"), QJsonObject{{QStringLiteral("AAPL"), 300.0}});
    watchRemoved = touchExported(watchRemoved, 300);
    const QJsonObject undoneWatchDelete = stampUndo(watchRemoved, watchDoc, 300);
    for (const auto &merged : {mergeDocs(undoneWatchDelete, watchRemoved), mergeDocs(watchRemoved, undoneWatchDelete)})
        QCOMPARE(merged.value(QStringLiteral("watchlist")).toArray().size(), 1);

    const QJsonObject undoneWatchAdd = stampUndo(watchDoc, emptyDoc(100), 400);
    for (const auto &merged : {mergeDocs(undoneWatchAdd, watchDoc), mergeDocs(watchDoc, undoneWatchAdd)})
        QCOMPARE(merged.value(QStringLiteral("watchlist")).toArray().size(), 0);

    // 4. Podcasts: unsubscribe undo & subscribe undo via podcasts.deletedShowAt
    QJsonObject showDoc = vaultWithShow(0);
    QJsonObject showRemoved = showDoc;
    auto podsRemoved = showRemoved.value(QStringLiteral("podcasts")).toObject();
    podsRemoved.insert(QStringLiteral("shows"), QJsonArray{});
    podsRemoved.insert(QStringLiteral("deletedShowAt"), QJsonObject{{QStringLiteral("https://example.com/a"), 2000.0}});
    showRemoved.insert(QStringLiteral("podcasts"), podsRemoved);
    showRemoved = touchExported(showRemoved, 2000);
    const QJsonObject undoneShowDelete = stampUndo(showRemoved, showDoc, 2000);
    for (const auto &merged : {mergeDocs(undoneShowDelete, showRemoved), mergeDocs(showRemoved, undoneShowDelete)})
        QCOMPARE(merged.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray().size(), 1);

    const QJsonObject undoneShowAdd = stampUndo(showDoc, emptyDoc(100), 2100);
    for (const auto &merged : {mergeDocs(undoneShowAdd, showDoc), mergeDocs(showDoc, undoneShowAdd)})
        QCOMPARE(merged.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray().size(), 0);

    // 5. Reads & Videos: delete undo & add undo via deletedAt
    QJsonObject readDoc = emptyDoc(100);
    auto reads = readDoc.value(QStringLiteral("reads")).toObject();
    reads.insert(QStringLiteral("articles"),
                 QJsonArray{QJsonObject{{QStringLiteral("id"), QStringLiteral("r1")},
                                        {QStringLiteral("title"), QStringLiteral("Post")},
                                        {QStringLiteral("addedAt"), 200.0}}});
    readDoc.insert(QStringLiteral("reads"), reads);
    QJsonObject readRemoved = readDoc;
    auto readsDel = readRemoved.value(QStringLiteral("reads")).toObject();
    readsDel.insert(QStringLiteral("articles"), QJsonArray{});
    readsDel.insert(QStringLiteral("deletedAt"), QJsonObject{{QStringLiteral("r1"), 300.0}});
    readsDel.insert(QStringLiteral("deletedIds"), QJsonArray{QStringLiteral("r1")});
    readRemoved.insert(QStringLiteral("reads"), readsDel);
    const QJsonObject undoneReadDelete = stampUndo(readRemoved, readDoc, 300);
    for (const auto &merged : {mergeDocs(undoneReadDelete, readRemoved), mergeDocs(readRemoved, undoneReadDelete)})
        QCOMPARE(merged.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray().size(), 1);

    const QJsonObject undoneReadAdd = stampUndo(readDoc, emptyDoc(100), 400);
    for (const auto &merged : {mergeDocs(undoneReadAdd, readDoc), mergeDocs(readDoc, undoneReadAdd)})
        QCOMPARE(merged.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray().size(), 0);

    QJsonObject videoDoc = emptyDoc(100);
    auto videos = videoDoc.value(QStringLiteral("videos")).toObject();
    videos.insert(QStringLiteral("videos"),
                  QJsonArray{QJsonObject{{QStringLiteral("id"), QStringLiteral("v1")},
                                         {QStringLiteral("title"), QStringLiteral("Clip")},
                                         {QStringLiteral("addedAt"), 200.0}}});
    videoDoc.insert(QStringLiteral("videos"), videos);
    const QJsonObject undoneVideoAdd = stampUndo(videoDoc, emptyDoc(100), 400);
    for (const auto &merged : {mergeDocs(undoneVideoAdd, videoDoc), mergeDocs(videoDoc, undoneVideoAdd)})
        QCOMPARE(merged.value(QStringLiteral("videos")).toObject().value(QStringLiteral("videos")).toArray().size(), 0);

    // 6. Chats & Zones: add undo via deletedChatIds & deletedZoneIds
    QJsonObject chatZoneDoc = emptyDoc(100);
    chatZoneDoc.insert(QStringLiteral("chats"),
                       QJsonArray{QJsonObject{{QStringLiteral("id"), QStringLiteral("c1")}, {QStringLiteral("updatedAt"), 200.0}}});
    chatZoneDoc.insert(QStringLiteral("zones"),
                       QJsonArray{QJsonObject{{QStringLiteral("id"), QStringLiteral("z1")}, {QStringLiteral("updatedAt"), 200.0}}});
    const QJsonObject undoneChatZone = stampUndo(chatZoneDoc, emptyDoc(100), 300);
    for (const auto &merged : {mergeDocs(undoneChatZone, chatZoneDoc), mergeDocs(chatZoneDoc, undoneChatZone)}) {
        QCOMPARE(merged.value(QStringLiteral("chats")).toArray().size(), 0);
        QCOMPARE(merged.value(QStringLiteral("zones")).toArray().size(), 0);
    }
}

void BuilderLauncherTests::videoResolveMuxedAndAudioFallback() {
    QStandardPaths::setTestModeEnabled(true);
    MockHttpServer server;
    QVERIFY(server.listen());

    bool returnMuxed = true;
    bool omitVideoUrl = false;
    server.handler = [&](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.path.startsWith(QLatin1String("/api/videos/resolve"))) {
            QJsonObject body;
            body.insert(QStringLiteral("ok"), true);
            body.insert(QStringLiteral("title"), QStringLiteral("Cedar Joint"));
            body.insert(QStringLiteral("author"), QStringLiteral("Shop"));
            body.insert(QStringLiteral("durationMs"), 60000);
            body.insert(QStringLiteral("muxed"), returnMuxed);
            body.insert(QStringLiteral("videoUrl"),
                        omitVideoUrl ? QString() : QStringLiteral("/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=v"));
            body.insert(QStringLiteral("audioUrl"),
                        QStringLiteral("/api/videos/stream?kind=audio&id=dQw4w9WgXcQ&src=a"));
            res.body = QJsonDocument(body).toJson(QJsonDocument::Compact);
        } else if (req.path.startsWith(QLatin1String("/api/videos/stream"))) {
            // Minimal valid 16-bit mono 8kHz PCM WAV (0.1s silence) so FFmpeg opens cleanly.
            QByteArray wav;
            const quint32 dataSize = 1600;
            const quint32 chunkSize = 36 + dataSize;
            auto put32 = [&](quint32 v) {
                wav.append(char(v & 0xff));
                wav.append(char((v >> 8) & 0xff));
                wav.append(char((v >> 16) & 0xff));
                wav.append(char((v >> 24) & 0xff));
            };
            auto put16 = [&](quint16 v) {
                wav.append(char(v & 0xff));
                wav.append(char((v >> 8) & 0xff));
            };
            wav.append("RIFF");
            put32(chunkSize);
            wav.append("WAVEfmt ");
            put32(16);
            put16(1);
            put16(1);
            put32(8000);
            put32(16000);
            put16(2);
            put16(16);
            wav.append("data");
            put32(dataSize);
            wav.append(QByteArray(int(dataSize), '\0'));
            res.contentType = QByteArrayLiteral("audio/wav");
            res.body = wav;
        }
        return res;
    };

    Backend backend;
    backend.loadDemo();
    backend.m_api = server.url();
    backend.m_token = QStringLiteral("tok");

    // Verify playback properties use dedicated playbackChanged() / playbackPositionChanged() signals rather than changed().
    const QMetaObject *mo = backend.metaObject();
    for (const char *prop : {"nowPlaying", "playing", "videoVisible"}) {
        const int idx = mo->indexOfProperty(prop);
        QVERIFY(idx >= 0);
        QCOMPARE(QString::fromLatin1(mo->property(idx).notifySignal().name()), QStringLiteral("playbackChanged"));
    }
    for (const char *prop : {"positionLabel", "playbackPosition", "activeCaptionText"}) {
        const int idx = mo->indexOfProperty(prop);
        QVERIFY(idx >= 0);
        QCOMPARE(QString::fromLatin1(mo->property(idx).notifySignal().name()), QStringLiteral("playbackPositionChanged"));
    }

    backend.setVideoSink(nullptr);
    backend.go(QStringLiteral("videos"));
    const QString vidId = savedVideoId(QStringLiteral("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    QJsonObject vEntry;
    vEntry.insert(QStringLiteral("id"), vidId);
    vEntry.insert(QStringLiteral("url"), QStringLiteral("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    vEntry.insert(QStringLiteral("title"), QStringLiteral("Pending"));
    QJsonObject vBag;
    vBag.insert(QStringLiteral("videos"), QJsonArray{vEntry});
    backend.m_doc.insert(QStringLiteral("videos"), vBag);

    // 1. Muxed stream plays videoUrl on the video page with videoVisible = true.
    QSignalSpy playbackSpy(&backend, &Backend::playbackChanged);
    backend.resolveVideo(vidId);
    QTRY_COMPARE(backend.page(), QStringLiteral("video"));
    QVERIFY(backend.videoVisible());
    QCOMPARE(backend.m_player.source(),
             QUrl(server.url() + QStringLiteral("/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=v")));
    QCOMPARE(backend.nowPlaying(), QStringLiteral("Cedar Joint — Shop"));
    QVERIFY(playbackSpy.count() >= 1);

    // Leaving video page clears videoVisible and notifies playbackChanged.
    const int beforeLeave = playbackSpy.count();
    backend.go(QStringLiteral("videos"));
    QVERIFY(!backend.videoVisible());
    QVERIFY(playbackSpy.count() > beforeLeave);

    // 2. Non-muxed adaptive stream runs dual synced HD players (m_player audio + m_videoPlayer video).
    returnMuxed = false;
    omitVideoUrl = false;
    backend.resolveVideo(vidId);
    QTRY_COMPARE(backend.m_player.source(),
                 QUrl(server.url() + QStringLiteral("/api/videos/stream?kind=audio&id=dQw4w9WgXcQ&src=a")));
    QCOMPARE(backend.m_videoPlayer.source(),
             QUrl(server.url() + QStringLiteral("/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=v")));
    QVERIFY(backend.m_splitVideo);
    QVERIFY(backend.videoVisible());
    QCOMPARE(backend.status(), QStringLiteral("Playing."));

    // 3. muxed=true with empty videoUrl falls back to audioUrl.
    returnMuxed = true;
    omitVideoUrl = true;
    backend.m_player.stop();
    backend.m_player.setSource(QUrl());
    backend.resolveVideo(vidId);
    QTRY_COMPARE(backend.m_player.source(),
                 QUrl(server.url() + QStringLiteral("/api/videos/stream?kind=audio&id=dQw4w9WgXcQ&src=a")));
    QVERIFY(!backend.m_splitVideo);
    QVERIFY(!backend.videoVisible());
    QCOMPARE(backend.status(), QStringLiteral("Audio only."));
}

void BuilderLauncherTests::barSettlePublishesLeaveAndIpcRouting() {
    QStandardPaths::setTestModeEnabled(true);
    const QLocale en(QLocale::English, QLocale::UnitedStates);

    // 1. barStatus skips invalid todo IDs without burning visible task slots, and includes reading.id.
    QJsonObject doc = emptyDoc(1000);
    QJsonArray items;
    auto makeTodo = [](const QString &id, const QString &text, double createdAt) {
        QJsonObject item;
        item.insert(QStringLiteral("id"), id);
        item.insert(QStringLiteral("kind"), QStringLiteral("todo"));
        item.insert(QStringLiteral("text"), text);
        item.insert(QStringLiteral("createdAt"), createdAt);
        item.insert(QStringLiteral("updatedAt"), createdAt);
        item.insert(QStringLiteral("completedAt"), QJsonValue::Null);
        return item;
    };
    items.append(makeTodo(QStringLiteral("bad id!"), QStringLiteral("Invalid"), 5000));
    items.append(makeTodo(QStringLiteral("t1"), QStringLiteral("One"), 4000));
    items.append(makeTodo(QStringLiteral("t2"), QStringLiteral("Two"), 3000));
    items.append(makeTodo(QStringLiteral("t3"), QStringLiteral("Three"), 2000));
    items.append(makeTodo(QStringLiteral("t4"), QStringLiteral("Four"), 1000));
    doc.insert(QStringLiteral("items"), items);

    BarMedia reading;
    reading.id = QStringLiteral("r0123456789abcdef");
    reading.title = QStringLiteral("Essay");
    reading.detail = QStringLiteral("Journal");
    reading.kind = QStringLiteral("article");
    const auto status = barStatus(doc, {}, BarMedia(), reading, {}, en);
    const auto todos = status.value(QStringLiteral("todos")).toArray();
    QCOMPARE(todos.size(), 3);
    QCOMPARE(todos.at(0).toObject().value(QStringLiteral("id")).toString(), QStringLiteral("t1"));
    QCOMPARE(todos.at(1).toObject().value(QStringLiteral("id")).toString(), QStringLiteral("t2"));
    QCOMPARE(todos.at(2).toObject().value(QStringLiteral("id")).toString(), QStringLiteral("t3"));
    QCOMPARE(status.value(QStringLiteral("reading")).toObject().value(QStringLiteral("id")).toString(),
             QStringLiteral("r0123456789abcdef"));

    // 2. hold -> leave publishes bar.json immediately, handleBar routes stock/article/clock & rejects bad cmds,
    //    and startBar IPC replies ok:true/ok:false + removes bar.json on clean exit.
    {
        Backend backend;
        backend.m_token.clear();
        backend.m_doc = addTask(emptyDoc(1000), QStringLiteral("Finish joint"), 2000);
        auto reads = backend.m_doc.value(QStringLiteral("reads")).toObject();
        reads.insert(QStringLiteral("articles"),
                     QJsonArray{QJsonObject{{QStringLiteral("id"), QStringLiteral("r0123456789abcdef")},
                                            {QStringLiteral("title"), QStringLiteral("Essay")},
                                            {QStringLiteral("text"), QStringLiteral("Body")}}});
        backend.m_doc.insert(QStringLiteral("reads"), reads);
        backend.rebuild();
        backend.startBar();
        backend.publishBar();

        const QString todoId = openTodos(backend.m_doc).first().value(QStringLiteral("id")).toString();
        backend.toggleTodo(todoId);
        QCOMPARE(backend.taskPhase(todoId), QStringLiteral("hold"));
        QFile holdFile(barStatusPath());
        QVERIFY(holdFile.open(QIODevice::ReadOnly));
        const auto holdJson = QJsonDocument::fromJson(holdFile.readAll()).object();
        holdFile.close();
        QCOMPARE(holdJson.value(QStringLiteral("todos")).toArray().first().toObject().value(QStringLiteral("phase")).toString(),
                 QStringLiteral("hold"));

        // Force hold -> leave transition without removing the row.
        auto entry = backend.m_settling.value(todoId);
        entry.until = QDateTime::currentMSecsSinceEpoch() - 1;
        backend.m_settling.insert(todoId, entry);
        backend.advanceSettling();
        QCOMPARE(backend.taskPhase(todoId), QStringLiteral("leave"));

        QFile leaveFile(barStatusPath());
        QVERIFY(leaveFile.open(QIODevice::ReadOnly));
        const auto leaveJson = QJsonDocument::fromJson(leaveFile.readAll()).object();
        leaveFile.close();
        const auto leaveTodo = leaveJson.value(QStringLiteral("todos")).toArray().first().toObject();
        QCOMPARE(leaveTodo.value(QStringLiteral("phase")).toString(), QStringLiteral("leave"));
        QVERIFY(leaveTodo.value(QStringLiteral("leaveAt")).toDouble() > 0);

        // handleBar click routing & validation.
        QVERIFY(backend.handleBar(QJsonObject{{QStringLiteral("cmd"), QStringLiteral("open")},
                                              {QStringLiteral("page"), QStringLiteral("stock")},
                                              {QStringLiteral("id"), QStringLiteral("AAPL")}}));
        QCOMPARE(backend.page(), QStringLiteral("stock"));
        QCOMPARE(backend.stockSymbol(), QStringLiteral("AAPL"));
        backend.back();
        QCOMPARE(backend.page(), QStringLiteral("stocks"));

        QVERIFY(backend.handleBar(QJsonObject{{QStringLiteral("cmd"), QStringLiteral("open")},
                                              {QStringLiteral("page"), QStringLiteral("stocks")},
                                              {QStringLiteral("id"), QStringLiteral("BRK.B")}}));
        QCOMPARE(backend.page(), QStringLiteral("stock"));
        QCOMPARE(backend.stockSymbol(), QStringLiteral("BRK.B"));

        QVERIFY(backend.handleBar(QJsonObject{{QStringLiteral("cmd"), QStringLiteral("open")},
                                              {QStringLiteral("page"), QStringLiteral("article")},
                                              {QStringLiteral("id"), QStringLiteral("r0123456789abcdef")}}));
        QCOMPARE(backend.page(), QStringLiteral("article"));
        QCOMPARE(backend.detailKey(), QStringLiteral("article:r0123456789abcdef"));

        QVERIFY(backend.handleBar(QJsonObject{{QStringLiteral("cmd"), QStringLiteral("open")},
                                              {QStringLiteral("page"), QStringLiteral("clock")}}));
        QCOMPARE(backend.page(), QStringLiteral("clock"));

        QVERIFY(!backend.handleBar(QJsonObject{{QStringLiteral("cmd"), QStringLiteral("open")},
                                               {QStringLiteral("page"), QStringLiteral("bogus")}}));
        QVERIFY(!backend.handleBar(QJsonObject{{QStringLiteral("cmd"), QStringLiteral("unknown")}}));
        QVERIFY(!backend.handleBar(QJsonObject{{QStringLiteral("cmd"), QStringLiteral("add")},
                                               {QStringLiteral("text"), QStringLiteral("   ")}}));

        // Socket IPC replies ok:true on valid commands and ok:false on invalid/oversize input.
        auto sendRaw = [](const QByteArray &wire) -> QByteArray {
            QLocalSocket sock;
            sock.connectToServer(barSocketPath());
            if (!sock.waitForConnected(500))
                return {};
            sock.write(wire);
            sock.flush();
            QByteArray reply;
            QElapsedTimer timer;
            timer.start();
            while (timer.elapsed() < 500 && !reply.contains('\n')) {
                QCoreApplication::processEvents(QEventLoop::AllEvents, 20);
                reply.append(sock.readAll());
            }
            return reply.trimmed();
        };
        QCOMPARE(sendRaw(QByteArrayLiteral("{\"cmd\":\"ping\"}\n")), QByteArrayLiteral("{\"ok\":true}"));
        QCOMPARE(sendRaw(QByteArrayLiteral("{\"cmd\":\"bogus\"}\n")), QByteArrayLiteral("{\"ok\":false}"));
        QCOMPARE(sendRaw(QByteArrayLiteral("not-json\n")), QByteArrayLiteral("{\"ok\":false}"));
        QCOMPARE(sendRaw(QByteArray(5000, 'a')), QByteArrayLiteral("{\"ok\":false}"));
    }

    // Destructor removes bar.json on clean exit when Backend owned the bar server.
    QVERIFY(!QFile::exists(barStatusPath()));
}

void BuilderLauncherTests::evaluateMathHandles64BitIntegers() {
    QCOMPARE(evaluateMath(QStringLiteral("3000000000 + 1")), QStringLiteral("3000000001"));
    QCOMPARE(evaluateMath(QStringLiteral("-3000000000 - 1")), QStringLiteral("-3000000001"));
    QCOMPARE(evaluateMath(QStringLiteral("1000000 * 1000000")), QStringLiteral("1000000000000"));
    QCOMPARE(evaluateMath(QStringLiteral("2 - 2")), QStringLiteral("0"));
}

void BuilderLauncherTests::themeHyprSocketAndHttpDestructorSafety() {
    // 1. Theme reloads rounding via Hyprland .socket2.sock configreloaded event (no polling).
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    const QString stateFile = dir.path() + QStringLiteral("/rounding.txt");
    write(stateFile, QByteArrayLiteral("8"));
    const QString scriptPath = dir.path() + QStringLiteral("/fake-hyprctl.sh");
    write(scriptPath,
          QByteArray("#!/bin/sh\n"
                     "val=$(cat \"") + stateFile.toUtf8() + QByteArray("\")\n"
                     "printf '{\"int\":%s}\\n' \"$val\"\n"));
    QFile::setPermissions(scriptPath, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner);

    const QString sockPath = dir.path() + QStringLiteral("/hypr.sock");
    QLocalServer hyprServer;
    QLocalServer::removeServer(sockPath);
    QVERIFY(hyprServer.listen(sockPath));
    QLocalSocket *serverClient = nullptr;
    QObject::connect(&hyprServer, &QLocalServer::newConnection, &hyprServer, [&] {
        serverClient = hyprServer.nextPendingConnection();
    });

    Theme theme(dir.path(), nullptr, scriptPath, sockPath);
    QTRY_COMPARE(theme.radius(), 8);
    QTRY_VERIFY(serverClient != nullptr);

    write(stateFile, QByteArrayLiteral("14"));
    serverClient->write(QByteArrayLiteral("configreloaded>>\n"));
    serverClient->flush();
    QTRY_COMPARE(theme.radius(), 14);

    // 2. Destroying Http with an in-flight request aborts cleanly without firing callbacks.
    QTcpServer stallServer;
    QVERIFY(stallServer.listen(QHostAddress::LocalHost, 0));
    QList<QTcpSocket *> heldSockets;
    QObject::connect(&stallServer, &QTcpServer::newConnection, &stallServer, [&] {
        while (auto *s = stallServer.nextPendingConnection())
            heldSockets.append(s);
    });

    bool callbackFired = false;
    {
        Http http;
        http.request(QStringLiteral("GET"),
                     QUrl(QStringLiteral("http://127.0.0.1:%1/stall").arg(stallServer.serverPort())),
                     {}, {}, [&](int, const QByteArray &, const QString &) { callbackFired = true; });
        QTRY_VERIFY(!heldSockets.isEmpty());
    }
    QTest::qWait(50);
    QVERIFY(!callbackFired);
    qDeleteAll(heldSockets);
}

void BuilderLauncherTests::articleFetchStrategiesMatchThePhoneAndWeb() {
    const auto ft = articleSiteStrategies(QStringLiteral("https://www.ft.com/content/abc"));
    QCOMPARE(ft.size(), 1);
    QCOMPARE(ft[0].ua, articleGooglebotUserAgent());
    QCOMPARE(ft[0].referer, QString());
    QCOMPARE(articleSiteStrategies(QStringLiteral("https://wsj.com/articles/x"))[0].ua, articleGooglebotUserAgent());
    QCOMPARE(articleSiteStrategies(QStringLiteral("https://www.haaretz.com/news/x"))[0].ua, articleBingbotUserAgent());
    const auto fd = articleSiteStrategies(QStringLiteral("https://fd.nl/ondernemen/x"));
    QCOMPARE(fd[0].referer, QStringLiteral("https://www.facebook.com/"));
    QCOMPARE(fd[0].ua, QString());
    QCOMPARE(articleSiteStrategies(QStringLiteral("https://statista.com/x"))[0].referer, QStringLiteral("https://www.google.com/"));
    QCOMPARE(articleSiteStrategies(QStringLiteral("https://law360.com/x"))[0].referer, QStringLiteral("https://t.co/"));
    QVERIFY(articleSiteStrategies(QStringLiteral("https://example.com/story")).isEmpty());
    QVERIFY(articleSiteStrategies(QStringLiteral("not a url")).isEmpty());
    QVERIFY(articleSiteStrategies(QStringLiteral("https://notft.com/x")).isEmpty());
    QVERIFY(articleSiteStrategies(QStringLiteral("https://ft.com.evil.net/x")).isEmpty());

    const auto queue = articleFetchAttemptQueue(QStringLiteral("https://www.ft.com/content/abc"));
    QCOMPARE(queue.size(), 3);
    QCOMPARE(queue[0].userAgent, articleAppUserAgent());
    QCOMPARE(queue[1].userAgent, articleGooglebotUserAgent());
    QCOMPARE(queue[2].userAgent, articleSocialCrawlerUserAgent());
    const auto fdQueue = articleFetchAttemptQueue(QStringLiteral("https://fd.nl/x"));
    QCOMPARE(fdQueue.size(), 3);
    QCOMPARE(fdQueue[1].userAgent, articleAppUserAgent());
    QCOMPARE(fdQueue[1].referer, QStringLiteral("https://www.facebook.com/"));
    const auto plain = articleFetchAttemptQueue(QStringLiteral("https://example.com/story"));
    QCOMPARE(plain.size(), 2);
    QCOMPARE(plain[0].userAgent, articleAppUserAgent());
    QCOMPARE(plain[1].userAgent, articleSocialCrawlerUserAgent());
}

void BuilderLauncherTests::articleReadingProgressSavesWithoutUndo() {
    QTemporaryDir home;
    QVERIFY(home.isValid());
    qputenv("XDG_DATA_HOME", home.path().toUtf8());

    Backend backend;
    backend.m_token.clear();
    const QString text = QString(QStringLiteral("word ")).repeated(320); // 2 minutes = 120000 ms
    QJsonObject article{{QStringLiteral("id"), QStringLiteral("r1234567890abcdef")},
                        {QStringLiteral("title"), QStringLiteral("Deep Work")},
                        {QStringLiteral("text"), text}};
    QJsonObject doc = emptyDoc(1000);
    auto reads = doc.value(QStringLiteral("reads")).toObject();
    reads.insert(QStringLiteral("articles"), QJsonArray{article});
    doc.insert(QStringLiteral("reads"), reads);
    backend.m_doc = doc;
    backend.m_page = QStringLiteral("article");
    backend.m_detailId = QStringLiteral("r1234567890abcdef");
    backend.m_undo.clear();
    backend.m_dirty = false;

    const double prevExported = backend.m_doc.value(QStringLiteral("exportedAt")).toDouble();
    backend.saveReadingProgress(0.5);

    QVERIFY(backend.m_undo.isEmpty());
    QVERIFY(backend.dirty());
    QVERIFY(backend.m_vaultPending);
    QCOMPARE(articlePositionMs(backend.m_doc, QStringLiteral("r1234567890abcdef")), qint64(60000));
    QVERIFY(qAbs(backend.readingFraction() - 0.5) < 0.01);
    QVERIFY(backend.m_doc.value(QStringLiteral("exportedAt")).toDouble() >= prevExported);

    backend.flushNoteSave();
    QVERIFY(!backend.m_vaultPending);
    QFile saved(deskDataDir() + QStringLiteral("/vault.json"));
    QVERIFY(saved.open(QIODevice::ReadOnly));
    const auto persisted = QJsonDocument::fromJson(saved.readAll()).object().value(QStringLiteral("document")).toObject();
    QCOMPARE(articlePositionMs(persisted, QStringLiteral("r1234567890abcdef")), qint64(60000));
}

void BuilderLauncherTests::podcastAtomOrderShowTitleAndSavedAt() {
    const QByteArray atomXml = R"(<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Builder Atom Cast</title>
  <entry>
    <id>urn:ep:older</id>
    <title>Episode One</title>
    <updated>2025-01-10T12:00:00Z</updated>
    <link rel="enclosure" type="audio/mpeg" href="https://example.com/ep1.mp3"/>
    <summary>&lt;p&gt;First &lt;b&gt;notes&lt;/b&gt;.&lt;/p&gt;</summary>
  </entry>
  <entry>
    <id>urn:ep:newer</id>
    <title>Episode Two</title>
    <published>2025-02-15T18:30:00Z</published>
    <link href="https://example.com/ep2.mp3" rel="enclosure"/>
    <content>Second show notes</content>
  </entry>
</feed>)";
    const QString feedUrl = QStringLiteral("https://example.com/atom.xml");
    const auto episodes = parseFeedEpisodes(atomXml, feedUrl);
    QCOMPARE(episodes.size(), 2);
    QCOMPARE(episodes.at(0).toObject().value(QStringLiteral("id")).toString(), QStringLiteral("urn:ep:older"));
    QCOMPARE(episodes.at(0).toObject().value(QStringLiteral("enclosureUrl")).toString(), QStringLiteral("https://example.com/ep1.mp3"));
    QCOMPARE(episodes.at(0).toObject().value(QStringLiteral("description")).toString(), QStringLiteral("First notes."));
    QVERIFY(episodes.at(0).toObject().value(QStringLiteral("pubDate")).toDouble() > 0);
    QVERIFY(episodes.at(1).toObject().value(QStringLiteral("pubDate")).toDouble() >
            episodes.at(0).toObject().value(QStringLiteral("pubDate")).toDouble());

    // saveEpisodeProgress preserves savedAt and touches exportedAt.
    QJsonObject doc = emptyDoc(100);
    QJsonObject pods = doc.value(QStringLiteral("podcasts")).toObject();
    pods.insert(QStringLiteral("progress"), QJsonArray{QJsonObject{{QStringLiteral("episodeId"), QStringLiteral("urn:ep:older")},
                                                                   {QStringLiteral("positionMs"), 1000.0},
                                                                   {QStringLiteral("durationMs"), 60000.0},
                                                                   {QStringLiteral("savedAt"), 5555.0}}});
    doc.insert(QStringLiteral("podcasts"), pods);
    const auto updated = saveEpisodeProgress(doc, QStringLiteral("urn:ep:older"), 15000, 60000, 9999, false);
    QCOMPARE(updated.value(QStringLiteral("exportedAt")).toDouble(), 9999.0);
    const auto prog = updated.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("progress")).toArray().first().toObject();
    QCOMPARE(prog.value(QStringLiteral("savedAt")).toDouble(), 5555.0);

    // episodeOrder honors OLDEST vs NEWEST, and activateSelection passes actual show title.
    QTemporaryDir home;
    QVERIFY(home.isValid());
    qputenv("XDG_DATA_HOME", home.path().toUtf8());
    QFile::remove(deskDataDir() + QStringLiteral("/timers.json"));
    Backend backend;
    backend.m_token.clear();
    QJsonObject show{{QStringLiteral("feedUrl"), feedUrl},
                     {QStringLiteral("title"), QStringLiteral("Founders Radio")},
                     {QStringLiteral("episodeOrder"), QStringLiteral("OLDEST")}};
    pods = emptyDoc(1000).value(QStringLiteral("podcasts")).toObject();
    pods.insert(QStringLiteral("shows"), QJsonArray{show});
    pods.insert(QStringLiteral("episodes"), episodes);
    QJsonObject showDoc = emptyDoc(1000);
    showDoc.insert(QStringLiteral("podcasts"), pods);
    backend.m_doc = showDoc;
    backend.m_page = QStringLiteral("show");
    backend.m_detailId = feedUrl;
    backend.rebuild();

    QCOMPARE(backend.showEpisodeOrder(), QStringLiteral("OLDEST"));
    QCOMPARE(backend.rows().size(), 2);
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("title")).toString(), QStringLiteral("Episode One"));
    QCOMPARE(backend.rows().at(1).toMap().value(QStringLiteral("title")).toString(), QStringLiteral("Episode Two"));

    backend.toggleShowEpisodeOrder();
    QCOMPARE(backend.showEpisodeOrder(), QStringLiteral("NEWEST"));
    QCOMPARE(backend.rows().at(0).toMap().value(QStringLiteral("title")).toString(), QStringLiteral("Episode Two"));

    backend.activateSelection();
    QCOMPARE(backend.nowPlaying(), QStringLiteral("Episode Two — Founders Radio"));
    backend.setPlaybackRate(1.5);
    QCOMPARE(backend.playbackRate(), 1.5);
}

void BuilderLauncherTests::stockPreserves1dStatsFormattingAndScrub() {
    // Negative-zero normalization & non-USD Market Cap currency formatting.
    QCOMPARE(formatStockChange(-0.001), QStringLiteral("+0.00"));
    QCOMPARE(formatStockPercent(-0.001), QStringLiteral("+0.00%"));
    QCOMPARE(formatStockNumber(-0.001, true), QStringLiteral("0.00"));
    QCOMPARE(formatStockRatio(-0.001, true), QStringLiteral("0.00"));
    QCOMPARE(formatStockMarketCap(4.67e12, true, QStringLiteral("USD")), QStringLiteral("$4.7T"));
    QCOMPARE(formatStockMarketCap(4.67e12, true, QStringLiteral("EUR")), QStringLiteral("€4.7T"));
    QCOMPARE(formatStockMarketCap(1.25e9, true, QStringLiteral("GBP")), QStringLiteral("£1.3B"));
    QCOMPARE(formatStockMarketCap(8.5e11, true, QStringLiteral("DKK")), QStringLiteral("850.0B kr"));
    QCOMPARE(formatStockMarketCap(2.5e9, true, QStringLiteral("CHF")), QStringLiteral("2.5B CHF"));

    // Switching from 1D to 5Y preserves 1D Open/High/Low/Volume stats.
    QTemporaryDir home;
    QVERIFY(home.isValid());
    qputenv("XDG_DATA_HOME", home.path().toUtf8());
    MockHttpServer server;
    QVERIFY(server.listen());
    server.handler = [](const MockHttpRequest &req) -> MockHttpResponse {
        if (req.path.contains(QLatin1String("range=1d"))) {
            return {200, "application/json",
                    R"({"chart":{"result":[{"meta":{"currency":"EUR","symbol":"NOVO","shortName":"Novo Nordisk","regularMarketPrice":102.50,"chartPreviousClose":100.00,"regularMarketOpen":101.00,"regularMarketDayHigh":103.25,"regularMarketDayLow":99.80,"regularMarketVolume":1234567,"fiftyTwoWeekHigh":140.0,"fiftyTwoWeekLow":80.0},"timestamp":[1000,2000,3000],"indicators":{"quote":[{"close":[101.0,102.0,102.5]}]}}],"error":null}})",
                    {}};
        }
        if (req.path.contains(QLatin1String("range=5y"))) {
            return {200, "application/json",
                    R"({"chart":{"result":[{"meta":{"currency":"EUR","symbol":"NOVO","shortName":"Novo Nordisk","regularMarketPrice":102.50,"chartPreviousClose":50.00},"timestamp":[100,200,300],"indicators":{"quote":[{"open":[45.0,60.0,100.0],"high":[150.0,140.0,105.0],"low":[40.0,55.0,95.0],"close":[50.0,75.0,102.5],"volume":[99999999,88888888,77777777]}]}}],"error":null}})",
                    {}};
        }
        if (req.path.contains(QLatin1String("timeseries"))) {
            return {200, "application/json",
                    R"({"timeseries":{"result":[{"meta":{"symbol":["NOVO"],"type":["trailingMarketCap"]},"trailingMarketCap":[{"reportedValue":{"raw":350000000000.0}}]}],"error":null}})",
                    {}};
        }
        return {200, "application/json", R"({"chart":{"result":[],"error":null}})", {}};
    };

    Backend backend;
    backend.m_api = server.url();
    backend.m_token = QStringLiteral("tok");
    backend.openStock(QStringLiteral("NOVO"));
    QTRY_COMPARE(backend.stockCloses().size(), 3);
    QTRY_COMPARE(backend.stockStats().at(2).toMap().value(QStringLiteral("rightValue")).toString(), QStringLiteral("€350.0B"));
    QCOMPARE(backend.stockStats().at(0).toMap().value(QStringLiteral("leftValue")).toString(), QStringLiteral("101.00"));
    QCOMPARE(backend.stockStats().at(0).toMap().value(QStringLiteral("rightValue")).toString(), QStringLiteral("103.25"));
    QCOMPARE(backend.stockStats().at(1).toMap().value(QStringLiteral("leftValue")).toString(), QStringLiteral("99.80"));
    QCOMPARE(backend.stockStats().at(1).toMap().value(QStringLiteral("rightValue")).toString(), QStringLiteral("1.2M"));

    backend.setStockRange(QStringLiteral("5Y"));
    QTRY_VERIFY(backend.stockCloses().size() == 3 && qFuzzyCompare(backend.stockCloses().at(0).toDouble(), 50.0));
    // 1D stats must remain 101.00 / 103.25 / 99.80 / 1.2M instead of 5Y candle stats 45 / 150 / 40 / 77.8M.
    QCOMPARE(backend.stockStats().at(0).toMap().value(QStringLiteral("leftValue")).toString(), QStringLiteral("101.00"));
    QCOMPARE(backend.stockStats().at(0).toMap().value(QStringLiteral("rightValue")).toString(), QStringLiteral("103.25"));
    QCOMPARE(backend.stockStats().at(1).toMap().value(QStringLiteral("leftValue")).toString(), QStringLiteral("99.80"));
    QCOMPARE(backend.stockStats().at(1).toMap().value(QStringLiteral("rightValue")).toString(), QStringLiteral("1.2M"));

    // Keyboard scrub stepping & Esc clears scrub before navigating up to stocks.
    QCOMPARE(backend.stockScrub(), -1);
    backend.stepStockScrub(1);
    QCOMPARE(backend.stockScrub(), 0);
    backend.stepStockScrub(1);
    QCOMPARE(backend.stockScrub(), 1);
    backend.navigateUp();
    QCOMPARE(backend.page(), QStringLiteral("stock"));
    QCOMPARE(backend.stockScrub(), -1);
    backend.navigateUp();
    QCOMPARE(backend.page(), QStringLiteral("stocks"));
}

void BuilderLauncherTests::weatherUnitsAndRichForecastDetails() {
    QTemporaryDir home;
    QVERIFY(home.isValid());
    qputenv("XDG_DATA_HOME", home.path().toUtf8());

    Backend backend;
    backend.m_token.clear();
    auto settings = backend.m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("weatherPlace"), QStringLiteral("Copenhagen"));
    backend.m_doc.insert(QStringLiteral("settings"), settings);
    backend.m_forecast = QJsonDocument::fromJson(
        R"({"current":{"temperature_2m":20.0,"apparent_temperature":18.0,"weather_code":0,"relative_humidity_2m":65,"wind_speed_10m":16.0},"hourly":{"time":["2099-01-01T10:00","2099-01-01T11:00"],"temperature_2m":[21.0,22.0],"weather_code":[1,61],"precipitation_probability":[0,40]},"daily":{"time":["2099-01-01"],"temperature_2m_max":[23.0],"temperature_2m_min":[14.0],"weather_code":[0],"sunrise":["2099-01-01T06:15"],"sunset":["2099-01-01T20:45"],"uv_index_max":[5.4]}})")
                             .object();
    backend.m_airQuality = QJsonDocument::fromJson(R"({"current":{"us_aqi":32}})").object();

    QCOMPARE(backend.weatherUnits(), QStringLiteral("METRIC"));
    backend.m_page = QStringLiteral("weather");
    backend.rebuild();

    auto findRow = [&](const QString &id) -> QVariantMap {
        for (const auto &v : backend.rows()) {
            const auto m = v.toMap();
            if (m.value(QStringLiteral("id")).toString() == id)
                return m;
        }
        return {};
    };
    QCOMPARE(findRow(QStringLiteral("now")).value(QStringLiteral("title")).toString(), QStringLiteral("20°"));
    QCOMPARE(findRow(QStringLiteral("weather-feels")).value(QStringLiteral("title")).toString(), QStringLiteral("Feels like 18°"));
    QCOMPARE(findRow(QStringLiteral("weather-feels")).value(QStringLiteral("subtitle")).toString(), QStringLiteral("Humidity 65%"));
    QCOMPARE(findRow(QStringLiteral("weather-wind")).value(QStringLiteral("title")).toString(), QStringLiteral("Wind 16 km/h"));
    QCOMPARE(findRow(QStringLiteral("weather-wind")).value(QStringLiteral("subtitle")).toString(), QStringLiteral("UV 5.4"));
    QCOMPARE(findRow(QStringLiteral("weather-sun")).value(QStringLiteral("title")).toString(), QStringLiteral("Sunrise 06:15"));
    QCOMPARE(findRow(QStringLiteral("weather-sun")).value(QStringLiteral("trailing")).toString(), QStringLiteral("Sunset 20:45"));
    QCOMPARE(findRow(QStringLiteral("weather-aqi")).value(QStringLiteral("title")).toString(), QStringLiteral("AQI 32"));
    QVERIFY(!findRow(QStringLiteral("hour-2099-01-01T10:00")).isEmpty());

    backend.setWeatherUnits(QStringLiteral("IMPERIAL"));
    QCOMPARE(backend.weatherUnits(), QStringLiteral("IMPERIAL"));
    QCOMPARE(findRow(QStringLiteral("now")).value(QStringLiteral("title")).toString(), QStringLiteral("68°"));
    QCOMPARE(findRow(QStringLiteral("weather-wind")).value(QStringLiteral("title")).toString(), QStringLiteral("Wind 10 mph"));
}

void BuilderLauncherTests::clockAlarmsWordBoundariesTimersZonesAndNonBlocking() {
    // 1. Word boundaries in extractDays: must not strip "daily" inside "dailymotion".
    const auto dm = parseAlarmInputs(QStringLiteral("7:30 watch dailymotion"));
    QCOMPARE(dm.size(), 1);
    QCOMPARE(dm.first().label, QStringLiteral("watch dailymotion"));
    QVERIFY(dm.first().days.isEmpty());

    // 2. parseAlarmInputs supports "every 30 minutes".
    const auto halfHour = parseAlarmInputs(QStringLiteral("every 30 minutes starting at 8:00 hydrate"));
    QCOMPARE(halfHour.size(), 48);
    QCOMPARE(halfHour.at(0).hour, 8);
    QCOMPARE(halfHour.at(0).minute, 0);
    QCOMPARE(halfHour.at(1).hour, 8);
    QCOMPARE(halfHour.at(1).minute, 30);
    QCOMPARE(halfHour.at(0).label, QStringLiteral("hydrate"));

    // 3. Countdown timer parsing & Backend lifecycle.
    const auto tea = parseTimerInput(QStringLiteral("10m tea"));
    QCOMPARE(tea.durationSec, 600);
    QCOMPARE(tea.label, QStringLiteral("tea"));
    QCOMPARE(parseTimerInput(QStringLiteral("7:30 stand up")).durationSec, 0);

    QTemporaryDir home;
    QVERIFY(home.isValid());
    qputenv("XDG_DATA_HOME", home.path().toUtf8());
    QFile::remove(deskDataDir() + QStringLiteral("/timers.json"));
    Backend backend;
    backend.m_token.clear();
    backend.go(QStringLiteral("clock"));
    backend.setDraft(QStringLiteral("5m stretch"));
    backend.submit();
    QCOMPARE(backend.m_timers.size(), 1);
    const QString tid = backend.m_timers.first().id;
    QVERIFY(backend.m_secondTimer.isActive());
    backend.toggleTimer(tid);
    QVERIFY(!backend.m_timers.first().running);
    QVERIFY(!backend.m_secondTimer.isActive());
    backend.deleteTimer(tid);
    QVERIFY(backend.m_timers.isEmpty());

    // 4. World clock add & delete records deletedZoneIds.
    QVERIFY(backend.addWorldClock(QStringLiteral("Tokyo")));
    const auto zones = backend.m_doc.value(QStringLiteral("zones")).toArray();
    QCOMPARE(zones.size(), 1);
    const QString zid = zones.first().toObject().value(QStringLiteral("id")).toString();
    QCOMPARE(zones.first().toObject().value(QStringLiteral("zoneId")).toString(), QStringLiteral("Asia/Tokyo"));
    backend.deleteSelection();
    QVERIFY(backend.m_doc.value(QStringLiteral("zones")).toArray().isEmpty());
    QVERIFY(backend.m_doc.value(QStringLiteral("deletedZoneIds")).toArray().contains(zid));

    // 5. Active alarm overlay must not block other due alarms or habit reminders in checkAlarms().
    const QDateTime nowDt = QDateTime::currentDateTime();
    const QDateTime pastDt = nowDt.addSecs(-120);
    const qint64 nowMs = nowDt.toMSecsSinceEpoch();
    QJsonObject doc = emptyDoc(nowMs - 3600000);
    QJsonObject a1{{QStringLiteral("id"), QStringLiteral("a1")},
                   {QStringLiteral("hour"), pastDt.time().hour()},
                   {QStringLiteral("minute"), pastDt.time().minute()},
                   {QStringLiteral("enabled"), true},
                   {QStringLiteral("label"), QStringLiteral("First")}};
    QJsonObject a2{{QStringLiteral("id"), QStringLiteral("a2")},
                   {QStringLiteral("hour"), pastDt.time().hour()},
                   {QStringLiteral("minute"), pastDt.time().minute()},
                   {QStringLiteral("enabled"), true},
                   {QStringLiteral("label"), QStringLiteral("Second")}};
    doc.insert(QStringLiteral("alarms"), QJsonArray{a1, a2});
    QJsonObject habit{{QStringLiteral("id"), QStringLiteral("h1")},
                      {QStringLiteral("name"), QStringLiteral("Water")},
                      {QStringLiteral("kind"), QStringLiteral("daily")},
                      {QStringLiteral("times"), QJsonArray{0}},
                      {QStringLiteral("createdAt"), double(nowMs - 24LL * 3600 * 1000)},
                      {QStringLiteral("enabled"), true}};
    doc.insert(QStringLiteral("habits"), QJsonArray{habit});
    backend.m_doc = doc;
    backend.checkAlarms();
    QCOMPARE(backend.m_alertId, QStringLiteral("a1"));
    QCOMPARE(backend.m_pendingAlerts.size(), 1);
    QCOMPARE(backend.m_pendingAlerts.first().id, QStringLiteral("a2"));
    QVERIFY(!backend.m_habitReminded.isEmpty());
    QVERIFY(backend.m_alarmSoundTimer.isActive());

    backend.dismissAlert();
    QCOMPARE(backend.m_alertId, QStringLiteral("a2"));
    backend.dismissAlert();
    QVERIFY(backend.m_alertId.isEmpty());
    QVERIFY(!backend.m_alarmSoundTimer.isActive());
}

void BuilderLauncherTests::habits14DayGraphBackupExportAndNavigateUp() {
    QTemporaryDir home;
    QVERIFY(home.isValid());
    qputenv("XDG_DATA_HOME", home.path().toUtf8());

    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QJsonObject doc = emptyDoc(now - 20LL * 86400 * 1000);
    doc = addHabit(doc, parseHabit(QStringLiteral("stretch daily")), now - 15LL * 86400 * 1000);
    const auto habit = doc.value(QStringLiteral("habits")).toArray().first().toObject();
    const qint64 todaySlot = openHabitSlot(habit, now);
    doc = toggleHabit(doc, habit.value(QStringLiteral("id")).toString(), todaySlot, now);

    const auto graph = habitHistory14(doc, now);
    QCOMPARE(graph.size(), 14);
    QVERIFY(graph.last().toMap().value(QStringLiteral("isToday")).toBool());
    QCOMPARE(graph.last().toMap().value(QStringLiteral("completed")).toInt(), 1);
    QCOMPARE(graph.last().toMap().value(QStringLiteral("due")).toInt(), 1);
    QCOMPARE(graph.last().toMap().value(QStringLiteral("ratio")).toDouble(), 1.0);

    Backend backend;
    backend.m_token.clear();
    backend.m_doc = doc;
    backend.go(QStringLiteral("habits"));
    QCOMPARE(backend.habitGraph().size(), 14);

    // Backup export strips AI credentials when includeAi is off.
    auto settings = backend.m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("apiKey"), QStringLiteral("secret-key"));
    backend.m_doc.insert(QStringLiteral("settings"), settings);
    backend.m_includeAi = false;
    const QString outPath = home.path() + QStringLiteral("/backup.json");
    QVERIFY(backend.exportBackupToPath(outPath));
    QFile exported(outPath);
    QVERIFY(exported.open(QIODevice::ReadOnly));
    const auto exportedObj = QJsonDocument::fromJson(exported.readAll()).object();
    QVERIFY(!exportedObj.value(QStringLiteral("settings")).toObject().contains(QStringLiteral("apiKey")));
    QCOMPARE(exportedObj.value(QStringLiteral("habits")).toArray().size(), 1);

    // Esc one-level-up navigation.
    backend.m_page = QStringLiteral("note");
    backend.navigateUp();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    backend.navigateUp();
    QCOMPARE(backend.page(), QStringLiteral("home"));

    backend.m_page = QStringLiteral("article");
    backend.navigateUp();
    QCOMPARE(backend.page(), QStringLiteral("articles"));

    backend.m_page = QStringLiteral("show");
    backend.navigateUp();
    QCOMPARE(backend.page(), QStringLiteral("podcasts"));

    backend.m_page = QStringLiteral("video");
    backend.navigateUp();
    QCOMPARE(backend.page(), QStringLiteral("videos"));
}

void BuilderLauncherTests::liveLanguageSwitchUpdatesBackendStrings() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    qputenv("XDG_DATA_HOME", dir.path().toUtf8());
    const QString langFile = dir.path() + QStringLiteral("/language");
    write(langFile, QByteArrayLiteral("en\n"));

    QString catalogDir = QStringLiteral(QT_TESTCASE_BUILDDIR "/../../src/i18n");
    if (!QFile::exists(catalogDir + QStringLiteral("/da.json")))
        catalogDir = QStringLiteral("src/i18n");
    QVERIFY(QFile::exists(catalogDir + QStringLiteral("/da.json")));

    const QLocale originalLocale;
    Translator translator(langFile, catalogDir);
    QCoreApplication::installTranslator(&translator);

    Backend backend;
    backend.m_token.clear();
    QObject::connect(&translator, &Translator::changed, &backend, &Backend::refreshLocale);
    backend.go(QStringLiteral("habits"));
    QCOMPARE(backend.title(), QStringLiteral("Habits"));
    QCOMPARE(stockQuoteStats(StockChart{}, StockFundamentals{}, false, 0, false, 0).first().leftLabel, QStringLiteral("Open"));

    write(langFile, QByteArrayLiteral("da\n"));
    QTRY_COMPARE(translator.language(), QStringLiteral("da"));
    QCOMPARE(backend.title(), QStringLiteral("Vaner"));
    QCOMPARE(stockQuoteStats(StockChart{}, StockFundamentals{}, false, 0, false, 0).first().leftLabel, QStringLiteral("Åben"));

    QCoreApplication::removeTranslator(&translator);
    QLocale::setDefault(originalLocale);
}

void BuilderLauncherTests::videoExtractorYtDlpAndInnerTubeParsing() {
    // 1. yt-dlp single JSON with split adaptive HD (1080p AV1 + 1080p H.264 + 720p H.264),
    // muxed 360p, m4a audio, and explicit chapters.
    const QByteArray ytdlpJson = R"({
        "id": "dQw4w9WgXcQ",
        "title": "Shop Joinery",
        "uploader": "Cedar Works",
        "duration": 620,
        "description": "Intro and joinery notes",
        "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        "chapters": [
            {"title": "Setup", "start_time": 0},
            {"title": "Cutting Tenons", "start_time": 125.5}
        ],
        "formats": [
            {"ext": "m4a", "vcodec": "none", "acodec": "mp4a.40.2", "abr": 128, "protocol": "https", "url": "https://cdn.example/audio128.m4a"},
            {"ext": "webm", "vcodec": "none", "acodec": "opus", "abr": 160, "protocol": "https", "url": "https://cdn.example/audio160.webm"},
            {"ext": "mp4", "vcodec": "av01.0.08M.08", "acodec": "none", "height": 1080, "vbr": 2500, "protocol": "https", "url": "https://cdn.example/1080-av1.mp4"},
            {"ext": "mp4", "vcodec": "avc1.640028", "acodec": "none", "height": 1080, "vbr": 2000, "protocol": "https", "url": "https://cdn.example/1080-h264.mp4"},
            {"ext": "mp4", "vcodec": "avc1.4d401f", "acodec": "none", "height": 720, "vbr": 1200, "protocol": "https", "url": "https://cdn.example/720-h264.mp4"},
            {"ext": "mp4", "vcodec": "avc1.42001E", "acodec": "mp4a.40.2", "height": 360, "tbr": 600, "protocol": "https", "url": "https://cdn.example/360-muxed.mp4"}
        ]
    })";
    const ResolvedVideo info = VideoExtractor::parseYtDlpInfo(ytdlpJson);
    QVERIFY(info.ok);
    QCOMPARE(info.id, QStringLiteral("dQw4w9WgXcQ"));
    QCOMPARE(info.title, QStringLiteral("Shop Joinery"));
    QCOMPARE(info.author, QStringLiteral("Cedar Works"));
    QCOMPARE(info.durationMs, 620000);
    QCOMPARE(info.chapters.size(), 2);
    QCOMPARE(info.chapters.at(1).title, QStringLiteral("Cutting Tenons"));
    QCOMPARE(info.chapters.at(1).startMs, 125500);
    QCOMPARE(info.qualities.size(), 3);
    QCOMPARE(info.qualities.at(0).label, QStringLiteral("1080p"));
    QCOMPARE(info.qualities.at(0).videoUrl, QStringLiteral("https://cdn.example/1080-h264.mp4"));
    QCOMPARE(info.qualities.at(0).audioUrl, QStringLiteral("https://cdn.example/audio128.m4a"));
    QVERIFY(!info.qualities.at(0).muxed);
    QCOMPARE(info.qualities.at(1).label, QStringLiteral("720p"));
    QCOMPARE(info.qualities.at(2).label, QStringLiteral("360p"));
    QVERIFY(info.qualities.at(2).muxed);
    QCOMPARE(info.videoUrl, QStringLiteral("https://cdn.example/1080-h264.mp4"));
    QCOMPARE(info.audioUrl, QStringLiteral("https://cdn.example/audio128.m4a"));
    QVERIFY(!info.muxed);

    // 2. yt-dlp flat-playlist search parsing.
    const QByteArray searchJson = R"({
        "entries": [
            {"id": "dQw4w9WgXcQ", "title": "Joinery Basics", "uploader": "Shop", "duration": 185},
            {"id": "dQw4w9WgXcQ", "title": "Duplicate", "uploader": "Shop", "duration": 185},
            {"id": "abcDEF12345", "title": "Hand Planes", "channel": "Bench", "duration": 3665}
        ]
    })";
    const auto ytHits = VideoExtractor::parseYtDlpSearch(searchJson);
    QCOMPARE(ytHits.size(), 2);
    QCOMPARE(ytHits.at(0).url, QStringLiteral("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    QCOMPARE(ytHits.at(0).durationMs, 185000);
    QCOMPARE(ytHits.at(1).author, QStringLiteral("Bench"));
    QCOMPARE(VideoExtractor::formatDurationClock(ytHits.at(1).durationMs), QStringLiteral("1:01:05"));

    // 3. Direct InnerTube attempts + player parsing + description chapters.
    const auto attempts = VideoExtractor::innerTubePlayerAttempts(QStringLiteral("dQw4w9WgXcQ"));
    QCOMPARE(attempts.size(), 3);
    QCOMPARE(attempts.at(0).client, QStringLiteral("ANDROID"));
    QCOMPARE(attempts.at(1).client, QStringLiteral("IOS"));
    QCOMPARE(attempts.at(2).client, QStringLiteral("ANDROID_VR"));

    const QByteArray innerTubeJson = R"({
        "playabilityStatus": {"status": "OK"},
        "videoDetails": {
            "videoId": "dQw4w9WgXcQ",
            "title": "InnerTube HD",
            "author": "Workshop",
            "lengthSeconds": "300",
            "shortDescription": "0:00 Intro\n02:15 Glue-up"
        },
        "streamingData": {
            "formats": [
                {"url": "https://rr1.googlevideo.com/360", "mimeType": "video/mp4; codecs=\"avc1.42001E, mp4a.40.2\"", "height": 360, "bitrate": 500000}
            ],
            "adaptiveFormats": [
                {"url": "https://rr1.googlevideo.com/1080", "mimeType": "video/mp4; codecs=\"avc1.640028\"", "height": 1080, "bitrate": 2400000},
                {"url": "https://rr1.googlevideo.com/audio", "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"", "bitrate": 128000}
            ]
        }
    })";
    const ResolvedVideo itRes = VideoExtractor::parseInnerTubePlayer(innerTubeJson);
    QVERIFY(itRes.ok);
    QCOMPARE(itRes.title, QStringLiteral("InnerTube HD"));
    QCOMPARE(itRes.chapters.size(), 2);
    QCOMPARE(itRes.chapters.at(1).title, QStringLiteral("Glue-up"));
    QCOMPARE(itRes.chapters.at(1).startMs, 135000);
    QCOMPARE(itRes.qualities.size(), 2);
    QCOMPARE(itRes.qualities.at(0).label, QStringLiteral("1080p"));
    QVERIFY(!itRes.qualities.at(0).muxed);
    QCOMPARE(itRes.qualities.at(1).label, QStringLiteral("360p"));
    QVERIFY(itRes.qualities.at(1).muxed);

    // 4. InnerTube search parsing skips ads and shorts shelves.
    const QByteArray itSearchJson = R"({
        "contents": {
            "adSlotRenderer": {"videoRenderer": {"videoId": "ADVIDEO1234", "title": {"simpleText": "Buy Now"}}},
            "itemSectionRenderer": {
                "contents": [
                    {"videoRenderer": {
                        "videoId": "dQw4w9WgXcQ",
                        "title": {"runs": [{"text": "Cedar Box"}]},
                        "ownerText": {"simpleText": "Maker"},
                        "lengthText": {"simpleText": "4:20"}
                    }},
                    {"videoRenderer": {
                        "videoId": "SPONSORED11",
                        "isAd": true,
                        "title": {"simpleText": "Ad Video"}
                    }}
                ]
            }
        }
    })";
    const auto itHits = VideoExtractor::parseInnerTubeSearch(itSearchJson);
    QCOMPARE(itHits.size(), 1);
    QCOMPARE(itHits.at(0).id, QStringLiteral("dQw4w9WgXcQ"));
    QCOMPARE(itHits.at(0).title, QStringLiteral("Cedar Box"));
    QCOMPARE(itHits.at(0).durationMs, 260000);
}

void BuilderLauncherTests::videoFloatingPopOutQualityChaptersAndProgress() {
    QStandardPaths::setTestModeEnabled(true);
    MockHttpServer server;
    QVERIFY(server.listen());

    const auto minimalWav = []() {
        QByteArray wav;
        const quint32 dataSize = 1600;
        const quint32 chunkSize = 36 + dataSize;
        auto put32 = [&](quint32 v) {
            wav.append(char(v & 0xff));
            wav.append(char((v >> 8) & 0xff));
            wav.append(char((v >> 16) & 0xff));
            wav.append(char((v >> 24) & 0xff));
        };
        auto put16 = [&](quint16 v) {
            wav.append(char(v & 0xff));
            wav.append(char((v >> 8) & 0xff));
        };
        wav.append("RIFF");
        put32(chunkSize);
        wav.append("WAVEfmt ");
        put32(16);
        put16(1);
        put16(1);
        put32(8000);
        put32(16000);
        put16(2);
        put16(16);
        wav.append("data");
        put32(dataSize);
        wav.append(QByteArray(int(dataSize), '\0'));
        return wav;
    };

    server.handler = [&](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.path.startsWith(QLatin1String("/api/videos/search"))) {
            res.body = R"({"results":[{"id":"dQw4w9WgXcQ","url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ","title":"Cedar Bench","author":"Shop","durationMs":120000}]})";
        } else if (req.path.startsWith(QLatin1String("/api/videos/resolve"))) {
            res.body = R"({
                "ok": true,
                "id": "dQw4w9WgXcQ",
                "title": "Cedar Bench",
                "author": "Shop",
                "durationMs": 120000,
                "muxed": false,
                "videoUrl": "/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=1080",
                "audioUrl": "/api/videos/stream?kind=audio&id=dQw4w9WgXcQ&src=a",
                "chapters": [{"title": "Intro", "startMs": 0}, {"title": "Assembly", "startMs": 45000}],
                "qualities": [
                    {"label": "1080p", "height": 1080, "videoUrl": "/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=1080", "audioUrl": "/api/videos/stream?kind=audio&id=dQw4w9WgXcQ&src=a", "muxed": false, "videoType": "video/mp4", "audioType": "audio/mp4"},
                    {"label": "360p", "height": 360, "videoUrl": "/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=360", "audioUrl": "/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=360", "muxed": true, "videoType": "video/mp4", "audioType": "video/mp4"}
                ]
            })";
        } else if (req.path.startsWith(QLatin1String("/api/videos/stream"))) {
            res.contentType = QByteArrayLiteral("audio/wav");
            res.body = minimalWav();
        }
        return res;
    };

    Backend backend;
    backend.loadDemo();
    backend.m_api = server.url();
    backend.m_token = QStringLiteral("tok");
    backend.go(QStringLiteral("videos"));

    // 1. Typing a non-URL query on videos searches YouTube and shows hits.
    backend.setDraft(QStringLiteral("cedar bench"));
    backend.submit();
    QTRY_COMPARE(backend.rows().size(), 1);
    QCOMPARE(backend.rows().first().toMap().value(QStringLiteral("kind")).toString(), QStringLiteral("video-hit"));

    // 2. Activating the hit saves and resolves into dual HD playback with qualities & chapters.
    backend.activateSelection();
    QTRY_COMPARE(backend.page(), QStringLiteral("video"));
    QVERIFY(backend.videoVisible());
    QVERIFY(!backend.videoFloatingActive());
    QVERIFY(backend.m_splitVideo);
    QCOMPARE(backend.videoQuality(), QStringLiteral("1080p"));
    QCOMPARE(backend.videoQualities().size(), 2);
    QCOMPARE(backend.videoChapters().size(), 2);

    // 3. Switching to muxed 360p switches from split dual-player to single muxed player.
    backend.selectVideoQuality(QStringLiteral("360p"));
    QCOMPARE(backend.videoQuality(), QStringLiteral("360p"));
    QVERIFY(!backend.m_splitVideo);
    QCOMPARE(backend.m_player.source(),
             QUrl(server.url() + QStringLiteral("/api/videos/stream?kind=video&id=dQw4w9WgXcQ&src=360")));

    // 4. Navigating away activates floating in-app mini-player.
    backend.go(QStringLiteral("tasks"));
    QVERIFY(!backend.videoVisible());
    QVERIFY(backend.videoFloatingActive());

    // 5. Pop-out hides mini-player and activates always-on-top VideoPopup window state.
    backend.popOutVideo();
    QVERIFY(backend.videoPoppedOut());
    QVERIFY(!backend.videoFloatingActive());
    QVERIFY(!backend.videoVisible());

    // 6. Docking brings user back to video page inline.
    backend.dockVideo();
    QVERIFY(!backend.videoPoppedOut());
    QCOMPARE(backend.page(), QStringLiteral("video"));
    QVERIFY(backend.videoVisible());

    // 7. Audio-only toggle disables picture and stays playing audio.
    backend.toggleVideoAudioOnly();
    QVERIFY(backend.videoAudioOnly());
    QVERIFY(!backend.videoVisible());
    backend.toggleVideoAudioOnly();
    QVERIFY(!backend.videoAudioOnly());
    QVERIFY(backend.videoVisible());

    // 8. Video progress saves & resumes via videos.progress.
    const QString vidId = savedVideoId(QStringLiteral("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    backend.m_doc = saveVideoProgress(backend.m_doc, vidId, 42000, 120000, 5000);
    QCOMPARE(videoResumeMs(backend.m_doc, vidId), 42000);
    backend.closeFloatingVideo();
    QVERIFY(!backend.videoVisible());
    QVERIFY(!backend.videoFloatingActive());
    QVERIFY(backend.nowPlaying().isEmpty());
}

void BuilderLauncherTests::articleSpeechHashTtsDownloadPlaybackAndVoice() {
    // 1. Exact parity with website/public/web/article-audio.js speechHash().
    QCOMPARE(speechHash(QStringLiteral("Hello world. Second sentence here!")), QStringLiteral("9770aedd20226a76"));
    QCOMPARE(speechHash(QString()), QStringLiteral("eaa118b081a00518"));
    QCOMPARE(speechHash(QStringLiteral("Æblegrød og blåbær — café")), QStringLiteral("c7e8e31d08af4783"));
    QCOMPARE(normalizeArticleVoice(QStringLiteral("EVE")), QStringLiteral("eve"));
    QCOMPARE(normalizeArticleVoice(QStringLiteral("unknown")), QStringLiteral("leo"));
    QCOMPARE(storedPieces(QStringLiteral("Short article text.")).size(), 1);

    QStandardPaths::setTestModeEnabled(true);
    const QString dataDir = deskDataDir();
    QVERIFY(!dataDir.contains(QStringLiteral("/cdr/builder-launcher")));
    QDir(dataDir).removeRecursively();

    MockHttpServer server;
    QVERIFY(server.listen());

    bool pieceGenerated = false;
    int postCount = 0;
    int downloadCount = 0;
    server.handler = [&](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.method == QLatin1String("GET") && req.path.startsWith(QLatin1String("/api/articles/audio")) &&
            req.path.contains(QLatin1String("index="))) {
            ++downloadCount;
            res.contentType = QByteArrayLiteral("audio/mpeg");
            res.body = QByteArrayLiteral("ID3-FAKE-MP3-PAYLOAD-FOR-TEST");
        } else if (req.method == QLatin1String("GET") && req.path.startsWith(QLatin1String("/api/articles/audio"))) {
            QJsonObject out;
            out.insert(QStringLiteral("ready"), pieceGenerated ? QJsonArray{0} : QJsonArray{});
            res.body = QJsonDocument(out).toJson(QJsonDocument::Compact);
        } else if (req.method == QLatin1String("POST") && req.path == QLatin1String("/api/articles/audio")) {
            ++postCount;
            pieceGenerated = true;
            res.body = R"({"ready":true,"total":1,"index":0})";
        }
        return res;
    };

    Backend backend;
    backend.m_api = server.url();
    backend.m_token = QStringLiteral("tok");
    const QString artId = articleIdForUrl(QStringLiteral("https://example.com/post"));
    const QString artText = QStringLiteral("Hello world. Second sentence here!");
    QJsonObject article;
    article.insert(QStringLiteral("id"), artId);
    article.insert(QStringLiteral("url"), QStringLiteral("https://example.com/post"));
    article.insert(QStringLiteral("title"), QStringLiteral("My Essay"));
    article.insert(QStringLiteral("publication"), QStringLiteral("example.com"));
    article.insert(QStringLiteral("text"), artText);
    QJsonObject reads;
    reads.insert(QStringLiteral("articles"), QJsonArray{article});
    backend.m_doc.insert(QStringLiteral("reads"), reads);

    // 2. Opening article probes GET with autoPrepare=false -> MUST NOT trigger POST TTS synthesis!
    backend.m_detailId = artId;
    backend.m_page = QStringLiteral("article");
    backend.probeArticleAudio(artId, false);
    QTRY_VERIFY(!server.requests.isEmpty());
    QTest::qWait(50);
    QCOMPARE(postCount, 0);
    QCOMPARE(backend.articleAudioStatus(), QString());

    // Explicit prepare triggers POST -> marks ready.
    backend.prepareArticleAudio();
    QTRY_COMPARE(backend.articleAudioStatus(), QStringLiteral("ready"));
    QCOMPARE(postCount, 1);

    // 3. Playing downloads MP3 piece to cache and starts local playback.
    backend.playArticleAudio();
    QTRY_COMPARE(downloadCount, 1);
    const QString expectedFile =
        QStringLiteral("%1/article-audio/%2-leo-%3-0.mp3").arg(deskDataDir(), artId, speechHash(artText));
    QTRY_VERIFY(QFile::exists(expectedFile));
    QCOMPARE(backend.m_player.source(), QUrl::fromLocalFile(expectedFile));
    QCOMPARE(backend.nowPlaying(), QStringLiteral("My Essay — example.com"));

    // 4. Bar publishes active article audio as media with kind="article".
    backend.publishBar();
    QFile barFile(barStatusPath());
    QVERIFY(barFile.open(QIODevice::ReadOnly));
    const auto barObj = QJsonDocument::fromJson(barFile.readAll()).object();
    QCOMPARE(barObj.value(QStringLiteral("media")).toObject().value(QStringLiteral("kind")).toString(),
             QStringLiteral("article"));
    QCOMPARE(barObj.value(QStringLiteral("media")).toObject().value(QStringLiteral("id")).toString(), artId);

    // 5. Voice change persists in reads.voice.
    backend.setArticleVoice(QStringLiteral("eve"));
    QCOMPARE(backend.articleVoice(), QStringLiteral("eve"));
    QCOMPARE(backend.m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("voice")).toString(),
             QStringLiteral("eve"));
}

void BuilderLauncherTests::backupCryptoAndS3PushPullMerge() {
    // 1. Cross-platform BLB1 AES-256-GCM + PBKDF2-HMAC-SHA256 vector parity with website/public/web/crypto.js!
    const QByteArray salt = QByteArray::fromHex("000102030405060708090a0b0c0d0e0f");
    const QByteArray iv = QByteArray::fromHex("101112131415161718191a1b");
    const QByteArray plain = QByteArrayLiteral("{\"items\":[{\"id\":\"t1\",\"text\":\"Cedar joint\"}]}");
    QString err;
    const QByteArray deterministic =
        encryptBackupDeterministic(plain, QStringLiteral("hunter2-secret"), salt, iv, &err);
    QVERIFY(err.isEmpty());
    QCOMPARE(deterministic.toHex(),
             QByteArrayLiteral("424c4231000102030405060708090a0b0c0d0e0f101112131415161718191a1b4e3d4db7d2a32163a885532528748af6a9edc8d2f0569de88d8376cbf3895516ab5c9b9b7622ee81b5c6540e1b27516ead7e420080eeb53aff0004cb"));

    // 2. Round-trip + wrong-key + bad-header errors.
    const QByteArray roundTrip = encryptBackup(plain, QStringLiteral("passphrase-123"), &err);
    QVERIFY(err.isEmpty());
    QCOMPARE(decryptBackup(roundTrip, QStringLiteral("passphrase-123"), &err), plain);
    QVERIFY(err.isEmpty());
    QVERIFY(decryptBackup(roundTrip, QStringLiteral("wrong-key"), &err).isEmpty());
    QCOMPARE(err, QStringLiteral("Wrong encryption key."));
    QVERIFY(decryptBackup(QByteArrayLiteral("NOT_BLB1_DATA"), QStringLiteral("passphrase-123"), &err).isEmpty());
    QCOMPARE(err, QStringLiteral("Not an encrypted Builder Launcher backup."));

    // 3. S3 config saved locally with 0600 permissions, never in vault, and S3 Push -> S3 Pull merges!
    QStandardPaths::setTestModeEnabled(true);
    const QString dataDir = deskDataDir();
    QVERIFY(!dataDir.contains(QStringLiteral("/cdr/builder-launcher")));
    QDir(dataDir).removeRecursively();

    MockHttpServer server;
    QVERIFY(server.listen());
    QByteArray storedS3Object;
    QString seenPutAuth;
    QString seenGetAuth;
    server.handler = [&](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.method == QLatin1String("PUT") && req.path == QLatin1String("/my-bucket/builder-launcher/backup.enc")) {
            seenPutAuth = req.headers.value(QStringLiteral("authorization"));
            storedS3Object = req.body;
            res.status = 200;
            res.body = {};
        } else if (req.method == QLatin1String("GET") && req.path == QLatin1String("/my-bucket/builder-launcher/backup.enc")) {
            seenGetAuth = req.headers.value(QStringLiteral("authorization"));
            res.contentType = QByteArrayLiteral("application/octet-stream");
            res.body = storedS3Object;
        } else {
            res.status = 404;
        }
        return res;
    };

    // Works directly against S3 endpoint without Builder sign-in!
    Backend pusher;
    pusher.m_token.clear();
    pusher.m_includeAi = false;
    pusher.m_doc = addTask(emptyDoc(1000), QStringLiteral("Encrypt to S3"), 2000);
    auto settings = pusher.m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("apiKey"), QStringLiteral("do-not-upload"));
    pusher.m_doc.insert(QStringLiteral("settings"), settings);
    pusher.saveS3Config(server.url(), QStringLiteral("my-bucket"),
                        QStringLiteral("AKIA123"), QStringLiteral("SECRET456"), QStringLiteral("enc-pass-99"));

    // Verify 0600 permissions and non-vault storage.
    const QFileInfo s3Info(deskDataDir() + QStringLiteral("/s3.json"));
    QVERIFY(s3Info.exists());
    QVERIFY(!(s3Info.permissions() & (QFileDevice::ReadGroup | QFileDevice::WriteGroup | QFileDevice::ReadOther | QFileDevice::WriteOther)));
    QVERIFY(!pusher.m_doc.contains(QStringLiteral("s3")));

    pusher.s3Push();
    QTRY_COMPARE_WITH_TIMEOUT(pusher.status(), QStringLiteral("S3 backup uploaded."), 5000);
    QVERIFY(seenPutAuth.startsWith(QLatin1String("AWS4-HMAC-SHA256 Credential=AKIA123/")));
    QVERIFY(storedS3Object.startsWith("BLB1"));

    // Decrypting directly verifies AI credentials were stripped when includeAi is false.
    const QByteArray uploadedPlain = decryptBackup(storedS3Object, QStringLiteral("enc-pass-99"), &err);
    QVERIFY(err.isEmpty());
    const auto uploadedDoc = QJsonDocument::fromJson(uploadedPlain).object();
    QVERIFY(!uploadedDoc.value(QStringLiteral("settings")).toObject().contains(QStringLiteral("apiKey")));

    // Second desk (also signed out) pulls directly from S3, decrypts off-thread, and merges!
    Backend puller;
    puller.m_token.clear();
    puller.m_doc = addTask(emptyDoc(1000), QStringLiteral("Local desk task"), 3000);
    puller.s3Pull();
    QTRY_COMPARE_WITH_TIMEOUT(puller.status(), QStringLiteral("S3 backup restored."), 5000);
    QVERIFY(seenGetAuth.startsWith(QLatin1String("AWS4-HMAC-SHA256 Credential=AKIA123/")));
    const auto open = openTodos(puller.m_doc);
    QCOMPARE(open.size(), 2);

    // Forget S3 removes local s3.json and clears credentials.
    puller.forgetS3Config();
    QVERIFY(!QFile::exists(deskDataDir() + QStringLiteral("/s3.json")));
    QVERIFY(puller.s3Endpoint().isEmpty());
}

void BuilderLauncherTests::noteMarkdownPreviewToggle() {
    QStandardPaths::setTestModeEnabled(true);
    const QString dataDir = deskDataDir();
    QVERIFY(!dataDir.contains(QStringLiteral("/cdr/builder-launcher")));
    QDir(dataDir).removeRecursively();

    Backend backend;
    backend.m_token.clear();
    backend.m_doc = addNote(emptyDoc(1000), QStringLiteral("# Heading\n- **Bold** item"), 2000);
    const QString noteId = notesOf(backend.m_doc).first().value(QStringLiteral("id")).toString();
    backend.m_detailId = noteId;
    backend.m_page = QStringLiteral("note");
    backend.rebuild();

    QVERIFY(!backend.notePreview());
    backend.setComposing(true);
    backend.toggleNotePreview();
    QVERIFY(backend.notePreview());
    QVERIFY(!backend.m_composing);

    backend.toggleNotePreview();
    QVERIFY(!backend.notePreview());

    // Navigating away resets notePreview back to edit mode.
    backend.setNotePreview(true);
    QVERIFY(backend.notePreview());
    backend.go(QStringLiteral("notes"));
    QVERIFY(!backend.notePreview());
}

void BuilderLauncherTests::videoCaptionsWebVttXmlAndActiveCue() {
    // 1. WebVTT parsing (BOM, NOTE block, HH:MM:SS.mmm & MM:SS.mmm, settings, tags, entities).
    const QString vtt = QStringLiteral(
        "\uFEFFWEBVTT\n\n"
        "NOTE this is a comment\n\n"
        "1\n"
        "00:01.000 --> 00:03.500 align:start position:0%\n"
        "<c>Hello</c> &amp; <i>welcome</i>\n\n"
        "00:00:04.000 --> 00:00:06.250\n"
        "Line one\nLine two &#39;ok&#39;\n");
    const auto vttCues = VideoCaptions::parseWebVtt(vtt);
    QCOMPARE(vttCues.size(), 2);
    QCOMPARE(vttCues.at(0).startMs, 1000);
    QCOMPARE(vttCues.at(0).endMs, 3500);
    QCOMPARE(vttCues.at(0).text, QStringLiteral("Hello & welcome"));
    QCOMPARE(vttCues.at(1).startMs, 4000);
    QCOMPARE(vttCues.at(1).endMs, 6250);
    QCOMPARE(vttCues.at(1).text, QStringLiteral("Line one\nLine two 'ok'"));

    QCOMPARE(VideoCaptions::activeCaptionAt(vttCues, 999), QString());
    QCOMPARE(VideoCaptions::activeCaptionAt(vttCues, 1000), QStringLiteral("Hello & welcome"));
    QCOMPARE(VideoCaptions::activeCaptionAt(vttCues, 3499), QStringLiteral("Hello & welcome"));
    QCOMPARE(VideoCaptions::activeCaptionAt(vttCues, 3500), QString());
    QCOMPARE(VideoCaptions::activeCaptionAt(vttCues, 5000), QStringLiteral("Line one\nLine two 'ok'"));

    // 2. YouTube timedtext XML srv1 (<text start="..." dur="...">) and srv3 (<p t="..." d="...">).
    const QString srv1 = QStringLiteral(
        "<transcript><text start=\"1.5\" dur=\"2.0\">First &quot;cue&quot;</text>"
        "<text start=\"4.0\">Fallback dur</text></transcript>");
    const auto srv1Cues = VideoCaptions::parseTimedTextXml(srv1);
    QCOMPARE(srv1Cues.size(), 2);
    QCOMPARE(srv1Cues.at(0).startMs, 1500);
    QCOMPARE(srv1Cues.at(0).endMs, 3500);
    QCOMPARE(srv1Cues.at(0).text, QStringLiteral("First \"cue\""));
    QCOMPARE(srv1Cues.at(1).startMs, 4000);
    QCOMPARE(srv1Cues.at(1).endMs, 6000);

    const QString srv3 = QStringLiteral(
        "<timedtext><body><p t=\"2000\" d=\"1500\"><s>Nested</s> <s>srv3</s></p></body></timedtext>");
    const auto srv3Cues = VideoCaptions::parseCaptions(srv3.toUtf8());
    QCOMPARE(srv3Cues.size(), 1);
    QCOMPARE(srv3Cues.at(0).startMs, 2000);
    QCOMPARE(srv3Cues.at(0).endMs, 3500);
    QCOMPARE(srv3Cues.at(0).text, QStringLiteral("Nested srv3"));

    // 3. Extract channelId and captionTracks from yt-dlp, InnerTube, and Worker payloads.
    const QByteArray ytDlpJson = R"({
        "id": "dQw4w9WgXcQ",
        "title": "Demo",
        "uploader": "ChannelOne",
        "channel_id": "UC1234567890abcdef",
        "duration": 60,
        "formats": [
            {"url": "https://cdn.example/v.mp4", "ext": "mp4", "vcodec": "avc1", "acodec": "mp4a", "height": 720}
        ],
        "subtitles": {
            "en": [{"ext": "vtt", "url": "https://cdn.example/en.vtt", "name": "English"}]
        },
        "automatic_captions": {
            "da": [{"ext": "srv3", "url": "https://cdn.example/da.xml", "name": "Danish"}]
        }
    })";
    const auto ytRes = VideoExtractor::parseYtDlpInfo(ytDlpJson);
    QVERIFY(ytRes.ok);
    QCOMPARE(ytRes.channelId, QStringLiteral("UC1234567890abcdef"));
    QCOMPARE(ytRes.captionTracks.size(), 2);
    QCOMPARE(ytRes.captionTracks.at(0).languageCode, QStringLiteral("en"));
    QVERIFY(!ytRes.captionTracks.at(0).isAuto);
    QCOMPARE(ytRes.captionTracks.at(1).languageCode, QStringLiteral("da"));
    QVERIFY(ytRes.captionTracks.at(1).isAuto);

    const QByteArray itJson = R"({
        "playabilityStatus": {"status": "OK"},
        "videoDetails": {"videoId": "dQw4w9WgXcQ", "title": "IT", "author": "Auth", "channelId": "UCinner123", "lengthSeconds": "30"},
        "streamingData": {
            "formats": [{"url": "https://cdn.example/mux.mp4", "mimeType": "video/mp4; codecs=\"avc1, mp4a\"", "height": 360, "bitrate": 500000}]
        },
        "captions": {
            "playerCaptionsTracklistRenderer": {
                "captionTracks": [
                    {"baseUrl": "https://www.youtube.com/api/timedtext?v=1", "languageCode": "en", "name": {"simpleText": "English"}, "kind": "asr"}
                ]
            }
        }
    })";
    const auto itRes = VideoExtractor::parseInnerTubePlayer(itJson);
    QVERIFY(itRes.ok);
    QCOMPARE(itRes.channelId, QStringLiteral("UCinner123"));
    QCOMPARE(itRes.captionTracks.size(), 1);
    QVERIFY(itRes.captionTracks.at(0).isAuto);

    // 4. Backend caption track fetch + toggle + activeCaptionText update on playback tick.
    QStandardPaths::setTestModeEnabled(true);
    QDir(deskDataDir()).removeRecursively();

    MockHttpServer server;
    QVERIFY(server.listen());
    server.handler = [](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.path == QLatin1String("/caps/en.vtt")) {
            res.contentType = QByteArrayLiteral("text/vtt");
            res.body = QByteArrayLiteral("WEBVTT\n\n00:01.000 --> 00:05.000\nLive caption line\n");
        } else if (req.path == QLatin1String("/caps/da.xml")) {
            res.contentType = QByteArrayLiteral("application/xml");
            res.body = QByteArrayLiteral("<transcript><text start=\"1.0\" dur=\"4.0\">Dansk tekst</text></transcript>");
        }
        return res;
    };

    Backend backend;
    backend.m_localVideoExtract = false;
    backend.m_api = server.url();
    backend.m_sponsorBlockBase = server.url();
    ResolvedVideo rv;
    rv.ok = true;
    rv.id = QStringLiteral("dQw4w9WgXcQ");
    rv.title = QStringLiteral("Cap Video");
    rv.author = QStringLiteral("Author");
    rv.channelId = QStringLiteral("UCcap999");
    rv.videoUrl = server.url() + QStringLiteral("/v.mp4");
    rv.audioUrl = rv.videoUrl;
    rv.muxed = true;
    rv.captionTracks = {
        VideoCaptionTrack{QStringLiteral("en"), QStringLiteral("English"), server.url() + QStringLiteral("/caps/en.vtt"), false},
        VideoCaptionTrack{QStringLiteral("da"), QStringLiteral("Danish"), server.url() + QStringLiteral("/caps/da.xml"), true},
    };
    backend.m_videoId = QStringLiteral("yt-dQw4w9WgXcQ");
    backend.m_resolvedVideo = rv;

    QVERIFY(!backend.captionsEnabled());
    QCOMPARE(backend.videoCaptionTracks().size(), 2);
    backend.toggleCaptions();
    QVERIFY(backend.captionsEnabled());
    QTRY_COMPARE(backend.m_captionCues.size(), 1);
    backend.onVideoPositionTick(2000);
    QCOMPARE(backend.activeCaptionText(), QStringLiteral("Live caption line"));

    backend.selectCaptionTrack(QStringLiteral("da"));
    QTRY_COMPARE(backend.videoCaptionLang(), QStringLiteral("da"));
    QTRY_VERIFY(!backend.m_captionCues.isEmpty() && backend.m_captionCues.first().text == QStringLiteral("Dansk tekst"));
    backend.onVideoPositionTick(2000);
    QCOMPARE(backend.activeCaptionText(), QStringLiteral("Dansk tekst"));

    backend.toggleCaptions();
    QVERIFY(!backend.captionsEnabled());
    QCOMPARE(backend.activeCaptionText(), QString());
}

void BuilderLauncherTests::sponsorBlockParsingAutoSkipAndNoScrubLoop() {
    const QByteArray sbJson = R"([
        {"segment": [30.0, 45.5], "category": "outro"},
        {"segment": [10.0, 20.0], "category": "sponsor"},
        {"segment": [15.0, 10.0], "category": "invalid"}
    ])";
    const auto segs = VideoExtractor::parseSponsorBlockSegments(sbJson);
    QCOMPARE(segs.size(), 2);
    QCOMPARE(segs.at(0).startMs, 10000);
    QCOMPARE(segs.at(0).endMs, 20000);
    QCOMPARE(segs.at(0).category, QStringLiteral("sponsor"));
    QCOMPARE(segs.at(1).startMs, 30000);
    QCOMPARE(segs.at(1).endMs, 45500);

    QStandardPaths::setTestModeEnabled(true);
    QDir(deskDataDir()).removeRecursively();

    MockHttpServer server;
    QVERIFY(server.listen());
    server.handler = [&](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.path.startsWith(QLatin1String("/api/skipSegments"))) {
            res.body = sbJson;
            return res;
        }
        res.status = 404;
        return res;
    };

    Backend backend;
    backend.m_sponsorBlockBase = server.url();
    backend.m_videoId = QStringLiteral("yt-dQw4w9WgXcQ");
    backend.m_resolvedVideo.id = QStringLiteral("dQw4w9WgXcQ");
    QVERIFY(backend.sponsorBlockEnabled());

    backend.fetchSponsorBlockSegments(QStringLiteral("dQw4w9WgXcQ"));
    QTRY_COMPARE(backend.m_sponsorSegments.size(), 2);

    // Position inside sponsor segment [10000, 20000) triggers auto-skip once.
    backend.onVideoPositionTick(12000);
    QCOMPARE(backend.status(), QStringLiteral("Skipped sponsor"));
    QVERIFY(backend.m_skippedSponsorIndices.contains(0));

    // Scrubbing back into the same skipped segment must NOT re-skip!
    backend.setStatus(QString());
    backend.onVideoPositionTick(11000);
    QCOMPARE(backend.status(), QString());

    // Disabling SponsorBlock persists setting and clears segments.
    backend.setSponsorBlockEnabled(false);
    QVERIFY(!backend.sponsorBlockEnabled());
    QCOMPARE(backend.m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("sponsorBlockEnabled")).toBool(true), false);
    QVERIFY(backend.m_sponsorSegments.isEmpty());
}

void BuilderLauncherTests::youtubeChannelFeedSubscribeAndPlayback() {
    const QByteArray feedXml = R"(<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
      <yt:channelId>UCchan1234567890</yt:channelId>
      <title>Cedar Workshop</title>
      <entry>
        <id>yt:video:dQw4w9WgXcQ</id>
        <yt:videoId>dQw4w9WgXcQ</yt:videoId>
        <title>Joinery &amp; Planes</title>
        <author><name>Cedar Workshop</name></author>
        <published>2026-11-01T12:00:00+00:00</published>
        <media:thumbnail url="https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"/>
      </entry>
      <entry>
        <id>yt:video:abcdefghijk</id>
        <title>Second Video</title>
        <link rel="alternate" href="https://www.youtube.com/watch?v=abcdefghijk"/>
        <published>2026-11-02T12:00:00+00:00</published>
      </entry>
    </feed>)";

    const auto parsed = VideoExtractor::parseYouTubeChannelFeed(feedXml);
    QCOMPARE(parsed.channelId, QStringLiteral("UCchan1234567890"));
    QCOMPARE(parsed.title, QStringLiteral("Cedar Workshop"));
    QCOMPARE(parsed.videos.size(), 2);
    QCOMPARE(parsed.videos.at(0).id, QStringLiteral("dQw4w9WgXcQ"));
    QCOMPARE(parsed.videos.at(0).title, QStringLiteral("Joinery & Planes"));
    QCOMPARE(parsed.videos.at(1).id, QStringLiteral("abcdefghijk"));
    QCOMPARE(VideoExtractor::extractYouTubeChannelId(QStringLiteral("https://www.youtube.com/channel/UCchan1234567890")),
             QStringLiteral("UCchan1234567890"));
    QVERIFY(VideoExtractor::looksLikeYouTubeChannelUrl(QStringLiteral("https://youtube.com/@cedarworkshop")));
    QVERIFY(VideoExtractor::looksLikeYouTubeChannelUrl(QStringLiteral("UCchan1234567890")));

    QStandardPaths::setTestModeEnabled(true);
    QDir(deskDataDir()).removeRecursively();

    MockHttpServer server;
    QVERIFY(server.listen());
    server.handler = [&](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.path == QLatin1String("/@cedarworkshop")) {
            res.contentType = QByteArrayLiteral("text/html");
            res.body = QByteArrayLiteral("<html><script>var x={\"externalId\":\"UCchan1234567890\"};</script></html>");
            return res;
        }
        if (req.path.startsWith(QLatin1String("/feeds/videos.xml"))) {
            res.contentType = QByteArrayLiteral("application/atom+xml");
            res.body = feedXml;
            return res;
        }
        if (req.path.startsWith(QLatin1String("/api/videos/resolve"))) {
            res.body = R"({"id":"abcdefghijk","title":"Second Video","author":"Cedar Workshop","durationMs":120000,"videoUrl":"/v.mp4","audioUrl":"/v.mp4","muxed":true})";
            return res;
        }
        return res;
    };

    Backend backend;
    backend.m_api = server.url();
    backend.m_youtubeFeedBase = server.url();
    backend.m_sponsorBlockBase = server.url();
    backend.m_localVideoExtract = false;
    backend.m_token = QStringLiteral("tok");

    // 1. Pasting a @handle URL on "videos" resolves channelId from HTML, subscribes, and loads feed.
    backend.go(QStringLiteral("videos"));
    backend.setDraft(QStringLiteral("https://youtube.com/@cedarworkshop"));
    backend.submit();
    QTRY_COMPARE(backend.videoChannels().size(), 1);
    QCOMPARE(backend.videoChannels().first().toMap().value(QStringLiteral("channelId")).toString(),
             QStringLiteral("UCchan1234567890"));
    QTRY_COMPARE(backend.channelFeedVideos().size(), 2);
    // Feed is sorted newest publishedAt first ("abcdefghijk" is Nov 2 > "dQw4w9WgXcQ" Nov 1).
    QCOMPARE(backend.channelFeedVideos().first().toMap().value(QStringLiteral("id")).toString(),
             QStringLiteral("abcdefghijk"));

    // 2. Activating a channel-video row on "videos" saves and plays it!
    int feedRowIdx = -1;
    for (int i = 0; i < backend.rows().size(); ++i) {
        if (backend.rows().at(i).toMap().value(QStringLiteral("kind")).toString() == QLatin1String("channel-video")) {
            feedRowIdx = i;
            break;
        }
    }
    QVERIFY(feedRowIdx >= 0);
    backend.m_selected = feedRowIdx;
    backend.activateSelection();
    QTRY_COMPARE(backend.m_videoId, savedVideoId(QStringLiteral("https://www.youtube.com/watch?v=abcdefghijk")));

    // 3. Unsubscribing clears channel and feed.
    backend.unsubscribeChannel(QStringLiteral("UCchan1234567890"));
    QCOMPARE(backend.videoChannels().size(), 0);
    QCOMPARE(backend.channelFeedVideos().size(), 0);
}

void BuilderLauncherTests::offlineVideoDownloadAndLocalPlaybackPriority() {
    QStandardPaths::setTestModeEnabled(true);
    const QString dataDir = deskDataDir();
    QVERIFY(!dataDir.contains(QStringLiteral("/cdr/builder-launcher")));
    QDir(dataDir).removeRecursively();

    MockHttpServer server;
    QVERIFY(server.listen());
    int resolveCalls = 0;
    server.handler = [&](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.path == QLatin1String("/media/demo.mp4")) {
            res.contentType = QByteArrayLiteral("video/mp4");
            res.body = QByteArrayLiteral("FAKE_MP4_PAYLOAD_FOR_OFFLINE_TEST");
            return res;
        }
        if (req.path.startsWith(QLatin1String("/api/videos/resolve"))) {
            ++resolveCalls;
            res.body = R"({"id":"dQw4w9WgXcQ","title":"Online","author":"Auth","videoUrl":"/media/demo.mp4","audioUrl":"/media/demo.mp4","muxed":true})";
            return res;
        }
        return res;
    };

    Backend backend;
    backend.m_api = server.url();
    backend.m_sponsorBlockBase = server.url();
    backend.m_localVideoExtract = false;

    const QString vid = QStringLiteral("yt-dQw4w9WgXcQ");
    QJsonObject vObj;
    vObj.insert(QStringLiteral("id"), vid);
    vObj.insert(QStringLiteral("url"), QStringLiteral("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    vObj.insert(QStringLiteral("title"), QStringLiteral("Offline Talk"));
    vObj.insert(QStringLiteral("author"), QStringLiteral("Speaker"));
    QJsonObject vBag;
    vBag.insert(QStringLiteral("videos"), QJsonArray{vObj});
    backend.m_doc.insert(QStringLiteral("videos"), vBag);

    backend.m_videoId = vid;
    backend.m_resolvedVideo.ok = true;
    backend.m_resolvedVideo.id = QStringLiteral("dQw4w9WgXcQ");
    backend.m_resolvedVideo.title = QStringLiteral("Offline Talk");
    backend.m_resolvedVideo.author = QStringLiteral("Speaker");
    backend.m_resolvedVideo.muxed = true;
    backend.m_resolvedVideo.videoUrl = server.url() + QStringLiteral("/media/demo.mp4");
    backend.m_resolvedVideo.audioUrl = backend.m_resolvedVideo.videoUrl;

    QVERIFY(!backend.videoDownloaded());
    backend.downloadCurrentVideo();
    QTRY_VERIFY(!backend.videoDownloading());
    QVERIFY(backend.videoDownloaded());

    const QString expectedPath = dataDir + QStringLiteral("/videos/dQw4w9WgXcQ.mp4");
    QVERIFY(QFile::exists(expectedPath));
    QVERIFY(!QFile::exists(expectedPath + QStringLiteral(".part")));

    // Opening the saved video must play QUrl::fromLocalFile directly with ZERO network resolve calls!
    resolveCalls = 0;
    backend.resolveVideo(vid);
    QCOMPARE(resolveCalls, 0);
    QCOMPARE(backend.m_player.source(), QUrl::fromLocalFile(expectedPath));
    QCOMPARE(backend.page(), QStringLiteral("video"));

    // Deleting offline file removes it cleanly.
    backend.deleteDownloadedVideo(vid);
    QVERIFY(!backend.videoDownloaded());
    QVERIFY(!QFile::exists(expectedPath));
}

void BuilderLauncherTests::hermesUrlsDirectLanChatAndProbe() {
    // 1. Pure Hermes URL helpers.
    QCOMPARE(hermesApiBaseFromWeb(QStringLiteral("http://192.168.1.50:9119/")),
             QStringLiteral("http://192.168.1.50:8642"));
    QCOMPARE(hermesApiBaseFromWeb(QStringLiteral("http://hermes.local:8787")),
             QStringLiteral("http://hermes.local:8642"));
    QCOMPARE(hermesApiBaseFromWeb(QStringLiteral("https://hermes.example.com")),
             QStringLiteral("https://hermes.example.com"));

    QCOMPARE(hermesWebUrlWithPrompt(QStringLiteral("http://192.168.1.50:9119"), QStringLiteral("hello world")),
             QStringLiteral("http://192.168.1.50:9119?q=hello%20world"));
    const QString longPrompt(2500, QLatin1Char('a'));
    const QString cappedUrl = hermesWebUrlWithPrompt(QStringLiteral("http://localhost:9119"), longPrompt);
    QVERIFY(cappedUrl.endsWith(QString(2000, QLatin1Char('a'))));
    QVERIFY(!cappedUrl.endsWith(QString(2001, QLatin1Char('a'))));

    QVERIFY(isLocalOrLanUrl(QStringLiteral("http://localhost:9119")));
    QVERIFY(isLocalOrLanUrl(QStringLiteral("http://127.0.0.1:8642")));
    QVERIFY(isLocalOrLanUrl(QStringLiteral("http://10.0.0.12:9119")));
    QVERIFY(isLocalOrLanUrl(QStringLiteral("http://192.168.1.50:9119")));
    QVERIFY(isLocalOrLanUrl(QStringLiteral("http://172.16.5.2:9119")));
    QVERIFY(isLocalOrLanUrl(QStringLiteral("http://172.31.0.1:9119")));
    QVERIFY(isLocalOrLanUrl(QStringLiteral("http://hermes.local:9119")));
    QVERIFY(isLocalOrLanUrl(QStringLiteral("https://hermes.tail1234.ts.net")));
    QVERIFY(!isLocalOrLanUrl(QStringLiteral("https://hermes.example.com")));
    QVERIFY(!isLocalOrLanUrl(QStringLiteral("http://172.32.0.1:9119")));

    // 2. Direct LAN Hermes OpenAI-compatible API chat + probe (never proxies through cloud Worker!).
    QStandardPaths::setTestModeEnabled(true);
    QDir(deskDataDir()).removeRecursively();

    MockHttpServer workerServer;
    QVERIFY(workerServer.listen());
    int workerHits = 0;
    workerServer.handler = [&](const MockHttpRequest &) {
        ++workerHits;
        return MockHttpResponse{};
    };

    MockHttpServer lanHermes;
    QVERIFY(lanHermes.listen());
    bool requireAuth = false;
    bool webUiMode = false;
    QString seenAuthHeader;
    lanHermes.handler = [&](const MockHttpRequest &req) {
        MockHttpResponse res;
        seenAuthHeader = req.headers.value(QStringLiteral("authorization"));
        if (requireAuth) {
            res.status = 401;
            res.body = QByteArrayLiteral("{\"error\":\"Unauthorized\"}");
            return res;
        }
        if (webUiMode) {
            if (req.path == QLatin1String("/api/auth/status")) {
                res.body = QByteArrayLiteral("{\"authenticated\":true}");
                return res;
            }
            if (req.path == QLatin1String("/api/session/new")) {
                res.body = QByteArrayLiteral("{\"session_id\":\"s-1\"}");
                return res;
            }
            if (req.path == QLatin1String("/api/chat/start")) {
                res.body = QByteArrayLiteral("{\"stream_id\":\"st-1\"}");
                return res;
            }
            if (req.path.startsWith(QLatin1String("/api/chat/stream"))) {
                res.contentType = QByteArrayLiteral("text/event-stream");
                res.body = QByteArrayLiteral("event: token\ndata: {\"text\":\"WebUI \"}\n\nevent: token\ndata: {\"text\":\"Direct\"}\n\n");
                return res;
            }
        }
        if (req.path == QLatin1String("/v1/models")) {
            res.body = QByteArrayLiteral("{\"data\":[{\"id\":\"hermes\"}]}");
            return res;
        }
        if (req.path == QLatin1String("/v1/chat/completions")) {
            res.body = QByteArrayLiteral("{\"choices\":[{\"message\":{\"content\":\"Direct LAN Hermes reply\"}}]}");
            return res;
        }
        res.status = 404;
        return res;
    };

    Backend backend;
    backend.m_api = workerServer.url();
    backend.m_token = QStringLiteral("worker-tok");
    backend.m_includeAi = true;
    backend.setAiProvider(QStringLiteral("HERMES"));
    backend.saveApiKey(QStringLiteral("lan-secret"));
    backend.setHermesUrls({}, lanHermes.url());

    // Probe API -> Hermes connected.
    backend.probeHermesAccess();
    QTRY_VERIFY(!backend.hermesProbing());
    QCOMPARE(backend.hermesProbeStatus(), QStringLiteral("Hermes connected"));
    QCOMPARE(seenAuthHeader, QStringLiteral("Bearer lan-secret"));
    QCOMPARE(workerHits, 0);

    // Probe unauthorized -> Unauthorized.
    requireAuth = true;
    backend.probeHermesAccess();
    QTRY_VERIFY(!backend.hermesProbing());
    QCOMPARE(backend.hermesProbeStatus(), QStringLiteral("Unauthorized"));
    requireAuth = false;

    // Direct LAN chat via /v1/chat/completions.
    backend.ask(QStringLiteral("Ping LAN"));
    QTRY_VERIFY_WITH_TIMEOUT(!backend.asking(), 3000);
    QCOMPARE(workerHits, 0);
    const auto firstChat = backend.m_doc.value(QStringLiteral("chats")).toArray().first().toObject();
    QCOMPARE(firstChat.value(QStringLiteral("messages")).toArray().last().toObject().value(QStringLiteral("content")).toString(),
             QStringLiteral("Direct LAN Hermes reply"));

    // Direct LAN chat via Hermes Web UI SSE flow.
    webUiMode = true;
    backend.setHermesUrls(lanHermes.url(), {});
    backend.probeHermesAccess();
    QTRY_VERIFY(!backend.hermesProbing());
    QCOMPARE(backend.hermesProbeStatus(), QStringLiteral("Hermes connected"));

    backend.ask(QStringLiteral("Ping WebUI"));
    QTRY_VERIFY_WITH_TIMEOUT(!backend.asking(), 3000);
    QCOMPARE(workerHits, 0);
    const auto secondChat = backend.m_doc.value(QStringLiteral("chats")).toArray().first().toObject();
    QCOMPARE(secondChat.value(QStringLiteral("messages")).toArray().last().toObject().value(QStringLiteral("content")).toString(),
             QStringLiteral("WebUI Direct"));

    // Open in Hermes handoff URL.
    backend.openInHermes(QStringLiteral("Check build"));
    QCOMPARE(backend.m_lastHermesOpenedUrl, lanHermes.url() + QStringLiteral("?q=Check%20build"));
}

void BuilderLauncherTests::uiThemeAndToneSettingsPersistInVault() {
    Backend backend;
    QCOMPARE(backend.uiTheme(), QStringLiteral("CYBERPUNK"));
    QCOMPARE(backend.uiTone(), QStringLiteral("DARK"));

    backend.setUiTheme(QStringLiteral("minimal"));
    QCOMPARE(backend.uiTheme(), QStringLiteral("PLAIN"));
    QCOMPARE(backend.uiTone(), QStringLiteral("DARK"));

    backend.setUiTheme(QStringLiteral("material"));
    QCOMPARE(backend.uiTheme(), QStringLiteral("MATERIAL"));
    QCOMPARE(backend.uiTone(), QStringLiteral("LIGHT"));

    backend.setUiTone(QStringLiteral("dark"));
    QCOMPARE(backend.uiTone(), QStringLiteral("DARK"));

    backend.setUiTheme(QStringLiteral("ios"));
    QCOMPARE(backend.uiTheme(), QStringLiteral("IOS"));
    QCOMPARE(backend.uiTone(), QStringLiteral("LIGHT"));

    const auto settings = backend.m_doc.value(QStringLiteral("settings")).toObject();
    QCOMPARE(settings.value(QStringLiteral("uiTheme")).toString(), QStringLiteral("IOS"));
    QCOMPARE(settings.value(QStringLiteral("uiTone")).toString(), QStringLiteral("LIGHT"));

    backend.loadDemo();
    QCOMPARE(backend.openTaskCount(), 2);
    QCOMPARE(backend.peekDate(), QStringLiteral("monday, september 7"));
    QCOMPARE(backend.peekTime(), QStringLiteral("15:42"));
    QVERIFY(backend.homeWeather().contains(QStringLiteral("18°")));
    const auto dots = backend.dayDots();
    QCOMPARE(dots.size(), 24);
    QCOMPARE(dots.at(14).toString(), QStringLiteral("done"));
    QCOMPARE(dots.at(15).toString(), QStringLiteral("accent"));
    QCOMPARE(dots.at(16).toString(), QStringLiteral("idle"));
}

void BuilderLauncherTests::mergeSettingsProviderSwitchDropsOldCredentials() {
    QJsonObject older;
    older.insert(QStringLiteral("exportedAt"), 100);
    older.insert(QStringLiteral("settings"), QJsonObject{
        {QStringLiteral("provider"), QStringLiteral("XAI")},
        {QStringLiteral("apiKey"), QStringLiteral("xai-secret-key")},
        {QStringLiteral("oauthAccess"), QStringLiteral("xai-access")},
        {QStringLiteral("oauthRefresh"), QStringLiteral("xai-refresh")},
        {QStringLiteral("oauthAccount"), QStringLiteral("me@x.ai")},
        {QStringLiteral("oauthExpiresAtEpochMs"), 999999999.0},
    });

    // Switching provider to OPENAI with blank/omitted creds must NOT inherit XAI creds.
    QJsonObject newerSwitch;
    newerSwitch.insert(QStringLiteral("exportedAt"), 200);
    newerSwitch.insert(QStringLiteral("settings"), QJsonObject{
        {QStringLiteral("provider"), QStringLiteral("OPENAI")},
        {QStringLiteral("apiKey"), QString()},
    });
    const auto mergedSwitch = mergeDocs(older, newerSwitch).value(QStringLiteral("settings")).toObject();
    QCOMPARE(mergedSwitch.value(QStringLiteral("provider")).toString(), QStringLiteral("OPENAI"));
    QCOMPARE(mergedSwitch.value(QStringLiteral("apiKey")).toString(), QString());
    QVERIFY(!mergedSwitch.contains(QStringLiteral("oauthAccess")));
    QVERIFY(!mergedSwitch.contains(QStringLiteral("oauthRefresh")));
    QVERIFY(!mergedSwitch.contains(QStringLiteral("oauthAccount")));
    QVERIFY(!mergedSwitch.contains(QStringLiteral("oauthExpiresAtEpochMs")));

    // Same provider with blank apiKey still preserves older credentials.
    QJsonObject newerSame;
    newerSame.insert(QStringLiteral("exportedAt"), 200);
    newerSame.insert(QStringLiteral("settings"), QJsonObject{
        {QStringLiteral("provider"), QStringLiteral("XAI")},
        {QStringLiteral("apiKey"), QString()},
    });
    const auto mergedSame = mergeDocs(older, newerSame).value(QStringLiteral("settings")).toObject();
    QCOMPARE(mergedSame.value(QStringLiteral("apiKey")).toString(), QStringLiteral("xai-secret-key"));
    QCOMPARE(mergedSame.value(QStringLiteral("oauthRefresh")).toString(), QStringLiteral("xai-refresh"));
}

void BuilderLauncherTests::parseTimerInputMmSsBareMinutesAndPersistence() {
    // Explicit mm:ss and hh:mm:ss timers
    const auto t1 = parseTimerInput(QStringLiteral("timer 5:30"));
    QCOMPARE(t1.durationSec, 330);
    QCOMPARE(t1.label, QString());

    const auto t2 = parseTimerInput(QStringLiteral("timer 02:15 tea"));
    QCOMPARE(t2.durationSec, 135);
    QCOMPARE(t2.label, QStringLiteral("tea"));

    const auto t3 = parseTimerInput(QStringLiteral("timer 1:05:30 roast"));
    QCOMPARE(t3.durationSec, 3930);
    QCOMPARE(t3.label, QStringLiteral("roast"));

    const auto t4 = parseTimerInput(QStringLiteral("45:00"));
    QCOMPARE(t4.durationSec, 2700);

    const auto t5 = parseTimerInput(QStringLiteral("0:05:30"));
    QCOMPARE(t5.durationSec, 330);

    // Bare-minute inputs
    const auto b1 = parseTimerInput(QStringLiteral("15"));
    QCOMPARE(b1.durationSec, 900);
    QCOMPARE(b1.label, QString());

    const auto b2 = parseTimerInput(QStringLiteral("timer 25 deep work"));
    QCOMPARE(b2.durationSec, 1500);
    QCOMPARE(b2.label, QStringLiteral("deep work"));

    // Alarm clock inputs still do not get stolen by timer parser; "timer 5:30" is not stolen by alarm parser.
    QCOMPARE(parseTimerInput(QStringLiteral("7:30 stand up")).durationSec, 0);
    QVERIFY(parseAlarmInputs(QStringLiteral("timer 5:30")).isEmpty());

    // Local persistence and resetTimer()
    QTemporaryDir home;
    QVERIFY(home.isValid());
    qputenv("XDG_DATA_HOME", home.path().toUtf8());
    QFile::remove(deskDataDir() + QStringLiteral("/timers.json"));
    {
        Backend b;
        b.m_token.clear();
        b.startTimer(900, QStringLiteral("Pomodoro"));
        QCOMPARE(b.m_timers.size(), 1);
        const QString id = b.m_timers.first().id;
        b.m_timers[0].remainingMs = 123000;
        b.resetTimer(id);
        QVERIFY(!b.m_timers.first().running);
        QCOMPARE(b.m_timers.first().remainingMs, qint64(900000));
    }
    {
        Backend reloaded;
        QCOMPARE(reloaded.m_timers.size(), 1);
        QCOMPARE(reloaded.m_timers.first().label, QStringLiteral("Pomodoro"));
        QCOMPARE(reloaded.m_timers.first().durationMs, qint64(900000));
        QVERIFY(!reloaded.m_timers.first().running);
        reloaded.deleteTimer(reloaded.m_timers.first().id);
    }
    QFile::remove(deskDataDir() + QStringLiteral("/timers.json"));
}

void BuilderLauncherTests::positionLabelFormatsOneHourPlus() {
    QCOMPARE(formatPlaybackSeconds(0), QStringLiteral("0:00"));
    QCOMPARE(formatPlaybackSeconds(65), QStringLiteral("1:05"));
    QCOMPARE(formatPlaybackSeconds(3599), QStringLiteral("59:59"));
    QCOMPARE(formatPlaybackSeconds(3600), QStringLiteral("1:00:00"));
    QCOMPARE(formatPlaybackSeconds(3661), QStringLiteral("1:01:01"));
    QCOMPARE(formatPlaybackSeconds(36000), QStringLiteral("10:00:00"));
    QCOMPARE(formatPlaybackSeconds(-10), QStringLiteral("0:00"));
}

void BuilderLauncherTests::articleIdPathSanitization() {
    const QString clean = articleIdForUrl(QStringLiteral("https://example.com/post"));
    QCOMPARE(sanitizeArticleCacheId(clean), clean);
    QCOMPARE(sanitizeArticleCacheId(QStringLiteral("abc_123-XYZ")), QStringLiteral("abc_123-XYZ"));

    const QStringList unsafe = {
        QStringLiteral("../etc/passwd"),
        QStringLiteral("foo/bar"),
        QStringLiteral("foo\\bar"),
        QStringLiteral(".."),
        QStringLiteral("a..b"),
        QString(),
        QString(200, QLatin1Char('a')),
    };
    for (const QString &bad : unsafe) {
        const QString safe = sanitizeArticleCacheId(bad);
        QVERIFY(safe.startsWith(QLatin1String("safe-")));
        QVERIFY(!safe.contains(QLatin1Char('/')));
        QVERIFY(!safe.contains(QLatin1Char('\\')));
        QVERIFY(!safe.contains(QLatin1String("..")));
    }
}

void BuilderLauncherTests::directS3SigV4Vector() {
    QCOMPARE(s3RegionFor(QStringLiteral("https://s3.us-east-1.amazonaws.com")), QStringLiteral("us-east-1"));
    QCOMPARE(s3RegionFor(QStringLiteral("https://s3.eu-west-1.amazonaws.com")), QStringLiteral("eu-west-1"));
    QCOMPARE(s3RegionFor(QStringLiteral("https://abc.r2.cloudflarestorage.com")), QStringLiteral("auto"));
    QCOMPARE(s3ObjectUrl(QStringLiteral("https://abc.r2.cloudflarestorage.com/"), QStringLiteral("/my-bucket/")),
             QStringLiteral("https://abc.r2.cloudflarestorage.com/my-bucket/builder-launcher/backup.enc"));

    // Cross-platform verified vectors matching website/public/web/s3.js!
    const auto h1 = s3SignRequest(
        QStringLiteral("GET"),
        s3ObjectUrl(QStringLiteral("https://s3.us-east-1.amazonaws.com"), QStringLiteral("my-bucket")),
        QStringLiteral("AKIAEXAMPLE"), QStringLiteral("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
        QStringLiteral("us-east-1"), QByteArray(), QStringLiteral("20260417T120000Z"));
    QCOMPARE(h1.value(QStringLiteral("x-amz-content-sha256")),
             QStringLiteral("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"));
    QCOMPARE(h1.value(QStringLiteral("authorization")),
             QStringLiteral("AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20260417/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=0fcb1abb15bbbcfac8a63268aac02984b9ce065b9e7bcf828dc5193736a26971"));

    const auto h2 = s3SignRequest(
        QStringLiteral("PUT"),
        s3ObjectUrl(QStringLiteral("https://abc.r2.cloudflarestorage.com"), QStringLiteral("my-bucket")),
        QStringLiteral("R2KEY"), QStringLiteral("R2SECRET"), QStringLiteral("auto"),
        QByteArrayLiteral("BLB1payload"), QStringLiteral("20260417T120000Z"),
        {{QStringLiteral("content-type"), QStringLiteral("application/octet-stream")}});
    QCOMPARE(h2.value(QStringLiteral("x-amz-content-sha256")),
             QStringLiteral("ba01cab44f04425ca21a075b2562a3b009dab06a399d43f3533b520a16eb6abb"));
    QCOMPARE(h2.value(QStringLiteral("authorization")),
             QStringLiteral("AWS4-HMAC-SHA256 Credential=R2KEY/20260417/auto/s3/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=5aeb20a64b3640faadbc7a8a957ce33f02cd63d5fd536b8564f08828d86a0898"));
}

void BuilderLauncherTests::parseHermesSseReplyErrorHandling() {
    QString err;
    const QString ok = parseHermesSseReply(
        QByteArrayLiteral("event: token\ndata: {\"text\":\"Hello \"}\n\nevent: done\ndata: {\"text\":\"world\"}\n\n"), &err);
    QCOMPARE(ok, QStringLiteral("Hello world"));
    QVERIFY(err.isEmpty());

    const QString failed = parseHermesSseReply(
        QByteArrayLiteral("event: token\ndata: {\"text\":\"Partial\"}\n\nevent: error\ndata: {\"error\":\"Model overloaded\"}\n\n"),
        &err);
    QVERIFY(failed.isEmpty());
    QCOMPARE(err, QStringLiteral("Model overloaded"));

    const auto sel = parseHermesModelValue(QStringLiteral("@anthropic:claude-sonnet-4-5"));
    QCOMPARE(sel.model, QStringLiteral("claude-sonnet-4-5"));
    QCOMPARE(sel.providerId, QStringLiteral("anthropic"));
    QCOMPARE(formatHermesModelValue(QStringLiteral("gpt-4.1"), QStringLiteral("openai")),
             QStringLiteral("@openai:gpt-4.1"));

    const QVariantMap catalog = parseHermesModelsCatalog(QByteArrayLiteral(
        "{\"default_model\":\"claude-sonnet-4-5\",\"groups\":["
        "{\"provider_id\":\"anthropic\",\"name\":\"Anthropic\",\"models\":[{\"id\":\"claude-sonnet-4-5\",\"name\":\"Claude Sonnet 4.5\"},{\"id\":\"claude-opus-4\",\"name\":\"Claude Opus 4\"}]},"
        "{\"provider_id\":\"openai\",\"name\":\"OpenAI\",\"models\":[{\"id\":\"gpt-4.1\",\"name\":\"GPT-4.1\"}]}"
        "]}"));
    const QVariantList groups = catalog.value(QStringLiteral("groups")).toList();
    QCOMPARE(groups.size(), 2);
    QCOMPARE(hermesModelDisplayLabel(QStringLiteral("@anthropic:claude-sonnet-4-5"), groups, QStringLiteral("claude-sonnet-4-5")),
             QStringLiteral("Claude Sonnet 4.5 (Anthropic)"));

    const QVariantList filtered = filterHermesModelGroups(groups, QStringLiteral("anthropic opus"));
    QCOMPARE(filtered.size(), 1);
    QCOMPARE(filtered.first().toMap().value(QStringLiteral("models")).toList().size(), 1);

    const QVariantMap toolEv = parseHermesStreamEvent(
        QStringLiteral("tool"), QStringLiteral("{\"tid\":\"t1\",\"name\":\"terminal\",\"args\":{\"command\":\"git status\"}}"));
    QCOMPARE(toolEv.value(QStringLiteral("type")).toString(), QStringLiteral("tool"));
    QCOMPARE(toolEv.value(QStringLiteral("summary")).toString(), QStringLiteral("git status"));

    const QVariantMap appEv = parseHermesStreamEvent(
        QStringLiteral("approval"),
        QStringLiteral("{\"pending\":{\"approval_id\":\"a1\",\"command\":\"rm -rf tmp\",\"description\":\"clean\"}}"));
    QCOMPARE(appEv.value(QStringLiteral("type")).toString(), QStringLiteral("approval"));
    QCOMPARE(appEv.value(QStringLiteral("pending")).toMap().value(QStringLiteral("approvalId")).toString(),
             QStringLiteral("a1"));
}

void BuilderLauncherTests::settingsParityPodcastsArticlesAndStocks() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());

    Backend backend;
    backend.m_doc = emptyDoc(1000);
    backend.m_dirty = false;

    // 1. Podcasts: playbackSpeed, skipSilence, and OPML round-trip
    QCOMPARE(backend.podcastPlaybackSpeed(), 1.0);
    QCOMPARE(backend.podcastSkipSilence(), false);

    backend.m_episodeId = QStringLiteral("ep-1");
    backend.setPodcastPlaybackSpeed(1.75);
    QCOMPARE(backend.podcastPlaybackSpeed(), 1.75);
    QCOMPARE(backend.m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("playbackSpeed")).toDouble(), 1.75);
    QCOMPARE(backend.playbackRate(), 1.75);
    QVERIFY(backend.dirty());
    backend.m_episodeId.clear();

    backend.setPodcastSkipSilence(true);
    QCOMPARE(backend.podcastSkipSilence(), true);
    QCOMPARE(backend.m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("skipSilence")).toBool(), true);

    const QString opmlIn = QStringLiteral(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        "<opml version=\"2.0\">\n"
        "  <head><title>Subs</title></head>\n"
        "  <body>\n"
        "    <outline text=\"Acquired\" type=\"rss\" xmlUrl=\"https://feeds.example.com/acquired.xml\"/>\n"
        "    <outline title=\"ATP\" type=\"rss\" xmlUrl=\"https://feeds.example.com/atp.xml\"/>\n"
        "    <outline text=\"Duplicate\" type=\"rss\" xmlUrl=\"https://feeds.example.com/acquired.xml\"/>\n"
        "    <outline text=\"Invalid\" type=\"rss\" xmlUrl=\"ftp://bad.example.com/feed.xml\"/>\n"
        "  </body>\n"
        "</opml>");
    QCOMPARE(backend.importPodcastOpmlText(opmlIn), 2);
    QCOMPARE(backend.importPodcastOpmlText(opmlIn), 0); // deduped
    const auto shows = backend.m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray();
    QCOMPARE(shows.size(), 2);

    const QString opmlPath = dir.path() + QStringLiteral("/subs.opml");
    QVERIFY(backend.exportPodcastOpmlToPath(opmlPath));
    const QString exportedOpml = backend.exportPodcastOpmlText();
    QVERIFY(exportedOpml.contains(QStringLiteral("<opml version=\"2.0\">")));
    QVERIFY(exportedOpml.contains(QStringLiteral("https://feeds.example.com/acquired.xml")));
    QVERIFY(exportedOpml.contains(QStringLiteral("https://feeds.example.com/atp.xml")));

    Backend second;
    second.m_doc = emptyDoc(1000);
    QVERIFY(second.importPodcastOpmlFromPath(opmlPath));
    QCOMPARE(second.m_doc.value(QStringLiteral("podcasts")).toObject().value(QStringLiteral("shows")).toArray().size(), 2);

    // 2. Articles: voice & reading speed
    QCOMPARE(backend.articleSpeed(), 1.0);
    backend.setArticleVoice(QStringLiteral("eve"));
    QCOMPARE(backend.articleVoice(), QStringLiteral("eve"));
    QCOMPARE(backend.m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("voice")).toString(),
             QStringLiteral("eve"));
    backend.m_articleAudioId = QStringLiteral("art-1");
    backend.setArticleSpeed(1.5);
    QCOMPARE(backend.articleSpeed(), 1.5);
    QCOMPARE(backend.m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("speed")).toDouble(), 1.5);
    QCOMPARE(backend.playbackRate(), 1.5);
    backend.m_articleAudioId.clear();

    // 3. Stocks: stockInsert (TOP vs BOTTOM), addTicker, CSV export/import
    QCOMPARE(backend.stockInsert(), QStringLiteral("TOP"));
    backend.m_doc = addTicker(backend.m_doc, QStringLiteral("AAPL"), QStringLiteral("Apple Inc."), QStringLiteral("NASDAQ"), 100);
    backend.m_doc = addTicker(backend.m_doc, QStringLiteral("MSFT"), QStringLiteral("Microsoft"), QStringLiteral("NASDAQ"), 200);
    {
        const auto w = backend.m_doc.value(QStringLiteral("watchlist")).toArray();
        QCOMPARE(w.size(), 2);
        QCOMPARE(w.at(0).toObject().value(QStringLiteral("symbol")).toString(), QStringLiteral("MSFT"));
        QCOMPARE(w.at(1).toObject().value(QStringLiteral("symbol")).toString(), QStringLiteral("AAPL"));
    }

    backend.setStockInsert(QStringLiteral("BOTTOM"));
    QCOMPARE(backend.stockInsert(), QStringLiteral("BOTTOM"));
    backend.m_doc = addTicker(backend.m_doc, QStringLiteral("NVDA"), QStringLiteral("NVIDIA"), QStringLiteral("NASDAQ"), 300);
    {
        const auto w = backend.m_doc.value(QStringLiteral("watchlist")).toArray();
        QCOMPARE(w.size(), 3);
        QCOMPARE(w.at(2).toObject().value(QStringLiteral("symbol")).toString(), QStringLiteral("NVDA"));
    }

    const QString csvOut = backend.watchlistCsv();
    QVERIFY(csvOut.startsWith(QStringLiteral("Exchange,Ticker,Name\n")));
    QVERIFY(csvOut.contains(QStringLiteral("NASDAQ,AAPL,Apple Inc.")));
    QVERIFY(csvOut.contains(QStringLiteral("NASDAQ,NVDA,NVIDIA")));

    // Import our CSV, Apple Stocks CSV, and one-ticker-per-line
    QCOMPARE(backend.importWatchlistCsvText(QStringLiteral("Symbol,Name\nGOOG,\"Alphabet, Inc.\"\nAAPL,Apple Inc.\n")), 1);
    QCOMPARE(backend.importWatchlistCsvText(QStringLiteral("BRK.B\nSPY\n")), 2);
    const QString csvPath = dir.path() + QStringLiteral("/watch.csv");
    write(csvPath, "Exchange,Ticker,Name\nNYSE,TSLA,Tesla\n");
    QVERIFY(backend.importWatchlistCsvFromPath(csvPath));
    {
        const auto w = backend.m_doc.value(QStringLiteral("watchlist")).toArray();
        QCOMPARE(w.size(), 7);
        QCOMPARE(w.last().toObject().value(QStringLiteral("symbol")).toString(), QStringLiteral("TSLA"));
    }
}

void BuilderLauncherTests::settingsParityClockHabitsCaptionsAutoSyncAiAndWeather() {
    MockHttpServer server;
    QVERIFY(server.listen());
    server.handler = [](const MockHttpRequest &req) -> MockHttpResponse {
        if (req.path.startsWith(QLatin1String("/api/weather/search"))) {
            return {200,
                    "application/json",
                    "{\"results\":["
                    "{\"name\":\"Kitchener\",\"admin1\":\"Ontario\",\"country\":\"Canada\",\"latitude\":43.45,\"longitude\":-80.49},"
                    "{\"name\":\"Kitchener\",\"admin1\":\"New South Wales\",\"country\":\"Australia\",\"latitude\":-32.88,\"longitude\":151.37}"
                    "]}"};
        }
        if (req.path.startsWith(QLatin1String("/api/weather/forecast"))) {
            return {200, "application/json", "{\"current\":{\"temperature_2m\":21.0,\"weather_code\":0}}"};
        }
        return {200, "application/json", "{}"};
    };

    Backend backend;
    backend.m_api = server.url();
    backend.m_doc = emptyDoc(1000);
    backend.m_dirty = false;

    // 1. Clock & Habits settings
    QCOMPARE(backend.clockSound(), QStringLiteral("PULSE"));
    QCOMPARE(backend.clockVolume(), 50);
    QCOMPARE(backend.habitReminders(), true);
    QCOMPARE(backend.habitSound(), QStringLiteral("PULSE"));

    backend.setClockSound(QStringLiteral("CHIRP"));
    QCOMPARE(backend.clockSound(), QStringLiteral("CHIRP"));
    QCOMPARE(backend.m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("clockSound")).toString(),
             QStringLiteral("CHIRP"));

    backend.setClockVolume(120);
    QCOMPARE(backend.clockVolume(), 100);
    backend.setClockVolume(75);
    QCOMPARE(backend.clockVolume(), 75);
    QCOMPARE(backend.m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("clockVolume")).toInt(), 75);

    // Silence before testAlarmSound so offscreen test doesn't spawn external audio
    backend.setClockSound(QStringLiteral("OFF"));
    backend.testAlarmSound();
    QCOMPARE(backend.status(), QStringLiteral("Testing alarm sound."));

    backend.setHabitSound(QStringLiteral("SOFT"));
    QCOMPARE(backend.habitSound(), QStringLiteral("SOFT"));
    backend.setHabitReminders(false);
    QCOMPARE(backend.habitReminders(), false);

    // Verify checkAlarms() honors habitReminders == false
    QJsonObject h = parseHabit(QStringLiteral("stretch daily"));
    h.insert(QStringLiteral("id"), QStringLiteral("h-off"));
    h.insert(QStringLiteral("createdAt"), double(QDateTime::currentMSecsSinceEpoch() - 24LL * 3600 * 1000));
    h.insert(QStringLiteral("updatedAt"), 1000.0);
    h.insert(QStringLiteral("enabled"), true);
    h.insert(QStringLiteral("times"), QJsonArray{0});
    backend.m_doc.insert(QStringLiteral("habits"), QJsonArray{h});
    backend.m_habitReminded.clear();
    backend.checkAlarms();
    QVERIFY(backend.m_habitReminded.isEmpty());

    // 2. Videos: captionsEnabled & clear videoResolverUrl
    QCOMPARE(backend.captionsEnabled(), false);
    backend.setCaptionsEnabled(true);
    QCOMPARE(backend.captionsEnabled(), true);
    QCOMPARE(backend.m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("captionsEnabled")).toBool(), true);
    backend.setCaptionsEnabled(false);
    QCOMPARE(backend.captionsEnabled(), false);

    backend.setVideoResolverUrl(QStringLiteral("https://pipedapi.kavin.rocks"));
    QCOMPARE(backend.videoResolverUrl(), QStringLiteral("https://pipedapi.kavin.rocks"));
    backend.setVideoResolverUrl(QString());
    QCOMPARE(backend.videoResolverUrl(), QString());

    // 3. AI access status & clearApiKey
    backend.setAiProvider(QStringLiteral("XAI"));
    QCOMPARE(backend.aiAccessStatus(), QStringLiteral("No API key set"));
    backend.setIncludeAi(true);
    backend.saveApiKey(QStringLiteral("sk-test-123"));
    QCOMPARE(backend.aiAccessStatus(), QStringLiteral("Using API key"));
    backend.m_dirty = false;
    backend.clearApiKey();
    QVERIFY(backend.dirty());
    QCOMPARE(backend.m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("apiKey")).toString(), QString());
    QCOMPARE(backend.aiAccessStatus(), QStringLiteral("No API key set"));

    {
        auto s = backend.m_doc.value(QStringLiteral("settings")).toObject();
        s.insert(QStringLiteral("oauthAccess"), QStringLiteral("tok"));
        s.insert(QStringLiteral("oauthAccount"), QStringLiteral("alice@example.com"));
        s.insert(QStringLiteral("oauthExpiresAtEpochMs"), double(QDateTime::currentMSecsSinceEpoch() + 600000));
        backend.m_doc.insert(QStringLiteral("settings"), s);
        QCOMPARE(backend.aiAccessStatus(), QStringLiteral("Signed in via OAuth (alice@example.com)"));
        s.remove(QStringLiteral("oauthAccess"));
        s.remove(QStringLiteral("oauthAccount"));
        s.remove(QStringLiteral("oauthExpiresAtEpochMs"));
        backend.m_doc.insert(QStringLiteral("settings"), s);
    }

    backend.setAiProvider(QStringLiteral("HERMES"));
    backend.setHermesUrls(QStringLiteral("http://192.168.1.50:9119"), QString());
    QCOMPARE(backend.aiAccessStatus(), QStringLiteral("Using Hermes at http://192.168.1.50:9119"));

    // 4. Auto-sync cadence wired to scheduleSync & m_backgroundSync
    backend.m_token = QStringLiteral("live-token");
    backend.setAutoSyncMode(QStringLiteral("off"));
    QCOMPARE(backend.autoSyncMode(), QStringLiteral("off"));
    QVERIFY(!backend.m_backgroundSync.isActive());
    backend.scheduleSync({});
    QVERIFY(!backend.m_syncTimer.isActive());

    backend.setAutoSyncMode(QStringLiteral("30s"));
    QCOMPARE(backend.autoSyncMode(), QStringLiteral("30s"));
    QVERIFY(backend.m_backgroundSync.isActive());
    QCOMPARE(backend.m_backgroundSync.interval(), 30000);
    backend.scheduleSync({});
    QVERIFY(!backend.m_syncTimer.isActive());

    backend.setAutoSyncMode(QStringLiteral("5m"));
    QCOMPARE(backend.autoSyncMode(), QStringLiteral("5m"));
    QVERIFY(backend.m_backgroundSync.isActive());
    QCOMPARE(backend.m_backgroundSync.interval(), 300000);
    backend.scheduleSync({});
    QVERIFY(!backend.m_syncTimer.isActive());

    backend.setAutoSyncMode(QStringLiteral("save"));
    QCOMPARE(backend.autoSyncMode(), QStringLiteral("save"));
    QVERIFY(backend.m_backgroundSync.isActive());
    QCOMPARE(backend.m_backgroundSync.interval(), 300000);
    backend.scheduleSync({});
    QVERIFY(backend.m_syncTimer.isActive());
    backend.m_syncTimer.stop();
    backend.m_backgroundSync.stop();

    // 5. Weather geocoding search + pickWeatherPlace
    backend.searchWeatherPlaces(QStringLiteral("Kitchener"));
    QTRY_COMPARE_WITH_TIMEOUT(backend.weatherPlaceHits().size(), 2, 3000);
    QCOMPARE(backend.weatherPlaceHits().at(0).toMap().value(QStringLiteral("label")).toString(),
             QStringLiteral("Kitchener, Ontario, Canada"));
    backend.pickWeatherPlace(1);
    QVERIFY(backend.weatherPlaceHits().isEmpty());
    QCOMPARE(backend.weatherPlace(), QStringLiteral("Kitchener"));
    QCOMPARE(backend.m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("weatherLat")).toDouble(), -32.88);
    QCOMPARE(backend.m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("weatherLon")).toDouble(), 151.37);
}

void BuilderLauncherTests::translatorLanguageOverrideSwitchesLive() {
    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    const QString langFile = dir.path() + QStringLiteral("/language");
    write(langFile, "en\n");
    write(dir.path() + QStringLiteral("/da.json"), "{\"Save\":\"Gem\"}");
    write(dir.path() + QStringLiteral("/en.json"), "{}");

    Translator translator(langFile, dir.path());
    QCOMPARE(translator.language(), QStringLiteral("en"));
    QCOMPARE(translator.languageOverride(), QString());

    QSignalSpy changedSpy(&translator, &Translator::changed);
    translator.setLanguageOverride(QStringLiteral("da"));
    QCOMPARE(translator.languageOverride(), QStringLiteral("da"));
    QCOMPARE(translator.language(), QStringLiteral("da"));
    QCOMPARE(translator.translate("Backend", "Save"), QStringLiteral("Gem"));
    QVERIFY(changedSpy.count() >= 1);

    translator.setLanguageOverride(QString());
    QCOMPARE(translator.languageOverride(), QString());
    QCOMPARE(translator.language(), QStringLiteral("en"));
    QVERIFY(translator.translate("Backend", "Save").isEmpty());
}

void BuilderLauncherTests::qmlComponentsCompileCleanly() {
    const QString repoRoot = QFileInfo(QString::fromUtf8(__FILE__)).absolutePath() + QStringLiteral("/..");
    const QString srcDir = repoRoot + QStringLiteral("/src");

    QQmlEngine engine;
    const QStringList appFiles = {
        QStringLiteral("Main.qml"),
        QStringLiteral("SettingsForm.qml"),
        QStringLiteral("StockPane.qml"),
        QStringLiteral("VideoControlsBar.qml"),
        QStringLiteral("VideoPopup.qml"),
        QStringLiteral("FloatingVideoMini.qml"),
        QStringLiteral("DetailPane.qml"),
    };
    for (const QString &file : appFiles) {
        QQmlComponent comp(&engine, QUrl::fromLocalFile(srcDir + QLatin1Char('/') + file));
        if (comp.status() != QQmlComponent::Ready) {
            qWarning() << file << comp.errorString();
        }
        QCOMPARE(comp.status(), QQmlComponent::Ready);
        QVERIFY(comp.errors().isEmpty());
    }

    // Compile-check bar/DeskBar.qml with minimal stub modules for Quickshell / qs.Commons / qs.Ui.
    QTemporaryDir stubDir;
    QVERIFY(stubDir.isValid());
    const auto makeStub = [&](const QString &relPath, const QByteArray &content) {
        const QString full = stubDir.path() + QLatin1Char('/') + relPath;
        QDir().mkpath(QFileInfo(full).absolutePath());
        write(full, content);
    };
    makeStub(QStringLiteral("Quickshell/qmldir"), "module Quickshell\nsingleton Quickshell 1.0 Quickshell.qml\n");
    makeStub(QStringLiteral("Quickshell/Quickshell.qml"),
             "pragma Singleton\nimport QtQuick\nQtObject { function env(name) { return '' } }\n");
    makeStub(QStringLiteral("Quickshell/Io/qmldir"),
             "module Quickshell.Io\nProcess 1.0 Process.qml\nFileView 1.0 FileView.qml\n");
    makeStub(QStringLiteral("Quickshell/Io/Process.qml"),
             "import QtQuick\nQtObject { property var command: []; property bool running: false; signal exited(int exitCode) }\n");
    makeStub(QStringLiteral("Quickshell/Io/FileView.qml"),
             "import QtQuick\nQtObject { property string path: ''; property bool watchChanges: false; property bool printErrors: false; function reload() {} function text() { return '{}' } signal loaded(); signal loadFailed(); signal fileChanged() }\n");
    makeStub(QStringLiteral("qs/Commons/qmldir"),
             "module qs.Commons\nsingleton Color 1.0 Color.qml\nsingleton Style 1.0 Style.qml\nsingleton Util 1.0 Util.qml\nTranslations 1.0 Translations.qml\n");
    makeStub(QStringLiteral("qs/Commons/Color.qml"),
             "pragma Singleton\nimport QtQuick\nQtObject { property var popups: ({ text: '#ffffff' }) }\n");
    makeStub(QStringLiteral("qs/Commons/Style.qml"),
             "pragma Singleton\nimport QtQuick\nQtObject { property var bar: ({ iconSlot: 24, iconSize: 16 }); property var font: ({ body: 13, caption: 11 }); function space(n) { return n } }\n");
    makeStub(QStringLiteral("qs/Commons/Util.qml"),
             "pragma Singleton\nimport QtQuick\nQtObject { function shellQuote(s) { return String(s) } }\n");
    makeStub(QStringLiteral("qs/Commons/Translations.qml"),
             "import QtQuick\nQtObject { property url directory; function t(k) { return k } }\n");
    makeStub(QStringLiteral("qs/Ui/qmldir"),
             "module qs.Ui\nWidgetButton 1.0 WidgetButton.qml\nKeyboardPanel 1.0 KeyboardPanel.qml\nButton 1.0 Button.qml\nTextField 1.0 TextField.qml\n");
    makeStub(QStringLiteral("qs/Ui/WidgetButton.qml"),
             "import QtQuick\nItem { property bool hasVisualContent: false; property bool labelVisible: true; property bool vertical: false; property int fixedWidth: -1; property int fixedHeight: -1; property string tooltipText: ''; property color foreground: '#ffffff'; property string fontFamily: 'sans-serif'; property real pressScale: 1; property var bar: null; signal pressed(int pressedButton) }\n");
    makeStub(QStringLiteral("qs/Ui/KeyboardPanel.qml"),
             "import QtQuick\nItem { property var anchorItem; property var bar; property var owner; property bool open: false; property var focusTarget; property real contentWidth: 0; property real contentHeight: 0; function fittedContentWidth(w) { return w } function fittedContentHeight(h) { return h } }\n");
    makeStub(QStringLiteral("qs/Ui/Button.qml"),
             "import QtQuick\nItem { property string text: ''; property string tooltipText: ''; property color foreground: '#ffffff'; property real horizontalPadding: 0; property real verticalPadding: 0; signal clicked() }\n");
    makeStub(QStringLiteral("qs/Ui/TextField.qml"),
             "import QtQuick\nTextInput { property string placeholderText: ''; property color foreground: '#ffffff'; property real horizontalPadding: 0; property real verticalPadding: 0 }\n");

    QQmlEngine barEngine;
    barEngine.addImportPath(stubDir.path());
    QQmlComponent barComp(&barEngine, QUrl::fromLocalFile(repoRoot + QStringLiteral("/bar/DeskBar.qml")));
    if (barComp.status() != QQmlComponent::Ready) {
        qWarning() << "DeskBar.qml" << barComp.errorString();
    }
    QCOMPARE(barComp.status(), QQmlComponent::Ready);
    QVERIFY(barComp.errors().isEmpty());
}

void BuilderLauncherTests::slashUpdateForceUpdatesAndHandlesErrors() {
    QVERIFY(slashNames().contains(QStringLiteral("update")));
    QCOMPARE(slashCommand(QStringLiteral("update")), QStringLiteral("update"));
    QCOMPARE(slashCommand(QStringLiteral("upgrade")), QStringLiteral("update"));
    QCOMPARE(slashCommand(QStringLiteral("u")), QStringLiteral("update"));

    QTemporaryDir dir;
    QVERIFY(dir.isValid());
    const QString logPath = dir.path() + QStringLiteral("/invocations.log");
    const QString okScript = dir.path() + QStringLiteral("/mock-update-ok.sh");
    const QString failScript = dir.path() + QStringLiteral("/mock-update-fail.sh");

    write(okScript, QStringLiteral("#!/usr/bin/env bash\necho \"$*\" >> \"%1\"\necho \"builder-launcher: installed abc1234\"\n")
                        .arg(logPath)
                        .toUtf8());
    QVERIFY(QFile::setPermissions(okScript, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner));

    write(failScript, "#!/usr/bin/env bash\necho \"git fetch failed\" >&2\nexit 1\n");
    QVERIFY(QFile::setPermissions(failScript, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner));

    const QByteArray prevBin = qgetenv("BUILDER_LAUNCHER_UPDATE_BIN");
    const QByteArray prevSkip = qgetenv("BUILDER_LAUNCHER_SKIP_SYSTEMCTL");
    qputenv("BUILDER_LAUNCHER_SKIP_SYSTEMCTL", "1");

    Backend backend;
    qputenv("BUILDER_LAUNCHER_UPDATE_BIN", okScript.toUtf8());
    backend.setPrompt(QStringLiteral("/"));
    backend.setDraft(QStringLiteral("update"));
    backend.submit();

    QTRY_COMPARE_WITH_TIMEOUT(backend.status(), QStringLiteral("Updated. Restarting…"), 3000);
    QTRY_VERIFY_WITH_TIMEOUT(QFile::exists(logPath) && QFile(logPath).size() > 0, 2000);
    QTRY_VERIFY_WITH_TIMEOUT([&]() {
        QFile f(logPath);
        if (!f.open(QIODevice::ReadOnly))
            return false;
        const QString text = QString::fromUtf8(f.readAll());
        return text.contains(QStringLiteral("--force --no-restart")) &&
               text.contains(QStringLiteral("--restart-only --restart-now --show"));
    }(), 3000);

    // Non-zero exit surfaces last stderr line cleanly without restarting.
    qputenv("BUILDER_LAUNCHER_UPDATE_BIN", failScript.toUtf8());
    backend.forceUpdate();
    QTRY_COMPARE_WITH_TIMEOUT(backend.status(), QStringLiteral("Update failed: git fetch failed"), 3000);

    // Settings Restart button invokes --restart-only --restart-now --show, and restartPending tracks state file.
    const QByteArray prevUpdateDir = qgetenv("BUILDER_LAUNCHER_UPDATE_DIR");
    qputenv("BUILDER_LAUNCHER_UPDATE_DIR", dir.path().toUtf8());
    QCOMPARE(backend.restartPending(), false);
    write(dir.path() + QStringLiteral("/restart-pending"), "1\n");
    QCOMPARE(backend.restartPending(), true);

    const QString restartLog = dir.path() + QStringLiteral("/restart.log");
    const QString restartScript = dir.path() + QStringLiteral("/mock-restart.sh");
    write(restartScript, QStringLiteral("#!/usr/bin/env bash\necho \"$*\" >> \"%1\"\n").arg(restartLog).toUtf8());
    QVERIFY(QFile::setPermissions(restartScript, QFileDevice::ReadOwner | QFileDevice::WriteOwner | QFileDevice::ExeOwner));
    qputenv("BUILDER_LAUNCHER_UPDATE_BIN", restartScript.toUtf8());
    backend.restartDesk();
    QCOMPARE(backend.status(), QStringLiteral("Restarting…"));
    QTRY_VERIFY_WITH_TIMEOUT([&]() {
        QFile f(restartLog);
        if (!f.open(QIODevice::ReadOnly))
            return false;
        return QString::fromUtf8(f.readAll()).contains(QStringLiteral("--restart-only --restart-now --show"));
    }(), 3000);

    if (prevUpdateDir.isEmpty())
        qunsetenv("BUILDER_LAUNCHER_UPDATE_DIR");
    else
        qputenv("BUILDER_LAUNCHER_UPDATE_DIR", prevUpdateDir);
    if (prevBin.isEmpty())
        qunsetenv("BUILDER_LAUNCHER_UPDATE_BIN");
    else
        qputenv("BUILDER_LAUNCHER_UPDATE_BIN", prevBin);
    if (prevSkip.isEmpty())
        qunsetenv("BUILDER_LAUNCHER_SKIP_SYSTEMCTL");
    else
        qputenv("BUILDER_LAUNCHER_SKIP_SYSTEMCTL", prevSkip);
}

void BuilderLauncherTests::articleLinksHtmlAndPreview() {
    QStandardPaths::setTestModeEnabled(true);
    const QString raw = QStringLiteral(
        "Read [the follow-up](https://example.com/next) and [unsafe](javascript:alert(1)) & [priv](http://127.0.0.1/a) <tag>.");
    QCOMPARE(plainArticleText(raw),
             QStringLiteral("Read the follow-up and [unsafe](javascript:alert(1)) & [priv](http://127.0.0.1/a) <tag>."));

    const QString html = articleTextToHtml(raw, QStringLiteral("#4a90e2"));
    QVERIFY(html.contains(QStringLiteral("<a href=\"https://example.com/next\" style=\"color:#4a90e2;text-decoration:underline;\">the follow-up</a>")));
    QVERIFY(!html.contains(QStringLiteral("href=\"javascript:")));
    QVERIFY(!html.contains(QStringLiteral("href=\"http://127.0.0.1")));
    QVERIFY(html.contains(QStringLiteral("&lt;tag&gt;")));

    // speechDurationMs strips URLs so long URLs don't inflate duration.
    const QString plainSample = QStringLiteral("Hello world today.");
    const QString linkedSample = QStringLiteral("Hello [world](https://example.com/very/long/path/with/many/words/and/segments) today.");
    QCOMPARE(speechDurationMs(linkedSample), speechDurationMs(plainSample));

    MockHttpServer server;
    QVERIFY(server.listen());
    server.handler = [](const MockHttpRequest &req) {
        MockHttpResponse res;
        if (req.path.startsWith(QLatin1String("/api/articles?url="))) {
            QJsonObject art;
            art.insert(QStringLiteral("url"), QStringLiteral("https://example.com/linked"));
            art.insert(QStringLiteral("title"), QStringLiteral("Linked Story"));
            art.insert(QStringLiteral("publication"), QStringLiteral("Example Press"));
            art.insert(QStringLiteral("text"), QStringLiteral("Body with [another](https://example.org/other) link."));
            res.body = QJsonDocument(art).toJson(QJsonDocument::Compact);
            return res;
        }
        res.status = 404;
        return res;
    };

    Backend backend;
    backend.m_api = server.url();
    backend.m_token = QStringLiteral("tok");
    const QString currentId = articleIdForUrl(QStringLiteral("https://example.com/current"));
    QJsonObject currentArt{{QStringLiteral("id"), currentId},
                           {QStringLiteral("url"), QStringLiteral("https://example.com/current")},
                           {QStringLiteral("title"), QStringLiteral("Current Article")},
                           {QStringLiteral("publication"), QStringLiteral("Example")},
                           {QStringLiteral("text"), QStringLiteral("Check [linked](https://example.com/linked).")}};
    QJsonObject doc = emptyDoc(1000);
    QJsonObject reads = doc.value(QStringLiteral("reads")).toObject();
    reads.insert(QStringLiteral("articles"), QJsonArray{currentArt});
    doc.insert(QStringLiteral("reads"), reads);
    backend.m_doc = doc;
    backend.m_page = QStringLiteral("article");
    backend.m_detailId = currentId;
    backend.rebuild();

    // Non-public links are refused cleanly.
    backend.openArticleLinkPreview(QStringLiteral("javascript:alert(1)"));
    QVERIFY(!backend.linkPreviewOpen());
    QCOMPARE(backend.status(), QStringLiteral("That link is not a public article."));

    // Drive preview resolution via the /api/articles fallback (empty direct attempt queue).
    ++backend.m_linkPreviewGen;
    backend.m_linkPreviewOpen = true;
    backend.m_linkPreviewLoading = true;
    backend.m_linkPreviewUrl = QStringLiteral("https://example.com/linked");
    backend.m_linkPreviewArticle = QJsonObject();
    backend.tryPreviewAttempt(backend.m_linkPreviewGen, backend.m_linkPreviewUrl, {}, 0, QJsonObject());
    QTRY_VERIFY_WITH_TIMEOUT(!backend.linkPreviewLoading(), 3000);

    QVERIFY(backend.linkPreviewOpen());
    QCOMPARE(backend.linkPreviewTitle(), QStringLiteral("Linked Story"));
    QCOMPARE(backend.linkPreviewPublication(), QStringLiteral("Example Press"));
    QVERIFY(backend.linkPreviewHtml(QStringLiteral("#4a90e2")).contains(QStringLiteral("https://example.org/other")));
    QVERIFY(!backend.linkPreviewSaved());

    // Saving from preview adds to saved articles without navigating away from current article.
    backend.savePreviewedArticle();
    QVERIFY(backend.linkPreviewSaved());
    QCOMPARE(backend.page(), QStringLiteral("article"));
    QCOMPARE(backend.m_detailId, currentId);
    QCOMPARE(backend.m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray().size(), 2);

    backend.copyPreviewUrl();
    QCOMPARE(backend.status(), QStringLiteral("Copied URL."));

    backend.closeArticleLinkPreview();
    QVERIFY(!backend.linkPreviewOpen());
}

void BuilderLauncherTests::listViewMouseScrollDragReorderAndTaskEdit() {
    QStandardPaths::setTestModeEnabled(true);
    Theme theme;
    Translator translator;
    Backend backend;
    backend.loadDemo();
    backend.go(QStringLiteral("tasks"));
    for (int i = 0; i < 20; ++i) {
        backend.setDraft(QStringLiteral("Task %1").arg(i));
        backend.submit();
    }

    const QString repoRoot = QFileInfo(QString::fromUtf8(__FILE__)).absolutePath() + QStringLiteral("/..");
    QQmlApplicationEngine engine;
    engine.rootContext()->setContextProperty(QStringLiteral("backend"), &backend);
    engine.rootContext()->setContextProperty(QStringLiteral("theme"), &theme);
    engine.rootContext()->setContextProperty(QStringLiteral("translator"), &translator);
    engine.rootContext()->setContextProperty(QStringLiteral("startHidden"), false);
    engine.load(QUrl::fromLocalFile(repoRoot + QStringLiteral("/src/Main.qml")));
    QVERIFY(!engine.rootObjects().isEmpty());
    auto *win = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
    QVERIFY(win != nullptr);
    win->resize(640, 720);
    win->show();

    std::function<QQuickItem *(QQuickItem *, const QString &)> findByName = [&](QQuickItem *root, const QString &name) -> QQuickItem * {
        if (!root)
            return nullptr;
        if (root->objectName() == name)
            return root;
        for (auto *child : root->childItems()) {
            if (auto *found = findByName(child, name))
                return found;
        }
        return nullptr;
    };

    QQuickItem *list = nullptr;
    QTRY_VERIFY_WITH_TIMEOUT((list = findByName(win->contentItem(), QStringLiteral("mainList"))) != nullptr &&
                                 list->property("contentHeight").toDouble() > list->height() + 100,
                             3000);

    // 1. Mouse, TouchPad, and Unknown (Wayland seat) wheel events all scroll list.contentY.
    const QPointF mid = list->mapToScene(QPointF(list->width() / 2.0, list->height() / 2.0));
    QCOMPARE(list->property("contentY").toDouble(), 0.0);

    QWheelEvent mouseWheel(mid, win->mapToGlobal(mid), QPoint(0, 0), QPoint(0, -120),
                           Qt::NoButton, Qt::NoModifier, Qt::NoScrollPhase, false);
    QCoreApplication::sendEvent(win, &mouseWheel);
    const double afterMouse = list->property("contentY").toDouble();
    QVERIFY2(afterMouse > 50.0, qPrintable(QStringLiteral("Expected mouse wheel scroll, got %1").arg(afterMouse)));

    QPointingDevice pad(QStringLiteral("pad"), 2, QInputDevice::DeviceType::TouchPad,
                        QPointingDevice::PointerType::Finger,
                        QInputDevice::Capability::Position | QInputDevice::Capability::Scroll, 2, 0);
    QWheelEvent padWheel(mid, win->mapToGlobal(mid), QPoint(0, -25), QPoint(0, -25),
                         Qt::NoButton, Qt::NoModifier, Qt::ScrollUpdate, false,
                         Qt::MouseEventNotSynthesized, &pad);
    QCoreApplication::sendEvent(win, &padWheel);
    const double afterPad = list->property("contentY").toDouble();
    QVERIFY2(afterPad > afterMouse + 20.0, qPrintable(QStringLiteral("Expected touchpad scroll, got %1 vs %2").arg(afterPad).arg(afterMouse)));

    QPointingDevice unk(QStringLiteral("unk"), 3, QInputDevice::DeviceType::Unknown,
                        QPointingDevice::PointerType::Unknown,
                        QInputDevice::Capability::Position | QInputDevice::Capability::Scroll, 1, 0);
    QWheelEvent unkWheel(mid, win->mapToGlobal(mid), QPoint(0, 0), QPoint(0, -120),
                         Qt::NoButton, Qt::NoModifier, Qt::NoScrollPhase, false,
                         Qt::MouseEventNotSynthesized, &unk);
    QCoreApplication::sendEvent(win, &unkWheel);
    const double afterUnk = list->property("contentY").toDouble();
    QVERIFY2(afterUnk > afterPad + 20.0, qPrintable(QStringLiteral("Expected unknown-device scroll, got %1 vs %2").arg(afterUnk).arg(afterPad)));

    // 2. Clicking a task row selects it WITHOUT auto-entering inline edit mode.
    list->setProperty("contentY", 0.0);
    QTest::qWait(40);
    const QPointF row0 = list->mapToScene(QPointF(160.0, 26.0));
    QMouseEvent clickPress(QEvent::MouseButtonPress, row0, win->mapToGlobal(row0), Qt::LeftButton, Qt::LeftButton, Qt::NoModifier);
    QCoreApplication::sendEvent(win, &clickPress);
    QMouseEvent clickRel(QEvent::MouseButtonRelease, row0, win->mapToGlobal(row0), Qt::LeftButton, Qt::NoButton, Qt::NoModifier);
    QCoreApplication::sendEvent(win, &clickRel);
    QTest::qWait(50);
    QCOMPARE(list->property("editingId").toString(), QString());

    // 3. Clicking the explicit right-side Edit button enters inline edit mode.
    QQuickItem *editBtn = nullptr;
    std::function<void(QQuickItem *)> findTopEdit = [&](QQuickItem *root) {
        if (!root)
            return;
        if (root->objectName() == QLatin1String("taskEditButton") && root->isVisible()) {
            const double y = root->mapToScene(QPointF(0, 0)).y();
            if (!editBtn || y < editBtn->mapToScene(QPointF(0, 0)).y())
                editBtn = root;
        }
        for (auto *child : root->childItems())
            findTopEdit(child);
    };
    findTopEdit(list);
    QVERIFY(editBtn != nullptr);
    const QPointF editPt = editBtn->mapToScene(QPointF(editBtn->width() / 2.0, editBtn->height() / 2.0));
    QMouseEvent editPress(QEvent::MouseButtonPress, editPt, win->mapToGlobal(editPt), Qt::LeftButton, Qt::LeftButton, Qt::NoModifier);
    QCoreApplication::sendEvent(win, &editPress);
    QMouseEvent editRel(QEvent::MouseButtonRelease, editPt, win->mapToGlobal(editPt), Qt::LeftButton, Qt::NoButton, Qt::NoModifier);
    QCoreApplication::sendEvent(win, &editRel);
    const QString topId = backend.rows().at(0).toMap().value(QStringLiteral("id")).toString();
    QTRY_COMPARE_WITH_TIMEOUT(list->property("editingId").toString(), topId, 1000);
    QMetaObject::invokeMethod(list, "cancelTaskEdit");
    QCOMPARE(list->property("editingId").toString(), QString());

    // 4. Clicking and dragging row 0 diagonally reorders it cleanly without crashing.
    const QString before0 = backend.rows().at(0).toMap().value(QStringLiteral("title")).toString();
    const QString before1 = backend.rows().at(1).toMap().value(QStringLiteral("title")).toString();
    QMouseEvent dragPress(QEvent::MouseButtonPress, row0, win->mapToGlobal(row0), Qt::LeftButton, Qt::LeftButton, Qt::NoModifier);
    QCoreApplication::sendEvent(win, &dragPress);
    for (int step = 1; step <= 12; ++step) {
        const QPointF pt = row0 + QPointF(step * 2.5, step * 10.0);
        QMouseEvent move(QEvent::MouseMove, pt, win->mapToGlobal(pt), Qt::NoButton, Qt::LeftButton, Qt::NoModifier);
        QCoreApplication::sendEvent(win, &move);
    }
    QVERIFY(list->property("dragging").toBool());
    QCOMPARE(list->property("dragFrom").toInt(), 0);
    QVERIFY(list->property("dragTo").toInt() >= 1);
    const QPointF dragEnd = row0 + QPointF(30.0, 120.0);
    QMouseEvent dragRel(QEvent::MouseButtonRelease, dragEnd, win->mapToGlobal(dragEnd), Qt::LeftButton, Qt::NoButton, Qt::NoModifier);
    QCoreApplication::sendEvent(win, &dragRel);
    QTRY_COMPARE_WITH_TIMEOUT(backend.rows().at(0).toMap().value(QStringLiteral("title")).toString(), before1, 2000);
    QVERIFY(backend.rows().at(1).toMap().value(QStringLiteral("title")).toString() == before0 ||
            backend.rows().at(2).toMap().value(QStringLiteral("title")).toString() == before0);
    QCOMPARE(list->property("editingId").toString(), QString());
}

void BuilderLauncherTests::quoteRefreshSkipsFreshSymbols() {
    QStandardPaths::setTestModeEnabled(true);
    MockHttpServer server;
    QVERIFY(server.listen());
    server.handler = [](const MockHttpRequest &) {
        MockHttpResponse res;
        res.body = QByteArrayLiteral(
            "{\"chart\":{\"result\":[{\"meta\":{\"regularMarketPrice\":123.45,\"chartPreviousClose\":120.0,\"currency\":\"USD\"}}]}}");
        return res;
    };

    Backend backend;
    backend.m_api = server.url();
    backend.m_token = QStringLiteral("tok");
    backend.m_doc = emptyDoc(1000);
    backend.m_doc = addTicker(backend.m_doc, QStringLiteral("AAPL"), QStringLiteral("Apple"), QStringLiteral("NMS"), 1001);
    backend.m_doc = addTicker(backend.m_doc, QStringLiteral("MSFT"), QStringLiteral("Microsoft"), QStringLiteral("NMS"), 1002);

    // Initial refresh fetches both symbols.
    backend.refreshQuotes();
    QTRY_COMPARE_WITH_TIMEOUT(server.requests.size(), 2, 3000);
    QTRY_COMPARE_WITH_TIMEOUT(backend.m_quotesInFlight, 0, 3000);

    // Immediate revisit / refresh skips already-fresh quotes (0 new requests).
    backend.refreshQuotes();
    QTest::qWait(80);
    QCOMPARE(server.requests.size(), 2);

    // Adding a new ticker only fetches the newly added symbol (1 request, not all 3).
    QVERIFY(backend.addWatched(QStringLiteral("NVDA"), QStringLiteral("NVIDIA"), QStringLiteral("NMS")));
    QTRY_COMPARE_WITH_TIMEOUT(server.requests.size(), 3, 3000);
    QTRY_COMPARE_WITH_TIMEOUT(backend.m_quotesInFlight, 0, 3000);
    QVERIFY(server.requests.last().path.contains(QStringLiteral("symbol=NVDA")));
}

void BuilderLauncherTests::desktopAlarmSettingsStayLocalAndOverrideSyncedSound() {
    QTemporaryDir home;
    QVERIFY(home.isValid());
    const QByteArray prevXdg = qgetenv("XDG_DATA_HOME");
    qputenv("XDG_DATA_HOME", home.path().toUtf8());
    auto restore = qScopeGuard([prevXdg]() {
        if (prevXdg.isEmpty())
            qunsetenv("XDG_DATA_HOME");
        else
            qputenv("XDG_DATA_HOME", prevXdg);
    });

    {
        Backend backend;
        backend.m_doc = emptyDoc(1000);
        backend.m_dirty = false;

        // Defaults follow synced settings and ring on this desk.
        QCOMPARE(backend.desktopAlarms(), true);
        QCOMPARE(backend.desktopClockSound(), QString());
        QCOMPARE(backend.desktopClockVolume(), -1);
        QCOMPARE(backend.effectiveClockSound(), QStringLiteral("PULSE"));
        QCOMPARE(backend.effectiveClockVolume(), 50);

        // Local overrides do not dirty or mutate the synced vault document.
        backend.setDesktopClockSound(QStringLiteral("BELL"));
        QCOMPARE(backend.desktopClockSound(), QStringLiteral("BELL"));
        QCOMPARE(backend.effectiveClockSound(), QStringLiteral("BELL"));
        QCOMPARE(backend.clockSound(), QStringLiteral("PULSE"));
        QCOMPARE(backend.m_dirty, false);
        QVERIFY(!backend.m_doc.value(QStringLiteral("settings")).toObject().contains(QStringLiteral("clockSound")));

        backend.setDesktopClockVolume(125);
        QCOMPARE(backend.desktopClockVolume(), 100);
        backend.setDesktopClockVolume(25);
        QCOMPARE(backend.desktopClockVolume(), 25);
        QCOMPARE(backend.effectiveClockVolume(), 25);
        QCOMPARE(backend.clockVolume(), 50);
        QCOMPARE(backend.m_dirty, false);

        // Turning desktop sound OFF silences testAlarmSound without changing synced clockSound.
        backend.setDesktopClockSound(QStringLiteral("OFF"));
        QCOMPARE(backend.effectiveClockSound(), QStringLiteral("OFF"));
        backend.testAlarmSound();
        QCOMPARE(backend.status(), QStringLiteral("Testing alarm sound."));

        // Disabling desktop alarms skips due synced alarms and habit reminders completely (no alert, no sound, no lastFiredAt stamp).
        const QDateTime pastDt = QDateTime::currentDateTime().addSecs(-120);
        QJsonObject alarm{{QStringLiteral("id"), QStringLiteral("a-phone-only")},
                          {QStringLiteral("hour"), pastDt.time().hour()},
                          {QStringLiteral("minute"), pastDt.time().minute()},
                          {QStringLiteral("enabled"), true},
                          {QStringLiteral("label"), QStringLiteral("Phone Only")}};
        backend.m_doc.insert(QStringLiteral("alarms"), QJsonArray{alarm});
        QJsonObject habit = parseHabit(QStringLiteral("water daily"));
        habit.insert(QStringLiteral("id"), QStringLiteral("h-phone-only"));
        habit.insert(QStringLiteral("createdAt"), double(QDateTime::currentMSecsSinceEpoch() - 24LL * 3600 * 1000));
        habit.insert(QStringLiteral("updatedAt"), 1000.0);
        habit.insert(QStringLiteral("enabled"), true);
        habit.insert(QStringLiteral("times"), QJsonArray{0});
        backend.m_doc.insert(QStringLiteral("habits"), QJsonArray{habit});
        backend.m_habitReminded.clear();
        backend.m_dirty = false;

        backend.setDesktopAlarms(false);
        QCOMPARE(backend.desktopAlarms(), false);
        QCOMPARE(backend.m_dirty, false);

        backend.checkAlarms();
        QVERIFY(backend.m_alertId.isEmpty());
        QVERIFY(!backend.m_alarmSoundTimer.isActive());
        QVERIFY(backend.m_habitReminded.isEmpty());
        QCOMPARE(backend.m_dirty, false);
        QVERIFY(backend.m_doc.value(QStringLiteral("alarms")).toArray().first().toObject().value(QStringLiteral("lastFiredAt")).isUndefined());

        // Re-enabling fires the alarm; setting synced volume to 0 stops an active alarm sound immediately.
        backend.setDesktopAlarms(true);
        backend.setDesktopClockVolume(-1);
        backend.checkAlarms();
        QCOMPARE(backend.m_alertId, QStringLiteral("a-phone-only"));
        QVERIFY(backend.m_alarmSoundTimer.isActive());
        backend.setClockVolume(0);
        QVERIFY(!backend.m_alarmSoundTimer.isActive());

        // Disabling desktop alarms while an alarm overlay is up clears it without mutating m_doc.
        const QJsonObject docSnapshot = backend.m_doc;
        backend.setDesktopAlarms(false);
        QVERIFY(backend.m_alertId.isEmpty());
        QVERIFY(!backend.m_alarmSoundTimer.isActive());
        QCOMPARE(backend.m_doc, docSnapshot);

        // Save specific desktop values to verify reload from session.json.
        backend.setDesktopClockSound(QStringLiteral("CHIME"));
        backend.setDesktopClockVolume(35);
    }

    // Fresh Backend reloads local settings from session.json.
    {
        Backend reloaded;
        QCOMPARE(reloaded.desktopAlarms(), false);
        QCOMPARE(reloaded.desktopClockSound(), QStringLiteral("CHIME"));
        QCOMPARE(reloaded.desktopClockVolume(), 35);
        QCOMPARE(reloaded.effectiveClockSound(), QStringLiteral("CHIME"));
        QCOMPARE(reloaded.effectiveClockVolume(), 35);

        // Resetting back to synced clears overrides.
        reloaded.setDesktopClockSound(QStringLiteral("SYNCED"));
        reloaded.setDesktopClockVolume(-1);
        reloaded.setDesktopAlarms(true);
        QCOMPARE(reloaded.desktopClockSound(), QString());
        QCOMPARE(reloaded.desktopClockVolume(), -1);
        QCOMPARE(reloaded.desktopAlarms(), true);
    }
}

QTEST_MAIN(BuilderLauncherTests)
#include "builder-launcher_tests.moc"
