#pragma once

#include <QByteArray>
#include <QJsonObject>
#include <QString>
#include <QUrl>
#include <QVector>

struct VideoChapter {
    QString title;
    qint64 startMs = 0;
};

struct VideoQuality {
    QString label;
    int height = 0;
    QString videoUrl;
    QString audioUrl;
    bool muxed = false;
    QString videoType;
    QString audioType;
};

struct ResolvedVideo {
    bool ok = false;
    QString reason;
    QString id;
    QString title;
    QString author;
    qint64 durationMs = 0;
    QString description;
    QString thumbnailUrl;
    QString audioUrl;
    QString audioType;
    QString videoUrl;
    QString videoType;
    bool muxed = false;
    QVector<VideoChapter> chapters;
    QVector<VideoQuality> qualities;
};

struct VideoSearchHit {
    QString id;
    QString url;
    QString title;
    QString author;
    qint64 durationMs = 0;
    QString thumbnailUrl;
};

struct InnerTubeRequest {
    QString client;
    QUrl url;
    QString userAgent;
    QByteArray body;
};

namespace VideoExtractor {

QString findYtDlpExecutable();

QVector<VideoChapter> parseVideoChapters(const QString &description, qint64 durationMs = 0);

ResolvedVideo parseYtDlpInfo(const QByteArray &jsonBytes);
QVector<VideoSearchHit> parseYtDlpSearch(const QByteArray &jsonBytes);

QVector<InnerTubeRequest> innerTubePlayerAttempts(const QString &videoId,
                                                  const QString &baseUrl = QStringLiteral("https://www.youtube.com"));
InnerTubeRequest innerTubeSearchRequest(const QString &query,
                                        const QString &baseUrl = QStringLiteral("https://www.youtube.com"));

ResolvedVideo parseInnerTubePlayer(const QByteArray &jsonBytes);
QVector<VideoSearchHit> parseInnerTubeSearch(const QByteArray &jsonBytes);

ResolvedVideo parseWorkerVideoResponse(const QJsonObject &body, const QString &apiBase);
QVector<VideoSearchHit> parseWorkerSearchResponse(const QJsonObject &body);

QString formatDurationClock(qint64 ms);

} // namespace VideoExtractor
