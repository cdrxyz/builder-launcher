#include "backend.h"

#include "library.h"
#include "video_captions.h"
#include "video_extractor.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QSaveFile>
#include <QStandardPaths>
#include <QUrl>
#include <QUrlQuery>
#include <algorithm>
#include <memory>

namespace {

constexpr const char *kSponsorBlockCategoriesQuery =
    "%5B%22sponsor%22%2C%22selfpromo%22%2C%22interaction%22%2C%22intro%22%2C%22outro%22%5D";

QString cleanBaseUrl(QString base) {
    base = base.trimmed();
    while (base.endsWith(QLatin1Char('/')))
        base.chop(1);
    return base;
}

QString pickBestDownloadUrl(const ResolvedVideo &resolved) {
    for (const auto &q : resolved.qualities) {
        if (q.muxed && q.videoType == QLatin1String("video/mp4") && !q.videoUrl.isEmpty())
            return q.videoUrl;
    }
    for (const auto &q : resolved.qualities) {
        if (q.muxed && !q.videoUrl.isEmpty())
            return q.videoUrl;
    }
    if (resolved.muxed && !resolved.videoUrl.isEmpty())
        return resolved.videoUrl;
    if (!resolved.videoUrl.isEmpty())
        return resolved.videoUrl;
    return resolved.audioUrl;
}

const VideoCaptionTrack *pickPreferredCaptionTrack(const QVector<VideoCaptionTrack> &tracks, const QString &preferredLang) {
    if (tracks.isEmpty())
        return nullptr;
    const QString want = preferredLang.trimmed().toLower();
    if (!want.isEmpty()) {
        for (const auto &t : tracks) {
            if (t.languageCode.toLower() == want && !t.isAuto)
                return &t;
        }
        for (const auto &t : tracks) {
            if (t.languageCode.toLower() == want)
                return &t;
        }
    }
    for (const auto &t : tracks) {
        if (!t.isAuto && t.languageCode.startsWith(QLatin1String("en"), Qt::CaseInsensitive))
            return &t;
    }
    for (const auto &t : tracks) {
        if (!t.isAuto)
            return &t;
    }
    for (const auto &t : tracks) {
        if (t.languageCode.startsWith(QLatin1String("en"), Qt::CaseInsensitive))
            return &t;
    }
    return &tracks.first();
}

} // namespace

bool Backend::useLocalVideoExtraction() const {
    if (!m_localVideoExtract)
        return false;
    if (m_api.startsWith(QLatin1String("http://127.0.0.1")) || m_api.startsWith(QLatin1String("http://localhost")))
        return false;
    return true;
}

QString Backend::localVideoPath(const QString &videoIdOrYoutubeId) const {
    QString yt = youtubeIdOf(videoIdOrYoutubeId);
    if (yt.isEmpty() && videoIdOrYoutubeId.size() == 12 && videoIdOrYoutubeId.startsWith(QLatin1Char('v')))
        yt = youtubeIdOf(videoIdOrYoutubeId.mid(1));
    if (yt.isEmpty()) {
        const auto saved = findById(
            m_doc.value(QStringLiteral("videos")).toObject().value(QStringLiteral("videos")).toArray(), videoIdOrYoutubeId);
        yt = youtubeIdOf(saved.value(QStringLiteral("url")).toString());
    }
    if (yt.isEmpty())
        return {};
    return deskDataDir() + QStringLiteral("/videos/") + yt + QStringLiteral(".mp4");
}

void Backend::refreshVideoFlags() {
    bool downloaded = false;
    if (!m_videoId.isEmpty()) {
        const QString path = localVideoPath(m_resolvedVideo.id.isEmpty() ? m_videoId : m_resolvedVideo.id);
        if (!path.isEmpty()) {
            const QFileInfo info(path);
            downloaded = info.exists() && info.size() > 0;
        }
    }
    m_videoDownloaded = downloaded;

    bool subscribed = false;
    const QString cid = m_resolvedVideo.channelId.trimmed();
    if (!cid.isEmpty()) {
        for (const auto &value : m_doc.value(QStringLiteral("videos")).toObject().value(QStringLiteral("channels")).toArray()) {
            if (value.toObject().value(QStringLiteral("channelId")).toString().trimmed() == cid) {
                subscribed = true;
                break;
            }
        }
    }
    m_videoChannelSubscribed = subscribed;
}

bool Backend::captionsEnabled() const {
    return m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("captionsEnabled")).toBool(false);
}

QVariantList Backend::videoCaptionTracks() const {
    QVariantList list;
    for (const auto &t : m_resolvedVideo.captionTracks) {
        list.append(QVariantMap{
            {QStringLiteral("languageCode"), t.languageCode},
            {QStringLiteral("name"), t.isAuto ? (t.name + QStringLiteral(" (auto)")) : t.name},
            {QStringLiteral("url"), t.url},
            {QStringLiteral("isAuto"), t.isAuto},
        });
    }
    return list;
}

