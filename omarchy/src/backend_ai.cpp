#include "backend.h"

#include "hermes.h"
#include "library.h"

#include <QDateTime>
#include <QDesktopServices>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QUrl>
#include <memory>

namespace {

constexpr double kOauthSkewMs = 120000.0;
constexpr int kAiChatTimeoutMs = 100000;
constexpr int kHermesProbeTimeoutMs = 6000;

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
        const auto resolved = hermesResolvedUrls(settings.value(QStringLiteral("hermesWebUrl")).toString(),
                                                 settings.value(QStringLiteral("hermesBaseUrl")).toString());
        return !resolved.webUrl.isEmpty() ? resolved.webUrl : resolved.apiBase;
    }
    if (key == QLatin1String("GENERIC") || key == QLatin1String("LMSTUDIO") || key == QLatin1String("OLLAMA")) {
        const QString candidate = settings.value(QStringLiteral("hermesBaseUrl")).toString().trimmed();
        return isPublicHttpsUrl(candidate) ? candidate : QString();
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

QString jsonStringField(const QByteArray &raw, const QString &key) {
    const auto obj = QJsonDocument::fromJson(raw).object();
    const QString direct = obj.value(key).toString();
    if (!direct.isEmpty())
        return direct;
    return obj.value(QStringLiteral("session")).toObject().value(key).toString();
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

QString Backend::aiProvider() const {
    return m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("provider")).toString(QStringLiteral("XAI")).toUpper();
}

QString Backend::hermesWebUrl() const {
    return m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("hermesWebUrl")).toString().trimmed();
}

QString Backend::hermesBaseUrl() const {
    return m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("hermesBaseUrl")).toString().trimmed();
}

void Backend::setAiProvider(const QString &provider) {
    const QString nextProv = provider.trimmed().toUpper();
    if (nextProv.isEmpty() || nextProv == aiProvider())
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("provider"), nextProv);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

void Backend::setHermesUrls(const QString &webUrl, const QString &apiBase) {
    const QString cleanWeb = webUrl.trimmed();
    const QString cleanApi = apiBase.trimmed();
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("hermesWebUrl"), cleanWeb);
    settings.insert(QStringLiteral("hermesBaseUrl"), cleanApi);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    m_hermesProbeStatus.clear();
    setStatus(tr("Saved Hermes URLs."));
}

void Backend::openInHermes(const QString &prompt) {
    const auto resolved = hermesResolvedUrls(hermesWebUrl(), hermesBaseUrl());
    const QString target = hermesWebUrlWithPrompt(resolved.webUrl, prompt);
    if (target.isEmpty()) {
        setStatus(tr("Set a Hermes Web UI or API URL first."));
        return;
    }
    m_lastHermesOpenedUrl = target;
    QDesktopServices::openUrl(QUrl(target));
}

void Backend::probeHermesAccess() {
    const QString rawWeb = hermesWebUrl();
    const QString rawApi = hermesBaseUrl();
    const auto resolved = hermesResolvedUrls(rawWeb, rawApi);
    if (resolved.webUrl.isEmpty() && resolved.apiBase.isEmpty()) {
        m_hermesProbeStatus = tr("Set a Hermes Web UI or API URL first.");
        setStatus(m_hermesProbeStatus);
        return;
    }
    const QString apiKey = m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("apiKey")).toString().trimmed();
    const int gen = ++m_hermesProbeGen;
    m_hermesProbing = true;
    m_hermesProbeStatus = tr("Testing Hermes…");
    setStatus(m_hermesProbeStatus);

    const bool direct = isLocalOrLanUrl(resolved.webUrl) || isLocalOrLanUrl(resolved.apiBase) ||
                        (!isPublicHttpsUrl(resolved.webUrl) && !isPublicHttpsUrl(resolved.apiBase)) || !signedIn();
    const bool apiFirst = rawWeb.isEmpty() && !rawApi.isEmpty();

    if (direct) {
        probeHermesDirect(resolved.webUrl, resolved.apiBase, apiKey, apiFirst, gen);
        return;
    }

    QJsonObject body;
    if (!rawWeb.isEmpty())
        body.insert(QStringLiteral("webUrl"), rawWeb);
    if (!rawApi.isEmpty())
        body.insert(QStringLiteral("apiBase"), rawApi);
    if (!apiKey.isEmpty())
        body.insert(QStringLiteral("apiKey"), apiKey);
    api(QStringLiteral("POST"), QStringLiteral("/api/ai/hermes/probe"), body, true,
        [this, gen](QJsonObject res, QString error) {
            if (gen != m_hermesProbeGen)
                return;
            m_hermesProbing = false;
            if (!error.isEmpty()) {
                m_hermesProbeStatus = error;
                setStatus(error);
                return;
            }
            const bool ok = res.value(QStringLiteral("ok")).toBool();
            const int code = res.value(QStringLiteral("status")).toInt();
            const QString msg = res.value(QStringLiteral("message")).toString();
            if (ok)
                m_hermesProbeStatus = tr("Hermes connected");
            else if (code == 401 || code == 403)
                m_hermesProbeStatus = tr("Unauthorized");
            else
                m_hermesProbeStatus = msg.isEmpty() ? tr("Could not reach Hermes.") : msg;
            setStatus(m_hermesProbeStatus);
        });
}

