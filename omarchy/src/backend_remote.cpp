#include "backend.h"

#include "library.h"
#include "video_extractor.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSaveFile>
#include <QTimeZone>
#include <QUrl>
#include <QUrlQuery>
#include <memory>

namespace {

constexpr double kOauthSkewMs = 120000.0;
constexpr int kAiChatTimeoutMs = 100000;

bool isPublicHttps(const QString &raw) {
    const QUrl url(raw.trimmed());
    if (!url.isValid() || url.scheme().compare(QLatin1String("https"), Qt::CaseInsensitive) != 0)
        return false;
    if (!url.userName().isEmpty() || !url.password().isEmpty())
        return false;
    const QString host = url.host().toLower();
    if (host.isEmpty() || host == QLatin1String("localhost") || host.endsWith(QLatin1String(".local")) ||
        host == QLatin1String("metadata.google.internal") || host.contains(QLatin1Char(':')))
        return false;
    const QStringList parts = host.split(QLatin1Char('.'));
    if (parts.size() == 4) {
        bool allNum = true;
        int nums[4] = {};
        for (int i = 0; i < 4; ++i) {
            bool ok = false;
            nums[i] = parts.at(i).toInt(&ok);
            if (!ok || nums[i] < 0 || nums[i] > 255) {
                allNum = false;
                break;
            }
        }
        if (allNum) {
            const int a = nums[0];
            const int b = nums[1];
            if (a == 10 || a == 127 || a == 0 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31) ||
                (a == 169 && b == 254))
                return false;
        }
    }
    return true;
}

bool oauthValid(const QJsonObject &settings, qint64 now) {
    const QString access = settings.value(QStringLiteral("oauthAccess")).toString().trimmed();
    if (access.isEmpty())
        return false;
    const double expiresAt = settings.value(QStringLiteral("oauthExpiresAtEpochMs")).toDouble();
    if (expiresAt > 0)
        return expiresAt - kOauthSkewMs > double(now);
    return settings.value(QStringLiteral("oauthRefresh")).toString().trimmed().isEmpty();
}

bool needsOauthRefresh(const QJsonObject &settings, const QString &provider, qint64 now) {
    if (provider != QLatin1String("XAI"))
        return false;
    if (settings.value(QStringLiteral("oauthRefresh")).toString().trimmed().isEmpty())
        return false;
    return !oauthValid(settings, now);
}

QString chatBearer(const QJsonObject &settings, qint64 now, bool *usedOauth = nullptr) {
    if (oauthValid(settings, now)) {
        if (usedOauth)
            *usedOauth = true;
        return settings.value(QStringLiteral("oauthAccess")).toString().trimmed();
    }
    if (usedOauth)
        *usedOauth = false;
    return settings.value(QStringLiteral("apiKey")).toString().trimmed();
}

QString providerBase(const QString &provider, const QJsonObject &settings) {
    const QString key = provider.toUpper();
    if (key == QLatin1String("XAI"))
        return QStringLiteral("https://api.x.ai/v1");
    if (key == QLatin1String("OPENAI"))
        return QStringLiteral("https://api.openai.com/v1");
    if (key == QLatin1String("ANTHROPIC"))
        return QStringLiteral("https://api.anthropic.com");
    if (key == QLatin1String("GEMINI"))
        return QStringLiteral("https://generativelanguage.googleapis.com/v1beta/openai");
    if (key == QLatin1String("GROQ"))
        return QStringLiteral("https://api.groq.com/openai/v1");
    if (key == QLatin1String("OPENROUTER"))
        return QStringLiteral("https://openrouter.ai/api/v1");
    if (key == QLatin1String("DEEPSEEK"))
        return QStringLiteral("https://api.deepseek.com");
    if (key == QLatin1String("MISTRAL"))
        return QStringLiteral("https://api.mistral.ai/v1");
    if (key == QLatin1String("HERMES")) {
        const QString web = settings.value(QStringLiteral("hermesWebUrl")).toString().trimmed();
        const QString api = settings.value(QStringLiteral("hermesBaseUrl")).toString().trimmed();
        const QString candidate = !web.isEmpty() ? web : api;
        return isPublicHttps(candidate) ? candidate : QString();
    }
    if (key == QLatin1String("GENERIC") || key == QLatin1String("LMSTUDIO") || key == QLatin1String("OLLAMA")) {
        const QString candidate = settings.value(QStringLiteral("hermesBaseUrl")).toString().trimmed();
        return isPublicHttps(candidate) ? candidate : QString();
    }
    return {};
}

QString providerKind(const QString &provider) {
    const QString key = provider.toUpper();
    if (key == QLatin1String("ANTHROPIC"))
        return QStringLiteral("anthropic");
    if (key == QLatin1String("HERMES"))
        return QStringLiteral("hermes");
    return QStringLiteral("openai");
}

bool providerKeyOptional(const QString &provider) {
    const QString key = provider.toUpper();
    return key == QLatin1String("HERMES") || key == QLatin1String("LMSTUDIO") || key == QLatin1String("OLLAMA");
}

struct ChatSseParser {
    QByteArray buffer;
    QString doneText;
    bool sawDone = false;
    bool sawSse = false;

    void processFrame(const QString &frame, const std::function<void(const QString &)> &onSearch) {
        if (frame.trimmed().isEmpty())
            return;
        QString event = QStringLiteral("message");
        QStringList dataLines;
        bool hasField = false;
        for (const QString &line : frame.split(QLatin1Char('\n'))) {
            if (line.startsWith(QLatin1String("event:"))) {
                event = line.mid(6).trimmed();
                hasField = true;
            } else if (line.startsWith(QLatin1String("data:"))) {
                QString payload = line.mid(5);
                if (payload.startsWith(QLatin1Char(' ')))
                    payload.remove(0, 1);
                dataLines.append(payload);
                hasField = true;
            }
        }
        if (!hasField)
            return;
        sawSse = true;
        const QByteArray data = dataLines.join(QLatin1Char('\n')).toUtf8();
        const auto parsed = QJsonDocument::fromJson(data).object();
        if (event == QLatin1String("search")) {
            QStringList lines;
            for (const auto &value : parsed.value(QStringLiteral("lines")).toArray()) {
                const QString text = value.toString().trimmed();
                if (!text.isEmpty())
                    lines.append(text);
            }
            if (!lines.isEmpty() && onSearch)
                onSearch(lines.join(QStringLiteral("  ")));
        } else if (event == QLatin1String("done")) {
            sawDone = true;
            doneText = parsed.value(QStringLiteral("text")).toString();
        }
    }

    void feed(const QByteArray &chunk, const std::function<void(const QString &)> &onSearch) {
        buffer.append(chunk);
        buffer.replace("\r\n", "\n");
        while (true) {
            const int sep = buffer.indexOf("\n\n");
            if (sep < 0)
                break;
            const QByteArray frameBytes = buffer.left(sep);
            buffer.remove(0, sep + 2);
            processFrame(QString::fromUtf8(frameBytes), onSearch);
        }
    }

    void finish(const std::function<void(const QString &)> &onSearch) {
        buffer.replace("\r\n", "\n");
        if (!buffer.trimmed().isEmpty())
            processFrame(QString::fromUtf8(buffer), onSearch);
        buffer.clear();
    }
};

} // namespace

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
    QJsonObject item;
    item.insert(QStringLiteral("symbol"), found);
    item.insert(QStringLiteral("name"), name.trimmed().isEmpty() ? found : name.trimmed());
    item.insert(QStringLiteral("exchange"), exchange.trimmed());
    item.insert(QStringLiteral("addedAt"), double(QDateTime::currentMSecsSinceEpoch()));
    QJsonArray nextList;
    nextList.append(item);
    for (const auto &value : list)
        nextList.append(value);
    auto next = m_doc;
    auto deletedWatchAt = next.value(QStringLiteral("deletedWatchAt")).toObject();
    deletedWatchAt.remove(found.toUpper());
    next.insert(QStringLiteral("watchlist"), nextList);
    next.insert(QStringLiteral("deletedWatchAt"), deletedWatchAt);
    m_selected = 0;
    clearDraft();
    setStatus({});
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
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