bool Backend::sponsorBlockEnabled() const {
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    return !settings.contains(QStringLiteral("sponsorBlockEnabled")) ||
           settings.value(QStringLiteral("sponsorBlockEnabled")).toBool(true);
}

void Backend::setSponsorBlockEnabled(bool on) {
    if (sponsorBlockEnabled() == on)
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("sponsorBlockEnabled"), on);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    if (!on) {
        m_sponsorSegments.clear();
        m_skippedSponsorIndices.clear();
    } else if (!m_videoId.isEmpty()) {
        const QString yt = youtubeIdOf(m_resolvedVideo.id.isEmpty() ? m_videoId : m_resolvedVideo.id);
        if (!yt.isEmpty())
            fetchSponsorBlockSegments(yt);
    }
}

void Backend::setCaptionsEnabled(bool on) {
    if (captionsEnabled() == on)
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("captionsEnabled"), on);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));

    if (!on) {
        m_activeCaptionText.clear();
        emit playbackChanged();
        emit playbackPositionChanged();
        return;
    }

    if (!m_captionCues.isEmpty()) {
        updateActiveCaption(m_player.position());
        emit playbackChanged();
        emit playbackPositionChanged();
        return;
    }

    const VideoCaptionTrack *track = pickPreferredCaptionTrack(m_resolvedVideo.captionTracks, m_videoCaptionLang);
    if (track) {
        m_videoCaptionLang = track->languageCode;
        fetchCaptionTrack(*track);
    }
    emit playbackChanged();
    emit playbackPositionChanged();
}

void Backend::toggleCaptions() {
    setCaptionsEnabled(!captionsEnabled());
}

void Backend::selectCaptionTrack(const QString &lang) {
    const QString want = lang.trimmed();
    if (want.isEmpty()) {
        if (captionsEnabled())
            toggleCaptions();
        return;
    }
    const VideoCaptionTrack *chosen = pickPreferredCaptionTrack(m_resolvedVideo.captionTracks, want);
    if (!chosen)
        return;
    if (!captionsEnabled()) {
        auto settings = m_doc.value(QStringLiteral("settings")).toObject();
        settings.insert(QStringLiteral("captionsEnabled"), true);
        auto next = m_doc;
        next.insert(QStringLiteral("settings"), settings);
        mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    }
    m_videoCaptionLang = chosen->languageCode;
    m_captionCues.clear();
    m_activeCaptionText.clear();
    emit playbackChanged();
    emit playbackPositionChanged();
    fetchCaptionTrack(*chosen);
}

void Backend::fetchCaptionTrack(const VideoCaptionTrack &track) {
    if (track.url.isEmpty())
        return;
    const int gen = ++m_captionGen;
    const QString lang = track.languageCode;
    m_http.request(QStringLiteral("GET"), QUrl(track.url), {}, {},
                   QByteArrayLiteral("text/vtt, application/xml, text/xml, */*"), 12000, nullptr,
                   [this, gen, lang](int status, const QString &, const QByteArray &payload, const QString &) {
                       if (gen != m_captionGen)
                           return;
                       if (status < 200 || status >= 300 || payload.isEmpty())
                           return;
                       m_captionCues = VideoCaptions::parseCaptions(payload);
                       m_videoCaptionLang = lang;
                       updateActiveCaption(m_player.position());
                       emit playbackChanged();
                       emit playbackPositionChanged();
                   });
}

void Backend::updateActiveCaption(qint64 posMs) {
    const QString next = captionsEnabled() ? VideoCaptions::activeCaptionAt(m_captionCues, posMs) : QString();
    if (next == m_activeCaptionText)
        return;
    m_activeCaptionText = next;
    emit playbackPositionChanged();
}

void Backend::fetchSponsorBlockSegments(const QString &youtubeId) {
    if (youtubeId.isEmpty() || !sponsorBlockEnabled())
        return;
    const int gen = ++m_sponsorGen;
    const QString base = cleanBaseUrl(m_sponsorBlockBase);
    if (base.isEmpty())
        return;
    const QUrl url(base + QStringLiteral("/api/skipSegments?videoID=") +
                   QString::fromUtf8(QUrl::toPercentEncoding(youtubeId)) +
                   QStringLiteral("&categories=") + QLatin1String(kSponsorBlockCategoriesQuery));
    m_http.request(QStringLiteral("GET"), url, {}, {}, QByteArrayLiteral("application/json"), 4000, nullptr,
                   [this, gen](int status, const QString &, const QByteArray &payload, const QString &) {
                       if (gen != m_sponsorGen)
                           return;
                       if (status < 200 || status >= 300 || payload.isEmpty()) {
                           m_sponsorSegments.clear();
                           return;
                       }
                       m_sponsorSegments = VideoExtractor::parseSponsorBlockSegments(payload);
                       m_skippedSponsorIndices.clear();
                       checkSponsorSkip(m_player.position());
                   });
}

