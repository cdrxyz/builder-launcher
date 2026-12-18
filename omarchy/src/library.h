#pragma once

#include <QHash>
#include <QJsonArray>
#include <QJsonObject>
#include <QLocale>
#include <QSet>
#include <QString>
#include <QStringList>
#include <QVector>

// Local edits to the vault document. Stamps match the phone and the page so a
// later sync does not resurrect a delete or turn an alarm back on.

struct ParsedAlarm {
    int hour = 0;
    int minute = 0;
    QString label;
    QVector<int> days;
};

struct ParsedTimer {
    int durationSec = 0;
    QString label;
};

QString newId(qint64 now);
bool signupCodeOpens(const QString &code);
QString sanitizeArticleCacheId(const QString &articleId);
QString formatPlaybackSeconds(qint64 seconds);

QJsonObject addTask(QJsonObject doc, const QString &text, qint64 now);
QJsonObject toggleTask(QJsonObject doc, const QString &id, qint64 now);
// Ctrl+Z restores an older snapshot. A check that already synced wins that merge
// because its completion time is newer than the snapshot. Stamp the restored
// rows so the undo is the edit that sticks.
QJsonObject stampUndo(const QJsonObject &current, QJsonObject restored, qint64 now);
QJsonObject updateItemText(QJsonObject doc, const QString &id, const QString &text, qint64 now);
QJsonObject deleteItem(QJsonObject doc, const QString &id, qint64 now);
QJsonObject moveOpenTask(QJsonObject doc, int from, int to, qint64 now);
QJsonObject moveNotes(QJsonObject doc, int from, int to, qint64 now);
QJsonObject moveWatch(QJsonObject doc, int from, int to, qint64 now);
QJsonObject addTicker(QJsonObject doc, const QString &symbol, const QString &name, const QString &exchange, qint64 now);
QJsonObject addNote(QJsonObject doc, const QString &title, qint64 now);

QVector<QJsonObject> openTodos(const QJsonObject &doc);
QVector<QJsonObject> doneTodos(const QJsonObject &doc);
int countOpenTodos(const QJsonObject &doc);
int countNotes(const QJsonObject &doc);

// A checked task stays in the open list through a pause, then a slow leave.
// Clicking it again during either phase restores it. The check is stored
// immediately, so a sync during the pause still records it. The bar reads
// taskLeaveMs from the status file so its fade matches this leave.
constexpr int kTaskCompleteHoldMs = 1200;
constexpr int kTaskCompleteLeaveMs = 700;

struct TaskSettle {
    QString phase;
    qint64 until = 0;
    qint64 leaveAt = 0;
    int index = 0;
};

inline bool operator==(const TaskSettle &left, const TaskSettle &right) {
    return left.phase == right.phase && left.until == right.until && left.leaveAt == right.leaveAt && left.index == right.index;
}

inline bool operator!=(const TaskSettle &left, const TaskSettle &right) { return !(left == right); }

using TaskSettleMap = QHash<QString, TaskSettle>;

TaskSettleMap beginTaskSettle(TaskSettleMap settling, const QString &id, int index, qint64 now);
TaskSettleMap cancelTaskSettle(TaskSettleMap settling, const QString &id);
TaskSettleMap advanceTaskSettle(TaskSettleMap settling, qint64 now);
// Done tasks that are still settling stay where they were checked.
QVector<QJsonObject> displayOpenTodos(const QJsonObject &doc, const TaskSettleMap &settling);
QVector<QJsonObject> displayDoneTodos(const QJsonObject &doc, const TaskSettleMap &settling);

QVector<QJsonObject> notesOf(const QJsonObject &doc);
QString noteTitle(const QString &text);

class QTextDocument;
// Headings, lists, emphasis, and code become a printable document. The markers
// themselves are not part of the page.
void prepareNoteDocument(QTextDocument &document, const QString &markdown);
QString noteMarkdownHtml(const QString &markdown);
bool writeNotePdf(const QString &markdown, const QString &path);

