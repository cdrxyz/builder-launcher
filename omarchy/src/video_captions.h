#pragma once

#include <QByteArray>
#include <QString>
#include <QVector>

struct CaptionCue {
    qint64 startMs = 0;
    qint64 endMs = 0;
    QString text;
};

namespace VideoCaptions {

QVector<CaptionCue> parseWebVtt(const QString &vtt);
QVector<CaptionCue> parseTimedTextXml(const QString &xml);
QVector<CaptionCue> parseCaptions(const QByteArray &raw);
QString activeCaptionAt(const QVector<CaptionCue> &cues, qint64 posMs);

} // namespace VideoCaptions
