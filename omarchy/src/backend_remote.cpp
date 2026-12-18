#include "backend.h"

#include "library.h"

#include <QDateTime>
#include <QJsonArray>
#include <QTimeZone>
#include <QUrl>

void Backend::stopStockSearch() {
    m_stockSearchTimer.stop();
    ++m_stockSearchGen;
    m_showStockHits = false;
    m_stockHits.clear();
}

void Backend::scheduleStockSearch() {
    const QString query = m_draft.trimmed();
    if (m_prompt != QLatin1String("$") || query.isEmpty()) {
        const bool hits = m_showStockHits;
        stopStockSearch();
        if (hits)
            rebuild();
        return;
    }
    m_stockSearchTimer.start();
}

void Backend::runStockSearch() {
    const QString query = m_draft.trimmed();
    if (m_prompt != QLatin1String("$") || query.isEmpty())
        return;
    // The matches replace the watchlist, so a query typed on another page
    // opens that list without dropping what was typed.
    if (m_page != QLatin1String("stocks")) {
        m_page = QStringLiteral("stocks");
        m_selected = 0;
        m_detailId.clear();
        m_detail.clear();
        m_editingHabitId.clear();
        applyPrompt(m_page);
        rebuild();
    }
    const int generation = ++m_stockSearchGen;
    setStatus(tr("Searching tickers…"));
    api(QStringLiteral("GET"), QStringLiteral("/api/yahoo/search?q=") + QString::fromUtf8(QUrl::toPercentEncoding(query)), {}, true,
        [this, generation, query](QJsonObject body, QString error) {
            if (generation != m_stockSearchGen || m_prompt != QLatin1String("$") || m_draft.trimmed() != query)
                return;
            if (!error.isEmpty()) {
                m_showStockHits = false;
                m_stockHits.clear();
                setStatus(error);
                rebuild();
                return;
            }
            applyStockSearch(body);
        });
}

void Backend::applyStockSearch(const QJsonObject &body) {
    const QString query = m_draft.trimmed().toUpper();
    m_stockHits.clear();
    for (const auto &hit : stockHitsFromYahoo(body)) {
        m_stockHits.append(QVariantMap{{QStringLiteral("id"), hit.symbol},
                                       {QStringLiteral("title"), hit.symbol},
                                       {QStringLiteral("subtitle"), hit.name},
                                       {QStringLiteral("trailing"), hit.exchange},
                                       {QStringLiteral("kind"), QStringLiteral("stock-hit")}});
    }
    m_showStockHits = true;
    m_selected = 0;
    for (int index = 0; index < m_stockHits.size(); ++index) {
        if (m_stockHits.at(index).toMap().value(QStringLiteral("id")).toString().compare(query, Qt::CaseInsensitive) == 0) {
            m_selected = index;
            break;
        }
    }
    if (m_page != QLatin1String("stocks")) {
        m_page = QStringLiteral("stocks");
        m_detailId.clear();
        m_detail.clear();
        applyPrompt(m_page);
    }
    setStatus(m_stockHits.isEmpty() ? tr("No ticker matches.") : tr("Enter adds the selected ticker."));
    rebuild();
}

