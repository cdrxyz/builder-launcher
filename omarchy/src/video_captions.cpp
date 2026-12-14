#include "video_captions.h"

#include <QStringList>
#include <QStringView>
#include <algorithm>
#include <cmath>

namespace {

inline bool isWordChar(QChar ch) {
    const ushort u = ch.unicode();
    return (u >= '0' && u <= '9') || (u >= 'A' && u <= 'Z') || (u >= 'a' && u <= 'z') || u == '_';
}

QString decodeEntities(QStringView text) {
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
            } else if (ent == QLatin1String("nbsp")) {
                out.append(QLatin1Char(' '));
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

QString stripHtmlTags(QStringView raw) {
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

QString cleanCueText(QStringView raw) {
    QString storage;
    QStringView current = raw;
    if (current.contains(QLatin1Char('<'))) {
        storage = stripHtmlTags(current);
        current = storage;
    }
    if (current.contains(QLatin1Char('&'))) {
        storage = decodeEntities(current);
        current = storage;
    }
    QString out;
    out.reserve(current.size());
    qsizetype pos = 0;
    const qsizetype n = current.size();
    while (pos < n) {
        qsizetype end = pos;
        while (end < n && current.at(end) != QLatin1Char('\n') && current.at(end) != QLatin1Char('\r'))
            ++end;
        const QStringView trimmed = current.mid(pos, end - pos).trimmed();
        if (!trimmed.isEmpty()) {
            if (!out.isEmpty())
                out.append(QLatin1Char('\n'));
            out.append(trimmed);
        }
        if (end < n && current.at(end) == QLatin1Char('\r') && end + 1 < n && current.at(end + 1) == QLatin1Char('\n'))
            pos = end + 2;
        else
            pos = end + 1;
    }
    return out;
}

qint64 parseVttTimestampMs(QStringView raw) {
    const QStringView s = raw.trimmed();
    const qsizetype n = s.size();
    if (n < 4)
        return -1;

    auto readDigits = [&](qsizetype &i, int minLen, int maxLen, qint64 &out) -> int {
        qsizetype start = i;
        qint64 val = 0;
        while (i < n) {
            const ushort u = s.at(i).unicode();
            if (u < '0' || u > '9')
                break;
            val = val * 10 + (u - '0');
            ++i;
            if (maxLen > 0 && (i - start) > maxLen)
                return -1;
        }
        const int len = static_cast<int>(i - start);
        if (len < minLen)
            return -1;
        out = val;
        return len;
    };

    qsizetype i = 0;
    qint64 first = 0;
    const int firstLen = readDigits(i, 1, 0, first);
    if (firstLen < 1 || i >= n || s.at(i) != QLatin1Char(':'))
        return -1;
    ++i;

    qint64 second = 0;
    const int secondLen = readDigits(i, 1, 2, second);
    if (secondLen < 1)
        return -1;

    qint64 hours = 0;
    qint64 mins = 0;
    qint64 secs = 0;
    if (i < n && s.at(i) == QLatin1Char(':')) {
        ++i;
        hours = first;
        mins = second;
        if (readDigits(i, 2, 2, secs) != 2)
            return -1;
    } else {
        if (firstLen > 2 || secondLen != 2)
            return -1;
        mins = first;
        secs = second;
    }

    qint64 millis = 0;
    if (i < n && (s.at(i) == QLatin1Char('.') || s.at(i) == QLatin1Char(','))) {
        ++i;
        const int fracLen = readDigits(i, 1, 3, millis);
        if (fracLen < 1)
            return -1;
        if (fracLen == 1)
            millis *= 100;
        else if (fracLen == 2)
            millis *= 10;
    }

    if (i != n || mins >= 60 || secs >= 60)
        return -1;
    return ((hours * 3600 + mins * 60 + secs) * 1000) + millis;
}

QStringView xmlAttrValue(QStringView attrs, QLatin1String name) {
    qsizetype pos = 0;
    const qsizetype n = attrs.size();
    while (pos < n) {
        const qsizetype idx = attrs.indexOf(name, pos, Qt::CaseInsensitive);
        if (idx < 0)
            return {};
        if (idx > 0 && !attrs.at(idx - 1).isSpace()) {
            pos = idx + 1;
            continue;
        }
        qsizetype cur = idx + name.size();
        while (cur < n && attrs.at(cur).isSpace())
            ++cur;
        if (cur >= n || attrs.at(cur) != QLatin1Char('=')) {
            pos = idx + 1;
            continue;
        }
        ++cur;
        while (cur < n && attrs.at(cur).isSpace())
            ++cur;
        if (cur >= n)
            return {};
        const QChar quote = attrs.at(cur);
        if (quote != QLatin1Char('"') && quote != QLatin1Char('\'')) {
            pos = idx + 1;
            continue;
        }
        const qsizetype valStart = cur + 1;
        const qsizetype valEnd = attrs.indexOf(quote, valStart);
        if (valEnd < 0)
            return {};
        return attrs.mid(valStart, valEnd - valStart);
    }
    return {};
}

template <typename Fn>
void scanXmlElements(QStringView xml, QLatin1String openTag, QLatin1String closeTag, Fn &&fn) {
    qsizetype pos = 0;
    const qsizetype n = xml.size();
    while (pos < n) {
        const qsizetype start = xml.indexOf(openTag, pos, Qt::CaseInsensitive);
        if (start < 0)
            break;
        const qsizetype afterName = start + openTag.size();
        if (afterName < n && isWordChar(xml.at(afterName))) {
            pos = afterName;
            continue;
        }
        const qsizetype gt = xml.indexOf(QLatin1Char('>'), afterName);
        if (gt < 0)
            break;
        const qsizetype close = xml.indexOf(closeTag, gt + 1, Qt::CaseInsensitive);
        if (close < 0)
            break;
        fn(xml.mid(afterName, gt - afterName), xml.mid(gt + 1, close - (gt + 1)));
        pos = close + closeTag.size();
    }
}

} // namespace

namespace VideoCaptions {

QVector<CaptionCue> parseWebVtt(const QString &vtt) {
    QVector<CaptionCue> cues;
    QString normalizedStorage;
    QStringView text(vtt);
    if (!text.isEmpty() && text.at(0) == QChar(0xFEFF))
        text = text.mid(1);
    if (text.contains(QLatin1Char('\r'))) {
        normalizedStorage = text.toString();
        normalizedStorage.replace(QStringLiteral("\r\n"), QStringLiteral("\n"));
        normalizedStorage.replace(QLatin1Char('\r'), QLatin1Char('\n'));
        text = normalizedStorage;
    }

    const qsizetype n = text.size();
    qsizetype pos = 0;
    while (pos < n) {
        while (pos < n && text.at(pos) == QLatin1Char('\n'))
            ++pos;
        if (pos >= n)
            break;
        qsizetype blockEnd = pos;
        while (blockEnd < n) {
            const qsizetype nl = text.indexOf(QLatin1Char('\n'), blockEnd);
            if (nl < 0) {
                blockEnd = n;
                break;
            }
            if (nl + 1 < n && text.at(nl + 1) == QLatin1Char('\n')) {
                blockEnd = nl;
                break;
            }
            blockEnd = nl + 1;
        }
        const QStringView block = text.mid(pos, blockEnd - pos);
        pos = (blockEnd < n) ? (blockEnd + 2) : n;

        const QStringView trimmed = block.trimmed();
        if (trimmed.isEmpty())
            continue;
        if (trimmed.startsWith(QLatin1String("WEBVTT")) || trimmed.startsWith(QLatin1String("NOTE")) ||
            trimmed.startsWith(QLatin1String("STYLE")) || trimmed.startsWith(QLatin1String("REGION"))) {
            continue;
        }

        // Scan lines inside block for "-->"
        qsizetype linePos = 0;
        const qsizetype bLen = block.size();
        QStringView timing;
        qsizetype bodyStart = bLen;
        bool foundTiming = false;
        while (linePos < bLen) {
            qsizetype nl = block.indexOf(QLatin1Char('\n'), linePos);
            const qsizetype lineEnd = nl < 0 ? bLen : nl;
            const QStringView line = block.mid(linePos, lineEnd - linePos);
            if (line.contains(QLatin1String("-->"))) {
                timing = line;
                bodyStart = nl < 0 ? bLen : (nl + 1);
                foundTiming = true;
                break;
            }
            linePos = nl < 0 ? bLen : (nl + 1);
        }
        if (!foundTiming || bodyStart >= bLen)
            continue;

        const qsizetype arrow = timing.indexOf(QLatin1String("-->"));
        const QStringView startPart = timing.left(arrow).trimmed();
        const QStringView afterArrow = timing.mid(arrow + 3).trimmed();
        qsizetype endTokenLen = 0;
        while (endTokenLen < afterArrow.size() && !afterArrow.at(endTokenLen).isSpace())
            ++endTokenLen;
        const QStringView endPart = afterArrow.left(endTokenLen);
        const qint64 startMs = parseVttTimestampMs(startPart);
        const qint64 endMs = parseVttTimestampMs(endPart);
        if (startMs < 0 || endMs <= startMs)
            continue;

        const QString body = cleanCueText(block.mid(bodyStart));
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
    const QStringView view(xml);

    // Format 1: YouTube srv1 XML <text start="1.2" dur="3.3">...</text>
    scanXmlElements(view, QLatin1String("<text"), QLatin1String("</text>"),
                    [&](QStringView attrs, QStringView inner) {
                        bool startOk = false;
                        const double startSec = xmlAttrValue(attrs, QLatin1String("start")).toDouble(&startOk);
                        if (!startOk || !std::isfinite(startSec) || startSec < 0)
                            return;
                        const QStringView durStr = xmlAttrValue(attrs, QLatin1String("dur"));
                        bool durOk = false;
                        const double durSec = durStr.isEmpty() ? 0.0 : durStr.toDouble(&durOk);
                        const QString body = cleanCueText(inner);
                        if (body.isEmpty())
                            return;
                        const qint64 startMs = qRound64(startSec * 1000.0);
                        const qint64 durMs =
                            (durOk && std::isfinite(durSec) && durSec > 0) ? qRound64(durSec * 1000.0) : 0;
                        rawCues.append(RawCue{startMs, durMs, body});
                    });

    // Format 2: YouTube srv3 XML <p t="1200" d="3300">...</p>
    if (rawCues.isEmpty()) {
        scanXmlElements(view, QLatin1String("<p"), QLatin1String("</p>"),
                        [&](QStringView attrs, QStringView inner) {
                            const QStringView tStr = xmlAttrValue(attrs, QLatin1String("t"));
                            if (tStr.isEmpty())
                                return;
                            bool startOk = false;
                            const double startVal = tStr.toDouble(&startOk);
                            if (!startOk || !std::isfinite(startVal) || startVal < 0)
                                return;
                            const QStringView dStr = xmlAttrValue(attrs, QLatin1String("d"));
                            bool durOk = false;
                            const double durVal = dStr.isEmpty() ? 0.0 : dStr.toDouble(&durOk);
                            const QString body = cleanCueText(inner);
                            if (body.isEmpty())
                                return;
                            const qint64 startMs = qRound64(startVal);
                            const qint64 durMs =
                                (durOk && std::isfinite(durVal) && durVal > 0) ? qRound64(durVal) : 0;
                            rawCues.append(RawCue{startMs, durMs, body});
                        });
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
    const QStringView trimmed = QStringView(text).trimmed();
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
    const auto endIt = std::upper_bound(cues.cbegin(), cues.cend(), posMs,
                                        [](qint64 pos, const CaptionCue &cue) { return pos < cue.startMs; });
    const qsizetype endIdx = endIt - cues.cbegin();
    if (endIdx <= 0)
        return {};

    // Walk backward from the last cue with startMs <= posMs. Allow a small lookback
    // across ended cues in case an earlier long cue overlaps shorter inner cues.
    qsizetype firstMatchIdx = -1;
    QVector<qsizetype> matchIndices;
    int misses = 0;
    for (qsizetype i = endIdx - 1; i >= 0; --i) {
        const auto &cue = cues.at(i);
        if (posMs < cue.endMs) {
            if (firstMatchIdx < 0) {
                firstMatchIdx = i;
            } else {
                if (matchIndices.isEmpty())
                    matchIndices.append(firstMatchIdx);
                matchIndices.append(i);
            }
            misses = 0;
        } else {
            ++misses;
            if (misses >= 8 && (posMs - cue.startMs) > 15000)
                break;
        }
    }
    if (firstMatchIdx < 0)
        return {};
    if (matchIndices.isEmpty())
        return cues.at(firstMatchIdx).text;

    QStringList lines;
    lines.reserve(matchIndices.size());
    for (qsizetype k = matchIndices.size() - 1; k >= 0; --k) {
        const QString &t = cues.at(matchIndices.at(k)).text;
        if (!lines.contains(t))
            lines.append(t);
    }
    return lines.join(QLatin1Char('\n'));
}

} // namespace VideoCaptions
