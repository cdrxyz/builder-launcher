#include "video_extractor.h"

#include "library.h"

#include <QJsonArray>
#include <QJsonDocument>
#include <QMap>
#include <QRegularExpression>
#include <QSet>
#include <QStandardPaths>
#include <algorithm>
#include <cmath>

namespace {

constexpr const char *kPlayerKey = "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w";
constexpr const char *kAndroidVrUa =
    "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
constexpr const char *kAndroidUa = "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip";
constexpr const char *kIosUa = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_1 like Mac OS X)";
constexpr const char *kWebUa =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

QString cleanBase(QString base) {
    base = base.trimmed();
    while (base.endsWith(QLatin1Char('/')))
        base.chop(1);
    return base.isEmpty() ? QStringLiteral("https://www.youtube.com") : base;
}

QString resolveRelativeUrl(const QString &raw, const QString &apiBase) {
    const QString trimmed = raw.trimmed();
    if (trimmed.isEmpty())
        return {};
    if (trimmed.startsWith(QLatin1Char('/'))) {
        QString base = apiBase.trimmed();
        while (base.endsWith(QLatin1Char('/')))
            base.chop(1);
        return base + trimmed;
    }
    return trimmed;
}

QString mimeBase(const QString &mimeType) {
    return mimeType.section(QLatin1Char(';'), 0, 0).trimmed().toLower();
}

qint64 parseTimestampMs(const QString &raw) {
    const QStringList parts = raw.trimmed().split(QLatin1Char(':'));
    if (parts.size() < 2 || parts.size() > 3)
        return -1;
    qint64 nums[3] = {0, 0, 0};
    for (int i = 0; i < parts.size(); ++i) {
        bool ok = false;
        nums[i] = parts.at(i).toLongLong(&ok);
        if (!ok || nums[i] < 0)
            return -1;
    }
    if (parts.size() == 2) {
        if (nums[1] >= 60)
            return -1;
        return (nums[0] * 60 + nums[1]) * 1000;
    }
    if (nums[1] >= 60 || nums[2] >= 60)
        return -1;
    return (nums[0] * 3600 + nums[1] * 60 + nums[2]) * 1000;
}

QString textOfNode(const QJsonValue &val) {
    if (val.isString())
        return val.toString().trimmed();
    if (!val.isObject())
        return {};
    const auto obj = val.toObject();
    if (obj.value(QStringLiteral("simpleText")).isString())
        return obj.value(QStringLiteral("simpleText")).toString().trimmed();
    const auto runs = obj.value(QStringLiteral("runs")).toArray();
    if (!runs.isEmpty()) {
        QString out;
        for (const auto &run : runs)
            out += run.toObject().value(QStringLiteral("text")).toString();
        return out.trimmed();
    }
    return {};
}

QString bestThumbnail(const QJsonArray &thumbs) {
    QString bestUrl;
    qint64 bestArea = -1;
    for (const auto &val : thumbs) {
        const auto obj = val.toObject();
        const QString url = obj.value(QStringLiteral("url")).toString().trimmed();
        if (url.isEmpty())
            continue;
        const qint64 area = qint64(obj.value(QStringLiteral("width")).toDouble()) *
                            qint64(obj.value(QStringLiteral("height")).toDouble());
        if (area >= bestArea) {
            bestArea = area;
            bestUrl = url;
        }
    }
    return bestUrl;
}

int codecRank(const QString &mimeOrExt, const QString &vcodec) {
    const QString combined = (mimeOrExt + QLatin1Char(' ') + vcodec).toLower();
    if (combined.contains(QLatin1String("av01")) || combined.contains(QLatin1String("av1")))
        return 1;
    const bool isMp4 = combined.contains(QLatin1String("video/mp4")) || combined.contains(QLatin1String("mp4"));
    if (isMp4 && (combined.contains(QLatin1String("avc1")) || combined.contains(QLatin1String("h264"))))
        return 4;
    if (isMp4)
        return 3;
    if (combined.contains(QLatin1String("webm")) &&
        (combined.contains(QLatin1String("vp9")) || combined.contains(QLatin1String("vp8"))))
        return 2;
    return 1;
}

int heightOfFormat(const QJsonObject &fmt) {
    const int h = qRound(fmt.value(QStringLiteral("height")).toDouble());
    if (h > 0)
        return h;
    const QString label = fmt.value(QStringLiteral("qualityLabel")).toString(
        fmt.value(QStringLiteral("format_note")).toString(fmt.value(QStringLiteral("quality")).toString()));
    static const QRegularExpression re(QStringLiteral("(\\d{3,4})p"), QRegularExpression::CaseInsensitiveOption);
    const auto match = re.match(label);
    return match.hasMatch() ? match.captured(1).toInt() : 0;
}