bool Backend::addWatched(const QString &symbol, const QString &name, const QString &exchange) {
    const QString found = symbol.trimmed().toUpper();
    if (found.isEmpty())
        return false;
    const auto list = m_doc.value(QStringLiteral("watchlist")).toArray();
    int existing = -1;
    for (int index = 0; index < list.size(); ++index) {
        if (list.at(index).toObject().value(QStringLiteral("symbol")).toString().compare(found, Qt::CaseInsensitive) == 0) {
            existing = index;
            break;
        }
    }
    if (existing < 0 && list.size() >= 100) {
        setStatus(tr("The watchlist is full."));
        return false;
    }
    stopStockSearch();
    if (m_page != QLatin1String("stocks")) {
        m_page = QStringLiteral("stocks");
        m_detailId.clear();
        m_detail.clear();
        applyPrompt(m_page);
    }
    if (existing >= 0) {
        m_selected = existing;
        clearDraft();
        setStatus(tr("%1 is already on the list.").arg(found));
        rebuild();
        return false;
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const auto next = addTicker(m_doc, found, name, exchange, now);
    const auto nextList = next.value(QStringLiteral("watchlist")).toArray();
    m_selected = (stockInsert() == QLatin1String("BOTTOM") && !nextList.isEmpty()) ? int(nextList.size()) - 1 : 0;
    clearDraft();
    setStatus({});
    mutate(next);
    refreshQuotes();
    return true;
}

void Backend::removeWatched(const QString &symbol) {
    const QString id = symbol.trimmed();
    if (id.isEmpty())
        return;
    QJsonArray kept;
    bool removed = false;
    for (const auto &value : m_doc.value(QStringLiteral("watchlist")).toArray()) {
        if (value.toObject().value(QStringLiteral("symbol")).toString().compare(id, Qt::CaseInsensitive) == 0) {
            removed = true;
            continue;
        }
        kept.append(value);
    }
    if (!removed)
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    auto next = m_doc;
    auto deletedWatchAt = next.value(QStringLiteral("deletedWatchAt")).toObject();
    deletedWatchAt.insert(id.toUpper(), double(now));
    next.insert(QStringLiteral("watchlist"), kept);
    next.insert(QStringLiteral("deletedWatchAt"), deletedWatchAt);
    cancelQuoteRefresh();
    m_quotes.remove(id.toUpper());
    m_quoteFetchedAt.remove(id.toUpper());
    mutate(touchExported(next, now));
}

void Backend::searchStock(const QString &query) {
    const QString symbol = query.trimmed().toUpper();
    if (symbol.isEmpty())
        return;
    setStatus(tr("Looking up %1…").arg(symbol));
    api(QStringLiteral("GET"), QStringLiteral("/api/yahoo/search?q=") + QString::fromUtf8(QUrl::toPercentEncoding(symbol)), {}, true,
        [this, symbol](QJsonObject body, QString error) {
            if (!error.isEmpty()) {
                setStatus(error);
                return;
            }
            const auto hits = stockHitsFromYahoo(body);
            StockHit chosen;
            bool have = false;
            for (const auto &hit : hits) {
                if (!have || hit.symbol.compare(symbol, Qt::CaseInsensitive) == 0) {
                    chosen = hit;
                    have = true;
                    if (hit.symbol.compare(symbol, Qt::CaseInsensitive) == 0)
                        break;
                }
            }
            if (!have) {
                if (!stockLooksLikeSymbol(symbol)) {
                    setStatus(tr("No ticker matches."));
                    return;
                }
                chosen.symbol = symbol;
                chosen.name = symbol;
            }
            addWatched(chosen.symbol, chosen.name, chosen.exchange);
        });
}

void Backend::searchPodcast(const QString &query) {
    const int generation = ++m_searchGen;
    const QString from = m_page;
    setStatus(tr("Searching podcasts…"));
    api(QStringLiteral("GET"), QStringLiteral("/api/podcasts/search?q=") + QString::fromUtf8(QUrl::toPercentEncoding(query)), {}, true,
        [this, generation, from](QJsonObject body, QString error) {
            if (generation != m_searchGen || m_page != from)
                return;
            m_podcastHits.clear();
            m_showPodcastHits = false;
            if (!error.isEmpty()) {
                setStatus(error);
                rebuild();
                return;
            }
            for (const auto &value : body.value(QStringLiteral("results")).toArray()) {
                const auto hit = value.toObject();
                const QString feed = hit.value(QStringLiteral("feedUrl")).toString();
                const QString title = hit.value(QStringLiteral("collectionName")).toString(hit.value(QStringLiteral("trackName")).toString());
                if (feed.isEmpty() || title.isEmpty())
                    continue;
                m_podcastHits.append(QVariantMap{{QStringLiteral("id"), feed},
                                                 {QStringLiteral("title"), title},
                                                 {QStringLiteral("subtitle"), hit.value(QStringLiteral("artistName")).toString()},
                                                 {QStringLiteral("trailing"), QString()},
                                                 {QStringLiteral("kind"), QStringLiteral("hit")}});
            }
            if (m_podcastHits.isEmpty()) {
                setStatus(tr("No podcast matches."));
                rebuild();
                return;
            }
            m_showPodcastHits = true;
            m_page = QStringLiteral("podcasts");
            m_prompt = QStringLiteral(">");
            m_selected = 0;
            setStatus(tr("Enter subscribes the selected show."));
            rebuild();
        });
}

void Backend::subscribeShow(const QString &feedUrl, const QString &title, const QString &author) {
    setStatus(tr("Subscribing…"));
    apiBytes(QStringLiteral("GET"),
             QStringLiteral("/api/feed?url=") + QString::fromUtf8(QUrl::toPercentEncoding(feedUrl)), {},
             QByteArrayLiteral("application/rss+xml, application/atom+xml, application/xml, text/xml, */*"), true,
             [this, feedUrl, title, author](QByteArray body, QString error) {
                 if (!error.isEmpty()) {
                     setStatus(error.compare(QLatin1String("Not signed in"), Qt::CaseInsensitive) == 0
                                   ? tr("Sign in to a Builder account in Settings to subscribe to feeds.")
                                   : error);
                     return;
                 }
                 auto pods = m_doc.value(QStringLiteral("podcasts")).toObject();
                 auto shows = pods.value(QStringLiteral("shows")).toArray();
                 QJsonArray kept;
                 for (const auto &value : shows)
                     if (value.toObject().value(QStringLiteral("feedUrl")).toString().compare(feedUrl, Qt::CaseInsensitive) != 0)
                         kept.append(value);
                 QJsonObject show;
                 show.insert(QStringLiteral("feedUrl"), feedUrl);
                 show.insert(QStringLiteral("title"), title);
                 show.insert(QStringLiteral("author"), author);
                 show.insert(QStringLiteral("episodeOrder"), QStringLiteral("NEWEST"));
                 show.insert(QStringLiteral("subscribedAt"), double(QDateTime::currentMSecsSinceEpoch()));
                 show.insert(QStringLiteral("lastCheckedAt"), double(QDateTime::currentMSecsSinceEpoch()));
                 kept.prepend(show);
                 QJsonArray episodes;
                 for (const auto &value : pods.value(QStringLiteral("episodes")).toArray()) {
                     const auto episode = value.toObject();
                     const QString showId =
                         episode.value(QStringLiteral("showId")).toString(episode.value(QStringLiteral("feedUrl")).toString());
                     if (showId.compare(feedUrl, Qt::CaseInsensitive) != 0)
                         episodes.append(episode);
                 }
                 for (const auto &value : parseFeedEpisodes(body, feedUrl))
                     episodes.append(value);
                 auto deletedShowAt = pods.value(QStringLiteral("deletedShowAt")).toObject();
                 deletedShowAt.remove(feedUrl.toLower());
                 pods.insert(QStringLiteral("shows"), kept);
                 pods.insert(QStringLiteral("episodes"), episodes);
                 pods.insert(QStringLiteral("deletedShowAt"), deletedShowAt);
                 auto next = m_doc;
                 next.insert(QStringLiteral("podcasts"), pods);
                 mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
                 ++m_searchGen;
                 m_showPodcastHits = false;
                 m_podcastHits.clear();
                 m_detailId = feedUrl;
                 m_page = QStringLiteral("show");
                 m_prompt = QStringLiteral(">");
                 rebuild();
             });
}

void Backend::setWeatherPlace(const QString &query) {
    const QString place = query.trimmed();
    if (place.isEmpty())
        return;
    ++m_weatherSearchGen;
    m_weatherPlaceHits.clear();
    setStatus(tr("Looking up %1…").arg(place));
    api(QStringLiteral("GET"), QStringLiteral("/api/weather/search?q=") + QString::fromUtf8(QUrl::toPercentEncoding(place)), {}, true,
        [this, place](QJsonObject body, QString error) {
            if (!error.isEmpty()) {
                setStatus(error);
                return;
            }
            const auto results = body.value(QStringLiteral("results")).toArray();
            if (results.isEmpty()) {
                setStatus(tr("No place matches."));
                return;
            }
            const auto hit = results.first().toObject();
            auto settings = m_doc.value(QStringLiteral("settings")).toObject();
            const QString name = hit.value(QStringLiteral("name")).toString(place);
            settings.insert(QStringLiteral("weatherPlace"), name);
            settings.insert(QStringLiteral("weatherLat"), hit.value(QStringLiteral("latitude")).toDouble());
            settings.insert(QStringLiteral("weatherLon"), hit.value(QStringLiteral("longitude")).toDouble());
            auto next = m_doc;
            next.insert(QStringLiteral("settings"), settings);
            mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
            refreshWeather();
        });
}

void Backend::searchWeatherPlaces(const QString &query) {
    const QString clean = query.trimmed();
    const int gen = ++m_weatherSearchGen;
    if (clean.isEmpty()) {
        if (!m_weatherPlaceHits.isEmpty()) {
            m_weatherPlaceHits.clear();
            emit changed();
        }
        return;
    }
    setStatus(tr("Searching places…"));
    api(QStringLiteral("GET"), QStringLiteral("/api/weather/search?q=") + QString::fromUtf8(QUrl::toPercentEncoding(clean)), {}, true,
        [this, gen](QJsonObject body, QString error) {
            if (gen != m_weatherSearchGen)
                return;
            m_weatherPlaceHits.clear();
            if (!error.isEmpty()) {
                setStatus(error);
                emit changed();
                return;
            }
            const auto results = body.value(QStringLiteral("results")).toArray();
            for (int i = 0; i < results.size() && i < 6; ++i) {
                const auto hit = results.at(i).toObject();
                const QString name = hit.value(QStringLiteral("name")).toString().trimmed();
                if (name.isEmpty())
                    continue;
                QStringList parts = {name};
                const QString admin1 = hit.value(QStringLiteral("admin1")).toString().trimmed();
                const QString country = hit.value(QStringLiteral("country")).toString().trimmed();
                if (!admin1.isEmpty() && admin1.compare(name, Qt::CaseInsensitive) != 0)
                    parts.append(admin1);
                if (!country.isEmpty())
                    parts.append(country);
                m_weatherPlaceHits.append(QVariantMap{
                    {QStringLiteral("name"), name},
                    {QStringLiteral("label"), parts.join(QStringLiteral(", "))},
                    {QStringLiteral("lat"), hit.value(QStringLiteral("latitude")).toDouble()},
                    {QStringLiteral("lon"), hit.value(QStringLiteral("longitude")).toDouble()},
                });
            }
            setStatus(m_weatherPlaceHits.isEmpty() ? tr("No place matches.") : QString());
            emit changed();
        });
}

void Backend::pickWeatherPlace(int index) {
    if (index < 0 || index >= m_weatherPlaceHits.size())
        return;
    const auto hit = m_weatherPlaceHits.at(index).toMap();
    const QString name = hit.value(QStringLiteral("name")).toString().trimmed();
    if (name.isEmpty())
        return;
    ++m_weatherSearchGen;
    m_weatherPlaceHits.clear();
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("weatherPlace"), name);
    settings.insert(QStringLiteral("weatherLat"), hit.value(QStringLiteral("lat")).toDouble());
    settings.insert(QStringLiteral("weatherLon"), hit.value(QStringLiteral("lon")).toDouble());
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    refreshWeather();
}