void Backend::saveArticle(const QString &url) {
    setStatus(tr("Reading the article…"));
    api(QStringLiteral("GET"), QStringLiteral("/api/articles?url=") + QString::fromUtf8(QUrl::toPercentEncoding(url)), {}, true,
        [this, url](QJsonObject body, QString error) {
            if (!error.isEmpty()) {
                setStatus(error);
                return;
            }
            const QString id = articleIdForUrl(body.value(QStringLiteral("url")).toString(url));
            if (id.isEmpty()) {
                setStatus(tr("That link is not a public article."));
                return;
            }
            auto reads = m_doc.value(QStringLiteral("reads")).toObject();
            auto articles = reads.value(QStringLiteral("articles")).toArray();
            QJsonArray kept;
            for (const auto &value : articles)
                if (value.toObject().value(QStringLiteral("id")).toString() != id)
                    kept.append(value);
            QJsonObject article;
            article.insert(QStringLiteral("id"), id);
            article.insert(QStringLiteral("url"), body.value(QStringLiteral("url")).toString(url));
            article.insert(QStringLiteral("title"), body.value(QStringLiteral("title")).toString());
            article.insert(QStringLiteral("publication"), body.value(QStringLiteral("publication")).toString());
            article.insert(QStringLiteral("text"), body.value(QStringLiteral("text")).toString());
            article.insert(QStringLiteral("addedAt"), double(QDateTime::currentMSecsSinceEpoch()));
            kept.prepend(article);
            QJsonArray deleted;
            for (const auto &value : reads.value(QStringLiteral("deletedIds")).toArray())
                if (value.toString() != id)
                    deleted.append(value);
            auto deletedAt = reads.value(QStringLiteral("deletedAt")).toObject();
            deletedAt.remove(id);
            reads.insert(QStringLiteral("articles"), kept);
            reads.insert(QStringLiteral("deletedIds"), deleted);
            reads.insert(QStringLiteral("deletedAt"), deletedAt);
            auto next = m_doc;
            next.insert(QStringLiteral("reads"), reads);
            mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
            m_detailId = id;
            m_page = QStringLiteral("article");
            rebuild();
            probeArticleAudio(id, true);
        });
}

bool Backend::useLocalVideoExtraction() const {
    if (!m_localVideoExtract)
        return false;
    if (m_api.startsWith(QLatin1String("http://127.0.0.1")) || m_api.startsWith(QLatin1String("http://localhost")))
        return false;
    return true;
}

void Backend::saveVideo(const QString &url) {
    saveVideoWithMeta(url, url, {}, 0);
}

void Backend::saveVideoWithMeta(const QString &url, const QString &title, const QString &author, qint64 durationMs) {
    const QString youtube = youtubeIdOf(url);
    const QString id = savedVideoId(url);
    if (id.isEmpty()) {
        setStatus(tr("Paste a YouTube URL."));
        return;
    }
    auto videos = m_doc.value(QStringLiteral("videos")).toObject();
    auto list = videos.value(QStringLiteral("videos")).toArray();
    QJsonArray kept;
    for (const auto &value : list)
        if (value.toObject().value(QStringLiteral("id")).toString() != id)
            kept.append(value);
    QJsonObject video;
    video.insert(QStringLiteral("id"), id);
    video.insert(QStringLiteral("url"), QStringLiteral("https://www.youtube.com/watch?v=") + youtube);
    video.insert(QStringLiteral("title"), title.trimmed().isEmpty() ? url : title.trimmed());
    video.insert(QStringLiteral("author"), author.trimmed());
    if (durationMs > 0)
        video.insert(QStringLiteral("durationMs"), double(durationMs));
    video.insert(QStringLiteral("addedAt"), double(QDateTime::currentMSecsSinceEpoch()));
    kept.prepend(video);
    QJsonArray deleted;
    for (const auto &value : videos.value(QStringLiteral("deletedIds")).toArray())
        if (value.toString() != id)
            deleted.append(value);
    auto deletedAt = videos.value(QStringLiteral("deletedAt")).toObject();
    deletedAt.remove(id);
    videos.insert(QStringLiteral("videos"), kept);
    videos.insert(QStringLiteral("deletedIds"), deleted);
    videos.insert(QStringLiteral("deletedAt"), deletedAt);
    auto next = m_doc;
    next.insert(QStringLiteral("videos"), videos);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    resolveVideo(id);
}

void Backend::resolveVideo(const QString &id) {
    const auto saved = findById(m_doc.value(QStringLiteral("videos")).toObject().value(QStringLiteral("videos")).toArray(), id);
    const QString watch = saved.value(QStringLiteral("url")).toString();
    const QString youtube = youtubeIdOf(watch.isEmpty() ? id : watch);
    if (youtube.isEmpty()) {
        setStatus(tr("Paste a YouTube URL."));
        return;
    }
    const int gen = ++m_videoResolveGen;
    if (m_ytDlpResolveProc) {
        m_ytDlpResolveProc->disconnect(this);
        m_ytDlpResolveProc->kill();
        m_ytDlpResolveProc->deleteLater();
        m_ytDlpResolveProc = nullptr;
    }
    setStatus(tr("Opening the video…"));
    if (useLocalVideoExtraction()) {
        const QString ytdlp = VideoExtractor::findYtDlpExecutable();
        if (!ytdlp.isEmpty()) {
            auto *proc = new QProcess(this);
            m_ytDlpResolveProc = proc;
            auto *timer = new QTimer(proc);
            timer->setSingleShot(true);
            connect(timer, &QTimer::timeout, proc, [proc] { proc->kill(); });
            timer->start(20000);
            connect(proc, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished), this,
                    [this, proc, id, youtube, gen](int exitCode, QProcess::ExitStatus exitStatus) {
                        const QByteArray stdoutData = proc->readAllStandardOutput();
                        if (m_ytDlpResolveProc == proc)
                            m_ytDlpResolveProc = nullptr;
                        proc->deleteLater();
                        if (gen != m_videoResolveGen)
                            return;
                        if (exitStatus == QProcess::NormalExit && exitCode == 0) {
                            const ResolvedVideo parsed = VideoExtractor::parseYtDlpInfo(stdoutData);
                            if (parsed.ok) {
                                applyResolvedVideo(id, parsed);
                                return;
                            }
                        }
                        resolveVideoInnerTube(id, youtube, gen);
                    });
            connect(proc, &QProcess::errorOccurred, this, [this, proc, id, youtube, gen](QProcess::ProcessError) {
                if (m_ytDlpResolveProc != proc)
                    return;
                m_ytDlpResolveProc = nullptr;
                proc->deleteLater();
                if (gen != m_videoResolveGen)
                    return;
                resolveVideoInnerTube(id, youtube, gen);
            });
            proc->start(ytdlp, {QStringLiteral("--dump-single-json"), QStringLiteral("--no-playlist"),
                                QStringLiteral("--no-warnings"),
                                QStringLiteral("https://www.youtube.com/watch?v=") + youtube});
            return;
        }
        resolveVideoInnerTube(id, youtube, gen);
        return;
    }
    resolveVideoWorker(id, youtube, gen);
}