void Backend::probeHermesDirect(const QString &webUrl, const QString &apiBase, const QString &apiKey, bool apiFirst,
                                int gen) {
    auto finish = [this, gen](bool ok, const QString &msg) {
        if (gen != m_hermesProbeGen)
            return;
        m_hermesProbing = false;
        m_hermesProbeStatus = ok ? tr("Hermes connected") : msg;
        setStatus(m_hermesProbeStatus);
    };

    if (apiFirst && !apiBase.isEmpty()) {
        probeHermesDirectApi(apiBase, apiKey, [this, webUrl, apiBase, apiKey, gen, finish](bool ok, const QString &msg) {
            if (gen != m_hermesProbeGen)
                return;
            if (ok || webUrl.isEmpty() || webUrl == apiBase) {
                finish(ok, msg);
                return;
            }
            probeHermesDirectWebUi(webUrl, apiKey, [finish, msg](bool ok2, const QString &msg2) {
                finish(ok2, ok2 ? msg2 : msg);
            });
        });
        return;
    }

    if (!webUrl.isEmpty()) {
        probeHermesDirectWebUi(webUrl, apiKey, [this, webUrl, apiBase, apiKey, gen, finish](bool ok, const QString &msg) {
            if (gen != m_hermesProbeGen)
                return;
            if (ok || apiBase.isEmpty()) {
                finish(ok, msg);
                return;
            }
            probeHermesDirectApi(apiBase, apiKey, [finish, msg](bool ok2, const QString &msg2) {
                finish(ok2, ok2 ? msg2 : (msg2 == tr("Unauthorized") ? msg2 : msg));
            });
        });
        return;
    }

    probeHermesDirectApi(apiBase, apiKey, finish);
}