void Backend::checkSponsorSkip(qint64 posMs) {
    if (m_videoId.isEmpty() || !sponsorBlockEnabled() || m_sponsorSegments.isEmpty())
        return;
    for (int i = 0; i < m_sponsorSegments.size(); ++i) {
        if (m_skippedSponsorIndices.contains(i))
            continue;
        const auto &seg = m_sponsorSegments.at(i);
        if (posMs >= seg.startMs && posMs < seg.endMs - 250) {
            m_skippedSponsorIndices.insert(i);
            m_player.setPosition(seg.endMs);
            if (m_splitVideo)
                m_videoPlayer.setPosition(seg.endMs);
            updateActiveCaption(seg.endMs);
            setStatus(tr("Skipped %1").arg(seg.category));
            emit playbackPositionChanged();
            break;
        }
    }
}

void Backend::onVideoPositionTick(qint64 posMs) {
    if (m_videoId.isEmpty())
        return;
    updateActiveCaption(posMs);
    checkSponsorSkip(posMs);
}

QVariantList Backend::videoChannels() const {
    QVariantList list;
    for (const auto &value : m_doc.value(QStringLiteral("videos")).toObject().value(QStringLiteral("channels")).toArray()) {
        const auto ch = value.toObject();
        const QString id = ch.value(QStringLiteral("channelId")).toString().trimmed();
        if (id.isEmpty())
            continue;
        list.append(QVariantMap{
            {QStringLiteral("channelId"), id},
            {QStringLiteral("title"), ch.value(QStringLiteral("title")).toString(id)},
            {QStringLiteral("feedUrl"), ch.value(QStringLiteral("feedUrl")).toString(videoChannelFeedUrl(id))},
            {QStringLiteral("subscribedAt"), ch.value(QStringLiteral("subscribedAt")).toDouble()},
        });
    }
    return list;
}

void Backend::subscribeCurrentChannel() {
    const QString cid = m_resolvedVideo.channelId.trimmed();
    if (cid.isEmpty())
        return;
    if (videoChannelSubscribed()) {
        unsubscribeChannel(cid);
        return;
    }
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const QString title = m_resolvedVideo.author.trimmed().isEmpty() ? cid : m_resolvedVideo.author.trimmed();
    mutate(upsertVideoChannel(m_doc, cid, title, videoChannelFeedUrl(cid), now));
    refreshVideoFlags();
    setStatus(tr("Subscribed to %1.").arg(title));
    emit playbackChanged();
    fetchChannelFeedForId(cid, title, false, ++m_channelFeedGen);
}

void Backend::unsubscribeChannel(const QString &channelId) {
    const QString cid = channelId.trimmed();
    if (cid.isEmpty())
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    m_channelFeeds.remove(cid);
    rebuildChannelFeedList();
    mutate(deleteVideoChannel(m_doc, cid, now));
    refreshVideoFlags();
    setStatus(tr("Unsubscribed from channel."));
    emit playbackChanged();
}