void Backend::resolveVideoInnerTube(const QString &id, const QString &youtubeId, int gen) {
    const auto attempts = VideoExtractor::innerTubePlayerAttempts(youtubeId, m_innerTubeBase);
    auto step = std::make_shared<std::function<void(int)>>();
    *step = [this, id, youtubeId, gen, attempts, step](int index) {
        if (gen != m_videoResolveGen)
            return;
        if (index >= attempts.size()) {
            resolveVideoWorker(id, youtubeId, gen);
            return;
        }
        const auto &req = attempts.at(index);
        m_http.request(QStringLiteral("POST"), req.url, req.body, {}, QByteArrayLiteral("application/json"), 15000,
                       nullptr,
                       [this, id, gen, index, step](int status, const QString &, const QByteArray &payload,
                                                    const QString &) {
                           if (gen != m_videoResolveGen)
                               return;
                           if (status >= 200 && status < 300) {
                               const ResolvedVideo parsed = VideoExtractor::parseInnerTubePlayer(payload);
                               if (parsed.ok) {
                                   applyResolvedVideo(id, parsed);
                                   return;
                               }
                           }
                           (*step)(index + 1);
                       },
                       req.userAgent);
    };
    (*step)(0);
}

void Backend::resolveVideoWorker(const QString &id, const QString &youtubeId, int gen) {
    const QString query = QStringLiteral("https://www.youtube.com/watch?v=") + youtubeId;
    QString path = QStringLiteral("/api/videos/resolve?url=") + QString::fromUtf8(QUrl::toPercentEncoding(query));
    const QString resolver = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("videoResolverUrl")).toString().trimmed();
    if (!resolver.isEmpty())
        path += QStringLiteral("&resolver=") + QString::fromUtf8(QUrl::toPercentEncoding(resolver));
    api(QStringLiteral("GET"), path, {}, true, [this, id, gen](QJsonObject body, QString error) {
        if (gen != m_videoResolveGen)
            return;
        if (!error.isEmpty()) {
            setStatus(error);
            return;
        }
        const ResolvedVideo parsed = VideoExtractor::parseWorkerVideoResponse(body, m_api);
        if (!parsed.ok) {
            stopVideoPlayer();
            m_videoHasPicture = false;
            m_lastVideoVisible = videoVisible();
            m_lastVideoFloating = videoFloatingActive();
            emit playbackChanged();
            setStatus(tr("Nothing to play."));
            return;
        }
        applyResolvedVideo(id, parsed);
    });
}

void Backend::applyResolvedVideo(const QString &id, const ResolvedVideo &resolved) {
    auto videos = m_doc.value(QStringLiteral("videos")).toObject();
    QJsonArray list;
    for (const auto &value : videos.value(QStringLiteral("videos")).toArray()) {
        auto video = value.toObject();
        if (video.value(QStringLiteral("id")).toString() != id) {
            list.append(video);
            continue;
        }
        if (!resolved.title.isEmpty())
            video.insert(QStringLiteral("title"), resolved.title);
        if (!resolved.author.isEmpty())
            video.insert(QStringLiteral("author"), resolved.author);
        if (resolved.durationMs > 0)
            video.insert(QStringLiteral("durationMs"), double(resolved.durationMs));
        list.append(video);
    }
    videos.insert(QStringLiteral("videos"), list);
    auto next = m_doc;
    next.insert(QStringLiteral("videos"), videos);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));

    m_resolvedVideo = resolved;
    m_videoId = id;
    m_videoAudioOnly = false;
    m_videoQuality.clear();
    for (const auto &q : resolved.qualities) {
        if (q.videoUrl == resolved.videoUrl) {
            m_videoQuality = q.label;
            break;
        }
    }
    if (m_videoQuality.isEmpty() && !resolved.qualities.isEmpty())
        m_videoQuality = resolved.qualities.first().label;

    const qint64 resumeMs = videoResumeMs(m_doc, id);
    startVideoPlayback(resumeMs, true);
}

void Backend::startVideoPlayback(qint64 resumeMs, bool openVideoPage) {
    if (!m_episodeId.isEmpty() || !m_articleAudioId.isEmpty())
        checkpointPlayback(true, false);
    stopVideoPlayer();
    m_episodeId.clear();
    m_articleAudioId.clear();

    const QString displayTitle = m_resolvedVideo.title.isEmpty() ? m_videoId : m_resolvedVideo.title;
    const QString displayAuthor = m_resolvedVideo.author.isEmpty() ? tr("Saved Videos") : m_resolvedVideo.author;
    const QString videoUrl = m_resolvedVideo.videoUrl;
    const QString audioUrl = m_resolvedVideo.audioUrl;
    const bool muxed = m_resolvedVideo.muxed;

    m_resumeMs = qMax<qint64>(0, resumeMs);
    m_playSavedAt = 0;
    m_playSavedPos = 0;

    const bool wantPicture = !m_videoAudioOnly && !videoUrl.isEmpty() && (muxed || !audioUrl.isEmpty());
    if (wantPicture) {
        m_videoHasPicture = true;
        if (openVideoPage && !m_videoPoppedOut) {
            m_detailId = m_videoId;
            m_page = QStringLiteral("video");
        }
        if (muxed) {
            m_splitVideo = false;
            m_videoPlayer.setVideoSink(nullptr);
            m_player.setVideoSink(m_activeVideoSink);
            m_player.setSource(QUrl(videoUrl));
            m_player.setPlaybackRate(m_playbackRate);
            m_player.play();
        } else {
            m_splitVideo = true;
            m_player.setVideoSink(nullptr);
            m_player.setAudioOutput(&m_audio);
            m_player.setSource(QUrl(audioUrl));
            m_player.setPlaybackRate(m_playbackRate);

            m_videoPlayer.setAudioOutput(nullptr);
            m_videoPlayer.setVideoSink(m_activeVideoSink);
            m_videoPlayer.setSource(QUrl(videoUrl));
            m_videoPlayer.setPlaybackRate(m_playbackRate);

            m_player.play();
            m_videoPlayer.play();
            m_videoSyncTimer.start();
        }
        m_nowPlaying = displayTitle + QStringLiteral(" — ") + displayAuthor;
        m_lastVideoVisible = videoVisible();
        m_lastVideoFloating = videoFloatingActive();
        emit playbackChanged();
        scheduleBar();
        setStatus(tr("Playing."));
        if (openVideoPage)
            rebuild();
        return;
    }

    if (audioUrl.isEmpty()) {
        m_videoHasPicture = false;
        m_videoPoppedOut = false;
        m_lastVideoVisible = videoVisible();
        m_lastVideoFloating = videoFloatingActive();
        emit playbackChanged();
        setStatus(tr("Nothing to play."));
        return;
    }

    m_videoHasPicture = false;
    m_videoPoppedOut = false;
    m_splitVideo = false;
    m_player.setVideoSink(nullptr);
    m_player.setSource(QUrl(audioUrl));
    m_player.setPlaybackRate(m_playbackRate);
    m_player.play();
    m_nowPlaying = displayTitle + QStringLiteral(" — ") + displayAuthor;
    m_lastVideoVisible = videoVisible();
    m_lastVideoFloating = videoFloatingActive();
    emit playbackChanged();
    scheduleBar();
    setStatus(tr("Audio only."));
}