QVector<ParsedAlarm> parseAlarmInputs(const QString &raw);
ParsedTimer parseTimerInput(const QString &raw);
QString resolveTimeZoneId(const QString &query, QString *labelOut = nullptr);
QJsonObject addZone(QJsonObject doc, const QString &zoneId, const QString &label, qint64 now);
QJsonObject deleteZone(QJsonObject doc, const QString &id, qint64 now);
QString formatAlarmTime(int hour, int minute);
QString formatAlarmDays(const QVector<int> &days);
QJsonObject addAlarms(QJsonObject doc, const QVector<ParsedAlarm> &alarms, qint64 now);
QJsonObject toggleAlarm(QJsonObject doc, const QString &id, qint64 now);
QJsonObject deleteAlarm(QJsonObject doc, const QString &id, qint64 now);
QJsonObject snoozeAlarm(QJsonObject doc, const QString &id, qint64 now);
QJsonObject acknowledgeAlarm(QJsonObject doc, const QString &id, qint64 now);
QJsonObject stampAlarmFired(QJsonObject doc, const QString &id, qint64 now);

qint64 nextTrigger(int hour, int minute, qint64 now, const QVector<int> &days);
qint64 previousTrigger(int hour, int minute, qint64 now, const QVector<int> &days);
bool alarmDue(const QJsonObject &alarm, qint64 now);

QString evaluateMath(const QString &text);
bool looksLikeMath(const QString &text);
QString weatherCode(int code);

QString articleIdForUrl(const QString &raw);
bool isPublicArticleUrl(const QString &raw);
QString plainArticleText(const QString &raw);
QString articleTextToHtml(const QString &raw, const QString &accentColor);

// BPC-style article fetch strategies, mirroring website/public/web/reads.js
// (SITE_STRATEGIES) and the phone's Reads.kt. The desk fetches article HTML from
// its own residential IP, then POSTs it to the Worker's /api/articles/extract
// for shared extraction and block/paywall classification.
struct ArticleSiteStrategy {
    QString ua;
    QString referer;
};
struct ArticleFetchAttempt {
    QString url;
    QString userAgent;
    QString referer;
};
QString articleAppUserAgent();
QString articleGooglebotUserAgent();
QString articleBingbotUserAgent();
QString articleSocialCrawlerUserAgent();
QList<ArticleSiteStrategy> articleSiteStrategies(const QString &pageUrl);
QList<ArticleFetchAttempt> articleFetchAttemptQueue(const QString &pageUrl);

QString youtubeIdOf(const QString &raw);
QString savedVideoId(const QString &raw);
QString slashCommand(const QString &query);
QStringList slashNames();
QJsonArray parseFeedEpisodes(const QByteArray &xml, const QString &feedUrl);

struct OpmlPodcast {
    QString title;
    QString feedUrl;
};

QVector<OpmlPodcast> parsePodcastOpml(const QString &xml);
QString exportPodcastOpml(const QJsonObject &doc);

// Shows with no episodes always need a fetch. A show that already has episodes
// is fetched again once lastCheckedAt is missing or older than staleMs. The
// open show is first so that page fills before the rest of the library.
QStringList feedsToRefresh(const QJsonObject &doc, qint64 now, const QString &openFeed, qint64 staleMs = 30LL * 60 * 1000);

qint64 speechDurationMs(const QString &text);
QString fnv1a64Hex(const QString &text);
QString speechHash(const QString &text);
QStringList storedPieces(const QString &text);
QStringList articleVoiceIds();
QString normalizeArticleVoice(const QString &raw);
qint64 articlePositionMs(const QJsonObject &doc, const QString &articleId);
double articleReadingFraction(const QJsonObject &doc, const QString &articleId);
QJsonObject saveArticleProgress(QJsonObject doc, const QString &articleId, qint64 positionMs, qint64 now);

// The page writes a playhead about every 10 seconds, or at once on pause.
bool playbackDue(qint64 lastSavedAt, qint64 now, qint64 lastPos, qint64 pos, bool force);

// While the desk is signed in, pull remote edits on this cadence. Same interval
// the phone uses while it is open.
constexpr qint64 BACKGROUND_SYNC_MS = 5LL * 60 * 1000;

enum class BackgroundSync { Wait, Pull, Push };

// Wait while signed out, while a request is in flight, while a push is already
// scheduled, or while an editor is open and its quiet period has not elapsed.
// Push local edits that are still dirty. Otherwise pull.
BackgroundSync backgroundSyncAction(bool signedIn, bool syncing, bool scheduled, bool composing, bool dirty, qint64 now,
                                    qint64 holdUntil);