void Backend::subscribeChannelUrl(const QString &raw) {
    const QString text = raw.trimmed();
    if (text.isEmpty())
        return;
    const int gen = ++m_channelFeedGen;
    const QString directId = VideoExtractor::extractYouTubeChannelId(text);
    if (!directId.isEmpty()) {
        setStatus(tr("Subscribing to channel…"));
        fetchChannelFeedForId(directId, directId, true, gen);
        return;
    }

    QString pageUrl;
    const QString base = cleanBaseUrl(m_youtubeFeedBase);
    if (text.startsWith(QLatin1Char('@'))) {
        pageUrl = base + QLatin1Char('/') + text;
    } else {
        const QString withScheme = text.contains(QLatin1String("://")) ? text : QStringLiteral("https://") + text;
        QUrl parsed(withScheme);
        if (!parsed.isValid()) {
            setStatus(tr("Could not find channel."));
            return;
        }
        if (base != QLatin1String("https://www.youtube.com")) {
            pageUrl = base + parsed.path();
            if (parsed.hasQuery())
                pageUrl += QLatin1Char('?') + parsed.query();
        } else {
            parsed.setScheme(QStringLiteral("https"));
            if (parsed.host().compare(QLatin1String("youtube.com"), Qt::CaseInsensitive) == 0)
                parsed.setHost(QStringLiteral("www.youtube.com"));
            pageUrl = parsed.toString();
        }
    }

    setStatus(tr("Resolving channel…"));
    m_http.request(QStringLiteral("GET"), QUrl(pageUrl), {}, {},
                   QByteArrayLiteral("text/html,application/xhtml+xml,*/*"), 12000, nullptr,
                   [this, text, gen](int status, const QString &, const QByteArray &payload, const QString &) {
                       if (gen != m_channelFeedGen)
                           return;
                       if (status >= 200 && status < 300) {
                           const QString found =
                               VideoExtractor::extractYouTubeChannelIdFromHtml(QString::fromUtf8(payload));
                           if (!found.isEmpty()) {
                               fetchChannelFeedForId(found, text, true, gen);
                               return;
                           }
                       }
                       if (signedIn()) {
                           api(QStringLiteral("GET"),
                               QStringLiteral("/api/videos/channel?url=") +
                                   QString::fromUtf8(QUrl::toPercentEncoding(text)),
                               {}, true, [this, text, gen](QJsonObject body, QString error) {
                                   if (gen != m_channelFeedGen)
                                       return;
                                   if (!error.isEmpty()) {
                                       setStatus(error);
                                       return;
                                   }
                                   const QString cid = body.value(QStringLiteral("channelId")).toString().trimmed();
                                   if (cid.isEmpty()) {
                                       setStatus(tr("Could not find channel."));
                                       return;
                                   }
                                   const QString title =
                                       body.value(QStringLiteral("title")).toString(text).trimmed();
                                   const qint64 now = QDateTime::currentMSecsSinceEpoch();
                                   QVector<YouTubeChannelVideo> vids;
                                   for (const auto &v : body.value(QStringLiteral("videos")).toArray()) {
                                       const auto o = v.toObject();
                                       YouTubeChannelVideo item;
                                       item.id = o.value(QStringLiteral("id")).toString();
                                       item.url = o.value(QStringLiteral("url")).toString();
                                       item.title = o.value(QStringLiteral("title")).toString();
                                       item.author = o.value(QStringLiteral("author")).toString(title);
                                       item.publishedAt = qint64(o.value(QStringLiteral("publishedAt")).toDouble());
                                       item.thumbnailUrl = o.value(QStringLiteral("thumbnailUrl")).toString();
                                       if (!item.id.isEmpty() && !item.title.isEmpty())
                                           vids.append(item);
                                   }
                                   m_channelFeeds.insert(cid, vids);
                                   rebuildChannelFeedList();
                                   mutate(upsertVideoChannel(m_doc, cid, title, videoChannelFeedUrl(cid), now, now));
                                   refreshVideoFlags();
                                   setStatus(tr("Subscribed to %1.").arg(title));
                                   emit playbackChanged();
                               });
                           return;
                       }
                       setStatus(tr("Could not find channel."));
                   });
}

void Backend::scheduleChannelFeedRebuild() {
    m_channelFeedRebuildPending = true;
    if (!m_channelFeedRebuildTimer.isActive())
        m_channelFeedRebuildTimer.start();
}

void Backend::flushChannelFeedRebuild() {
    m_channelFeedRebuildTimer.stop();
    if (!m_channelFeedRebuildPending)
        return;
    m_channelFeedRebuildPending = false;
    rebuildChannelFeedList();
    if (m_page == QLatin1String("videos"))
        rebuild();
    else
        emit rowsChanged();
}

void Backend::refreshChannelFeed() {
    m_channelFeedRebuildTimer.stop();
    m_channelFeedRebuildPending = false;
    m_channelFeedsInFlight = 0;
    const auto channels = m_doc.value(QStringLiteral("videos")).toObject().value(QStringLiteral("channels")).toArray();
    if (channels.isEmpty()) {
        m_channelFeeds.clear();
        rebuildChannelFeedList();
        if (m_page == QLatin1String("videos"))
            rebuild();
        return;
    }
    const int gen = ++m_channelFeedGen;
    for (const auto &value : channels) {
        const auto ch = value.toObject();
        const QString cid = ch.value(QStringLiteral("channelId")).toString().trimmed();
        if (cid.isEmpty())
            continue;
        fetchChannelFeedForId(cid, ch.value(QStringLiteral("title")).toString(), false, gen);
    }
}