void pickDefaultQuality(ResolvedVideo &res) {
    if (res.qualities.isEmpty())
        return;
    // Prefer the highest quality up to 1080p (falls back to first available if only higher exists).
    const VideoQuality *chosen = &res.qualities.first();
    for (const auto &q : res.qualities) {
        if (q.height <= 1080) {
            chosen = &q;
            break;
        }
    }
    res.videoUrl = chosen->videoUrl;
    res.videoType = chosen->videoType;
    res.muxed = chosen->muxed;
    if (!chosen->audioUrl.isEmpty()) {
        res.audioUrl = chosen->audioUrl;
        res.audioType = chosen->audioType;
    }
}

bool isPublicYtDlpProtocol(const QString &proto) {
    const QString p = proto.trimmed().toLower();
    return p.isEmpty() || p == QLatin1String("https") || p == QLatin1String("http");
}

QString publicReason(const QString &raw) {
    const QString text = raw.trimmed();
    static const QRegularExpression botRe(QStringLiteral("sign in|not a bot"), QRegularExpression::CaseInsensitiveOption);
    if (text.isEmpty() || botRe.match(text).hasMatch())
        return QStringLiteral("Could not play that video.");
    return text;
}

void walkSearchNode(const QJsonValue &node, QVector<VideoSearchHit> &results, QSet<QString> &seen) {
    if (results.size() >= 15)
        return;
    if (node.isArray()) {
        const auto arr = node.toArray();
        for (const auto &item : arr) {
            walkSearchNode(item, results, seen);
            if (results.size() >= 15)
                return;
        }
        return;
    }
    if (!node.isObject())
        return;
    const auto obj = node.toObject();
    if (obj.value(QStringLiteral("videoRenderer")).isObject()) {
        const auto v = obj.value(QStringLiteral("videoRenderer")).toObject();
        const QString id = v.value(QStringLiteral("videoId")).toString().trimmed();
        bool isAd = v.value(QStringLiteral("isAd")).toBool();
        if (!isAd) {
            static const QRegularExpression adRe(QStringLiteral("ad|sponsored"), QRegularExpression::CaseInsensitiveOption);
            for (const auto &b : v.value(QStringLiteral("badges")).toArray()) {
                const QString label = textOfNode(b.toObject().value(QStringLiteral("metadataBadgeRenderer")).toObject().value(QStringLiteral("label")));
                if (adRe.match(label).hasMatch()) {
                    isAd = true;
                    break;
                }
            }
        }
        static const QRegularExpression idRe(QStringLiteral("^[A-Za-z0-9_-]{11}$"));
        if (!isAd && idRe.match(id).hasMatch() && !seen.contains(id)) {
            const QString title = textOfNode(v.value(QStringLiteral("title")));
            if (!title.isEmpty()) {
                seen.insert(id);
                const QString lengthText = textOfNode(v.value(QStringLiteral("lengthText")));
                const qint64 parsedMs = lengthText.isEmpty() ? 0 : parseTimestampMs(lengthText);
                QString author = textOfNode(v.value(QStringLiteral("ownerText")));
                if (author.isEmpty())
                    author = textOfNode(v.value(QStringLiteral("longBylineText")));
                if (author.isEmpty())
                    author = textOfNode(v.value(QStringLiteral("shortBylineText")));
                VideoSearchHit hit;
                hit.id = id;
                hit.url = QStringLiteral("https://www.youtube.com/watch?v=") + id;
                hit.title = title;
                hit.author = author;
                hit.durationMs = parsedMs > 0 ? parsedMs : 0;
                hit.thumbnailUrl = bestThumbnail(v.value(QStringLiteral("thumbnail")).toObject().value(QStringLiteral("thumbnails")).toArray());
                results.append(hit);
            }
        }
    }
    static const QRegularExpression skipKeys(
        QStringLiteral("^(adSlot|promoted|displayAd|searchPyv|reelShelf|reelItem|shortsLockup|inFeedAd|merchandiseShelf)"),
        QRegularExpression::CaseInsensitiveOption);
    for (auto it = obj.constBegin(); it != obj.constEnd(); ++it) {
        if (it.key() == QLatin1String("videoRenderer") || skipKeys.match(it.key()).hasMatch())
            continue;
        if (it.value().isObject() || it.value().isArray())
            walkSearchNode(it.value(), results, seen);
        if (results.size() >= 15)
            return;
    }
}

} // namespace