void Backend::searchVideos(const QString &query) {
    const QString trimmed = query.trimmed();
    if (trimmed.isEmpty())
        return;
    const int gen = ++m_videoSearchGen;
    if (m_ytDlpSearchProc) {
        m_ytDlpSearchProc->disconnect(this);
        m_ytDlpSearchProc->kill();
        m_ytDlpSearchProc->deleteLater();
        m_ytDlpSearchProc = nullptr;
    }
    setStatus(tr("Searching YouTube…"));
    if (useLocalVideoExtraction()) {
        const QString ytdlp = VideoExtractor::findYtDlpExecutable();
        if (!ytdlp.isEmpty()) {
            auto *proc = new QProcess(this);
            m_ytDlpSearchProc = proc;
            auto *timer = new QTimer(proc);
            timer->setSingleShot(true);
            connect(timer, &QTimer::timeout, proc, [proc] { proc->kill(); });
            timer->start(20000);
            connect(proc, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished), this,
                    [this, proc, trimmed, gen](int exitCode, QProcess::ExitStatus exitStatus) {
                        const QByteArray stdoutData = proc->readAllStandardOutput();
                        if (m_ytDlpSearchProc == proc)
                            m_ytDlpSearchProc = nullptr;
                        proc->deleteLater();
                        if (gen != m_videoSearchGen)
                            return;
                        if (exitStatus == QProcess::NormalExit && exitCode == 0) {
                            const auto hits = VideoExtractor::parseYtDlpSearch(stdoutData);
                            if (!hits.isEmpty()) {
                                m_videoHits.clear();
                                for (const auto &hit : hits) {
                                    m_videoHits.append(QVariantMap{
                                        {QStringLiteral("id"), hit.id},
                                        {QStringLiteral("url"), hit.url},
                                        {QStringLiteral("title"), hit.title},
                                        {QStringLiteral("subtitle"), hit.author},
                                        {QStringLiteral("trailing"), VideoExtractor::formatDurationClock(hit.durationMs)},
                                        {QStringLiteral("durationMs"), double(hit.durationMs)},
                                        {QStringLiteral("kind"), QStringLiteral("video-hit")}});
                                }
                                m_showVideoHits = true;
                                m_page = QStringLiteral("videos");
                                m_prompt = QStringLiteral(">");
                                m_selected = 0;
                                setStatus(tr("Enter saves and plays the selected video."));
                                rebuild();
                                return;
                            }
                        }
                        searchVideosInnerTube(trimmed, gen);
                    });
            connect(proc, &QProcess::errorOccurred, this, [this, proc, trimmed, gen](QProcess::ProcessError) {
                if (m_ytDlpSearchProc != proc)
                    return;
                m_ytDlpSearchProc = nullptr;
                proc->deleteLater();
                if (gen != m_videoSearchGen)
                    return;
                searchVideosInnerTube(trimmed, gen);
            });
            proc->start(ytdlp, {QStringLiteral("--flat-playlist"), QStringLiteral("--dump-single-json"),
                                QStringLiteral("--no-warnings"), QStringLiteral("ytsearch10:") + trimmed});
            return;
        }
        searchVideosInnerTube(trimmed, gen);
        return;
    }
    searchVideosWorker(trimmed, gen);
}

void Backend::searchVideosInnerTube(const QString &query, int gen) {
    const auto req = VideoExtractor::innerTubeSearchRequest(query, m_innerTubeBase);
    m_http.request(QStringLiteral("POST"), req.url, req.body, {}, QByteArrayLiteral("application/json"), 15000, nullptr,
                   [this, query, gen](int status, const QString &, const QByteArray &payload, const QString &) {
                       if (gen != m_videoSearchGen)
                           return;
                       if (status >= 200 && status < 300) {
                           const auto hits = VideoExtractor::parseInnerTubeSearch(payload);
                           if (!hits.isEmpty()) {
                               m_videoHits.clear();
                               for (const auto &hit : hits) {
                                   m_videoHits.append(QVariantMap{
                                       {QStringLiteral("id"), hit.id},
                                       {QStringLiteral("url"), hit.url},
                                       {QStringLiteral("title"), hit.title},
                                       {QStringLiteral("subtitle"), hit.author},
                                       {QStringLiteral("trailing"), VideoExtractor::formatDurationClock(hit.durationMs)},
                                       {QStringLiteral("durationMs"), double(hit.durationMs)},
                                       {QStringLiteral("kind"), QStringLiteral("video-hit")}});
                               }
                               m_showVideoHits = true;
                               m_page = QStringLiteral("videos");
                               m_prompt = QStringLiteral(">");
                               m_selected = 0;
                               setStatus(tr("Enter saves and plays the selected video."));
                               rebuild();
                               return;
                           }
                       }
                       searchVideosWorker(query, gen);
                   },
                   req.userAgent);
}

void Backend::searchVideosWorker(const QString &query, int gen) {
    QString path = QStringLiteral("/api/videos/search?q=") + QString::fromUtf8(QUrl::toPercentEncoding(query));
    const QString resolver = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("videoResolverUrl")).toString().trimmed();
    if (!resolver.isEmpty())
        path += QStringLiteral("&resolver=") + QString::fromUtf8(QUrl::toPercentEncoding(resolver));
    api(QStringLiteral("GET"), path, {}, true, [this, gen](QJsonObject body, QString error) {
        if (gen != m_videoSearchGen)
            return;
        m_videoHits.clear();
        m_showVideoHits = false;
        if (!error.isEmpty()) {
            setStatus(error);
            rebuild();
            return;
        }
        const auto hits = VideoExtractor::parseWorkerSearchResponse(body);
        if (hits.isEmpty()) {
            setStatus(tr("No video matches."));
            rebuild();
            return;
        }
        for (const auto &hit : hits) {
            m_videoHits.append(QVariantMap{
                {QStringLiteral("id"), hit.id},
                {QStringLiteral("url"), hit.url},
                {QStringLiteral("title"), hit.title},
                {QStringLiteral("subtitle"), hit.author},
                {QStringLiteral("trailing"), VideoExtractor::formatDurationClock(hit.durationMs)},
                {QStringLiteral("durationMs"), double(hit.durationMs)},
                {QStringLiteral("kind"), QStringLiteral("video-hit")}});
        }
        m_showVideoHits = true;
        m_page = QStringLiteral("videos");
        m_prompt = QStringLiteral(">");
        m_selected = 0;
        setStatus(tr("Enter saves and plays the selected video."));
        rebuild();
    });
}

QString Backend::xaiFallbackBearer() const {
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    const QString provider = settings.value(QStringLiteral("provider")).toString(QStringLiteral("XAI")).toUpper();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (oauthValid(settings, now))
        return settings.value(QStringLiteral("oauthAccess")).toString().trimmed();
    if (provider == QLatin1String("XAI"))
        return settings.value(QStringLiteral("apiKey")).toString().trimmed();
    return {};
}

void Backend::setArticleVoice(const QString &voice) {
    const QString nextVoice = normalizeArticleVoice(voice);
    if (nextVoice == articleVoice())
        return;
    m_articleVoice = nextVoice;
    saveSession();
    auto reads = m_doc.value(QStringLiteral("reads")).toObject();
    reads.insert(QStringLiteral("voice"), nextVoice);
    auto next = m_doc;
    next.insert(QStringLiteral("reads"), reads);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    if (m_page == QLatin1String("article") && !m_detailId.isEmpty()) {
        m_articleAudioStatus.clear();
        m_articleAudioError.clear();
        m_articleReadyPieces.clear();
        emit playbackChanged();
        probeArticleAudio(m_detailId, false);
    }
}

void Backend::prepareArticleAudio() {
    if (m_page != QLatin1String("article") || m_detailId.isEmpty())
        return;
    probeArticleAudio(m_detailId, true);
}

void Backend::retryArticleAudio() {
    if (m_page != QLatin1String("article") || m_detailId.isEmpty())
        return;
    m_articleAudioError.clear();
    m_articleAutoPlay = true;
    probeArticleAudio(m_detailId, true);
}