void Backend::fetchChannelFeedForId(const QString &channelId, const QString &fallbackTitle, bool subscribeOnLoad,
                                    int gen) {
    const QString cid = channelId.trimmed();
    if (cid.isEmpty())
        return;
    const QString base = cleanBaseUrl(m_youtubeFeedBase);
    const QString feedUrl = (base == QLatin1String("https://www.youtube.com"))
                                ? videoChannelFeedUrl(cid)
                                : base + QStringLiteral("/feeds/videos.xml?channel_id=") +
                                      QString::fromUtf8(QUrl::toPercentEncoding(cid));
    if (!subscribeOnLoad)
        ++m_channelFeedsInFlight;
    m_http.request(QStringLiteral("GET"), QUrl(feedUrl), {}, {},
                   QByteArrayLiteral("application/atom+xml, application/xml, text/xml, */*"), 12000, nullptr,
                   [this, cid, fallbackTitle, subscribeOnLoad, gen](int status, const QString &,
                                                                    const QByteArray &payload, const QString &) {
                       if (gen != m_channelFeedGen)
                           return;
                       if (!subscribeOnLoad)
                           m_channelFeedsInFlight = qMax(0, m_channelFeedsInFlight - 1);
                       if (status < 200 || status >= 300 || payload.isEmpty()) {
                           if (subscribeOnLoad) {
                               const qint64 now = QDateTime::currentMSecsSinceEpoch();
                               const QString title = fallbackTitle.trimmed().isEmpty() ? cid : fallbackTitle.trimmed();
                               mutate(upsertVideoChannel(m_doc, cid, title, videoChannelFeedUrl(cid), now));
                               refreshVideoFlags();
                               setStatus(tr("Subscribed to %1.").arg(title));
                               emit playbackChanged();
                           } else if (m_channelFeedsInFlight == 0 && m_channelFeedRebuildPending) {
                               flushChannelFeedRebuild();
                           }
                           return;
                       }
                       const YouTubeChannelFeed parsed = VideoExtractor::parseYouTubeChannelFeed(payload);
                       const QString finalId = parsed.channelId.isEmpty() ? cid : parsed.channelId;
                       const QString finalTitle =
                           !parsed.title.isEmpty() ? parsed.title
                                                   : (fallbackTitle.trimmed().isEmpty() ? finalId : fallbackTitle.trimmed());
                       m_channelFeeds.insert(finalId, parsed.videos);
                       if (subscribeOnLoad) {
                           rebuildChannelFeedList();
                           const qint64 now = QDateTime::currentMSecsSinceEpoch();
                           mutate(upsertVideoChannel(m_doc, finalId, finalTitle, videoChannelFeedUrl(finalId), now, now));
                           refreshVideoFlags();
                           setStatus(tr("Subscribed to %1.").arg(finalTitle));
                           emit playbackChanged();
                       } else if (m_channelFeedsInFlight == 0) {
                           m_channelFeedRebuildPending = true;
                           flushChannelFeedRebuild();
                       } else {
                           scheduleChannelFeedRebuild();
                       }
                   });
}

void Backend::rebuildChannelFeedList() {
    QVector<YouTubeChannelVideo> all;
    QSet<QString> seen;
    for (auto it = m_channelFeeds.constBegin(); it != m_channelFeeds.constEnd(); ++it) {
        for (const auto &v : it.value()) {
            if (v.id.isEmpty() || seen.contains(v.id))
                continue;
            seen.insert(v.id);
            all.append(v);
        }
    }
    std::stable_sort(all.begin(), all.end(), [](const YouTubeChannelVideo &a, const YouTubeChannelVideo &b) {
        if (a.publishedAt != b.publishedAt)
            return a.publishedAt > b.publishedAt;
        return a.id < b.id;
    });
    m_channelFeedVideos.clear();
    const int limit = qMin<int>(all.size(), 30);
    for (int i = 0; i < limit; ++i) {
        const auto &v = all.at(i);
        QString trailing;
        if (v.publishedAt > 0)
            trailing = QDateTime::fromMSecsSinceEpoch(v.publishedAt).toLocalTime().toString(QStringLiteral("MMM d"));
        m_channelFeedVideos.append(QVariantMap{
            {QStringLiteral("id"), v.id},
            {QStringLiteral("url"), v.url},
            {QStringLiteral("title"), v.title},
            {QStringLiteral("subtitle"), v.author},
            {QStringLiteral("trailing"), trailing},
            {QStringLiteral("publishedAt"), double(v.publishedAt)},
            {QStringLiteral("thumbnailUrl"), v.thumbnailUrl},
            {QStringLiteral("kind"), QStringLiteral("channel-video")},
        });
    }
}

void Backend::cancelVideoDownload() {
    if (!m_videoDownloading && !m_ytDlpDownloadProc && m_videoDownloadHttpId == 0)
        return;
    ++m_videoDownloadGen;
    if (m_ytDlpDownloadProc) {
        m_ytDlpDownloadProc->disconnect(this);
        m_ytDlpDownloadProc->kill();
        m_ytDlpDownloadProc->deleteLater();
        m_ytDlpDownloadProc = nullptr;
    }
    if (m_videoDownloadHttpId != 0) {
        const quint64 id = m_videoDownloadHttpId;
        m_videoDownloadHttpId = 0;
        m_http.cancel(id);
    }
    if (!m_downloadingVideoId.isEmpty()) {
        const QString targetPath = localVideoPath(m_downloadingVideoId);
        if (!targetPath.isEmpty()) {
            QFile::remove(targetPath + QStringLiteral(".part"));
            QFile::remove(targetPath + QStringLiteral(".part.mp4"));
        }
    }
    m_videoDownloading = false;
    m_downloadingVideoId.clear();
    setStatus(tr("Download canceled."));
    emit playbackChanged();
}