bool playbackFinished(qint64 positionMs, qint64 durationMs);
QJsonObject saveEpisodeProgress(QJsonObject doc, const QString &episodeId, qint64 positionMs, qint64 durationMs,
                                qint64 now, bool ended);
qint64 savedResumeMs(const QJsonObject &doc, const QString &episodeId);
QJsonObject saveVideoProgress(QJsonObject doc, const QString &videoId, qint64 positionMs, qint64 durationMs, qint64 now);
qint64 videoResumeMs(const QJsonObject &doc, const QString &videoId);
QString videoChannelFeedUrl(const QString &channelId);
QJsonObject upsertVideoChannel(QJsonObject doc, const QString &channelId, const QString &title,
                               const QString &feedUrl, qint64 now, qint64 lastCheckedAt = 0);
QJsonObject deleteVideoChannel(QJsonObject doc, const QString &channelId, qint64 now);

QJsonObject touchExported(QJsonObject doc, qint64 now);
QJsonObject restoreLocalMedia(QJsonObject adopted, const QJsonObject &local);
bool slimDiffers(const QJsonObject &left, const QJsonObject &right);

QVector<int> alarmDays(const QJsonObject &alarm);
QJsonObject findById(const QJsonArray &list, const QString &id, const char *key = "id");

// A Yahoo chart quote. Percent is the daily move against the previous close.
struct Quote {
    bool ok = false;
    double price = 0;
    double percent = 0;
    QString currency;
};

Quote quoteFromChart(const QJsonObject &body);
// A non-1D percent is not the daily move. Refresh price and currency only
// when that move is already known; otherwise leave the symbol unset.
bool quoteForShownRange(const Quote &existing, const QString &shownRange, double price, double percent,
                        const QString &currency, Quote *out);
QString formatQuotePrice(const Quote &quote, const QLocale &locale);
QString formatQuoteChange(const Quote &quote, const QLocale &locale);
// "up", "down", or "flat", using the same tenth-of-a-percent the label shows.
QString quoteTone(double percent);

// A ticker chart, matching the phone's Yahoo parse. Missing numbers stay unset.
struct StockPoint {
    qint64 time = 0;
    double close = 0;
};

struct StockChart {
    bool ok = false;
    QString symbol;
    QString name;
    QString currency;
    double price = 0;
    double previousClose = 0;
    double change = 0;
    double percent = 0;
    bool hasOpen = false;
    double open = 0;
    bool hasHigh = false;
    double high = 0;
    bool hasLow = false;
    double low = 0;
    bool hasVolume = false;
    qint64 volume = 0;
    bool hasWeek52High = false;
    double week52High = 0;
    bool hasWeek52Low = false;
    double week52Low = 0;
    QString extendedLabel;
    bool hasExtendedPrice = false;
    double extendedPrice = 0;
    bool hasExtendedChange = false;
    double extendedChange = 0;
    bool hasExtendedPercent = false;
    double extendedPercent = 0;
    QVector<StockPoint> points;
    QVector<qint64> volumes;
};

struct StockFundamentals {
    bool hasPe = false;
    double pe = 0;
    bool hasMarketCap = false;
    double marketCap = 0;
    bool hasYield = false;
    double dividendYield = 0;
    bool hasEps = false;
    double eps = 0;
};

struct StockCagr {
    bool has1 = false;
    double y1 = 0;
    bool has3 = false;
    double y3 = 0;
    bool has5 = false;
    double y5 = 0;
    bool has10 = false;
    double y10 = 0;
};

struct StockStatRow {
    QString leftLabel;
    QString leftValue;
    QString rightLabel;
    QString rightValue;
};

class QTimeZone;