void Backend::probeHermesDirectWebUi(const QString &webUrl, const QString &apiKey,
                                     const std::function<void(bool, const QString &)> &done) {
    const QString root = normalizeHermesUrl(webUrl);
    if (root.isEmpty()) {
        done(false, tr("Could not reach Hermes."));
        return;
    }
    m_http.request(
        QStringLiteral("GET"), QUrl(root + QStringLiteral("/api/auth/status")), {}, apiKey,
        QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
        [this, root, apiKey, done](int status, const QString &, const QByteArray &payload, const QString &transport) {
            if (status > 0 && status != 404) {
                const QString bodyStr = QString::fromUtf8(payload);
                static const QRegularExpression authedRe(QStringLiteral("\"authenticated\"\\s*:\\s*true"));
                static const QRegularExpression pwReqRe(QStringLiteral("\"password_required\"\\s*:\\s*true"));
                const bool authed = status >= 200 && status < 300 && authedRe.match(bodyStr).hasMatch();
                const bool needsLogin =
                    !authed && (status == 401 || status == 403 || pwReqRe.match(bodyStr).hasMatch());
                if (status >= 200 && status < 300 && !needsLogin) {
                    done(true, tr("Hermes connected"));
                    return;
                }
                if (needsLogin) {
                    if (apiKey.isEmpty()) {
                        done(false, tr("Unauthorized"));
                        return;
                    }
                    QJsonObject loginBody;
                    loginBody.insert(QStringLiteral("password"), apiKey);
                    m_http.request(
                        QStringLiteral("POST"), QUrl(root + QStringLiteral("/api/auth/login")),
                        QJsonDocument(loginBody).toJson(QJsonDocument::Compact), apiKey,
                        QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
                        [done](int code, const QString &, const QByteArray &, const QString &err) {
                            if (code >= 200 && code < 300)
                                done(true, tr("Hermes connected"));
                            else if (code == 401 || code == 403)
                                done(false, tr("Unauthorized"));
                            else
                                done(false, err.isEmpty() ? QStringLiteral("HTTP %1").arg(code) : err);
                        });
                    return;
                }
                done(false, QStringLiteral("HTTP %1").arg(status));
                return;
            }

            // Fallback: /api/status -> /
            m_http.request(
                QStringLiteral("GET"), QUrl(root + QStringLiteral("/api/status")), {}, apiKey,
                QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
                [this, root, apiKey, transport, done](int status2, const QString &, const QByteArray &, const QString &) {
                    if (status2 >= 200 && status2 < 300) {
                        done(true, tr("Hermes connected"));
                        return;
                    }
                    if (status2 == 401 || status2 == 403) {
                        done(false, tr("Unauthorized"));
                        return;
                    }
                    m_http.request(
                        QStringLiteral("GET"), QUrl(root + QStringLiteral("/")), {}, apiKey,
                        QByteArrayLiteral("text/html, application/json, */*"), kHermesProbeTimeoutMs, nullptr,
                        [transport, done](int status3, const QString &, const QByteArray &, const QString &err3) {
                            if (status3 >= 200 && status3 < 300)
                                done(true, tr("Hermes connected"));
                            else if (status3 == 401 || status3 == 403)
                                done(false, tr("Unauthorized"));
                            else if (!err3.isEmpty())
                                done(false, err3);
                            else if (!transport.isEmpty())
                                done(false, transport);
                            else
                                done(false, status3 == 0 ? tr("Could not reach Hermes.")
                                                         : QStringLiteral("HTTP %1").arg(status3));
                        });
                });
        });
}

void Backend::probeHermesDirectApi(const QString &apiBase, const QString &apiKey,
                                   const std::function<void(bool, const QString &)> &done) {
    const QString root = hermesChatRoot(apiBase);
    if (root.isEmpty()) {
        done(false, tr("Could not reach Hermes."));
        return;
    }
    m_http.request(QStringLiteral("GET"), QUrl(root + QStringLiteral("/models")), {}, apiKey,
                   QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
                   [done](int status, const QString &, const QByteArray &, const QString &transport) {
                       if (status >= 200 && status < 300)
                           done(true, tr("Hermes connected"));
                       else if (status == 401 || status == 403)
                           done(false, tr("Unauthorized"));
                       else if (!transport.isEmpty())
                           done(false, transport);
                       else
                           done(false, status == 0 ? tr("Could not reach Hermes.")
                                                   : QStringLiteral("HTTP %1").arg(status));
                   });
}

void Backend::askHermesDirectApi(const QString &apiBase, const QString &model, const QString &apiKey,
                                 const QJsonArray &turns, const std::function<void(const QString &)> &finishReply) {
    const QString root = hermesChatRoot(apiBase);
    if (root.isEmpty()) {
        finishReply(tr("Set a Hermes Web UI or API URL first."));
        return;
    }
    QJsonObject payload;
    payload.insert(QStringLiteral("model"), model.trimmed().isEmpty() ? QStringLiteral("default") : model.trimmed());
    payload.insert(QStringLiteral("messages"), turns);
    payload.insert(QStringLiteral("stream"), false);

    m_http.request(
        QStringLiteral("POST"), QUrl(root + QStringLiteral("/chat/completions")),
        QJsonDocument(payload).toJson(QJsonDocument::Compact), apiKey, QByteArrayLiteral("application/json"),
        kAiChatTimeoutMs, nullptr,
        [finishReply](int status, const QString &, const QByteArray &body, const QString &transport) {
            if (status == 0 && !transport.isEmpty()) {
                finishReply(transport);
                return;
            }
            if (status == 401 || status == 403) {
                finishReply(tr("Unauthorized"));
                return;
            }
            if (status < 200 || status >= 300) {
                const QString err = parseOpenAiChatReply(body);
                finishReply(!err.isEmpty() ? err
                                           : (status == 0 ? tr("Could not reach Hermes.")
                                                          : QStringLiteral("HTTP %1").arg(status)));
                return;
            }
            finishReply(parseOpenAiChatReply(body));
        });
}

