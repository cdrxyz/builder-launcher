#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSignalSpy>
#include <QStandardPaths>
#include <QTemporaryDir>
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

private:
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
    backend.deleteSelection();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
    QCOMPARE(backend.rows().size(), 0);
    backend.undo();
    QCOMPARE(backend.rows().size(), 1);

    backend.activateSelection();
    QCOMPARE(backend.page(), QStringLiteral("note"));
    QVERIFY(backend.canBack());
    backend.deleteOpenNote();
    QCOMPARE(backend.page(), QStringLiteral("notes"));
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

QTEST_MAIN(BuilderLauncherTests)
#include "builder-launcher_tests.moc"
