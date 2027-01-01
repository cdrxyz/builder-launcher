#include "backend.h"

#include "library.h"

#include <QDateTime>
#include <QDir>
#include <QFileInfo>
#include <QJsonArray>
#include <QRegularExpression>
#include <QSaveFile>
#include <QUrl>

namespace {

constexpr double kOauthSkewMs = 120000.0;

bool articleOauthValid(const QJsonObject &settings, qint64 now) {
    const QString access = settings.value(QStringLiteral("oauthAccess")).toString().trimmed();
    if (access.isEmpty())
        return false;
    const double expiresAt = settings.value(QStringLiteral("oauthExpiresAtEpochMs")).toDouble();
    if (expiresAt > 0)
        return expiresAt - kOauthSkewMs > double(now);
    return settings.value(QStringLiteral("oauthRefresh")).toString().trimmed().isEmpty();
}

} // namespace

void Backend::saveArticle(const QString &url) {
    setStatus(tr("Reading the article…"));
    // Native residential-IP ladder: fetch the page with BPC-style strategies,
    // extract through the shared Worker extractor, keep the first clean full
    // text. AMP copies join the queue. When every live attempt is blocked or
    // paywalled, fall back to the server ladder, which adds the archives.
    tryArticleAttempt(url, articleFetchAttemptQueue(url), 0, QJsonObject());
}

void Backend::tryArticleAttempt(const QString &url, const QList<ArticleFetchAttempt> &queue, int index,
                                const QJsonObject &teaser) {
    if (index >= queue.size() || index >= 8) {
        if (!teaser.isEmpty()) {
            commitFetchedArticle(teaser, url);
            return;
        }
        api(QStringLiteral("GET"), QStringLiteral("/api/articles?url=") + QString::fromUtf8(QUrl::toPercentEncoding(url)), {},
            true, [this, url](QJsonObject body, QString error) {
                if (!error.isEmpty()) {
                    setStatus(error.compare(QLatin1String("Not signed in"), Qt::CaseInsensitive) == 0
                                  ? tr("Sign in to a Builder account in Settings to save articles.")
                                  : error);
                    return;
                }
                commitFetchedArticle(body, url);
            });
        return;
    }
    const ArticleFetchAttempt attempt = queue.at(index);
    Http::HeaderList headers;
    if (!attempt.referer.isEmpty())
        headers.append({QByteArrayLiteral("Referer"), attempt.referer.toUtf8()});
    m_http.request(QStringLiteral("GET"), QUrl(attempt.url), {}, {}, QByteArrayLiteral("text/html,application/xhtml+xml"),
                   20000, nullptr,
                   [this, url, queue, index, attempt, teaser](int status, const QString &, const QByteArray &body,
                                                             const QString &error) {
                       if (!error.isEmpty() || status < 200 || status >= 300 || body.isEmpty()) {
                           tryArticleAttempt(url, queue, index + 1, teaser);
                           return;
                       }
                       QJsonObject req;
                       req.insert(QStringLiteral("url"), attempt.url);
                       req.insert(QStringLiteral("html"), QString::fromUtf8(body));
                       api(QStringLiteral("POST"), QStringLiteral("/api/articles/extract"), req, true,
                           [this, url, queue, index, attempt, teaser](QJsonObject ex, QString exError) {
                               if (!exError.isEmpty()) {
                                   if (exError.compare(QLatin1String("Not signed in"), Qt::CaseInsensitive) == 0) {
                                       setStatus(tr("Sign in to a Builder account in Settings to save articles."));
                                       return;
                                   }
                                   tryArticleAttempt(url, queue, index + 1, teaser);
                                   return;
                               }
                               QList<ArticleFetchAttempt> nextQueue = queue;
                               const QString amp = ex.value(QStringLiteral("ampUrl")).toString();
                               if (!amp.isEmpty()) {
                                   bool found = false;
                                   for (const auto &a : nextQueue)
                                       if (a.url == amp) {
                                           found = true;
                                           break;
                                       }
                                   if (!found)
                                       nextQueue.append({amp, articleAppUserAgent(), QString()});
                               }
                               if (ex.value(QStringLiteral("blocked")).toBool()) {
                                   tryArticleAttempt(url, nextQueue, index + 1, teaser);
                                   return;
                               }
                               const QString text = ex.value(QStringLiteral("text")).toString();
                               if (text.trimmed().isEmpty()) {
                                   tryArticleAttempt(url, nextQueue, index + 1, teaser);
                                   return;
                               }
                               QJsonObject article;
                               article.insert(QStringLiteral("url"), ex.value(QStringLiteral("url")).toString(attempt.url));
                               article.insert(QStringLiteral("title"), ex.value(QStringLiteral("title")).toString());
                               article.insert(QStringLiteral("publication"), ex.value(QStringLiteral("publication")).toString());
                               article.insert(QStringLiteral("text"), text);
                               if (!ex.value(QStringLiteral("paywalled")).toBool()) {
                                   commitFetchedArticle(article, url);
                                   return;
                               }
                               tryArticleAttempt(url, nextQueue, index + 1, teaser.isEmpty() ? article : teaser);
                           });
                   },
                   attempt.userAgent, headers, true,
                   [](const QUrl &u) { return isPublicArticleUrl(u.toString()); });
}