void Backend::askHermesDirect(const QString &webUrl, const QString &apiBase, const QString &model,
                              const QString &apiKey, const QJsonArray &turns, bool preferApi,
                              const std::function<void(const QString &)> &finishReply) {
    if (preferApi && !apiBase.isEmpty()) {
        askHermesDirectApi(apiBase, model, apiKey, turns, finishReply);
        return;
    }
    const QString root = normalizeHermesUrl(webUrl);
    if (root.isEmpty()) {
        askHermesDirectApi(apiBase, model, apiKey, turns, finishReply);
        return;
    }

    auto startSession = [this, root, apiBase, model, apiKey, turns, finishReply]() {
        QJsonObject sessionPayload;
        const QString m = model.trimmed();
        if (!m.isEmpty() && m != QLatin1String("default"))
            sessionPayload.insert(QStringLiteral("model"), m);
        m_http.request(
            QStringLiteral("POST"), QUrl(root + QStringLiteral("/api/session/new")),
            QJsonDocument(sessionPayload).toJson(QJsonDocument::Compact), apiKey,
            QByteArrayLiteral("application/json"), kAiChatTimeoutMs, nullptr,
            [this, root, apiBase, model, apiKey, turns, finishReply](int status, const QString &,
                                                                     const QByteArray &body, const QString &) {
                if (status == 404 && !apiBase.isEmpty()) {
                    askHermesDirectApi(apiBase, model, apiKey, turns, finishReply);
                    return;
                }
                if (status < 200 || status >= 300) {
                    if (!apiBase.isEmpty() && apiBase != root) {
                        askHermesDirectApi(apiBase, model, apiKey, turns, finishReply);
                        return;
                    }
                    finishReply(status == 401 || status == 403 ? tr("Unauthorized") : tr("Could not reach Hermes."));
                    return;
                }
                const QString sessionId = jsonStringField(body, QStringLiteral("session_id"));
                if (sessionId.isEmpty()) {
                    if (!apiBase.isEmpty()) {
                        askHermesDirectApi(apiBase, model, apiKey, turns, finishReply);
                        return;
                    }
                    finishReply(tr("Could not reach Hermes."));
                    return;
                }
                QString prompt;
                if (turns.size() == 1) {
                    prompt = turns.first().toObject().value(QStringLiteral("content")).toString();
                } else {
                    QStringList lines;
                    for (const auto &v : turns) {
                        const auto o = v.toObject();
                        const QString who = o.value(QStringLiteral("role")).toString() == QLatin1String("user")
                                                ? QStringLiteral("User")
                                                : QStringLiteral("Assistant");
                        lines.append(who + QStringLiteral(": ") + o.value(QStringLiteral("content")).toString());
                    }
                    prompt = lines.join(QStringLiteral("\n\n"));
                }
                QJsonObject startBody;
                startBody.insert(QStringLiteral("session_id"), sessionId);
                startBody.insert(QStringLiteral("message"), prompt);
                m_http.request(
                    QStringLiteral("POST"), QUrl(root + QStringLiteral("/api/chat/start")),
                    QJsonDocument(startBody).toJson(QJsonDocument::Compact), apiKey,
                    QByteArrayLiteral("application/json"), kAiChatTimeoutMs, nullptr,
                    [this, root, apiKey, finishReply](int sCode, const QString &, const QByteArray &sBody,
                                                      const QString &sErr) {
                        if (sCode < 200 || sCode >= 300) {
                            finishReply(!sErr.isEmpty() ? sErr : QStringLiteral("HTTP %1").arg(sCode));
                            return;
                        }
                        const QString streamId = jsonStringField(sBody, QStringLiteral("stream_id"));
                        if (streamId.isEmpty()) {
                            finishReply(tr("Could not reach Hermes."));
                            return;
                        }
                        const QUrl streamUrl(root + QStringLiteral("/api/chat/stream?stream_id=") +
                                             QString::fromUtf8(QUrl::toPercentEncoding(streamId)));
                        m_http.request(
                            QStringLiteral("GET"), streamUrl, {}, apiKey, QByteArrayLiteral("text/event-stream"),
                            kAiChatTimeoutMs, nullptr,
                            [finishReply](int stCode, const QString &, const QByteArray &stBody, const QString &stErr) {
                                if (stCode < 200 || stCode >= 300) {
                                    finishReply(!stErr.isEmpty() ? stErr : QStringLiteral("HTTP %1").arg(stCode));
                                    return;
                                }
                                finishReply(parseHermesSseReply(stBody));
                            });
                    });
            });
    };

    m_http.request(
        QStringLiteral("GET"), QUrl(root + QStringLiteral("/api/auth/status")), {}, apiKey,
        QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
        [this, root, apiBase, model, apiKey, turns, finishReply, startSession](int status, const QString &,
                                                                               const QByteArray &payload,
                                                                               const QString &) {
            if (status == 404 || status == 0) {
                if (!apiBase.isEmpty()) {
                    askHermesDirectApi(apiBase, model, apiKey, turns, finishReply);
                    return;
                }
                finishReply(tr("Could not reach Hermes."));
                return;
            }
            const QString bodyStr = QString::fromUtf8(payload);
            static const QRegularExpression authedRe(QStringLiteral("\"authenticated\"\\s*:\\s*true"));
            static const QRegularExpression pwReqRe(QStringLiteral("\"password_required\"\\s*:\\s*true"));
            const bool authed = status >= 200 && status < 300 && authedRe.match(bodyStr).hasMatch();
            const bool needsLogin =
                !authed && (status == 401 || status == 403 || pwReqRe.match(bodyStr).hasMatch());
            if (needsLogin) {
                if (apiKey.isEmpty()) {
                    finishReply(tr("Unauthorized"));
                    return;
                }
                QJsonObject loginBody;
                loginBody.insert(QStringLiteral("password"), apiKey);
                m_http.request(
                    QStringLiteral("POST"), QUrl(root + QStringLiteral("/api/auth/login")),
                    QJsonDocument(loginBody).toJson(QJsonDocument::Compact), apiKey,
                    QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
                    [finishReply, startSession](int code, const QString &, const QByteArray &, const QString &err) {
                        if (code >= 200 && code < 300)
                            startSession();
                        else if (code == 401 || code == 403)
                            finishReply(tr("Unauthorized"));
                        else
                            finishReply(!err.isEmpty() ? err : tr("Could not reach Hermes."));
                    });
                return;
            }
            startSession();
        });
}