void Backend::refreshWeather(bool quiet) {
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    const double lat = settings.value(QStringLiteral("weatherLat")).toDouble();
    const double lon = settings.value(QStringLiteral("weatherLon")).toDouble();
    if (!settings.contains(QStringLiteral("weatherLat"))) {
        if (!quiet)
            setStatus(weatherPlace().isEmpty() ? tr("Set a place in settings.") : weatherPlace());
        return;
    }
    api(QStringLiteral("GET"), QStringLiteral("/api/weather/forecast?lat=%1&lon=%2").arg(lat).arg(lon), {}, true,
        [this, quiet](QJsonObject body, QString error) {
            if (!error.isEmpty()) {
                if (!quiet)
                    setStatus(error);
                return;
            }
            m_forecast = body;
            const auto current = body.value(QStringLiteral("current")).toObject();
            const int temp = displayTemp(current.value(QStringLiteral("temperature_2m")).toDouble());
            const QString kind = weatherCode(current.value(QStringLiteral("weather_code")).toInt());
            if (!quiet)
                setStatus(tr("%1°  %2").arg(temp).arg(kind));
            if (m_page == QLatin1String("weather") || m_page == QLatin1String("home"))
                rebuild();
        });
    api(QStringLiteral("GET"), QStringLiteral("/api/weather/air?lat=%1&lon=%2").arg(lat).arg(lon), {}, true,
        [this](QJsonObject body, QString error) {
            if (!error.isEmpty())
                return;
            m_airQuality = body;
            if (m_page == QLatin1String("weather"))
                rebuild();
        });
}