void Backend::playArticleAudio() {
    if (m_page != QLatin1String("article") || m_detailId.isEmpty())
        return;
    if (!m_articleAudioId.isEmpty() && m_articleAudioId == m_detailId && !m_nowPlaying.isEmpty()) {
        playPause();
        return;
    }
    const auto article = findById(m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray(), m_detailId);
    const QString text = article.value(QStringLiteral("text")).toString();
    const QStringList pieces = storedPieces(text);
    if (pieces.isEmpty()) {
        setStatus(tr("Nothing to play."));
        return;
    }
    if (!signedIn()) {
        setStatus(tr("Sign in to listen to articles."));
        return;
    }
    const QString voice = articleVoice();
    const QString hash = speechHash(text);

    // Compute piece timelines matching article-audio.js storedRows().
    m_articlePieceTexts = pieces;
    m_articlePieceStartsMs.clear();
    m_articlePieceDurationsMs.clear();
    qint64 cursor = 0;
    for (const QString &piece : pieces) {
        const qint64 slice = qMax<qint64>(1, speechDurationMs(piece));
        m_articlePieceStartsMs.append(cursor);
        m_articlePieceDurationsMs.append(slice);
        cursor += slice;
    }
    const qint64 savedMs = articlePositionMs(m_doc, m_detailId);
    int targetPiece = 0;
    qint64 intoPieceMs = 0;
    for (int i = 0; i < pieces.size(); ++i) {
        const qint64 start = m_articlePieceStartsMs.at(i);
        const qint64 end = start + m_articlePieceDurationsMs.at(i);
        if (savedMs < end || i == pieces.size() - 1) {
            targetPiece = i;
            intoPieceMs = qMax<qint64>(0, savedMs - start);
            if (savedMs >= cursor && cursor > 0) {
                targetPiece = 0;
                intoPieceMs = 0;
            }
            break;
        }
    }

    if (m_articleAudioHash == hash && m_articleAudioVoice == voice && m_articleReadyPieces.contains(targetPiece)) {
        const int gen = ++m_articleAudioGen;
        downloadAndPlayArticlePiece(m_detailId, voice, hash, targetPiece, intoPieceMs, gen);
        return;
    }

    m_articleAutoPlay = true;
    m_articlePendingSeekMs = savedMs;
    probeArticleAudio(m_detailId, true);
}

void Backend::probeArticleAudio(const QString &articleId, bool autoPrepare) {
    if (articleId.isEmpty())
        return;
    const auto article = findById(m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray(), articleId);
    const QString text = article.value(QStringLiteral("text")).toString();
    const QStringList pieces = storedPieces(text);
    if (pieces.isEmpty()) {
        m_articleAudioStatus.clear();
        m_articleAudioError.clear();
        emit playbackChanged();
        return;
    }
    if (!signedIn()) {
        m_articleAudioStatus.clear();
        m_articleAudioError.clear();
        emit playbackChanged();
        return;
    }

    const QString voice = articleVoice();
    const QString hash = speechHash(text);
    const int gen = ++m_articleAudioGen;
    m_articleAudioHash = hash;
    m_articleAudioVoice = voice;
    m_articlePieceTexts = pieces;
    m_articlePieceStartsMs.clear();
    m_articlePieceDurationsMs.clear();
    qint64 cursor = 0;
    for (const QString &piece : pieces) {
        const qint64 slice = qMax<qint64>(1, speechDurationMs(piece));
        m_articlePieceStartsMs.append(cursor);
        m_articlePieceDurationsMs.append(slice);
        cursor += slice;
    }
    m_articleReadyPieces.clear();
    m_articleAudioError.clear();
    if (autoPrepare) {
        m_articleAudioStatus = QStringLiteral("preparing");
        emit playbackChanged();
    }

    const QString path = QStringLiteral("/api/articles/audio?id=%1&voice=%2&hash=%3")
                             .arg(QString::fromUtf8(QUrl::toPercentEncoding(articleId)),
                                  QString::fromUtf8(QUrl::toPercentEncoding(voice)),
                                  QString::fromUtf8(QUrl::toPercentEncoding(hash)));
    api(QStringLiteral("GET"), path, {}, true, [this, articleId, voice, hash, pieces, autoPrepare, gen](QJsonObject body, QString error) {
        if (gen != m_articleAudioGen)
            return;
        if (!error.isEmpty()) {
            if (autoPrepare || m_articleAutoPlay) {
                m_articleAudioStatus = QStringLiteral("failed");
                m_articleAudioError = error;
                m_articleAutoPlay = false;
                setStatus(error);
                emit playbackChanged();
            }
            return;
        }
        m_articleReadyPieces.clear();
        for (const auto &v : body.value(QStringLiteral("ready")).toArray())
            m_articleReadyPieces.insert(v.toInt());

        bool allReady = true;
        for (int i = 0; i < pieces.size(); ++i) {
            if (!m_articleReadyPieces.contains(i)) {
                allReady = false;
                break;
            }
        }
        if (allReady) {
            m_articleAudioStatus = QStringLiteral("ready");
            m_articleAudioError.clear();
            emit playbackChanged();
            if (m_articleAutoPlay) {
                m_articleAutoPlay = false;
                const qint64 savedMs = articlePositionMs(m_doc, articleId);
                int targetPiece = 0;
                qint64 intoPieceMs = 0;
                for (int i = 0; i < m_articlePieceStartsMs.size(); ++i) {
                    const qint64 start = m_articlePieceStartsMs.at(i);
                    const qint64 end = start + m_articlePieceDurationsMs.at(i);
                    if (savedMs < end || i == m_articlePieceStartsMs.size() - 1) {
                        targetPiece = i;
                        intoPieceMs = qMax<qint64>(0, savedMs - start);
                        break;
                    }
                }
                downloadAndPlayArticlePiece(articleId, voice, hash, targetPiece, intoPieceMs, gen);
            }
            return;
        }

        // Not all pieces are ready yet: trigger POST /api/articles/audio to generate missing pieces.
        m_articleAudioStatus = QStringLiteral("preparing");
        m_articleAudioError.clear();
        emit playbackChanged();
        requestNextArticlePiece(articleId, voice, hash, gen);
    });
}

void Backend::requestNextArticlePiece(const QString &articleId, const QString &voice, const QString &hash, int gen) {
    if (gen != m_articleAudioGen)
        return;
    const auto article = findById(m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray(), articleId);
    const QString text = article.value(QStringLiteral("text")).toString();
    const int total = m_articlePieceTexts.size();
    int nextIndex = -1;
    for (int i = 0; i < total; ++i) {
        if (!m_articleReadyPieces.contains(i)) {
            nextIndex = i;
            break;
        }
    }
    if (nextIndex < 0) {
        m_articleAudioStatus = QStringLiteral("ready");
        m_articleAudioError.clear();
        emit playbackChanged();
        return;
    }

    QJsonObject body;
    body.insert(QStringLiteral("id"), articleId);
    body.insert(QStringLiteral("text"), text);
    body.insert(QStringLiteral("voice"), voice);
    body.insert(QStringLiteral("index"), nextIndex);
    const QString bearer = xaiFallbackBearer();
    if (!bearer.isEmpty())
        body.insert(QStringLiteral("bearer"), bearer);

    api(QStringLiteral("POST"), QStringLiteral("/api/articles/audio"), body, true,
        [this, articleId, voice, hash, nextIndex, total, gen](QJsonObject res, QString error) {
            if (gen != m_articleAudioGen)
                return;
            if (!error.isEmpty()) {
                m_articleAudioStatus = QStringLiteral("failed");
                m_articleAudioError = error;
                m_articleAutoPlay = false;
                setStatus(error);
                emit playbackChanged();
                return;
            }
            const int doneIndex = res.contains(QStringLiteral("index")) ? res.value(QStringLiteral("index")).toInt(nextIndex) : nextIndex;
            m_articleReadyPieces.insert(doneIndex);
            const bool allDone = res.value(QStringLiteral("ready")).toBool() || m_articleReadyPieces.size() >= total;
            if (allDone) {
                for (int i = 0; i < total; ++i)
                    m_articleReadyPieces.insert(i);
                m_articleAudioStatus = QStringLiteral("ready");
                m_articleAudioError.clear();
                emit playbackChanged();
            }

            if (m_articleAutoPlay) {
                const qint64 savedMs = articlePositionMs(m_doc, articleId);
                int targetPiece = 0;
                qint64 intoPieceMs = 0;
                for (int i = 0; i < m_articlePieceStartsMs.size(); ++i) {
                    const qint64 start = m_articlePieceStartsMs.at(i);
                    const qint64 end = start + m_articlePieceDurationsMs.at(i);
                    if (savedMs < end || i == m_articlePieceStartsMs.size() - 1) {
                        targetPiece = i;
                        intoPieceMs = qMax<qint64>(0, savedMs - start);
                        break;
                    }
                }
                if (m_articleReadyPieces.contains(targetPiece)) {
                    m_articleAutoPlay = false;
                    downloadAndPlayArticlePiece(articleId, voice, hash, targetPiece, intoPieceMs, gen);
                }
            }

            if (!allDone)
                requestNextArticlePiece(articleId, voice, hash, gen);
        });
}

