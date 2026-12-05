#include "video_captions.h"

#include <QRegularExpression>
#include <QStringList>
#include <algorithm>
#include <cmath>

namespace {

QString decodeEntities(QString text) {
    static const QRegularExpression entityRe(
        QStringLiteral("&(#x[0-9a-fA-F]+|#\\d+|amp|lt|gt|quot|apos|nbsp);"));
    QString out;
    out.reserve(text.size());
    int last = 0;
    auto it = entityRe.globalMatch(text);
    while (it.hasNext()) {
        const auto m = it.next();
        out += text.mid(last, m.capturedStart() - last);
        const QString ent = m.captured(1);
        if (ent == QLatin1String("amp"))
            out += QLatin1Char('&');
        else if (ent == QLatin1String("lt"))
            out += QLatin1Char('<');
        else if (ent == QLatin1String("gt"))
            out += QLatin1Char('>');
        else if (ent == QLatin1String("quot"))
            out += QLatin1Char('"');
        else if (ent == QLatin1String("apos"))
            out += QLatin1Char('\'');
        else if (ent == QLatin1String("nbsp"))
            out += QLatin1Char(' ');
        else if (ent.startsWith(QLatin1String("#x"), Qt::CaseInsensitive)) {
            bool ok = false;
            const uint cp = ent.mid(2).toUInt(&ok, 16);
            if (ok && cp > 0 && cp <= 0x10ffff)
                out += QString::fromUcs4(reinterpret_cast<const char32_t *>(&cp), 1);
            else
                out += m.captured(0);
        } else if (ent.startsWith(QLatin1Char('#'))) {
            bool ok = false;
            const uint cp = ent.mid(1).toUInt(&ok, 10);
            if (ok && cp > 0 && cp <= 0x10ffff)
                out += QString::fromUcs4(reinterpret_cast<const char32_t *>(&cp), 1);
            else
                out += m.captured(0);
        } else {
            out += m.captured(0);
        }
        last = m.capturedEnd();
    }
    out += text.mid(last);
    return out;
}

QString cleanCueText(QString raw) {
    static const QRegularExpression tagRe(QStringLiteral("<[^>]+>"));
    raw.remove(tagRe);
    raw = decodeEntities(raw);
    raw.replace(QStringLiteral("\r\n"), QStringLiteral("\n"));
    raw.replace(QLatin1Char('\r'), QLatin1Char('\n'));
    QStringList lines;
    for (const QString &line : raw.split(QLatin1Char('\n'))) {
        const QString trimmed = line.trimmed();
        if (!trimmed.isEmpty())
            lines.append(trimmed);
    }
    return lines.join(QLatin1Char('\n'));
}

qint64 parseVttTimestampMs(const QString &raw) {
    static const QRegularExpression tsRe(
        QStringLiteral("^(?:(\\d+):)?(\\d{1,2}):(\\d{2})(?:[.,](\\d{1,3}))?$"));
    const auto m = tsRe.match(raw.trimmed());
    if (!m.hasMatch())
        return -1;
    const qint64 hours = m.captured(1).isEmpty() ? 0 : m.captured(1).toLongLong();
    const qint64 mins = m.captured(2).toLongLong();
    const qint64 secs = m.captured(3).toLongLong();
    QString msStr = m.captured(4);
    while (msStr.size() < 3)
        msStr.append(QLatin1Char('0'));
    const qint64 millis = msStr.isEmpty() ? 0 : msStr.left(3).toLongLong();
    if (mins >= 60 || secs >= 60)
        return -1;
    return ((hours * 3600 + mins * 60 + secs) * 1000) + millis;
}

QString xmlAttrValue(const QString &attrs, const QString &name) {
    const QRegularExpression re(
        QStringLiteral("(?:^|\\s)%1\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')").arg(QRegularExpression::escape(name)),
        QRegularExpression::CaseInsensitiveOption);
    const auto m = re.match(attrs);
    if (!m.hasMatch())
        return {};
    return !m.captured(1).isNull() ? m.captured(1) : m.captured(2);
}

} // namespace