void Backend::refreshPodcastFeeds() {
    if (m_token.isEmpty() || m_token == QLatin1String("demo"))
        return;
    const QString open = m_page == QLatin1String("show") ? m_detailId : QString();
    m_feedQueue = feedsToRefresh(m_doc, QDateTime::currentMSecsSinceEpoch(), open);
    pumpFeeds();
}

void Backend::pumpFeeds() {
    constexpr int kMaxConcurrentFeeds = 6;
    if (m_token.isEmpty() || m_token == QLatin1String("demo")) {
        m_feedQueue.clear();
        m_feedSavePending = false;
        m_feedRebuildPending = false;
        return;
    }
    const int auth = m_authGen;
    while (m_feedsInFlight < kMaxConcurrentFeeds && !m_feedQueue.isEmpty()) {
        const QString feedUrl = m_feedQueue.takeFirst();
        ++m_feedsInFlight;
        apiBytes(QStringLiteral("GET"),
                 QStringLiteral("/api/feed?url=") + QString::fromUtf8(QUrl::toPercentEncoding(feedUrl)), {},
                 QByteArrayLiteral("application/rss+xml, application/atom+xml, application/xml, text/xml, */*"), true,
                 [this, feedUrl, auth](QByteArray body, QString error) {
                     m_feedsInFlight = qMax(0, m_feedsInFlight - 1);
                     if (auth != m_authGen) {
                         m_feedQueue.clear();
                         m_feedsInFlight = 0;
                         m_feedSavePending = false;
                         m_feedRebuildPending = false;
                         return;
                     }
                     if (error.isEmpty() && !body.isEmpty())
                         storeFeed(feedUrl, body, true);
                     pumpFeeds();
                     if (m_feedsInFlight == 0 && m_feedQueue.isEmpty()) {
                         if (m_feedSavePending) {
                             m_feedSavePending = false;
                             saveVault();
                         }
                         if (m_feedRebuildPending) {
                             m_feedRebuildPending = false;
                             if (!m_showPodcastHits &&
                                 (m_page == QLatin1String("podcasts") || m_page == QLatin1String("show")))
                                 rebuild();
                         }
                     }
                 });
    }
}

void Backend::storeFeed(const QString &feedUrl, const QByteArray &xml, bool deferPersist) {
    const auto parsed = parseFeedEpisodes(xml, feedUrl);
    if (parsed.isEmpty())
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    auto pods = m_doc.value(QStringLiteral("podcasts")).toObject();
    bool found = false;
    QJsonArray shows;
    for (const auto &value : pods.value(QStringLiteral("shows")).toArray()) {
        auto show = value.toObject();
        if (show.value(QStringLiteral("feedUrl")).toString().compare(feedUrl, Qt::CaseInsensitive) == 0) {
            show.insert(QStringLiteral("lastCheckedAt"), double(now));
            found = true;
        }
        shows.append(show);
    }
    if (!found)
        return;
    QJsonArray episodes;
    for (const auto &value : pods.value(QStringLiteral("episodes")).toArray()) {
        const auto episode = value.toObject();
        const QString showId = episode.value(QStringLiteral("showId")).toString(episode.value(QStringLiteral("feedUrl")).toString());
        if (showId.compare(feedUrl, Qt::CaseInsensitive) != 0)
            episodes.append(episode);
    }
    for (const auto &value : parsed)
        episodes.append(value);
    pods.insert(QStringLiteral("shows"), shows);
    pods.insert(QStringLiteral("episodes"), episodes);
    m_doc.insert(QStringLiteral("podcasts"), pods);
    const bool openShow = m_page == QLatin1String("show") && m_detailId.compare(feedUrl, Qt::CaseInsensitive) == 0;
    if (deferPersist) {
        m_feedSavePending = true;
        if (!m_showPodcastHits && openShow)
            rebuild();
        else if (!m_showPodcastHits && m_page == QLatin1String("podcasts"))
            m_feedRebuildPending = true;
    } else {
        saveVault();
        if (!m_showPodcastHits && (m_page == QLatin1String("podcasts") || openShow))
            rebuild();
    }
}

void Backend::cancelQuoteRefresh() {
    ++m_quotesGen;
    m_quoteQueue.clear();
    m_quotesInFlight = 0;
    m_quoteRebuildTimer.stop();
    m_quoteRebuildPending = false;
}

