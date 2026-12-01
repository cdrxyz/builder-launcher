#include <QDateTime>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSignalSpy>
#include <QStandardPaths>
#include <QTemporaryDir>
#include <QTimeZone>
#include <QtTest>

#include "backend.h"
#include "library.h"
#include "merge.h"
#include "theme.h"
#include "translator.h"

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
    QVERIFY(!signupCodeOpens(QStringLiteral("nope")));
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
}

void BuilderLauncherTests::taskSettleHoldsThenLeaves() {
    QJsonObject doc = emptyDoc(1);
    doc = addTask(doc, QStringLiteral("one"), 10);
    doc = addTask(doc, QStringLiteral("two"), 20);
    doc = addTask(doc, QStringLiteral("three"), 30);
    const QString three = QString::number(30, 36);
    const QString two = QString::number(20, 36);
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

QTEST_MAIN(BuilderLauncherTests)
#include "builder-launcher_tests.moc"