void Backend::commitFetchedArticle(const QJsonObject &body, const QString &url, bool openAfter) {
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
    if (openAfter) {
        m_detailId = id;
        m_page = QStringLiteral("article");
        rebuild();
    } else {
        setStatus(tr("Saved to articles."));
        emit changed();
    }
    probeArticleAudio(id, true);
}

bool Backend::linkPreviewSaved() const {
    const QString id = articleIdForUrl(m_linkPreviewUrl);
    if (id.isEmpty())
        return false;
    const auto articles = m_doc.value(QStringLiteral("reads")).toObject().value(QStringLiteral("articles")).toArray();
    for (const auto &value : articles) {
        if (value.toObject().value(QStringLiteral("id")).toString() == id)
            return true;
    }
    return false;
}

QString Backend::articleHtml(const QString &accentColor) const {
    return articleTextToHtml(m_detail, accentColor);
}

QString Backend::linkPreviewHtml(const QString &accentColor) const {
    return articleTextToHtml(m_linkPreviewText, accentColor);
}

void Backend::openArticleLinkPreview(const QString &url) {
    const QString trimmed = url.trimmed();
    if (!isPublicArticleUrl(trimmed) || articleIdForUrl(trimmed).isEmpty()) {
        setStatus(tr("That link is not a public article."));
        return;
    }
    ++m_linkPreviewGen;
    m_linkPreviewOpen = true;
    m_linkPreviewLoading = true;
    m_linkPreviewUrl = trimmed;
    m_linkPreviewTitle.clear();
    m_linkPreviewPublication = QUrl(trimmed).host().toLower().remove(QRegularExpression(QStringLiteral("^www\\.")));
    m_linkPreviewText.clear();
    m_linkPreviewError.clear();
    m_linkPreviewArticle = QJsonObject();
    emit changed();
    tryPreviewAttempt(m_linkPreviewGen, trimmed, articleFetchAttemptQueue(trimmed), 0, QJsonObject());
}

void Backend::closeArticleLinkPreview() {
    if (!m_linkPreviewOpen)
        return;
    ++m_linkPreviewGen;
    m_linkPreviewOpen = false;
    m_linkPreviewLoading = false;
    emit changed();
}

void Backend::savePreviewedArticle() {
    if (m_linkPreviewUrl.isEmpty())
        return;
    if (!m_linkPreviewArticle.isEmpty() && !m_linkPreviewArticle.value(QStringLiteral("text")).toString().trimmed().isEmpty()) {
        commitFetchedArticle(m_linkPreviewArticle, m_linkPreviewUrl, false);
        return;
    }
    const QString target = m_linkPreviewUrl;
    setStatus(tr("Reading the article…"));
    api(QStringLiteral("GET"), QStringLiteral("/api/articles?url=") + QString::fromUtf8(QUrl::toPercentEncoding(target)), {},
        true, [this, target](QJsonObject body, QString error) {
            if (!error.isEmpty()) {
                setStatus(error.compare(QLatin1String("Not signed in"), Qt::CaseInsensitive) == 0
                              ? tr("Sign in to a Builder account in Settings to save articles.")
                              : error);
                return;
            }
            commitFetchedArticle(body, target, false);
        });
}

void Backend::copyPreviewUrl() {
    if (m_linkPreviewUrl.isEmpty())
        return;
    copyText(m_linkPreviewUrl);
    setStatus(tr("Copied URL."));
}