namespace VideoCaptions {

QVector<CaptionCue> parseWebVtt(const QString &vtt) {
    QVector<CaptionCue> cues;
    QString text = vtt;
    if (text.startsWith(QChar(0xFEFF)))
        text.remove(0, 1);
    text.replace(QStringLiteral("\r\n"), QStringLiteral("\n"));
    text.replace(QLatin1Char('\r'), QLatin1Char('\n'));

    const QStringList blocks = text.split(QRegularExpression(QStringLiteral("\n{2,}")), Qt::SkipEmptyParts);
    for (const QString &block : blocks) {
        const QString trimmed = block.trimmed();
        if (trimmed.isEmpty())
            continue;
        if (trimmed.startsWith(QLatin1String("WEBVTT")) || trimmed.startsWith(QLatin1String("NOTE")) ||
            trimmed.startsWith(QLatin1String("STYLE")) || trimmed.startsWith(QLatin1String("REGION"))) {
            continue;
        }
        const QStringList lines = block.split(QLatin1Char('\n'));
        int timingLine = -1;
        for (int i = 0; i < lines.size(); ++i) {
            if (lines.at(i).contains(QLatin1String("-->"))) {
                timingLine = i;
                break;
            }
        }
        if (timingLine < 0)
            continue;
        const QString timing = lines.at(timingLine);
        const int arrow = timing.indexOf(QLatin1String("-->"));
        const QString startPart = timing.left(arrow).trimmed();
        const QString afterArrow = timing.mid(arrow + 3).trimmed();
        const QString endPart = afterArrow.section(QRegularExpression(QStringLiteral("\\s+")), 0, 0);
        const qint64 startMs = parseVttTimestampMs(startPart);
        const qint64 endMs = parseVttTimestampMs(endPart);
        if (startMs < 0 || endMs <= startMs)
            continue;
        QStringList bodyLines;
        for (int i = timingLine + 1; i < lines.size(); ++i)
            bodyLines.append(lines.at(i));
        const QString body = cleanCueText(bodyLines.join(QLatin1Char('\n')));
        if (body.isEmpty())
            continue;
        cues.append(CaptionCue{startMs, endMs, body});
    }

    std::stable_sort(cues.begin(), cues.end(), [](const CaptionCue &a, const CaptionCue &b) {
        if (a.startMs != b.startMs)
            return a.startMs < b.startMs;
        return a.endMs < b.endMs;
    });
    return cues;
}

QVector<CaptionCue> parseTimedTextXml(const QString &xml) {
    struct RawCue {
        qint64 startMs = 0;
        qint64 durMs = 0;
        QString text;
    };
    QVector<RawCue> rawCues;

    // Format 1: YouTube srv1 XML <text start="1.2" dur="3.3">...</text>
    static const QRegularExpression textRe(QStringLiteral("<text\\b([^>]*)>([\\s\\S]*?)</text>"),
                                           QRegularExpression::CaseInsensitiveOption);
    auto it = textRe.globalMatch(xml);
    while (it.hasNext()) {
        const auto m = it.next();
        const QString attrs = m.captured(1);
        bool startOk = false;
        const double startSec = xmlAttrValue(attrs, QStringLiteral("start")).toDouble(&startOk);
        if (!startOk || !std::isfinite(startSec) || startSec < 0)
            continue;
        const QString durStr = xmlAttrValue(attrs, QStringLiteral("dur"));
        bool durOk = false;
        const double durSec = durStr.isEmpty() ? 0.0 : durStr.toDouble(&durOk);
        const QString body = cleanCueText(m.captured(2));
        if (body.isEmpty())
            continue;
        const qint64 startMs = qRound64(startSec * 1000.0);
        const qint64 durMs = (durOk && std::isfinite(durSec) && durSec > 0) ? qRound64(durSec * 1000.0) : 0;
        rawCues.append(RawCue{startMs, durMs, body});
    }

    // Format 2: YouTube srv3 XML <p t="1200" d="3300">...</p>
    if (rawCues.isEmpty()) {
        static const QRegularExpression pRe(QStringLiteral("<p\\b([^>]*)>([\\s\\S]*?)</p>"),
                                            QRegularExpression::CaseInsensitiveOption);
        auto pit = pRe.globalMatch(xml);
        while (pit.hasNext()) {
            const auto m = pit.next();
            const QString attrs = m.captured(1);
            const QString tStr = xmlAttrValue(attrs, QStringLiteral("t"));
            if (tStr.isEmpty())
                continue;
            bool startOk = false;
            const double startVal = tStr.toDouble(&startOk);
            if (!startOk || !std::isfinite(startVal) || startVal < 0)
                continue;
            const QString dStr = xmlAttrValue(attrs, QStringLiteral("d"));
            bool durOk = false;
            const double durVal = dStr.isEmpty() ? 0.0 : dStr.toDouble(&durOk);
            const QString body = cleanCueText(m.captured(2));
            if (body.isEmpty())
                continue;
            const qint64 startMs = qRound64(startVal);
            const qint64 durMs = (durOk && std::isfinite(durVal) && durVal > 0) ? qRound64(durVal) : 0;
            rawCues.append(RawCue{startMs, durMs, body});
        }
    }

    if (rawCues.isEmpty())
        return {};

    std::stable_sort(rawCues.begin(), rawCues.end(),
                     [](const RawCue &a, const RawCue &b) { return a.startMs < b.startMs; });

    QVector<CaptionCue> cues;
    cues.reserve(rawCues.size());
    for (int i = 0; i < rawCues.size(); ++i) {
        const auto &rc = rawCues.at(i);
        const qint64 nextStart = (i + 1 < rawCues.size()) ? rawCues.at(i + 1).startMs : 0;
        const qint64 fallbackEnd =
            nextStart > rc.startMs ? qMin(nextStart, rc.startMs + 4000) : (rc.startMs + 2000);
        const qint64 endMs = rc.durMs > 0 ? (rc.startMs + rc.durMs) : fallbackEnd;
        cues.append(CaptionCue{rc.startMs, qMax(rc.startMs + 1, endMs), rc.text});
    }
    return cues;
}

QVector<CaptionCue> parseCaptions(const QByteArray &raw) {
    QString text = QString::fromUtf8(raw);
    if (text.startsWith(QChar(0xFEFF)))
        text.remove(0, 1);
    const QString trimmed = text.trimmed();
    if (trimmed.isEmpty())
        return {};
    if (trimmed.startsWith(QLatin1String("WEBVTT")) || trimmed.contains(QLatin1String("-->"))) {
        const auto vtt = parseWebVtt(text);
        if (!vtt.isEmpty())
            return vtt;
    }
    return parseTimedTextXml(text);
}

QString activeCaptionAt(const QVector<CaptionCue> &cues, qint64 posMs) {
    if (cues.isEmpty() || posMs < 0)
        return {};
    QStringList lines;
    for (const auto &cue : cues) {
        if (cue.startMs > posMs)
            break;
        if (posMs >= cue.startMs && posMs < cue.endMs) {
            if (!lines.contains(cue.text))
                lines.append(cue.text);
        }
    }
    return lines.join(QLatin1Char('\n'));
}

} // namespace VideoCaptions