void Backend::scheduleQuoteRebuild() {
    m_quoteRebuildPending = true;
    if (!m_quoteRebuildTimer.isActive())
        m_quoteRebuildTimer.start();
}

void Backend::flushQuoteRebuild() {
    m_quoteRebuildTimer.stop();
    if (!m_quoteRebuildPending)
        return;
    m_quoteRebuildPending = false;
    if (m_page == QLatin1String("stocks") || m_page == QLatin1String("home"))
        rebuild();
}

void Backend::refreshQuotes(bool force) {
    cancelQuoteRefresh();
    if (m_token == QLatin1String("demo"))
        return;
    constexpr qint64 kQuoteFreshMs = 60LL * 1000;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    QSet<QString> seen;
    const auto list = m_doc.value(QStringLiteral("watchlist")).toArray();
    for (const auto &value : list) {
        const QString symbol = value.toObject().value(QStringLiteral("symbol")).toString().trimmed().toUpper();
        if (symbol.isEmpty() || seen.contains(symbol))
            continue;
        seen.insert(symbol);
        if (!force && m_quotes.value(symbol).ok && now - m_quoteFetchedAt.value(symbol, 0) < kQuoteFreshMs)
            continue;
        m_quoteQueue.append(symbol);
    }
    pumpQuotes(m_quotesGen);
}

void Backend::pumpQuotes(int gen) {
    constexpr int kMaxConcurrentQuotes = 4;
    const int auth = m_authGen;
    while (gen == m_quotesGen && m_quotesInFlight < kMaxConcurrentQuotes && !m_quoteQueue.isEmpty()) {
        const QString symbol = m_quoteQueue.takeFirst();
        ++m_quotesInFlight;
        api(QStringLiteral("GET"),
            QStringLiteral("/api/yahoo/chart?symbol=%1&range=1d&interval=1d").arg(QString::fromUtf8(QUrl::toPercentEncoding(symbol))), {},
            true, [this, symbol, gen, auth](QJsonObject body, QString error) {
                if (gen != m_quotesGen || auth != m_authGen)
                    return;
                m_quotesInFlight = qMax(0, m_quotesInFlight - 1);
                bool updated = false;
                if (error.isEmpty()) {
                    const Quote quote = quoteFromChart(body);
                    if (quote.ok) {
                        m_quotes.insert(symbol, quote);
                        m_quoteFetchedAt.insert(symbol, QDateTime::currentMSecsSinceEpoch());
                        scheduleBar();
                        updated = true;
                    }
                } else if (error.contains(QLatin1String("Too many"), Qt::CaseInsensitive)) {
                    m_quoteQueue.clear();
                }
                pumpQuotes(gen);
                if (updated && (m_page == QLatin1String("stocks") || m_page == QLatin1String("home"))) {
                    if (m_quotesInFlight == 0 && m_quoteQueue.isEmpty()) {
                        m_quoteRebuildPending = true;
                        flushQuoteRebuild();
                    } else {
                        scheduleQuoteRebuild();
                    }
                } else if (m_quotesInFlight == 0 && m_quoteQueue.isEmpty() && m_quoteRebuildPending) {
                    flushQuoteRebuild();
                }
            });
    }
}

namespace {

QVariantMap statMap(const StockStatRow &row) {
    return {{QStringLiteral("leftLabel"), row.leftLabel},
            {QStringLiteral("leftValue"), row.leftValue},
            {QStringLiteral("rightLabel"), row.rightLabel},
            {QStringLiteral("rightValue"), row.rightValue}};
}

QVariantList statList(const QVector<StockStatRow> &rows) {
    QVariantList list;
    for (const auto &row : rows)
        list.append(statMap(row));
    return list;
}

void fillGap(bool *has, double *slot, bool otherHas, double other) {
    if (!*has && otherHas) {
        *has = true;
        *slot = other;
    }
}

QString watchName(const QJsonObject &doc, const QString &symbol) {
    for (const auto &value : doc.value(QStringLiteral("watchlist")).toArray()) {
        const auto item = value.toObject();
        if (item.value(QStringLiteral("symbol")).toString().trimmed().toUpper() == symbol)
            return item.value(QStringLiteral("name")).toString();
    }
    return {};
}

} // namespace

QStringList Backend::stockRanges() const { return stockRangeLabels(); }

void Backend::openStock(const QString &symbol) {
    const QString next = symbol.trimmed().toUpper();
    if (next.isEmpty())
        return;
    m_detailId = next;
    m_page = QStringLiteral("stock");
    m_stockRange = QStringLiteral("1D");
    applyPrompt(m_page);
    setStatus({});
    beginStockLoad();
    rebuild();
}

void Backend::beginStockLoad() {
    m_stockScrub = -1;
    m_stockChart = {};
    m_stockChartPending = true;
    m_stockLong = {};
    m_stockFunds = {};
    m_stockVols.clear();
    m_stockHasBeta = false;
    ++m_stockGen;
    ++m_stockFundGen;
    refreshStockView();
    emit stockChanged();
    emit stockScrubChanged();
    if (m_detailId.isEmpty()) {
        m_stockChartPending = false;
        refreshStockView();
        emit stockChanged();
        emit stockScrubChanged();
        return;
    }
    fetchStockChart();
    fetchStockFacts();
}