void Backend::downloadCurrentVideo() {
    if (m_videoId.isEmpty() || m_videoDownloading)
        return;
    const QString yt = youtubeIdOf(m_resolvedVideo.id.isEmpty() ? m_videoId : m_resolvedVideo.id);
    if (yt.isEmpty())
        return;
    const QString targetPath = localVideoPath(yt);
    if (targetPath.isEmpty())
        return;
    QDir().mkpath(QFileInfo(targetPath).absolutePath());
    const QFileInfo existing(targetPath);
    if (existing.exists() && existing.size() > 0) {
        refreshVideoFlags();
        setStatus(tr("Video already downloaded."));
        emit playbackChanged();
        return;
    }

    const int gen = ++m_videoDownloadGen;
    m_videoDownloading = true;
    m_downloadingVideoId = yt;
    setStatus(tr("Downloading video…"));
    emit playbackChanged();

    const QString fallbackUrl = pickBestDownloadUrl(m_resolvedVideo);
    if (useLocalVideoExtraction()) {
        const QString ytdlp = VideoExtractor::findYtDlpExecutable();
        if (!ytdlp.isEmpty()) {
            if (m_ytDlpDownloadProc) {
                m_ytDlpDownloadProc->disconnect(this);
                m_ytDlpDownloadProc->kill();
                m_ytDlpDownloadProc->deleteLater();
                m_ytDlpDownloadProc = nullptr;
            }
            const bool hasFfmpeg = !QStandardPaths::findExecutable(QStringLiteral("ffmpeg")).isEmpty();
            const QString partPath = targetPath + (hasFfmpeg ? QStringLiteral(".part.mp4") : QStringLiteral(".part"));
            QFile::remove(targetPath + QStringLiteral(".part"));
            QFile::remove(targetPath + QStringLiteral(".part.mp4"));
            auto *proc = new QProcess(this);
            m_ytDlpDownloadProc = proc;
            auto handled = std::make_shared<bool>(false);
            auto *timer = new QTimer(proc);
            timer->setSingleShot(true);
            connect(timer, &QTimer::timeout, proc, [proc] { proc->kill(); });
            timer->start(120000);
            connect(proc, &QProcess::readyReadStandardOutput, timer, [timer] { timer->start(120000); });
            connect(proc, &QProcess::readyReadStandardError, timer, [timer] { timer->start(120000); });
            connect(proc, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished), this,
                    [this, proc, timer, handled, yt, targetPath, partPath, fallbackUrl, gen](
                        int exitCode, QProcess::ExitStatus exitStatus) {
                        if (*handled)
                            return;
                        *handled = true;
                        timer->stop();
                        proc->disconnect(this);
                        if (m_ytDlpDownloadProc == proc)
                            m_ytDlpDownloadProc = nullptr;
                        proc->deleteLater();
                        if (gen != m_videoDownloadGen) {
                            QFile::remove(partPath);
                            return;
                        }
                        if (exitStatus == QProcess::NormalExit && exitCode == 0 && QFileInfo(partPath).size() > 0) {
                            QFile::remove(targetPath);
                            if (QFile::rename(partPath, targetPath)) {
                                m_videoDownloading = false;
                                m_downloadingVideoId.clear();
                                refreshVideoFlags();
                                setStatus(tr("Video saved offline."));
                                emit playbackChanged();
                                if (m_page == QLatin1String("videos"))
                                    rebuild();
                                return;
                            }
                        }
                        QFile::remove(partPath);
                        if (!fallbackUrl.isEmpty() && !fallbackUrl.startsWith(QLatin1String("file:"))) {
                            downloadVideoDirectHttp(yt, fallbackUrl, targetPath, gen);
                            return;
                        }
                        m_videoDownloading = false;
                        m_downloadingVideoId.clear();
                        setStatus(tr("Could not download video."));
                        emit playbackChanged();
                    });
            connect(proc, &QProcess::errorOccurred, this,
                    [this, proc, timer, handled, yt, targetPath, partPath, fallbackUrl, gen](QProcess::ProcessError) {
                        if (*handled)
                            return;
                        *handled = true;
                        timer->stop();
                        proc->disconnect(this);
                        if (m_ytDlpDownloadProc == proc)
                            m_ytDlpDownloadProc = nullptr;
                        proc->deleteLater();
                        QFile::remove(partPath);
                        if (gen != m_videoDownloadGen)
                            return;
                        if (!fallbackUrl.isEmpty() && !fallbackUrl.startsWith(QLatin1String("file:"))) {
                            downloadVideoDirectHttp(yt, fallbackUrl, targetPath, gen);
                            return;
                        }
                        m_videoDownloading = false;
                        m_downloadingVideoId.clear();
                        setStatus(tr("Could not download video."));
                        emit playbackChanged();
                    });
            QStringList args;
            if (hasFfmpeg) {
                args << QStringLiteral("-f")
                     << QStringLiteral("bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best")
                     << QStringLiteral("--merge-output-format") << QStringLiteral("mp4");
            } else {
                args << QStringLiteral("-f") << QStringLiteral("best[ext=mp4]/best");
            }
            args << QStringLiteral("--no-playlist") << QStringLiteral("--no-warnings") << QStringLiteral("--newline")
                 << QStringLiteral("-o") << partPath << QStringLiteral("https://www.youtube.com/watch?v=") + yt;
            proc->start(ytdlp, args);
            return;
        }
    }

    if (fallbackUrl.isEmpty() || fallbackUrl.startsWith(QLatin1String("file:"))) {
        m_videoDownloading = false;
        m_downloadingVideoId.clear();
        setStatus(tr("Could not download video."));
        emit playbackChanged();
        return;
    }
    downloadVideoDirectHttp(yt, fallbackUrl, targetPath, gen);
}