void Backend::downloadAndPlayArticlePiece(const QString &articleId, const QString &voice, const QString &hash,
                                          int pieceIndex, qint64 seekIntoPieceMs, int gen) {
    if (gen != m_articleAudioGen)
        return;
    const QString audioDir = deskDataDir() + QStringLiteral("/article-audio");
    QDir().mkpath(audioDir);
    const QString localPath =
        QStringLiteral("%1/%2-%3-%4-%5.mp3").arg(audioDir, articleId, voice, hash).arg(pieceIndex);

    auto startLocalPlayback = [this, articleId, pieceIndex, seekIntoPieceMs, localPath]() {
        const auto article =
            findById(m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray(), articleId);
        const QString title = article.value(QStringLiteral("title")).toString(tr("Articles"));
        const QString pub = article.value(QStringLiteral("publication")).toString(tr("Articles"));
        if (!m_episodeId.isEmpty() || !m_videoId.isEmpty())
            checkpointPlayback(true, false);
        stopVideoPlayer();
        m_episodeId.clear();
        m_videoId.clear();
        m_videoQuality.clear();
        m_resolvedVideo = {};
        m_videoHasPicture = false;
        m_videoAudioOnly = false;
        m_videoPoppedOut = false;
        m_articleAudioId = articleId;
        m_articlePieceIndex = pieceIndex;
        m_resumeMs = qMax<qint64>(0, seekIntoPieceMs);
        m_playSavedAt = 0;
        m_playSavedPos = 0;
        m_player.setVideoSink(nullptr);
        m_player.setSource(QUrl::fromLocalFile(localPath));
        m_player.setPlaybackRate(m_playbackRate);
        m_player.play();
        m_nowPlaying = title + QStringLiteral(" — ") + pub;
        m_lastVideoVisible = videoVisible();
        m_lastVideoFloating = videoFloatingActive();
        emit playbackChanged();
        scheduleBar();
        setStatus(tr("Playing."));
    };

    const QFileInfo cached(localPath);
    if (cached.exists() && cached.size() > 0) {
        startLocalPlayback();
        return;
    }

    setStatus(tr("Downloading article audio…"));
    const QString path = QStringLiteral("/api/articles/audio?id=%1&voice=%2&hash=%3&index=%4")
                             .arg(QString::fromUtf8(QUrl::toPercentEncoding(articleId)),
                                  QString::fromUtf8(QUrl::toPercentEncoding(voice)),
                                  QString::fromUtf8(QUrl::toPercentEncoding(hash)))
                             .arg(pieceIndex);
    apiBytes(QStringLiteral("GET"), path, {}, QByteArrayLiteral("audio/mpeg, application/json"), true,
             [this, localPath, gen, startLocalPlayback](QByteArray mp3, QString error) {
                 if (gen != m_articleAudioGen)
                     return;
                 if (!error.isEmpty() || mp3.isEmpty()) {
                     m_articleAudioStatus = QStringLiteral("failed");
                     m_articleAudioError = error.isEmpty() ? tr("Could not download article audio.") : error;
                     setStatus(m_articleAudioError);
                     emit playbackChanged();
                     return;
                 }
                 QSaveFile out(localPath);
                 if (!out.open(QIODevice::WriteOnly) || out.write(mp3) != mp3.size() || !out.commit()) {
                     m_articleAudioStatus = QStringLiteral("failed");
                     m_articleAudioError = tr("Could not save article audio.");
                     setStatus(m_articleAudioError);
                     emit playbackChanged();
                     return;
                 }
                 startLocalPlayback();
             });
}

void Backend::onArticlePieceEnded() {
    checkpointPlayback(true, true);
    const int nextIndex = m_articlePieceIndex + 1;
    if (nextIndex < m_articlePieceTexts.size() && !m_articleAudioId.isEmpty()) {
        if (m_articleReadyPieces.contains(nextIndex)) {
            downloadAndPlayArticlePiece(m_articleAudioId, m_articleAudioVoice, m_articleAudioHash, nextIndex, 0,
                                        m_articleAudioGen);
            return;
        }
        m_articleAutoPlay = true;
        requestNextArticlePiece(m_articleAudioId, m_articleAudioVoice, m_articleAudioHash, m_articleAudioGen);
        return;
    }
    scheduleBar();
    emit playbackChanged();
}

