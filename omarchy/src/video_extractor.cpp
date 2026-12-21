#include "video_extractor.h"

#include "library.h"

#include <QDateTime>
#include <QJsonArray>
#include <QJsonDocument>
#include <QMap>
#include <QRegularExpression>
#include <QSet>
#include <QStandardPaths>
#include <QUrlQuery>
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
    static const QRegularExpression botRe(QStringLiteral("sign in|not a bot|no longer supported"), QRegularExpression::CaseInsensitiveOption);
    if (text.isEmpty() || botRe.match(text).hasMatch())
        return QStringLiteral("Could not play that video.");
    return text;
}

inline bool isXmlWordChar(QChar ch) {
    const ushort u = ch.unicode();
    return (u >= '0' && u <= '9') || (u >= 'A' && u <= 'Z') || (u >= 'a' && u <= 'z') || u == '_';
}

QString decodeXmlEntities(QStringView text) {
    if (!text.contains(QLatin1Char('&')))
        return text.toString();
    QString out;
    out.reserve(text.size());
    qsizetype pos = 0;
    const qsizetype n = text.size();
    while (pos < n) {
        const qsizetype amp = text.indexOf(QLatin1Char('&'), pos);
        if (amp < 0) {
            out.append(text.mid(pos));
            break;
        }
        out.append(text.mid(pos, amp - pos));
        const qsizetype semi = text.indexOf(QLatin1Char(';'), amp + 1);
        if (semi > amp + 1 && semi - amp <= 12) {
            const QStringView ent = text.mid(amp + 1, semi - amp - 1);
            bool matched = true;
            if (ent == QLatin1String("amp")) {
                out.append(QLatin1Char('&'));
            } else if (ent == QLatin1String("lt")) {
                out.append(QLatin1Char('<'));
            } else if (ent == QLatin1String("gt")) {
                out.append(QLatin1Char('>'));
            } else if (ent == QLatin1String("quot")) {
                out.append(QLatin1Char('"'));
            } else if (ent == QLatin1String("apos")) {
                out.append(QLatin1Char('\''));
            } else if (ent.size() >= 3 && ent.at(0) == QLatin1Char('#') &&
                       (ent.at(1) == QLatin1Char('x') || ent.at(1) == QLatin1Char('X'))) {
                uint cp = 0;
                bool valid = true;
                for (qsizetype i = 2; i < ent.size(); ++i) {
                    const ushort u = ent.at(i).unicode();
                    uint digit = 0;
                    if (u >= '0' && u <= '9')
                        digit = u - '0';
                    else if (u >= 'a' && u <= 'f')
                        digit = 10 + (u - 'a');
                    else if (u >= 'A' && u <= 'F')
                        digit = 10 + (u - 'A');
                    else {
                        valid = false;
                        break;
                    }
                    cp = (cp << 4) | digit;
                    if (cp > 0x10ffff) {
                        valid = false;
                        break;
                    }
                }
                if (valid && cp > 0 && cp <= 0x10ffff)
                    out.append(QString::fromUcs4(reinterpret_cast<const char32_t *>(&cp), 1));
                else
                    matched = false;
            } else if (ent.size() >= 2 && ent.at(0) == QLatin1Char('#')) {
                uint cp = 0;
                bool valid = true;
                for (qsizetype i = 1; i < ent.size(); ++i) {
                    const ushort u = ent.at(i).unicode();
                    if (u < '0' || u > '9') {
                        valid = false;
                        break;
                    }
                    cp = cp * 10 + (u - '0');
                    if (cp > 0x10ffff) {
                        valid = false;
                        break;
                    }
                }
                if (valid && cp > 0 && cp <= 0x10ffff)
                    out.append(QString::fromUcs4(reinterpret_cast<const char32_t *>(&cp), 1));
                else
                    matched = false;
            } else {
                matched = false;
            }
            if (matched) {
                pos = semi + 1;
                continue;
            }
        }
        out.append(QLatin1Char('&'));
        pos = amp + 1;
    }
    return out;
}