void Backend::fetchStockChart() {
    const int gen = m_stockGen;
    const QString symbol = m_detailId;
    QString range;
    QString interval;
    if (symbol.isEmpty() || !stockRangeQuery(m_stockRange, &range, &interval)) {
        m_stockChartPending = false;
        refreshStockView();
        emit stockChanged();
        emit stockScrubChanged();
        return;
    }
    const QString path = QStringLiteral("/api/yahoo/chart?symbol=%1&range=%2&interval=%3")
                             .arg(QString::fromUtf8(QUrl::toPercentEncoding(symbol)), range, interval);
    const QString shownRange = m_stockRange;
    api(QStringLiteral("GET"), path, {}, true, [this, gen, symbol, shownRange](QJsonObject body, QString error) {
        if (gen != m_stockGen || m_page != QLatin1String("stock") || m_detailId != symbol)
            return;
        m_stockChartPending = false;
        if (!error.isEmpty()) {
            m_stockChart = {};
            setStatus(error);
            refreshStockView();
            emit stockChanged();
            emit stockScrubChanged();
            return;
        }
        m_stockChart = stockChartFromYahoo(body, QDateTime::currentSecsSinceEpoch());
        if (!m_stockChart.ok) {
            setStatus(tr("Chart failed"));
            refreshStockView();
            emit stockChanged();
            emit stockScrubChanged();
            return;
        }
        if (shownRange == QLatin1String("1D"))
            m_stockDayCache.insert(symbol, m_stockChart);
        setStatus({});
        Quote quote;
        if (quoteForShownRange(m_quotes.value(symbol), shownRange, m_stockChart.price, m_stockChart.percent,
                               m_stockChart.currency, &quote)) {
            m_quotes.insert(symbol, quote);
            m_quoteFetchedAt.insert(symbol, QDateTime::currentMSecsSinceEpoch());
            scheduleBar();
        }
        refreshStockView();
        emit stockChanged();
        emit stockScrubChanged();
    });
}

void Backend::fetchStockFacts() {
    const int gen = m_stockFundGen;
    const QString symbol = m_detailId;
    if (symbol.isEmpty())
        return;
    const auto current = [this, gen, symbol]() {
        return gen == m_stockFundGen && m_page == QLatin1String("stock") && m_detailId == symbol;
    };
    const QString encoded = QString::fromUtf8(QUrl::toPercentEncoding(symbol));
    const qint64 now = QDateTime::currentSecsSinceEpoch();
    if (m_stockRange != QLatin1String("1D") && !m_stockDayCache.value(symbol).ok) {
        api(QStringLiteral("GET"), QStringLiteral("/api/yahoo/chart?symbol=%1&range=1d&interval=5m").arg(encoded), {}, true,
            [this, symbol, current](QJsonObject body, QString error) {
                if (!current() || !error.isEmpty())
                    return;
                const StockChart day = stockChartFromYahoo(body, QDateTime::currentSecsSinceEpoch());
                if (day.ok) {
                    m_stockDayCache.insert(symbol, day);
                    refreshStockView();
                    emit stockChanged();
                    emit stockScrubChanged();
                }
            });
    }
    api(QStringLiteral("GET"), QStringLiteral("/api/yahoo/chart?symbol=%1&range=10y&interval=1wk").arg(encoded), {}, true,
        [this, gen, symbol, current](QJsonObject body, QString error) {
            if (!current())
                return;
            if (error.isEmpty()) {
                const StockChart chart = stockChartFromYahoo(body, QDateTime::currentSecsSinceEpoch());
                if (chart.ok) {
                    m_stockLong = chart;
                    if (symbol == QLatin1String("SPY") && chart.points.size() >= 30)
                        m_marketPoints = chart.points;
                }
            }
            recomputeStockBeta();
            refreshStockView();
            emit stockChanged();
            emit stockScrubChanged();
        });
    api(QStringLiteral("GET"), QStringLiteral("/api/yahoo/chart?symbol=%1&range=3mo&interval=1d").arg(encoded), {}, true,
        [this, current, now](QJsonObject body, QString error) {
            if (!current())
                return;
            if (error.isEmpty()) {
                const StockChart chart = stockChartFromYahoo(body, now);
                if (chart.ok)
                    m_stockVols = chart.volumes;
            }
            refreshStockView();
            emit stockChanged();
            emit stockScrubChanged();
        });
    api(QStringLiteral("GET"), QStringLiteral("/api/yahoo/timeseries?symbol=%1").arg(encoded), {}, true,
        [this, current](QJsonObject body, QString error) {
            if (!current())
                return;
            if (error.isEmpty())
                m_stockFunds = stockFundamentalsFromYahoo(body);
            refreshStockView();
            emit stockChanged();
            emit stockScrubChanged();
        });
    if (symbol != QLatin1String("SPY") && m_marketPoints.size() < 30) {
        api(QStringLiteral("GET"), QStringLiteral("/api/yahoo/chart?symbol=SPY&range=10y&interval=1wk"), {}, true,
            [this, gen](QJsonObject body, QString error) {
                const bool current = gen == m_stockFundGen && m_page == QLatin1String("stock");
                bool updated = false;
                if (error.isEmpty()) {
                    const StockChart chart = stockChartFromYahoo(body, QDateTime::currentSecsSinceEpoch());
                    // A late reply may fill an empty cache. It must not replace
                    // a series a newer request already stored.
                    if (chart.points.size() >= 30 && (current || m_marketPoints.size() < 30)) {
                        m_marketPoints = chart.points;
                        updated = true;
                    }
                }
                if (!current && !updated)
                    return;
                if (m_page != QLatin1String("stock") || m_detailId.isEmpty())
                    return;
                recomputeStockBeta();
                refreshStockView();
                emit stockChanged();
                emit stockScrubChanged();
            });
    }
}