StockChart stockChartFromYahoo(const QJsonObject &body, qint64 nowSec);
StockFundamentals stockFundamentalsFromYahoo(const QJsonObject &body);
StockCagr stockPerformance(const QVector<StockPoint> &points, double endPrice, qint64 nowSec);
bool stockBeta(const QVector<StockPoint> &stock, const QVector<StockPoint> &market, qint64 nowSec, double *out);
qint64 stockAvgVolume(const QVector<qint64> &volumes, bool *ok);
int stockIndexAt(double x, double width, int count);
// 1D percent is versus the previous close. Longer ranges use the first point.
bool stockScrubBaseline(const QVector<StockPoint> &points, const QString &range, double previousClose, double *out);
QStringList stockRangeLabels();
bool stockRangeQuery(const QString &label, QString *range, QString *interval);
QString formatStockPrice(double price, const QString &currency);
QString formatStockChange(double change);
QString formatStockPercent(double percent);
QString formatStockNumber(double value, bool ok);
QString formatStockRatio(double value, bool ok);
QString formatStockVolume(qint64 volume, bool ok);
QString formatStockMarketCap(double value, bool ok, const QString &currency = QStringLiteral("USD"));
QString formatStockYield(double ratio, bool ok);
QString formatStockChartTime(qint64 timeSec, const QString &range, const QTimeZone &zone,
                             const QLocale &locale = QLocale(QLocale::English, QLocale::UnitedStates));
QString formatStockExtended(const StockChart &chart);
QVector<StockStatRow> stockQuoteStats(const StockChart &day, const StockFundamentals &funds, bool hasBeta, double beta,
                                      bool hasAvgVolume, qint64 avgVolume);
QVector<StockStatRow> stockCagrStats(const StockCagr &cagr);

// One Yahoo search row. The name is the company, and the exchange is the display name.
struct StockHit {
    QString symbol;
    QString name;
    QString exchange;
};

// A typed ticker such as AAPL, BRK.B, or ^GSPC. A company name does not match.
bool stockLooksLikeSymbol(const QString &query);
// Quotes from /api/yahoo/search, in Yahoo's order, with duplicate symbols dropped.
QVector<StockHit> stockHitsFromYahoo(const QJsonObject &body, int limit = 8);
QString exportWatchlistCsv(const QJsonObject &doc);
QVector<StockHit> parseWatchlistCsv(const QString &raw);

// What the top bar is allowed to show. Titles are plain text: a task body is
// untrusted, and the bar paints it in a process that treats rich text as markup.
struct BarMedia {
    QString id;
    QString title;
    QString detail;
    QString kind;
    bool playing = false;
    QString position;
};

QString deskDataDir();
QString barSocketPath();
QString barStatusPath();
QJsonObject barStatus(const QJsonObject &doc, const QHash<QString, Quote> &quotes, const BarMedia &media,
                      const BarMedia &reading, const QString &weatherTemp, const QLocale &locale,
                      const TaskSettleMap &settling = {});
// Text from the bar's add line. Empty after trim is rejected. Controls become
// spaces so a paste cannot store a newline. Angle brackets stay in the vault;
// the bar display strips those when it paints.
QString barTaskText(const QString &text);
// Talks to the running desk. status prints the snapshot. Anything else needs the desk.
int sendBarCommand(const QStringList &args);
// True when a desk is already listening. A second launch uses this to raise
// that desk instead of taking its socket.
bool barDeskListening();

QJsonObject parseHabit(const QString &raw, qint64 now = 0);
QString habitPhrase(const QJsonObject &habit);
QString habitSchedule(const QJsonObject &habit);
qint64 openHabitSlot(const QJsonObject &habit, qint64 now);
bool habitDone(const QJsonObject &doc, const QString &habitId, qint64 slot);
QSet<QString> doneHabitMarkKeys(const QJsonObject &doc);
QString habitMarkKey(const QString &habitId, qint64 slot);
QJsonObject addHabit(QJsonObject doc, const QJsonObject &draft, qint64 now);
QJsonObject updateHabit(QJsonObject doc, const QString &id, const QJsonObject &draft, qint64 now);
QJsonObject toggleHabit(QJsonObject doc, const QString &id, qint64 slot, qint64 now);
QJsonObject deleteHabit(QJsonObject doc, const QString &id, qint64 now);
QString habitDayLabel(const QJsonObject &doc, qint64 now);
QString habitDayLabel(const QJsonObject &doc, qint64 now, const QSet<QString> &doneMarks);
QVariantList habitHistory14(const QJsonObject &doc, qint64 now, const QLocale &locale = QLocale());
QVariantList habitHistory14(const QJsonObject &doc, qint64 now, const QLocale &locale, const QSet<QString> &doneMarks);
QJsonObject dueHabit(const QJsonObject &doc, qint64 now, const QSet<QString> &reminded);