void Backend::ask(const QString &question) {
    if (m_asking)
        return;
    if (!m_includeAi) {
        go(QStringLiteral("settings"));
        setStatus(tr("Turn on Include AI credentials in settings. The key stays out of sync until then."));
        return;
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    const QString provider = settings.value(QStringLiteral("provider")).toString(QStringLiteral("XAI")).toUpper();
    const QString base = providerBase(provider, settings);
    if (base.isEmpty()) {
        setStatus(tr("The web app can only reach a public HTTPS host. A LAN box stays on the phone."));
        return;
    }
    const bool willRefresh = needsOauthRefresh(settings, provider, now);
    bool usedOauth = false;
    const QString bearer = chatBearer(settings, now, &usedOauth);
    if (!providerKeyOptional(provider) && bearer.isEmpty() && !willRefresh) {
        setStatus(tr("Sign in to the provider on the phone, or save an API key here."));
        return;
    }
    QString threadId = m_detailId;
    auto chats = m_doc.value(QStringLiteral("chats")).toArray();
    QJsonObject thread = findById(chats, threadId);
    QJsonArray messages = thread.value(QStringLiteral("messages")).toArray();
    QJsonObject user;
    user.insert(QStringLiteral("id"), newId(now));
    user.insert(QStringLiteral("role"), QStringLiteral("user"));
    user.insert(QStringLiteral("content"), question);
    messages.append(user);
    if (thread.isEmpty()) {
        threadId = newId(now);
        thread.insert(QStringLiteral("id"), threadId);
        thread.insert(QStringLiteral("createdAt"), double(now));
    }
    thread.insert(QStringLiteral("updatedAt"), double(now));
    thread.insert(QStringLiteral("messages"), messages);
    QJsonArray nextChats;
    nextChats.append(thread);
    for (const auto &value : chats) {
        if (value.toObject().value(QStringLiteral("id")).toString() != threadId)
            nextChats.append(value);
    }
    auto next = m_doc;
    next.insert(QStringLiteral("chats"), nextChats);
    m_detailId = threadId;
    m_page = QStringLiteral("chat");
    m_asking = true;
    mutate(touchExported(next, now));
    setStatus(tr("Thinking…"));
    QJsonArray turns;
    for (const auto &value : messages) {
        const auto message = value.toObject();
        QJsonObject turn;
        turn.insert(QStringLiteral("role"), message.value(QStringLiteral("role")).toString());
        turn.insert(QStringLiteral("content"), message.value(QStringLiteral("content")).toString());
        turns.append(turn);
    }
    const auto finishReply = [this, threadId](const QString &text) {
        m_asking = false;
        const qint64 replyNow = QDateTime::currentMSecsSinceEpoch();
        auto chats = m_doc.value(QStringLiteral("chats")).toArray();
        QJsonObject target;
        QJsonArray rest;
        for (const auto &value : chats) {
            const auto row = value.toObject();
            if (row.value(QStringLiteral("id")).toString() == threadId)
                target = row;
            else
                rest.append(row);
        }
        QJsonArray updated;
        if (!target.isEmpty()) {
            auto messages = target.value(QStringLiteral("messages")).toArray();
            QJsonObject reply;
            reply.insert(QStringLiteral("id"), newId(replyNow));
            reply.insert(QStringLiteral("role"), QStringLiteral("assistant"));
            reply.insert(QStringLiteral("content"), text.isEmpty() ? tr("Empty reply from the model.") : text);
            messages.append(reply);
            target.insert(QStringLiteral("messages"), messages);
            target.insert(QStringLiteral("updatedAt"), double(replyNow));
            updated.append(target);
        }
        for (const auto &value : rest)
            updated.append(value);
        auto next = m_doc;
        next.insert(QStringLiteral("chats"), updated);
        setStatus({});
        mutate(touchExported(next, replyNow));
    };
    auto sendChat = std::make_shared<std::function<void(const QJsonObject &, bool)>>();
    *sendChat = [this, provider, base, turns, finishReply, sendChat](const QJsonObject &activeSettings, bool allowAuthRetry) {
        bool oauth = false;
        const QString tok = chatBearer(activeSettings, QDateTime::currentMSecsSinceEpoch(), &oauth);
        if (!providerKeyOptional(provider) && tok.isEmpty()) {
            finishReply(tr("Sign in to the provider on the phone, or save an API key here."));
            return;
        }
        QJsonObject plan;
        plan.insert(QStringLiteral("provider"), provider);
        plan.insert(QStringLiteral("kind"), providerKind(provider));
        plan.insert(QStringLiteral("base"), base);
        plan.insert(QStringLiteral("model"), activeSettings.value(QStringLiteral("model")).toString());
        plan.insert(QStringLiteral("bearer"), tok);
        plan.insert(QStringLiteral("oauth"), oauth);
        plan.insert(QStringLiteral("messages"), turns);
        if (provider == QLatin1String("HERMES")) {
            const QString webUrl = activeSettings.value(QStringLiteral("hermesWebUrl")).toString().trimmed();
            const QString apiBase = activeSettings.value(QStringLiteral("hermesBaseUrl")).toString().trimmed();
            if (isPublicHttps(webUrl))
                plan.insert(QStringLiteral("webUrl"), webUrl);
            if (isPublicHttps(apiBase))
                plan.insert(QStringLiteral("apiBase"), apiBase);
        }
        if (provider == QLatin1String("OPENROUTER")) {
            QJsonObject extra;
            extra.insert(QStringLiteral("HTTP-Referer"), QStringLiteral("https://cdr.xyz"));
            extra.insert(QStringLiteral("X-Title"), QStringLiteral("Builder Launcher"));
            plan.insert(QStringLiteral("extraHeaders"), extra);
        }
        auto parser = std::make_shared<ChatSseParser>();
        const auto onSearch = [this](const QString &progress) {
            if (m_asking && !progress.isEmpty())
                setStatus(progress);
        };
        m_http.request(
            QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/ai/chat")),
            QJsonDocument(plan).toJson(QJsonDocument::Compact), m_token,
            QByteArrayLiteral("text/event-stream, application/json"), kAiChatTimeoutMs,
            [parser, onSearch](const QByteArray &chunk) { parser->feed(chunk, onSearch); },
            [this, activeSettings, allowAuthRetry, sendChat, parser, onSearch, finishReply](
                int status, const QString &contentType, const QByteArray &body, const QString &transport) {
                parser->finish(onSearch);
                if (status == 401 && allowAuthRetry && !m_refresh.isEmpty()) {
                    refreshAuth([sendChat, activeSettings, finishReply](const QString &refreshError) {
                        if (!refreshError.isEmpty()) {
                            finishReply(refreshError);
                            return;
                        }
                        (*sendChat)(activeSettings, false);
                    });
                    return;
                }
                if (status == 0 && !transport.isEmpty()) {
                    finishReply(transport);
                    return;
                }
                const bool isSse = contentType.contains(QLatin1String("text/event-stream"), Qt::CaseInsensitive) ||
                                   parser->sawSse;
                if (isSse && status >= 200 && status < 300) {
                    finishReply(parser->sawDone ? parser->doneText : QString());
                    return;
                }
                const auto obj = QJsonDocument::fromJson(body).object();
                if (status < 200 || status >= 300) {
                    const QString err = obj.value(QStringLiteral("error")).toString();
                    if (!err.isEmpty())
                        finishReply(err);
                    else if (!transport.isEmpty())
                        finishReply(transport);
                    else
                        finishReply(status == 0 ? tr("Could not reach the model.") : QStringLiteral("HTTP %1").arg(status));
                    return;
                }
                const QString text = obj.value(QStringLiteral("text")).toString();
                if (!text.isEmpty()) {
                    finishReply(text);
                    return;
                }
                const QString err = obj.value(QStringLiteral("error")).toString();
                finishReply(err);
            });
    };
    if (willRefresh) {
        QJsonObject refreshBody;
        refreshBody.insert(QStringLiteral("provider"), provider);
        refreshBody.insert(QStringLiteral("refreshToken"), settings.value(QStringLiteral("oauthRefresh")).toString());
        api(QStringLiteral("POST"), QStringLiteral("/api/ai/refresh"), refreshBody, true,
            [this, settings, sendChat, finishReply](QJsonObject tokens, QString error) {
                const QString access = tokens.value(QStringLiteral("accessToken")).toString().trimmed();
                if (error.isEmpty() && !access.isEmpty()) {
                    auto nextSettings = m_doc.value(QStringLiteral("settings")).toObject();
                    nextSettings.insert(QStringLiteral("oauthAccess"), access);
                    const QString nextRefresh = tokens.value(QStringLiteral("refreshToken")).toString().trimmed();
                    if (!nextRefresh.isEmpty())
                        nextSettings.insert(QStringLiteral("oauthRefresh"), nextRefresh);
                    const double expiresAt = tokens.value(QStringLiteral("expiresAtEpochMs")).toDouble();
                    if (expiresAt > 0)
                        nextSettings.insert(QStringLiteral("oauthExpiresAtEpochMs"), expiresAt);
                    const QString account = tokens.value(QStringLiteral("account")).toString().trimmed();
                    if (!account.isEmpty())
                        nextSettings.insert(QStringLiteral("oauthAccount"), account);
                    const qint64 refreshNow = QDateTime::currentMSecsSinceEpoch();
                    m_doc.insert(QStringLiteral("settings"), nextSettings);
                    m_doc = touchExported(m_doc, refreshNow);
                    ++m_editGen;
                    m_dirty = true;
                    saveVault();
                    scheduleSync({});
                    (*sendChat)(nextSettings, true);
                    return;
                }
                if (!settings.value(QStringLiteral("apiKey")).toString().trimmed().isEmpty()) {
                    (*sendChat)(settings, true);
                    return;
                }
                finishReply(!error.isEmpty() ? error : tr("OAuth refresh failed"));
            });
        return;
    }
    (*sendChat)(settings, true);
}

void Backend::subscribeShow(const QString &feedUrl, const QString &title, const QString &author) {
    setStatus(tr("Subscribing…"));
    m_http.request(QStringLiteral("GET"), QUrl(m_api + QStringLiteral("/api/feed?url=") + QString::fromUtf8(QUrl::toPercentEncoding(feedUrl))),
                   {}, m_token, [this, feedUrl, title, author](int status, const QByteArray &body, const QString &error) {
                       if (status < 200 || status >= 300) {
                           setStatus(error.isEmpty() ? tr("Could not read that feed.") : error);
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
    if (m_feedBusy)
        return;
    if (m_token.isEmpty() || m_token == QLatin1String("demo") || m_feedQueue.isEmpty()) {
        m_feedQueue.clear();
        return;
    }
    m_feedBusy = true;
    const QString feedUrl = m_feedQueue.takeFirst();
    m_http.request(QStringLiteral("GET"),
                   QUrl(m_api + QStringLiteral("/api/feed?url=") + QString::fromUtf8(QUrl::toPercentEncoding(feedUrl))), {}, m_token,
                   [this, feedUrl](int status, const QByteArray &body, const QString &) {
                       m_feedBusy = false;
                       if (status >= 200 && status < 300)
                           storeFeed(feedUrl, body);
                       pumpFeeds();
                   });
}

void Backend::storeFeed(const QString &feedUrl, const QByteArray &xml) {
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
    saveVault();
    const bool openShow = m_page == QLatin1String("show") && m_detailId.compare(feedUrl, Qt::CaseInsensitive) == 0;
    if (!m_showPodcastHits && (m_page == QLatin1String("podcasts") || openShow))
        rebuild();
}

void Backend::refreshQuotes() {
    if (m_token == QLatin1String("demo"))
        return;
    const auto list = m_doc.value(QStringLiteral("watchlist")).toArray();
    for (const auto &value : list) {
        const QString symbol = value.toObject().value(QStringLiteral("symbol")).toString().trimmed().toUpper();
        if (symbol.isEmpty())
            continue;
        api(QStringLiteral("GET"),
            QStringLiteral("/api/yahoo/chart?symbol=%1&range=1d&interval=1d").arg(QString::fromUtf8(QUrl::toPercentEncoding(symbol))), {},
            true, [this, symbol](QJsonObject body, QString error) {
                if (!error.isEmpty())
                    return;
                const Quote quote = quoteFromChart(body);
                if (!quote.ok)
                    return;
                m_quotes.insert(symbol, quote);
                scheduleBar();
                if (m_page == QLatin1String("stocks") || m_page == QLatin1String("home"))
                    rebuild();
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
    if (m_detailId.isEmpty()) {
        m_stockChartPending = false;
        refreshStockView();
        emit stockChanged();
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
            return;
        }
        m_stockChart = stockChartFromYahoo(body, QDateTime::currentSecsSinceEpoch());
        if (!m_stockChart.ok) {
            setStatus(tr("Chart failed"));
            refreshStockView();
            emit stockChanged();
            return;
        }
        if (shownRange == QLatin1String("1D"))
            m_stockDayCache.insert(symbol, m_stockChart);
        setStatus({});
        Quote quote;
        if (quoteForShownRange(m_quotes.value(symbol), shownRange, m_stockChart.price, m_stockChart.percent,
                               m_stockChart.currency, &quote)) {
            m_quotes.insert(symbol, quote);
            scheduleBar();
        }
        refreshStockView();
        emit stockChanged();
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
        });
    api(QStringLiteral("GET"), QStringLiteral("/api/yahoo/timeseries?symbol=%1").arg(encoded), {}, true,
        [this, current](QJsonObject body, QString error) {
            if (!current())
                return;
            if (error.isEmpty())
                m_stockFunds = stockFundamentalsFromYahoo(body);
            refreshStockView();
            emit stockChanged();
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

    const bool scrubbing = m_stockChart.ok && m_stockScrub >= 0 && m_stockScrub < m_stockChart.points.size();
    QString currency = m_stockChart.ok ? m_stockChart.currency : (dayCache.ok ? dayCache.currency : cached.currency);
    double shownPrice = 0;
    bool hasPrice = false;
    if (scrubbing) {
        shownPrice = m_stockChart.points.at(m_stockScrub).close;
        hasPrice = true;
    } else if (m_stockChart.ok) {
        shownPrice = m_stockChart.price;
        hasPrice = true;
    } else if (dayCache.ok) {
        shownPrice = dayCache.price;
        hasPrice = true;
    } else if (cached.ok) {
        shownPrice = cached.price;
        hasPrice = true;
    }
    m_viewPrice = hasPrice ? formatStockPrice(shownPrice, currency) : QStringLiteral("—");

    const auto moveLine = [](double change, double percent) {
        return formatStockChange(change) + QStringLiteral(" (") + formatStockPercent(percent) + QLatin1Char(')');
    };
    if (scrubbing) {
        double base = 0;
        if (stockScrubBaseline(m_stockChart.points, m_stockRange, m_stockChart.previousClose, &base) && base > 0) {
            const double change = shownPrice - base;
            const double percent = change / base * 100.0;
            m_viewChange = moveLine(change, percent);
            m_viewTone = percent >= 0 ? QStringLiteral("up") : QStringLiteral("down");
        } else {
            m_viewChange.clear();
            m_viewTone = QStringLiteral("up");
        }
    } else if (m_stockChart.ok) {
        m_viewChange = moveLine(m_stockChart.change, m_stockChart.percent);
        m_viewTone = m_stockChart.percent >= 0 ? QStringLiteral("up") : QStringLiteral("down");
    } else if (dayCache.ok) {
        m_viewChange = moveLine(dayCache.change, dayCache.percent);
        m_viewTone = dayCache.percent >= 0 ? QStringLiteral("up") : QStringLiteral("down");
    } else if (cached.ok) {
        m_viewChange = formatStockPercent(cached.percent);
        m_viewTone = cached.percent >= 0 ? QStringLiteral("up") : QStringLiteral("down");
    } else {
        m_viewChange.clear();
        m_viewTone = QStringLiteral("up");
    }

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

    if (scrubbing)
        m_viewDate = formatStockChartTime(m_stockChart.points.at(m_stockScrub).time, m_stockRange, QTimeZone::systemTimeZone(), m_locale);
    else
        m_viewDate.clear();

    const StockChart &extSource = m_stockChart.ok ? m_stockChart : dayCache;
    if (scrubbing || !extSource.ok) {
        m_viewExtended.clear();
    } else {
        m_viewExtended = formatStockExtended(extSource);
    }
    const double extendedMove = extSource.hasExtendedChange ? extSource.extendedChange : 0;
    m_viewExtendedTone = extendedMove >= 0 ? QStringLiteral("up") : QStringLiteral("down");

    m_viewCloses.clear();
    if (m_stockChart.ok) {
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
    fetchStockChart();
}

void Backend::setStockScrub(double x, double width) {
    if (!m_stockChart.ok || m_stockChart.points.size() < 2)
        return;
    const int index = stockIndexAt(x, width, m_stockChart.points.size());
    if (index == m_stockScrub)
        return;
    m_stockScrub = index;
    refreshStockView();
    emit stockChanged();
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
    refreshStockView();
    emit stockChanged();
}

void Backend::clearStockScrub() {
    if (m_stockScrub < 0)
        return;
    m_stockScrub = -1;
    refreshStockView();
    emit stockChanged();
}