void Backend::recomputeStockBeta() {
    const QVector<StockPoint> &market = m_detailId == QLatin1String("SPY") ? m_stockLong.points : m_marketPoints;
    double beta = 0;
    if (stockBeta(m_stockLong.points, market, QDateTime::currentSecsSinceEpoch(), &beta)) {
        m_stockHasBeta = true;
        m_stockBeta = beta;
    } else {
        m_stockHasBeta = false;
    }
}

void Backend::refreshStockView() {
    const Quote cached = m_quotes.value(m_detailId);
    const StockChart dayCache = m_stockDayCache.value(m_detailId);
    QString name;
    if (m_stockChart.ok && !m_stockChart.name.isEmpty())
        name = m_stockChart.name;
    else if (dayCache.ok && !dayCache.name.isEmpty())
        name = dayCache.name;
    else if (m_stockLong.ok && !m_stockLong.name.isEmpty())
        name = m_stockLong.name;
    else
        name = watchName(m_doc, m_detailId);
    if (name.isEmpty())
        name = m_detailId;
    m_viewSymbol = m_stockChart.ok && !m_stockChart.symbol.isEmpty() ? m_stockChart.symbol : m_detailId;
    m_viewName = name;

    const QString currency = m_stockChart.ok ? m_stockChart.currency : (dayCache.ok ? dayCache.currency : cached.currency);
    m_stockCurrency = currency;
    m_stockTimeZone = QTimeZone::systemTimeZone();
    double livePrice = 0;
    bool hasLivePrice = false;
    if (m_stockChart.ok) {
        livePrice = m_stockChart.price;
        hasLivePrice = true;
    } else if (dayCache.ok) {
        livePrice = dayCache.price;
        hasLivePrice = true;
    } else if (cached.ok) {
        livePrice = cached.price;
        hasLivePrice = true;
    }
    m_stockLivePrice = hasLivePrice ? formatStockPrice(livePrice, currency) : QStringLiteral("—");

    const auto moveLine = [](double change, double percent) {
        return formatStockChange(change) + QStringLiteral(" (") + formatStockPercent(percent) + QLatin1Char(')');
    };
    if (m_stockChart.ok) {
        m_stockLiveChange = moveLine(m_stockChart.change, m_stockChart.percent);
        m_stockLiveTone = m_stockChart.percent >= 0 ? QStringLiteral("up") : QStringLiteral("down");
    } else if (dayCache.ok) {
        m_stockLiveChange = moveLine(dayCache.change, dayCache.percent);
        m_stockLiveTone = dayCache.percent >= 0 ? QStringLiteral("up") : QStringLiteral("down");
    } else if (cached.ok) {
        m_stockLiveChange = formatStockPercent(cached.percent);
        m_stockLiveTone = cached.percent >= 0 ? QStringLiteral("up") : QStringLiteral("down");
    } else {
        m_stockLiveChange.clear();
        m_stockLiveTone = QStringLiteral("up");
    }

    double base = 0;
    m_stockHasScrubBase =
        m_stockChart.ok && stockScrubBaseline(m_stockChart.points, m_stockRange, m_stockChart.previousClose, &base) &&
        base > 0;
    m_stockScrubBase = m_stockHasScrubBase ? base : 0;

    double livePercent = 0;
    bool liveKnown = false;
    if (m_stockChart.ok) {
        livePercent = m_stockChart.percent;
        liveKnown = true;
    } else if (dayCache.ok) {
        livePercent = dayCache.percent;
        liveKnown = true;
    } else if (cached.ok) {
        livePercent = cached.percent;
        liveKnown = true;
    }
    m_viewChartTone = (!liveKnown || livePercent >= 0) ? QStringLiteral("up") : QStringLiteral("down");

    const StockChart &extSource = m_stockChart.ok ? m_stockChart : dayCache;
    m_stockLiveExtended = extSource.ok ? formatStockExtended(extSource) : QString();
    const double extendedMove = extSource.hasExtendedChange ? extSource.extendedChange : 0;
    m_viewExtendedTone = extendedMove >= 0 ? QStringLiteral("up") : QStringLiteral("down");

    refreshStockScrubView();

    m_viewCloses.clear();
    if (m_stockChart.ok) {
        m_viewCloses.reserve(m_stockChart.points.size());
        for (const auto &point : m_stockChart.points)
            m_viewCloses.append(point.close);
    }

    // Preserve 1D session Open/High/Low/Volume stats when switching to longer ranges (e.g. 5Y).
    StockChart session;
    if (dayCache.ok) {
        session = dayCache;
        if (m_stockChart.ok) {
            fillGap(&session.hasWeek52High, &session.week52High, m_stockChart.hasWeek52High, m_stockChart.week52High);
            fillGap(&session.hasWeek52Low, &session.week52Low, m_stockChart.hasWeek52Low, m_stockChart.week52Low);
            if (session.currency.isEmpty())
                session.currency = m_stockChart.currency;
        }
    } else if (m_stockChart.ok) {
        session = m_stockChart;
    } else if (m_stockLong.ok) {
        session = m_stockLong;
    }
    if (m_stockLong.ok) {
        fillGap(&session.hasOpen, &session.open, m_stockLong.hasOpen, m_stockLong.open);
        fillGap(&session.hasHigh, &session.high, m_stockLong.hasHigh, m_stockLong.high);
        fillGap(&session.hasLow, &session.low, m_stockLong.hasLow, m_stockLong.low);
        fillGap(&session.hasWeek52High, &session.week52High, m_stockLong.hasWeek52High, m_stockLong.week52High);
        fillGap(&session.hasWeek52Low, &session.week52Low, m_stockLong.hasWeek52Low, m_stockLong.week52Low);
        if (!session.hasVolume && m_stockLong.hasVolume) {
            session.hasVolume = true;
            session.volume = m_stockLong.volume;
        }
        if (session.currency.isEmpty())
            session.currency = m_stockLong.currency;
    }
    if (session.currency.isEmpty())
        session.currency = currency;
    bool hasAverage = false;
    const qint64 average = stockAvgVolume(m_stockVols, &hasAverage);
    m_viewStats = statList(stockQuoteStats(session, m_stockFunds, m_stockHasBeta, m_stockBeta, hasAverage, average));

    const QVector<StockPoint> series = m_stockLong.ok && m_stockLong.points.size() >= 2 ? m_stockLong.points : m_stockChart.points;
    double endPrice = 0;
    if (m_stockChart.ok && m_stockChart.price > 0)
        endPrice = m_stockChart.price;
    else if (dayCache.ok && dayCache.price > 0)
        endPrice = dayCache.price;
    else if (m_stockLong.ok)
        endPrice = m_stockLong.price;
    m_viewCagr = statList(stockCagrStats(stockPerformance(series, endPrice, QDateTime::currentSecsSinceEpoch())));
    m_viewNote = m_stockChartPending && !m_stockChart.ok ? tr("Loading chart…") : QString();
}