void Backend::tryPreviewAttempt(int gen, const QString &url, const QList<ArticleFetchAttempt> &queue, int index,
                                const QJsonObject &teaser) {
    if (gen != m_linkPreviewGen || !m_linkPreviewOpen)
        return;
    const auto finishPreview = [this, gen](const QJsonObject &article, const QString &error) {
        if (gen != m_linkPreviewGen || !m_linkPreviewOpen)
            return;
        m_linkPreviewLoading = false;
        if (!error.isEmpty()) {
            m_linkPreviewError = error;
            emit changed();
            return;
        }
        m_linkPreviewArticle = article;
        m_linkPreviewTitle = article.value(QStringLiteral("title")).toString();
        const QString pub = article.value(QStringLiteral("publication")).toString();
        if (!pub.isEmpty())
            m_linkPreviewPublication = pub;
        m_linkPreviewText = article.value(QStringLiteral("text")).toString();
        m_linkPreviewError.clear();
        emit changed();
    };
    if (index >= queue.size() || index >= 6) {
        if (!teaser.isEmpty()) {
            finishPreview(teaser, {});
            return;
        }
        api(QStringLiteral("GET"), QStringLiteral("/api/articles?url=") + QString::fromUtf8(QUrl::toPercentEncoding(url)), {},
            true, [finishPreview](QJsonObject body, QString error) {
                if (!error.isEmpty()) {
                    finishPreview(QJsonObject(),
                                  error.compare(QLatin1String("Not signed in"), Qt::CaseInsensitive) == 0
                                      ? tr("Sign in to a Builder account in Settings to preview articles.")
                                      : error);
                    return;
                }
                finishPreview(body, {});
            });
        return;
    }
    const ArticleFetchAttempt attempt = queue.at(index);
    Http::HeaderList headers;
    if (!attempt.referer.isEmpty())
        headers.append({QByteArrayLiteral("Referer"), attempt.referer.toUtf8()});
    m_http.request(QStringLiteral("GET"), QUrl(attempt.url), {}, {}, QByteArrayLiteral("text/html,application/xhtml+xml"),
                   15000, nullptr,
                   [this, gen, url, queue, index, attempt, teaser, finishPreview](int status, const QString &,
                                                                                  const QByteArray &body,
                                                                                  const QString &error) {
                       if (gen != m_linkPreviewGen || !m_linkPreviewOpen)
                           return;
                       if (!error.isEmpty() || status < 200 || status >= 300 || body.isEmpty()) {
                           tryPreviewAttempt(gen, url, queue, index + 1, teaser);
                           return;
                       }
                       QJsonObject req;
                       req.insert(QStringLiteral("url"), attempt.url);
                       req.insert(QStringLiteral("html"), QString::fromUtf8(body));
                       api(QStringLiteral("POST"), QStringLiteral("/api/articles/extract"), req, true,
                           [this, gen, url, queue, index, attempt, teaser, finishPreview](QJsonObject ex, QString exError) {
                               if (gen != m_linkPreviewGen || !m_linkPreviewOpen)
                                   return;
                               if (!exError.isEmpty()) {
                                   if (exError.compare(QLatin1String("Not signed in"), Qt::CaseInsensitive) == 0) {
                                       finishPreview(QJsonObject(),
                                                     tr("Sign in to a Builder account in Settings to preview articles."));
                                       return;
                                   }
                                   tryPreviewAttempt(gen, url, queue, index + 1, teaser);
                                   return;
                               }
                               if (ex.value(QStringLiteral("blocked")).toBool()) {
                                   tryPreviewAttempt(gen, url, queue, index + 1, teaser);
                                   return;
                               }
                               const QString text = ex.value(QStringLiteral("text")).toString();
                               if (text.trimmed().isEmpty()) {
                                   tryPreviewAttempt(gen, url, queue, index + 1, teaser);
                                   return;
                               }
                               QJsonObject article;
                               article.insert(QStringLiteral("url"), ex.value(QStringLiteral("url")).toString(attempt.url));
                               article.insert(QStringLiteral("title"), ex.value(QStringLiteral("title")).toString());
                               article.insert(QStringLiteral("publication"), ex.value(QStringLiteral("publication")).toString());
                               article.insert(QStringLiteral("text"), text);
                               if (!ex.value(QStringLiteral("paywalled")).toBool()) {
                                   finishPreview(article, {});
                                   return;
                               }
                               tryPreviewAttempt(gen, url, queue, index + 1, teaser.isEmpty() ? article : teaser);
                           });
                   },
                   attempt.userAgent, headers, true,
                   [](const QUrl &u) { return isPublicArticleUrl(u.toString()); });
}

QString Backend::xaiFallbackBearer() const {
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    const QString provider = settings.value(QStringLiteral("provider")).toString(QStringLiteral("XAI")).toUpper();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (articleOauthValid(settings, now))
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

        if (!autoPrepare && !m_articleAutoPlay) {
            m_articleAudioStatus.clear();
            m_articleAudioError.clear();
            emit playbackChanged();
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
        },
        360000);
}

void Backend::downloadAndPlayArticlePiece(const QString &articleId, const QString &voice, const QString &hash,
                                          int pieceIndex, qint64 seekIntoPieceMs, int gen) {
    if (gen != m_articleAudioGen)
        return;
    const QString audioDir = deskDataDir() + QStringLiteral("/article-audio");
    QDir().mkpath(audioDir);
    const QString safeId = sanitizeArticleCacheId(articleId);
    const QString safeVoice = sanitizeArticleCacheId(voice);
    const QString safeHash = sanitizeArticleCacheId(hash);
    const QString localPath =
        QStringLiteral("%1/%2-%3-%4-%5.mp3").arg(audioDir, safeId, safeVoice, safeHash).arg(pieceIndex);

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
        m_captionCues.clear();
        m_videoCaptionLang.clear();
        m_activeCaptionText.clear();
        m_sponsorSegments.clear();
        m_skippedSponsorIndices.clear();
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
        m_playbackRate = articleSpeed();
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
             },
             120000);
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