namespace VideoExtractor {

QString findYtDlpExecutable() {
    return QStandardPaths::findExecutable(QStringLiteral("yt-dlp"));
}

QString formatDurationClock(qint64 ms) {
    if (ms <= 0)
        return {};
    const qint64 seconds = ms / 1000;
    if (seconds >= 3600) {
        return QStringLiteral("%1:%2:%3")
            .arg(seconds / 3600)
            .arg((seconds % 3600) / 60, 2, 10, QLatin1Char('0'))
            .arg(seconds % 60, 2, 10, QLatin1Char('0'));
    }
    return QStringLiteral("%1:%2").arg(seconds / 60).arg(seconds % 60, 2, 10, QLatin1Char('0'));
}

QVector<VideoChapter> parseVideoChapters(const QString &description, qint64 durationMs) {
    if (description.isEmpty())
        return {};
    static const QRegularExpression leading(
        QStringLiteral("^\\s*(?:[-–—•*]|\\d+[.)])?\\s*[\\[(]?(\\d{1,2}:\\d{2}(?::\\d{2})?)[\\])]?\\s*(?:[-–—:|]\\s*)?(.+?)\\s*$"));
    static const QRegularExpression trailing(
        QStringLiteral("^\\s*(?:[-–—•*]|\\d+[.)])?\\s*(.+?)\\s*(?:[-–—:|]\\s*[\\[(]?(\\d{1,2}:\\d{2}(?::\\d{2})?)[\\])]?|[\\[(](\\d{1,2}:\\d{2}(?::\\d{2})?)[\\])])\\s*$"));
    static const QRegularExpression trimLead(QStringLiteral("^[-–—:|•*\\s]+"));
    static const QRegularExpression trimTrail(QStringLiteral("[-–—:|\\s]+$"));

    QMap<qint64, QString> byStart;
    const QStringList lines = description.split(QRegularExpression(QStringLiteral("\\r?\\n")));
    for (const QString &rawLine : lines) {
        const QString trimmed = rawLine.trimmed();
        if (trimmed.isEmpty())
            continue;
        QString ts;
        QString title;
        const auto mLead = leading.match(trimmed);
        if (mLead.hasMatch()) {
            ts = mLead.captured(1);
            title = mLead.captured(2);
        } else {
            const auto mTrail = trailing.match(trimmed);
            if (mTrail.hasMatch()) {
                title = mTrail.captured(1);
                ts = !mTrail.captured(2).isEmpty() ? mTrail.captured(2) : mTrail.captured(3);
            }
        }
        if (ts.isEmpty())
            continue;
        const qint64 startMs = parseTimestampMs(ts);
        if (startMs < 0)
            continue;
        if (durationMs > 0 && startMs > 0 && startMs >= durationMs)
            continue;
        QString cleanTitle = title;
        cleanTitle.remove(trimLead);
        cleanTitle.remove(trimTrail);
        cleanTitle = cleanTitle.trimmed();
        if (cleanTitle.isEmpty())
            continue;
        if (!byStart.contains(startMs))
            byStart.insert(startMs, cleanTitle);
    }
    QVector<VideoChapter> out;
    out.reserve(byStart.size());
    for (auto it = byStart.constBegin(); it != byStart.constEnd(); ++it)
        out.append(VideoChapter{it.value(), it.key()});
    return out;
}

ResolvedVideo parseYtDlpInfo(const QByteArray &jsonBytes) {
    ResolvedVideo res;
    const auto doc = QJsonDocument::fromJson(jsonBytes);
    if (!doc.isObject()) {
        res.reason = QStringLiteral("Invalid yt-dlp response.");
        return res;
    }
    const auto obj = doc.object();
    res.id = obj.value(QStringLiteral("id")).toString().trimmed();
    res.title = obj.value(QStringLiteral("title")).toString(QStringLiteral("Video")).trimmed();
    if (res.title.isEmpty())
        res.title = QStringLiteral("Video");
    res.author = obj.value(QStringLiteral("uploader")).toString().trimmed();
    if (res.author.isEmpty())
        res.author = obj.value(QStringLiteral("channel")).toString().trimmed();
    if (res.author.isEmpty())
        res.author = obj.value(QStringLiteral("creator")).toString().trimmed();
    const double seconds = obj.value(QStringLiteral("duration")).toDouble();
    if (std::isfinite(seconds) && seconds > 0)
        res.durationMs = qRound64(seconds * 1000.0);
    res.description = obj.value(QStringLiteral("description")).toString();
    res.thumbnailUrl = obj.value(QStringLiteral("thumbnail")).toString().trimmed();
    if (res.thumbnailUrl.isEmpty())
        res.thumbnailUrl = bestThumbnail(obj.value(QStringLiteral("thumbnails")).toArray());

    const auto rawChapters = obj.value(QStringLiteral("chapters")).toArray();
    for (const auto &chVal : rawChapters) {
        const auto chObj = chVal.toObject();
        const QString chTitle = chObj.value(QStringLiteral("title")).toString().trimmed();
        const double startSec = chObj.value(QStringLiteral("start_time")).toDouble(-1.0);
        if (!chTitle.isEmpty() && std::isfinite(startSec) && startSec >= 0)
            res.chapters.append(VideoChapter{chTitle, qRound64(startSec * 1000.0)});
    }
    std::stable_sort(res.chapters.begin(), res.chapters.end(),
                     [](const VideoChapter &a, const VideoChapter &b) { return a.startMs < b.startMs; });
    if (res.chapters.isEmpty())
        res.chapters = parseVideoChapters(res.description, res.durationMs);

    const auto formats = obj.value(QStringLiteral("formats")).toArray();

    // 1. Find best direct audio stream (preferring m4a / mp4a / audio/mp4).
    QString bestAudioUrl;
    QString bestAudioType;
    int bestAudioRank = -1;
    double bestAudioBitrate = -1.0;

    for (const auto &val : formats) {
        const auto fmt = val.toObject();
        const QString url = fmt.value(QStringLiteral("url")).toString().trimmed();
        if (url.isEmpty())
            continue;
        if (!isPublicYtDlpProtocol(fmt.value(QStringLiteral("protocol")).toString()))
            continue;
        const QString vcodec = fmt.value(QStringLiteral("vcodec")).toString().trimmed().toLower();
        const QString acodec = fmt.value(QStringLiteral("acodec")).toString().trimmed().toLower();
        const QString ext = fmt.value(QStringLiteral("ext")).toString().trimmed().toLower();
        if (ext == QLatin1String("mhtml") || vcodec != QLatin1String("none") || acodec.isEmpty() ||
            acodec == QLatin1String("none"))
            continue;
        const bool isMp4Audio = ext == QLatin1String("m4a") || ext == QLatin1String("mp4") ||
                                acodec.startsWith(QLatin1String("mp4a"));
        const int rank = isMp4Audio ? 2 : 1;
        const double br = fmt.value(QStringLiteral("abr")).toDouble(fmt.value(QStringLiteral("tbr")).toDouble(0.0));
        if (rank > bestAudioRank || (rank == bestAudioRank && br > bestAudioBitrate)) {
            bestAudioRank = rank;
            bestAudioBitrate = br;
            bestAudioUrl = url;
            bestAudioType = isMp4Audio ? QStringLiteral("audio/mp4") : QStringLiteral("audio/") + (ext.isEmpty() ? QStringLiteral("webm") : ext);
        }
    }

    // 2. Group video streams by height (preferring H.264/MP4, then muxed, then bitrate).
    struct Candidate {
        int rank = 0;
        double bitrate = 0;
        VideoQuality entry;
    };
    QMap<int, Candidate> byHeight;

    for (const auto &val : formats) {
        const auto fmt = val.toObject();
        const QString url = fmt.value(QStringLiteral("url")).toString().trimmed();
        if (url.isEmpty())
            continue;
        if (!isPublicYtDlpProtocol(fmt.value(QStringLiteral("protocol")).toString()))
            continue;
        const QString ext = fmt.value(QStringLiteral("ext")).toString().trimmed().toLower();
        const QString vcodec = fmt.value(QStringLiteral("vcodec")).toString().trimmed().toLower();
        const QString acodec = fmt.value(QStringLiteral("acodec")).toString().trimmed().toLower();
        if (ext == QLatin1String("mhtml") || vcodec.isEmpty() || vcodec == QLatin1String("none"))
            continue;
        const int height = heightOfFormat(fmt);
        if (height <= 0)
            continue;
        const bool muxed = !acodec.isEmpty() && acodec != QLatin1String("none");
        if (!muxed && bestAudioUrl.isEmpty())
            continue;
        const QString videoType = ext == QLatin1String("mp4") ? QStringLiteral("video/mp4")
                                  : ext == QLatin1String("webm") ? QStringLiteral("video/webm")
                                                                 : QStringLiteral("video/") + ext;
        const int rank = codecRank(videoType, vcodec);
        const double br = fmt.value(QStringLiteral("vbr")).toDouble(fmt.value(QStringLiteral("tbr")).toDouble(0.0));

        const auto existing = byHeight.constFind(height);
        const bool better = existing == byHeight.constEnd() || rank > existing->rank ||
                            (rank == existing->rank && muxed && !existing->entry.muxed) ||
                            (rank == existing->rank && muxed == existing->entry.muxed && br > existing->bitrate);
        if (better) {
            Candidate c;
            c.rank = rank;
            c.bitrate = br;
            c.entry.label = QStringLiteral("%1p").arg(height);
            c.entry.height = height;
            c.entry.videoUrl = url;
            c.entry.audioUrl = muxed ? url : bestAudioUrl;
            c.entry.muxed = muxed;
            c.entry.videoType = videoType;
            c.entry.audioType = muxed ? videoType : bestAudioType;
            byHeight.insert(height, c);
        }
    }

    // Sort heights descending (1080p, 720p, 480p, 360p, ...).
    QList<int> heights = byHeight.keys();
    std::sort(heights.begin(), heights.end(), std::greater<int>());
    for (int h : heights)
        res.qualities.append(byHeight.value(h).entry);

    res.audioUrl = bestAudioUrl;
    res.audioType = bestAudioType;
    pickDefaultQuality(res);

    if (res.videoUrl.isEmpty() && res.audioUrl.isEmpty()) {
        const QString directUrl = obj.value(QStringLiteral("url")).toString().trimmed();
        if (!directUrl.isEmpty()) {
            res.videoUrl = directUrl;
            res.audioUrl = directUrl;
            res.muxed = true;
            res.videoType = QStringLiteral("video/mp4");
            res.audioType = QStringLiteral("video/mp4");
        }
    }

    if (res.videoUrl.isEmpty() && res.audioUrl.isEmpty()) {
        res.reason = QStringLiteral("No playable stream.");
        return res;
    }
    res.ok = true;
    return res;
}

QVector<VideoSearchHit> parseYtDlpSearch(const QByteArray &jsonBytes) {
    QVector<VideoSearchHit> results;
    const auto doc = QJsonDocument::fromJson(jsonBytes);
    if (!doc.isObject())
        return results;
    const auto entries = doc.object().value(QStringLiteral("entries")).toArray();
    QSet<QString> seen;
    for (const auto &val : entries) {
        if (results.size() >= 15)
            break;
        const auto obj = val.toObject();
        QString id = obj.value(QStringLiteral("id")).toString().trimmed();
        if (id.isEmpty())
            id = youtubeIdOf(obj.value(QStringLiteral("url")).toString());
        if (id.isEmpty() || seen.contains(id))
            continue;
        const QString title = obj.value(QStringLiteral("title")).toString().trimmed();
        if (title.isEmpty())
            continue;
        seen.insert(id);
        VideoSearchHit hit;
        hit.id = id;
        hit.url = QStringLiteral("https://www.youtube.com/watch?v=") + id;
        hit.title = title;
        hit.author = obj.value(QStringLiteral("uploader")).toString().trimmed();
        if (hit.author.isEmpty())
            hit.author = obj.value(QStringLiteral("channel")).toString().trimmed();
        const double dur = obj.value(QStringLiteral("duration")).toDouble();
        hit.durationMs = (std::isfinite(dur) && dur > 0) ? qRound64(dur * 1000.0) : 0;
        hit.thumbnailUrl = obj.value(QStringLiteral("thumbnail")).toString().trimmed();
        if (hit.thumbnailUrl.isEmpty())
            hit.thumbnailUrl = bestThumbnail(obj.value(QStringLiteral("thumbnails")).toArray());
        results.append(hit);
    }
    return results;
}

QVector<InnerTubeRequest> innerTubePlayerAttempts(const QString &videoId, const QString &baseUrl) {
    const QString root = cleanBase(baseUrl);
    const QUrl endpoint(root + QStringLiteral("/youtubei/v1/player?key=") + QLatin1String(kPlayerKey) +
                        QStringLiteral("&prettyPrint=false"));

    auto makeReq = [&](const QString &name, const QString &ua, const QJsonObject &clientObj) {
        QJsonObject context;
        context.insert(QStringLiteral("client"), clientObj);
        QJsonObject payload;
        payload.insert(QStringLiteral("context"), context);
        payload.insert(QStringLiteral("videoId"), videoId);
        payload.insert(QStringLiteral("contentCheckOk"), true);
        payload.insert(QStringLiteral("racyCheckOk"), true);
        return InnerTubeRequest{name, endpoint, ua, QJsonDocument(payload).toJson(QJsonDocument::Compact)};
    };

    QJsonObject vr;
    vr.insert(QStringLiteral("clientName"), QStringLiteral("ANDROID_VR"));
    vr.insert(QStringLiteral("clientVersion"), QStringLiteral("1.60.19"));
    vr.insert(QStringLiteral("deviceMake"), QStringLiteral("Oculus"));
    vr.insert(QStringLiteral("deviceModel"), QStringLiteral("Quest 3"));
    vr.insert(QStringLiteral("osName"), QStringLiteral("Android"));
    vr.insert(QStringLiteral("osVersion"), QStringLiteral("12L"));
    vr.insert(QStringLiteral("androidSdkVersion"), 32);
    vr.insert(QStringLiteral("hl"), QStringLiteral("en"));
    vr.insert(QStringLiteral("gl"), QStringLiteral("US"));

    QJsonObject android;
    android.insert(QStringLiteral("clientName"), QStringLiteral("ANDROID"));
    android.insert(QStringLiteral("clientVersion"), QStringLiteral("20.10.38"));
    android.insert(QStringLiteral("androidSdkVersion"), 34);
    android.insert(QStringLiteral("hl"), QStringLiteral("en"));
    android.insert(QStringLiteral("gl"), QStringLiteral("US"));

    QJsonObject ios;
    ios.insert(QStringLiteral("clientName"), QStringLiteral("IOS"));
    ios.insert(QStringLiteral("clientVersion"), QStringLiteral("20.10.4"));
    ios.insert(QStringLiteral("hl"), QStringLiteral("en"));
    ios.insert(QStringLiteral("gl"), QStringLiteral("US"));

    return {makeReq(QStringLiteral("ANDROID_VR"), QLatin1String(kAndroidVrUa), vr),
            makeReq(QStringLiteral("ANDROID"), QLatin1String(kAndroidUa), android),
            makeReq(QStringLiteral("IOS"), QLatin1String(kIosUa), ios)};
}

InnerTubeRequest innerTubeSearchRequest(const QString &query, const QString &baseUrl) {
    const QString root = cleanBase(baseUrl);
    const QUrl endpoint(root + QStringLiteral("/youtubei/v1/search?key=") + QLatin1String(kPlayerKey) +
                        QStringLiteral("&prettyPrint=false"));
    QJsonObject client;
    client.insert(QStringLiteral("clientName"), QStringLiteral("WEB"));
    client.insert(QStringLiteral("clientVersion"), QStringLiteral("2.20250301.00.00"));
    client.insert(QStringLiteral("hl"), QStringLiteral("en"));
    client.insert(QStringLiteral("gl"), QStringLiteral("US"));
    QJsonObject context;
    context.insert(QStringLiteral("client"), client);
    QJsonObject payload;
    payload.insert(QStringLiteral("context"), context);
    payload.insert(QStringLiteral("query"), query.trimmed());
    payload.insert(QStringLiteral("params"), QStringLiteral("EgIQAQ=="));
    return InnerTubeRequest{QStringLiteral("WEB"), endpoint, QLatin1String(kWebUa),
                            QJsonDocument(payload).toJson(QJsonDocument::Compact)};
}

ResolvedVideo parseInnerTubePlayer(const QByteArray &jsonBytes) {
    ResolvedVideo res;
    const auto doc = QJsonDocument::fromJson(jsonBytes);
    if (!doc.isObject()) {
        res.reason = QStringLiteral("Could not play that video.");
        return res;
    }
    const auto player = doc.object();
    const auto playability = player.value(QStringLiteral("playabilityStatus")).toObject();
    if (playability.value(QStringLiteral("status")).toString() != QLatin1String("OK")) {
        res.reason = publicReason(playability.value(QStringLiteral("reason")).toString());
        return res;
    }

    const auto details = player.value(QStringLiteral("videoDetails")).toObject();
    const auto streaming = player.value(QStringLiteral("streamingData")).toObject();

    QVector<QJsonObject> allFormats;
    for (const auto &v : streaming.value(QStringLiteral("formats")).toArray())
        allFormats.append(v.toObject());
    for (const auto &v : streaming.value(QStringLiteral("adaptiveFormats")).toArray())
        allFormats.append(v.toObject());

    QVector<QJsonObject> playable;
    for (const auto &f : allFormats) {
        if (!f.value(QStringLiteral("url")).toString().trimmed().isEmpty() &&
            f.value(QStringLiteral("signatureCipher")).toString().isEmpty() &&
            f.value(QStringLiteral("cipher")).toString().isEmpty()) {
            playable.append(f);
        }
    }

    QString bestAudioUrl;
    QString bestAudioType;
    int bestAudioRank = -1;
    qint64 bestAudioBitrate = -1;
    for (const auto &f : playable) {
        const QString m = mimeBase(f.value(QStringLiteral("mimeType")).toString());
        if (!m.startsWith(QLatin1String("audio/")))
            continue;
        const int rank = m == QLatin1String("audio/mp4") ? 2 : 1;
        const qint64 br = qint64(f.value(QStringLiteral("bitrate")).toDouble());
        if (rank > bestAudioRank || (rank == bestAudioRank && br > bestAudioBitrate)) {
            bestAudioRank = rank;
            bestAudioBitrate = br;
            bestAudioUrl = f.value(QStringLiteral("url")).toString().trimmed();
            bestAudioType = m;
        }
    }

    struct Candidate {
        int rank = 0;
        qint64 bitrate = 0;
        VideoQuality entry;
    };
    QMap<int, Candidate> byHeight;
    static const QRegularExpression muxedAudioRe(QStringLiteral("mp4a|opus"), QRegularExpression::CaseInsensitiveOption);

    for (const auto &f : playable) {
        const QString fullMime = f.value(QStringLiteral("mimeType")).toString();
        const QString m = mimeBase(fullMime);
        if (!m.startsWith(QLatin1String("video/")))
            continue;
        const int height = heightOfFormat(f);
        if (height <= 0)
            continue;
        const bool muxed = muxedAudioRe.match(fullMime).hasMatch();
        if (!muxed && bestAudioUrl.isEmpty())
            continue;
        const int rank = codecRank(fullMime, {});
        const qint64 br = qint64(f.value(QStringLiteral("bitrate")).toDouble());
        const auto existing = byHeight.constFind(height);
        const bool better = existing == byHeight.constEnd() || rank > existing->rank ||
                            (rank == existing->rank && muxed && !existing->entry.muxed) ||
                            (rank == existing->rank && muxed == existing->entry.muxed && br > existing->bitrate);
        if (better) {
            Candidate c;
            c.rank = rank;
            c.bitrate = br;
            c.entry.label = QStringLiteral("%1p").arg(height);
            c.entry.height = height;
            c.entry.videoUrl = f.value(QStringLiteral("url")).toString().trimmed();
            c.entry.audioUrl = muxed ? c.entry.videoUrl : bestAudioUrl;
            c.entry.muxed = muxed;
            c.entry.videoType = m;
            c.entry.audioType = muxed ? m : bestAudioType;
            byHeight.insert(height, c);
        }
    }

    QList<int> heights = byHeight.keys();
    std::sort(heights.begin(), heights.end(), std::greater<int>());
    for (int h : heights)
        res.qualities.append(byHeight.value(h).entry);

    res.id = details.value(QStringLiteral("videoId")).toString().trimmed();
    res.title = details.value(QStringLiteral("title")).toString(QStringLiteral("Video")).trimmed();
    if (res.title.isEmpty())
        res.title = QStringLiteral("Video");
    res.author = details.value(QStringLiteral("author")).toString().trimmed();
    const double seconds = details.value(QStringLiteral("lengthSeconds")).toString().toDouble();
    if (std::isfinite(seconds) && seconds > 0)
        res.durationMs = qRound64(seconds * 1000.0);
    res.description = details.value(QStringLiteral("shortDescription")).toString();
    res.thumbnailUrl = bestThumbnail(details.value(QStringLiteral("thumbnail")).toObject().value(QStringLiteral("thumbnails")).toArray());
    res.chapters = parseVideoChapters(res.description, res.durationMs);
    res.audioUrl = bestAudioUrl;
    res.audioType = bestAudioType;
    pickDefaultQuality(res);

    if (res.videoUrl.isEmpty() && res.audioUrl.isEmpty()) {
        res.reason = QStringLiteral("No playable stream.");
        return res;
    }
    res.ok = true;
    return res;
}

QVector<VideoSearchHit> parseInnerTubeSearch(const QByteArray &jsonBytes) {
    QVector<VideoSearchHit> results;
    const auto doc = QJsonDocument::fromJson(jsonBytes);
    if (!doc.isObject())
        return results;
    QSet<QString> seen;
    walkSearchNode(doc.object(), results, seen);
    return results;
}

ResolvedVideo parseWorkerVideoResponse(const QJsonObject &body, const QString &apiBase) {
    ResolvedVideo res;
    res.id = body.value(QStringLiteral("id")).toString().trimmed();
    res.title = body.value(QStringLiteral("title")).toString().trimmed();
    res.author = body.value(QStringLiteral("author")).toString().trimmed();
    res.durationMs = qMax<qint64>(0, qint64(body.value(QStringLiteral("durationMs")).toDouble()));
    res.description = body.value(QStringLiteral("description")).toString();
    res.thumbnailUrl = body.value(QStringLiteral("thumbnailUrl")).toString().trimmed();
    res.videoUrl = resolveRelativeUrl(body.value(QStringLiteral("videoUrl")).toString(), apiBase);
    res.videoType = body.value(QStringLiteral("videoType")).toString();
    res.audioUrl = resolveRelativeUrl(body.value(QStringLiteral("audioUrl")).toString(), apiBase);
    res.audioType = body.value(QStringLiteral("audioType")).toString();
    res.muxed = body.value(QStringLiteral("muxed")).toBool();

    for (const auto &chVal : body.value(QStringLiteral("chapters")).toArray()) {
        const auto chObj = chVal.toObject();
        const QString title = chObj.value(QStringLiteral("title")).toString().trimmed();
        const qint64 startMs = qMax<qint64>(0, qint64(chObj.value(QStringLiteral("startMs")).toDouble()));
        if (!title.isEmpty())
            res.chapters.append(VideoChapter{title, startMs});
    }
    if (res.chapters.isEmpty() && !res.description.isEmpty())
        res.chapters = parseVideoChapters(res.description, res.durationMs);

    for (const auto &qVal : body.value(QStringLiteral("qualities")).toArray()) {
        const auto qObj = qVal.toObject();
        VideoQuality q;
        q.label = qObj.value(QStringLiteral("label")).toString().trimmed();
        q.height = qObj.value(QStringLiteral("height")).toInt();
        q.videoUrl = resolveRelativeUrl(qObj.value(QStringLiteral("videoUrl")).toString(), apiBase);
        q.audioUrl = resolveRelativeUrl(qObj.value(QStringLiteral("audioUrl")).toString(), apiBase);
        q.muxed = qObj.value(QStringLiteral("muxed")).toBool();
        q.videoType = qObj.value(QStringLiteral("videoType")).toString();
        q.audioType = qObj.value(QStringLiteral("audioType")).toString();
        if (!q.label.isEmpty() && !q.videoUrl.isEmpty() && (q.muxed || !q.audioUrl.isEmpty()))
            res.qualities.append(q);
    }

    // If Worker returned qualities, pick best <= 1080p; otherwise preserve top-level videoUrl/audioUrl.
    if (!res.qualities.isEmpty())
        pickDefaultQuality(res);

    res.ok = !res.videoUrl.isEmpty() || !res.audioUrl.isEmpty();
    if (!res.ok)
        res.reason = QStringLiteral("Nothing to play.");
    return res;
}

QVector<VideoSearchHit> parseWorkerSearchResponse(const QJsonObject &body) {
    QVector<VideoSearchHit> results;
    for (const auto &val : body.value(QStringLiteral("results")).toArray()) {
        const auto obj = val.toObject();
        const QString id = obj.value(QStringLiteral("id")).toString().trimmed();
        const QString title = obj.value(QStringLiteral("title")).toString().trimmed();
        if (id.isEmpty() || title.isEmpty())
            continue;
        VideoSearchHit hit;
        hit.id = id;
        hit.url = obj.value(QStringLiteral("url")).toString().trimmed();
        if (hit.url.isEmpty())
            hit.url = QStringLiteral("https://www.youtube.com/watch?v=") + id;
        hit.title = title;
        hit.author = obj.value(QStringLiteral("author")).toString().trimmed();
        hit.durationMs = qMax<qint64>(0, qint64(obj.value(QStringLiteral("durationMs")).toDouble()));
        hit.thumbnailUrl = obj.value(QStringLiteral("thumbnailUrl")).toString().trimmed();
        results.append(hit);
    }
    return results;
}

} // namespace VideoExtractor