void Backend::refreshStockScrubView() {
    const bool scrubbing = m_stockChart.ok && m_stockScrub >= 0 && m_stockScrub < m_stockChart.points.size();
    if (!scrubbing) {
        m_viewPrice = m_stockLivePrice;
        m_viewChange = m_stockLiveChange;
        m_viewTone = m_stockLiveTone;
        m_viewDate.clear();
        m_viewExtended = m_stockLiveExtended;
        return;
    }
    const StockPoint &pt = m_stockChart.points.at(m_stockScrub);
    m_viewPrice = formatStockPrice(pt.close, m_stockCurrency);
    if (m_stockHasScrubBase && m_stockScrubBase > 0) {
        const double change = pt.close - m_stockScrubBase;
        const double percent = change / m_stockScrubBase * 100.0;
        m_viewChange = formatStockChange(change) + QStringLiteral(" (") + formatStockPercent(percent) + QLatin1Char(')');
        m_viewTone = percent >= 0 ? QStringLiteral("up") : QStringLiteral("down");
    } else {
        m_viewChange.clear();
        m_viewTone = QStringLiteral("up");
    }
    const QTimeZone tz = m_stockTimeZone.isValid() ? m_stockTimeZone : QTimeZone::systemTimeZone();
    m_viewDate = formatStockChartTime(pt.time, m_stockRange, tz, m_locale);
    m_viewExtended.clear();
}

void Backend::setStockRange(const QString &label) {
    if (m_page != QLatin1String("stock"))
        return;
    const QString next = label.trimmed().toUpper();
    QString range;
    QString interval;
    if (!stockRangeQuery(next, &range, &interval) || next == m_stockRange)
        return;
    m_stockRange = next;
    if (m_historyIndex >= 0 && m_historyIndex < m_history.size()) {
        Place here = m_history.at(m_historyIndex);
        if (here.page == QLatin1String("stock") && here.detailId == m_detailId) {
            here.stockRange = next;
            m_history[m_historyIndex] = here;
        }
    }
    m_stockScrub = -1;
    m_stockChart = {};
    m_stockChartPending = true;
    ++m_stockGen;
    setStatus({});
    refreshStockView();
    emit stockChanged();
    emit stockScrubChanged();
    fetchStockChart();
}

void Backend::setStockScrub(double x, double width) {
    if (!m_stockChart.ok || m_stockChart.points.size() < 2)
        return;
    const int index = stockIndexAt(x, width, m_stockChart.points.size());
    if (index == m_stockScrub)
        return;
    m_stockScrub = index;
    refreshStockScrubView();
    emit stockScrubChanged();
}

void Backend::stepStockScrub(int delta) {
    if (m_page != QLatin1String("stock") || !m_stockChart.ok || m_stockChart.points.size() < 2 || delta == 0)
        return;
    const int count = static_cast<int>(m_stockChart.points.size());
    int next = m_stockScrub;
    if (next < 0)
        next = delta < 0 ? count - 1 : 0;
    else
        next = qBound(0, next + delta, count - 1);
    if (next == m_stockScrub)
        return;
    m_stockScrub = next;
    refreshStockScrubView();
    emit stockScrubChanged();
}

void Backend::clearStockScrub() {
    if (m_stockScrub < 0)
        return;
    m_stockScrub = -1;
    refreshStockScrubView();
    emit stockScrubChanged();
}