QString stripXmlTags(QStringView raw) {
    QString out;
    out.reserve(raw.size());
    qsizetype pos = 0;
    const qsizetype n = raw.size();
    while (pos < n) {
        const qsizetype lt = raw.indexOf(QLatin1Char('<'), pos);
        if (lt < 0) {
            out.append(raw.mid(pos));
            break;
        }
        out.append(raw.mid(pos, lt - pos));
        const qsizetype gt = raw.indexOf(QLatin1Char('>'), lt + 1);
        if (gt > lt + 1) {
            pos = gt + 1;
        } else {
            out.append(QLatin1Char('<'));
            pos = lt + 1;
        }
    }
    return out;
}

QStringView xmlTagInner(QStringView xml, QLatin1String openTag, QLatin1String closeTag) {
    qsizetype pos = 0;
    const qsizetype n = xml.size();
    while (pos < n) {
        const qsizetype start = xml.indexOf(openTag, pos, Qt::CaseInsensitive);
        if (start < 0)
            return {};
        const qsizetype afterName = start + openTag.size();
        if (afterName < n && isXmlWordChar(xml.at(afterName))) {
            pos = afterName;
            continue;
        }
        const qsizetype gt = xml.indexOf(QLatin1Char('>'), afterName);
        if (gt < 0)
            return {};
        const qsizetype close = xml.indexOf(closeTag, gt + 1, Qt::CaseInsensitive);
        if (close < 0)
            return {};
        return xml.mid(gt + 1, close - (gt + 1));
    }
    return {};
}

QString xmlTagText(QStringView xml, QLatin1String openTag, QLatin1String closeTag) {
    QStringView inner = xmlTagInner(xml, openTag, closeTag);
    if (inner.isEmpty())
        return {};
    QString stripped;
    if (inner.contains(QLatin1Char('<'))) {
        stripped = stripXmlTags(inner);
        inner = stripped;
    }
    if (inner.contains(QLatin1Char('&')))
        return decodeXmlEntities(inner).trimmed();
    return inner.trimmed().toString();
}

QStringView xmlTagAttr(QStringView xml, QLatin1String openTag, QLatin1String attrName) {
    qsizetype pos = 0;
    const qsizetype n = xml.size();
    while (pos < n) {
        const qsizetype start = xml.indexOf(openTag, pos, Qt::CaseInsensitive);
        if (start < 0)
            return {};
        const qsizetype afterName = start + openTag.size();
        if (afterName < n && isXmlWordChar(xml.at(afterName))) {
            pos = afterName;
            continue;
        }
        const qsizetype gt = xml.indexOf(QLatin1Char('>'), afterName);
        if (gt < 0)
            return {};
        const QStringView attrs = xml.mid(afterName, gt - afterName);
        qsizetype apos = 0;
        const qsizetype an = attrs.size();
        while (apos < an) {
            const qsizetype idx = attrs.indexOf(attrName, apos, Qt::CaseInsensitive);
            if (idx < 0)
                break;
            if (idx > 0 && isXmlWordChar(attrs.at(idx - 1))) {
                apos = idx + 1;
                continue;
            }
            qsizetype cur = idx + attrName.size();
            while (cur < an && attrs.at(cur).isSpace())
                ++cur;
            if (cur >= an || attrs.at(cur) != QLatin1Char('=')) {
                apos = idx + 1;
                continue;
            }
            ++cur;
            while (cur < an && attrs.at(cur).isSpace())
                ++cur;
            if (cur >= an)
                break;
            const QChar quote = attrs.at(cur);
            if (quote != QLatin1Char('"') && quote != QLatin1Char('\'')) {
                apos = idx + 1;
                continue;
            }
            const qsizetype valStart = cur + 1;
            const qsizetype valEnd = attrs.indexOf(quote, valStart);
            if (valEnd >= 0)
                return attrs.mid(valStart, valEnd - valStart);
            break;
        }
        pos = gt + 1;
    }
    return {};
}