void Backend::ask(const QString &question) {
    if (m_asking)
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    const QString provider = settings.value(QStringLiteral("provider")).toString(QStringLiteral("XAI")).toUpper();

    const QString rawHermesWeb = settings.value(QStringLiteral("hermesWebUrl")).toString().trimmed();
    const QString rawHermesBase = settings.value(QStringLiteral("hermesBaseUrl")).toString().trimmed();
    const auto hermesUrls = hermesResolvedUrls(rawHermesWeb, rawHermesBase);
    const bool isHermes = (provider == QLatin1String("HERMES"));
    const bool hermesDirect =
        isHermes && (!hermesUrls.webUrl.isEmpty() || !hermesUrls.apiBase.isEmpty()) &&
        (isLocalOrLanUrl(hermesUrls.webUrl) || isLocalOrLanUrl(hermesUrls.apiBase) ||
         (!isPublicHttpsUrl(hermesUrls.webUrl) && !isPublicHttpsUrl(hermesUrls.apiBase)) || m_token.isEmpty());

    if (!m_includeAi && !hermesDirect) {
        go(QStringLiteral("settings"));
        setStatus(tr("Turn on Include AI credentials in settings. The key stays out of sync until then."));
        return;
    }

    const QString base = providerBase(provider, settings);
    if (base.isEmpty()) {
        setStatus(isHermes ? tr("Set a Hermes Web UI or API URL first.")
                           : tr("The web app can only reach a public HTTPS host. A LAN box stays on the phone."));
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

    if (hermesDirect) {
        const bool preferApi = rawHermesWeb.isEmpty() && !rawHermesBase.isEmpty();
        askHermesDirect(hermesUrls.webUrl, hermesUrls.apiBase, settings.value(QStringLiteral("model")).toString(),
                        bearer, turns, preferApi, finishReply);
        return;
    }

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
            const auto resolved = hermesResolvedUrls(activeSettings.value(QStringLiteral("hermesWebUrl")).toString(),
                                                     activeSettings.value(QStringLiteral("hermesBaseUrl")).toString());
            if (isPublicHttpsUrl(resolved.webUrl))
                plan.insert(QStringLiteral("webUrl"), resolved.webUrl);
            if (isPublicHttpsUrl(resolved.apiBase))
                plan.insert(QStringLiteral("apiBase"), resolved.apiBase);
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