void Backend::downloadVideoDirectHttp(const QString &youtubeId, const QString &url, const QString &targetPath, int gen) {
    Q_UNUSED(youtubeId);
    const QString partPath = targetPath + QStringLiteral(".part");
    QFile::remove(partPath);
    auto part = std::make_shared<QFile>(partPath);
    if (!part->open(QIODevice::WriteOnly)) {
        m_videoDownloading = false;
        m_downloadingVideoId.clear();
        setStatus(tr("Could not save video."));
        emit playbackChanged();
        return;
    }
    auto bytesWritten = std::make_shared<qint64>(0);
    auto writeFailed = std::make_shared<bool>(false);
    m_videoDownloadHttpId = m_http.request(
        QStringLiteral("GET"), QUrl(url), {}, {}, QByteArrayLiteral("*/*"), 60000,
        [this, part, bytesWritten, writeFailed, gen](const QByteArray &chunk) {
            if (gen != m_videoDownloadGen || *writeFailed)
                return;
            if (chunk.isEmpty())
                return;
            if (part->write(chunk) != chunk.size()) {
                *writeFailed = true;
                return;
            }
            *bytesWritten += chunk.size();
        },
        [this, part, bytesWritten, writeFailed, targetPath, partPath, gen](
            int status, const QString &, const QByteArray &, const QString &transport) {
            m_videoDownloadHttpId = 0;
            if (part->isOpen()) {
                part->flush();
                part->close();
            }
            if (gen != m_videoDownloadGen) {
                QFile::remove(partPath);
                return;
            }
            m_videoDownloading = false;
            m_downloadingVideoId.clear();
            if (*writeFailed) {
                QFile::remove(partPath);
                setStatus(tr("Could not save video."));
                emit playbackChanged();
                return;
            }
            if (status < 200 || status >= 300 || *bytesWritten <= 0) {
                QFile::remove(partPath);
                setStatus(transport.isEmpty() ? tr("Could not download video.") : transport);
                emit playbackChanged();
                return;
            }
            QFile::remove(targetPath);
            if (!QFile::rename(partPath, targetPath)) {
                QFile::remove(partPath);
                setStatus(tr("Could not save video."));
                emit playbackChanged();
                return;
            }
            refreshVideoFlags();
            setStatus(tr("Video saved offline."));
            emit playbackChanged();
            if (m_page == QLatin1String("videos"))
                rebuild();
        },
        {}, {}, false);
}