int captionExtRank(const QString &ext) {
    const QString e = ext.trimmed().toLower();
    if (e == QLatin1String("vtt"))
        return 4;
    if (e == QLatin1String("srv3"))
        return 3;
    if (e == QLatin1String("srv1"))
        return 2;
    if (e == QLatin1String("ttml"))
        return 1;
    return 0;
}

void collectYtDlpCaptions(const QJsonObject &map, bool isAuto, QVector<VideoCaptionTrack> &out, QSet<QString> &seen) {
    QStringList keys = map.keys();
    std::sort(keys.begin(), keys.end());
    const bool largeAuto = isAuto && keys.size() > 24;
    for (const QString &lang : keys) {
        const QString code = lang.trimmed();
        if (code.isEmpty())
            continue;
        const auto formats = map.value(lang).toArray();
        QString bestUrl;
        QString bestName;
        int bestRank = -1;
        for (const auto &v : formats) {
            const auto fmt = v.toObject();
            const QString url = fmt.value(QStringLiteral("url")).toString().trimmed();
            if (url.isEmpty())
                continue;
            const int rank = captionExtRank(fmt.value(QStringLiteral("ext")).toString());
            if (rank > bestRank) {
                bestRank = rank;
                bestUrl = url;
                bestName = fmt.value(QStringLiteral("name")).toString().trimmed();
            }
        }
        if (bestUrl.isEmpty())
            continue;
        if (largeAuto) {
            const bool isTranslated = bestUrl.contains(QLatin1String("tlang="), Qt::CaseInsensitive);
            const bool keepPriority = code.startsWith(QLatin1String("en"), Qt::CaseInsensitive) ||
                                      code.startsWith(QLatin1String("da"), Qt::CaseInsensitive);
            if (isTranslated && !keepPriority)
                continue;
        }
        const QString dedup = code.toLower() + (isAuto ? QStringLiteral(":auto") : QStringLiteral(":man"));
        if (seen.contains(dedup))
            continue;
        seen.insert(dedup);
        VideoCaptionTrack track;
        track.languageCode = code;
        track.name = bestName.isEmpty() ? code : bestName;
        track.url = bestUrl;
        track.isAuto = isAuto;
        out.append(track);
    }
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
    res.channelId = extractYouTubeChannelId(obj.value(QStringLiteral("channel_id")).toString());
    if (res.channelId.isEmpty())
        res.channelId = extractYouTubeChannelId(obj.value(QStringLiteral("channel_url")).toString());
    if (res.channelId.isEmpty())
        res.channelId = extractYouTubeChannelId(obj.value(QStringLiteral("uploader_url")).toString());
    QSet<QString> seenCaptions;
    collectYtDlpCaptions(obj.value(QStringLiteral("subtitles")).toObject(), false, res.captionTracks, seenCaptions);
    collectYtDlpCaptions(obj.value(QStringLiteral("automatic_captions")).toObject(), true, res.captionTracks, seenCaptions);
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

    return {makeReq(QStringLiteral("ANDROID"), QLatin1String(kAndroidUa), android),
            makeReq(QStringLiteral("IOS"), QLatin1String(kIosUa), ios),
            makeReq(QStringLiteral("ANDROID_VR"), QLatin1String(kAndroidVrUa), vr)};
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
    res.channelId = extractYouTubeChannelId(details.value(QStringLiteral("channelId")).toString());
    const auto captionTracks = player.value(QStringLiteral("captions"))
                                   .toObject()
                                   .value(QStringLiteral("playerCaptionsTracklistRenderer"))
                                   .toObject()
                                   .value(QStringLiteral("captionTracks"))
                                   .toArray();
    for (const auto &v : captionTracks) {
        const auto obj = v.toObject();
        QString url = obj.value(QStringLiteral("baseUrl")).toString().trimmed();
        if (url.isEmpty())
            url = obj.value(QStringLiteral("url")).toString().trimmed();
        if (url.isEmpty())
            continue;
        VideoCaptionTrack track;
        track.languageCode = obj.value(QStringLiteral("languageCode")).toString().trimmed();
        track.name = textOfNode(obj.value(QStringLiteral("name")));
        if (track.name.isEmpty())
            track.name = track.languageCode.isEmpty() ? QStringLiteral("Captions") : track.languageCode;
        track.url = url;
        track.isAuto = obj.value(QStringLiteral("kind")).toString().compare(QLatin1String("asr"), Qt::CaseInsensitive) == 0;
        res.captionTracks.append(track);
    }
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
    res.channelId = extractYouTubeChannelId(body.value(QStringLiteral("channelId")).toString());
    res.durationMs = qMax<qint64>(0, qint64(body.value(QStringLiteral("durationMs")).toDouble()));
    res.description = body.value(QStringLiteral("description")).toString();
    res.thumbnailUrl = body.value(QStringLiteral("thumbnailUrl")).toString().trimmed();
    res.videoUrl = resolveRelativeUrl(body.value(QStringLiteral("videoUrl")).toString(), apiBase);
    res.videoType = body.value(QStringLiteral("videoType")).toString();
    res.audioUrl = resolveRelativeUrl(body.value(QStringLiteral("audioUrl")).toString(), apiBase);
    res.audioType = body.value(QStringLiteral("audioType")).toString();
    res.muxed = body.value(QStringLiteral("muxed")).toBool();

    for (const auto &capVal : body.value(QStringLiteral("captionTracks")).toArray()) {
        const auto capObj = capVal.toObject();
        const QString url = resolveRelativeUrl(capObj.value(QStringLiteral("url")).toString(), apiBase);
        if (url.isEmpty())
            continue;
        VideoCaptionTrack track;
        track.languageCode = capObj.value(QStringLiteral("languageCode")).toString().trimmed();
        track.name = capObj.value(QStringLiteral("name")).toString().trimmed();
        if (track.name.isEmpty())
            track.name = track.languageCode.isEmpty() ? QStringLiteral("Captions") : track.languageCode;
        track.url = url;
        track.isAuto = capObj.value(QStringLiteral("isAuto")).toBool();
        res.captionTracks.append(track);
    }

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

QVector<SponsorSegment> parseSponsorBlockSegments(const QByteArray &jsonBytes) {
    QVector<SponsorSegment> segments;
    const auto doc = QJsonDocument::fromJson(jsonBytes);
    if (!doc.isArray())
        return segments;
    for (const auto &val : doc.array()) {
        const auto obj = val.toObject();
        const auto seg = obj.value(QStringLiteral("segment")).toArray();
        if (seg.size() < 2)
            continue;
        const double startSec = seg.at(0).toDouble(-1.0);
        const double endSec = seg.at(1).toDouble(-1.0);
        if (!std::isfinite(startSec) || !std::isfinite(endSec) || startSec < 0.0 || endSec <= startSec)
            continue;
        SponsorSegment item;
        item.startMs = qRound64(startSec * 1000.0);
        item.endMs = qRound64(endSec * 1000.0);
        item.category = obj.value(QStringLiteral("category")).toString(QStringLiteral("sponsor")).trimmed();
        if (item.category.isEmpty())
            item.category = QStringLiteral("sponsor");
        segments.append(item);
    }
    std::stable_sort(segments.begin(), segments.end(), [](const SponsorSegment &a, const SponsorSegment &b) {
        if (a.startMs != b.startMs)
            return a.startMs < b.startMs;
        return a.endMs < b.endMs;
    });
    return segments;
}

QString extractYouTubeChannelId(const QString &raw) {
    const QString text = raw.trimmed();
    if (text.isEmpty())
        return {};
    static const QRegularExpression directRe(QStringLiteral("^UC[A-Za-z0-9_-]{1,64}$"));
    if (directRe.match(text).hasMatch())
        return text;
    static const QRegularExpression pathRe(QStringLiteral("/channel/(UC[A-Za-z0-9_-]{1,64})"));
    const auto pm = pathRe.match(text);
    if (pm.hasMatch())
        return pm.captured(1);
    static const QRegularExpression queryRe(QStringLiteral("[?&]channel_id=(UC[A-Za-z0-9_-]{1,64})"));
    const auto qm = queryRe.match(text);
    if (qm.hasMatch())
        return qm.captured(1);
    return {};
}

QString extractYouTubeChannelIdFromHtml(const QString &html) {
    static const QVector<QRegularExpression> patterns = {
        QRegularExpression(QStringLiteral("\"externalId\"\\s*:\\s*\"(UC[A-Za-z0-9_-]{1,64})\"")),
        QRegularExpression(QStringLiteral("channel_id=(UC[A-Za-z0-9_-]{1,64})")),
        QRegularExpression(QStringLiteral("\"channelId\"\\s*:\\s*\"(UC[A-Za-z0-9_-]{1,64})\"")),
        QRegularExpression(QStringLiteral("<link[^>]+rel=[\"']canonical[\"'][^>]+href=[\"']https?://www\\.youtube\\.com/channel/(UC[A-Za-z0-9_-]{1,64})[\"']"),
                           QRegularExpression::CaseInsensitiveOption),
    };
    for (const auto &re : patterns) {
        const auto m = re.match(html);
        if (m.hasMatch())
            return m.captured(1);
    }
    return {};
}

bool looksLikeYouTubeChannelUrl(const QString &raw) {
    const QString text = raw.trimmed();
    if (text.isEmpty())
        return false;
    static const QRegularExpression bareIdRe(QStringLiteral("^UC[A-Za-z0-9_-]{10,64}$"));
    if (bareIdRe.match(text).hasMatch())
        return true;
    static const QRegularExpression handleRe(QStringLiteral("^@[A-Za-z0-9._-]{2,64}$"));
    if (handleRe.match(text).hasMatch())
        return true;
    const QString withScheme = text.contains(QLatin1String("://")) ? text : QStringLiteral("https://") + text;
    const QUrl url(withScheme);
    const QString host = url.host().toLower();
    if (host != QLatin1String("youtube.com") && host != QLatin1String("www.youtube.com") &&
        host != QLatin1String("m.youtube.com")) {
        return false;
    }
    const QString path = url.path();
    return path.startsWith(QLatin1String("/channel/")) || path.startsWith(QLatin1String("/@")) ||
           path.startsWith(QLatin1String("/c/")) || path.startsWith(QLatin1String("/user/")) ||
           !QUrlQuery(url).queryItemValue(QStringLiteral("channel_id")).isEmpty();
}

YouTubeChannelFeed parseYouTubeChannelFeed(const QByteArray &xmlBytes) {
    YouTubeChannelFeed feed;
    const QString raw = QString::fromUtf8(xmlBytes);
    const QStringView rawView(raw);
    if (rawView.trimmed().isEmpty())
        return feed;

    qsizetype firstEntryPos = -1;
    {
        qsizetype p = 0;
        const qsizetype n = rawView.size();
        while (p < n) {
            const qsizetype idx = rawView.indexOf(QLatin1String("<entry"), p, Qt::CaseInsensitive);
            if (idx < 0)
                break;
            const qsizetype after = idx + 6;
            if (after >= n || !isXmlWordChar(rawView.at(after))) {
                firstEntryPos = idx;
                break;
            }
            p = after;
        }
    }
    const QStringView header = firstEntryPos >= 0 ? rawView.left(firstEntryPos) : rawView;
    feed.channelId = xmlTagText(header, QLatin1String("<yt:channelId"), QLatin1String("</yt:channelId>"));
    feed.title = xmlTagText(header, QLatin1String("<title"), QLatin1String("</title>"));

    QSet<QString> seen;
    qsizetype pos = firstEntryPos >= 0 ? firstEntryPos : rawView.size();
    const qsizetype n = rawView.size();
    while (pos < n) {
        const qsizetype start = rawView.indexOf(QLatin1String("<entry"), pos, Qt::CaseInsensitive);
        if (start < 0)
            break;
        const qsizetype afterName = start + 6;
        if (afterName < n && isXmlWordChar(rawView.at(afterName))) {
            pos = afterName;
            continue;
        }
        const qsizetype gt = rawView.indexOf(QLatin1Char('>'), afterName);
        if (gt < 0)
            break;
        const qsizetype close = rawView.indexOf(QLatin1String("</entry>"), gt + 1, Qt::CaseInsensitive);
        if (close < 0)
            break;
        const QStringView chunk = rawView.mid(gt + 1, close - (gt + 1));
        pos = close + 8;

        if (feed.channelId.isEmpty())
            feed.channelId = xmlTagText(chunk, QLatin1String("<yt:channelId"), QLatin1String("</yt:channelId>"));
        QString id = youtubeIdOf(xmlTagText(chunk, QLatin1String("<yt:videoId"), QLatin1String("</yt:videoId>")));
        if (id.isEmpty()) {
            const QStringView hrefRaw = xmlTagAttr(chunk, QLatin1String("<link"), QLatin1String("href"));
            if (!hrefRaw.isEmpty())
                id = youtubeIdOf(decodeXmlEntities(hrefRaw));
        }
        if (id.isEmpty()) {
            const QString entryId = xmlTagText(chunk, QLatin1String("<id"), QLatin1String("</id>"));
            if (entryId.startsWith(QLatin1String("yt:video:")))
                id = youtubeIdOf(entryId.mid(9));
        }
        if (id.isEmpty() || seen.contains(id))
            continue;
        const QString videoTitle = xmlTagText(chunk, QLatin1String("<title"), QLatin1String("</title>"));
        if (videoTitle.isEmpty())
            continue;
        seen.insert(id);

        const QStringView authorInner = xmlTagInner(chunk, QLatin1String("<author"), QLatin1String("</author>"));
        QString author = !authorInner.isEmpty()
                             ? xmlTagText(authorInner, QLatin1String("<name"), QLatin1String("</name>"))
                             : QString();
        if (author.isEmpty())
            author = feed.title;

        const QString pubRaw = xmlTagText(chunk, QLatin1String("<published"), QLatin1String("</published>"));
        qint64 publishedAt = 0;
        if (!pubRaw.isEmpty()) {
            const QDateTime dt = QDateTime::fromString(pubRaw, Qt::ISODate);
            if (dt.isValid())
                publishedAt = qMax<qint64>(0, dt.toMSecsSinceEpoch());
        }

        const QStringView thumbRaw = xmlTagAttr(chunk, QLatin1String("<media:thumbnail"), QLatin1String("url"));
        QString thumb;
        if (!thumbRaw.isEmpty())
            thumb = decodeXmlEntities(thumbRaw).trimmed();
        if (thumb.isEmpty())
            thumb = QStringLiteral("https://i.ytimg.com/vi/%1/hqdefault.jpg").arg(id);

        YouTubeChannelVideo vid;
        vid.id = id;
        vid.url = QStringLiteral("https://www.youtube.com/watch?v=") + id;
        vid.title = videoTitle;
        vid.author = author;
        vid.publishedAt = publishedAt;
        vid.thumbnailUrl = thumb;
        feed.videos.append(vid);
    }

    feed.feedUrl = videoChannelFeedUrl(feed.channelId);
    return feed;
}

} // namespace VideoExtractor