void Backend::deleteDownloadedVideo(const QString &videoId) {
    const QString path = localVideoPath(videoId);
    if (path.isEmpty())
        return;
    QFile::remove(path);
    QFile::remove(path + QStringLiteral(".part"));
    QFile::remove(path + QStringLiteral(".part.mp4"));
    refreshVideoFlags();
    setStatus(tr("Removed offline video."));
    emit playbackChanged();
    if (m_page == QLatin1String("videos"))
        rebuild();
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

    // Play downloaded offline file directly, skipping network extraction.
    const QString offlinePath = localVideoPath(youtube);
    const QFileInfo offlineInfo(offlinePath);
    if (!offlinePath.isEmpty() && offlineInfo.exists() && offlineInfo.size() > 0) {
        ResolvedVideo localRes;
        localRes.ok = true;
        localRes.id = youtube;
        localRes.title = saved.value(QStringLiteral("title")).toString(id);
        localRes.author = saved.value(QStringLiteral("author")).toString();
        localRes.channelId = saved.value(QStringLiteral("channelId")).toString();
        localRes.durationMs = qint64(saved.value(QStringLiteral("durationMs")).toDouble());
        localRes.muxed = true;
        localRes.videoUrl = QUrl::fromLocalFile(offlinePath).toString();
        localRes.audioUrl = localRes.videoUrl;
        localRes.videoType = QStringLiteral("video/mp4");
        localRes.audioType = QStringLiteral("video/mp4");
        m_resolvedVideo = localRes;
        m_videoId = id;
        m_videoAudioOnly = false;
        m_videoQuality = QStringLiteral("Offline");
        m_captionCues.clear();
        m_videoCaptionLang.clear();
        m_activeCaptionText.clear();
        m_sponsorSegments.clear();
        m_skippedSponsorIndices.clear();
        startVideoPlayback(videoResumeMs(m_doc, id), true);
        return;
    }

    setStatus(tr("Opening the video…"));
    if (useLocalVideoExtraction()) {
        const QString ytdlp = VideoExtractor::findYtDlpExecutable();
        if (!ytdlp.isEmpty()) {
            auto *proc = new QProcess(this);
            m_ytDlpResolveProc = proc;
            auto handled = std::make_shared<bool>(false);
            auto *timer = new QTimer(proc);
            timer->setSingleShot(true);
            connect(timer, &QTimer::timeout, proc, [proc] { proc->kill(); });
            timer->start(20000);
            connect(proc, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished), this,
                    [this, proc, timer, handled, id, youtube, gen](int exitCode, QProcess::ExitStatus exitStatus) {
                        if (*handled)
                            return;
                        *handled = true;
                        timer->stop();
                        proc->disconnect(this);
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
            connect(proc, &QProcess::errorOccurred, this,
                    [this, proc, timer, handled, id, youtube, gen](QProcess::ProcessError) {
                        if (*handled)
                            return;
                        *handled = true;
                        timer->stop();
                        proc->disconnect(this);
                        if (m_ytDlpResolveProc == proc)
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
    std::weak_ptr<std::function<void(int)>> weakStep = step;
    *step = [this, id, youtubeId, gen, attempts, weakStep](int index) {
        if (gen != m_videoResolveGen)
            return;
        if (index >= attempts.size()) {
            resolveVideoWorker(id, youtubeId, gen);
            return;
        }
        auto nextStep = weakStep.lock();
        if (!nextStep)
            return;
        const auto &req = attempts.at(index);
        m_http.request(QStringLiteral("POST"), req.url, req.body, {}, QByteArrayLiteral("application/json"), 15000,
                       nullptr,
                       [this, id, gen, index, nextStep](int status, const QString &, const QByteArray &payload,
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
                           (*nextStep)(index + 1);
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
        if (!resolved.channelId.isEmpty())
            video.insert(QStringLiteral("channelId"), resolved.channelId);
        if (resolved.durationMs > 0)
            video.insert(QStringLiteral("durationMs"), double(resolved.durationMs));
        list.append(video);
    }
    videos.insert(QStringLiteral("videos"), list);
    auto next = m_doc;
    next.insert(QStringLiteral("videos"), videos);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));

    m_resolvedVideo = resolved;
    const bool sameVideo = (m_videoId == id);
    m_videoId = id;
    if (!sameVideo)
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

    m_captionCues.clear();
    m_videoCaptionLang.clear();
    m_activeCaptionText.clear();
    m_sponsorSegments.clear();
    m_skippedSponsorIndices.clear();

    if (captionsEnabled() && !resolved.captionTracks.isEmpty()) {
        if (const VideoCaptionTrack *track = pickPreferredCaptionTrack(resolved.captionTracks, {})) {
            m_videoCaptionLang = track->languageCode;
            fetchCaptionTrack(*track);
        }
    }

    const QString yt = youtubeIdOf(resolved.id.isEmpty() ? id : resolved.id);
    if (sponsorBlockEnabled() && !yt.isEmpty())
        fetchSponsorBlockSegments(yt);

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
    refreshVideoFlags();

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
        emit playbackPositionChanged();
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
        emit playbackPositionChanged();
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
    emit playbackPositionChanged();
    scheduleBar();
    setStatus(tr("Audio only."));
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
    m_captionCues.clear();
    m_videoCaptionLang.clear();
    m_activeCaptionText.clear();
    m_sponsorSegments.clear();
    m_skippedSponsorIndices.clear();
    m_videoHasPicture = false;
    m_videoAudioOnly = false;
    m_videoPoppedOut = false;
    m_nowPlaying.clear();
    refreshVideoFlags();
    m_lastVideoVisible = videoVisible();
    m_lastVideoFloating = videoFloatingActive();
    emit playbackChanged();
    emit playbackPositionChanged();
    scheduleBar();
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
            auto handled = std::make_shared<bool>(false);
            auto *timer = new QTimer(proc);
            timer->setSingleShot(true);
            connect(timer, &QTimer::timeout, proc, [proc] { proc->kill(); });
            timer->start(20000);
            connect(proc, QOverload<int, QProcess::ExitStatus>::of(&QProcess::finished), this,
                    [this, proc, timer, handled, trimmed, gen](int exitCode, QProcess::ExitStatus exitStatus) {
                        if (*handled)
                            return;
                        *handled = true;
                        timer->stop();
                        proc->disconnect(this);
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
            connect(proc, &QProcess::errorOccurred, this,
                    [this, proc, timer, handled, trimmed, gen](QProcess::ProcessError) {
                        if (*handled)
                            return;
                        *handled = true;
                        timer->stop();
                        proc->disconnect(this);
                        if (m_ytDlpSearchProc == proc)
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
