#include "backend.h"

#include "hermes.h"
#include "library.h"

#include <QClipboard>
#include <QDateTime>
#include <QDesktopServices>
#include <QGuiApplication>
#include <QJsonArray>
#include <QJsonDocument>
#include <QRegularExpression>
#include <QUrl>
#include <algorithm>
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
    if (key == QLatin1String("NOUS"))
        return QStringLiteral("https://inference-api.nousresearch.com/v1");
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
    if (key == QLatin1String("OLLAMA")) {
        const QString candidate = normalizeHermesUrl(settings.value(QStringLiteral("hermesBaseUrl")).toString());
        return candidate.isEmpty() ? QStringLiteral("http://localhost:11434/v1") : candidate;
    }
    if (key == QLatin1String("LMSTUDIO")) {
        const QString candidate = normalizeHermesUrl(settings.value(QStringLiteral("hermesBaseUrl")).toString());
        return candidate.isEmpty() ? QStringLiteral("http://localhost:1234/v1") : candidate;
    }
    if (key == QLatin1String("GENERIC")) {
        return normalizeHermesUrl(settings.value(QStringLiteral("hermesBaseUrl")).toString());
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

bool isLlmAuthFailureText(const QString &text) {
    const QString trimmed = text.trimmed();
    if (trimmed.isEmpty())
        return false;
    static const QRegularExpression kDirectAuth(QStringLiteral("^LLM error (?:401|403)\\b"),
                                                QRegularExpression::CaseInsensitiveOption);
    if (kDirectAuth.match(trimmed).hasMatch())
        return true;
    static const QRegularExpression kBadReq(QStringLiteral("^LLM error 400\\b"),
                                            QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression kAuthDetail(
        QStringLiteral("\\b(?:(?:incorrect|invalid|expired|revoked|missing)\\s+(?:api[\\s_-]?key|bearer(?:\\s+token)?|access[\\s_-]?token|oauth(?:\\s+token)?|credentials?)|(?:api[\\s_-]?key|access[\\s_-]?token|bearer(?:\\s+token)?|token)\\s+(?:(?:is|has)\\s+)?(?:invalid|incorrect|expired|revoked|disabled)|invalid_api_key|unauthenticated|unauthorized|authentication\\s+failed)\\b"),
        QRegularExpression::CaseInsensitiveOption);
    return kBadReq.match(trimmed).hasMatch() && kAuthDetail.match(trimmed).hasMatch();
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
    qsizetype offset = 0;
    QString doneText;
    QString errorText;
    bool sawDone = false;
    bool sawError = false;
    bool sawSse = false;

    void processFrame(const QString &frame, const std::function<void(const QString &)> &onSearch,
                      const std::function<void(const QVariantMap &)> &onHermes = nullptr) {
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
        const QString rawData = dataLines.join(QLatin1Char('\n'));
        const QByteArray data = rawData.toUtf8();
        const auto parsed = QJsonDocument::fromJson(data).object();
        if (event == QLatin1String("error") || event == QLatin1String("apperror")) {
            sawError = true;
            errorText = parsed.value(QStringLiteral("error")).toString(
                parsed.value(QStringLiteral("message")).toString(QString::fromUtf8(data)));
        } else if (event == QLatin1String("search")) {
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
        } else if (onHermes) {
            const QVariantMap ev = parseHermesStreamEvent(event, rawData);
            if (ev.value(QStringLiteral("type")).toString() != QLatin1String("ignore"))
                onHermes(ev);
        }
    }

    void feed(const QByteArray &chunk, const std::function<void(const QString &)> &onSearch,
              const std::function<void(const QVariantMap &)> &onHermes = nullptr) {
        if (chunk.isEmpty())
            return;
        const qsizetype prevSize = buffer.size();
        if (chunk.contains('\r')) {
            QByteArray normalized = chunk;
            normalized.replace("\r\n", "\n");
            if (prevSize > offset && buffer.back() == '\r' && !normalized.isEmpty() && normalized.front() == '\n')
                buffer.chop(1);
            buffer.append(normalized);
        } else {
            if (prevSize > offset && buffer.back() == '\r' && chunk.front() == '\n')
                buffer.chop(1);
            buffer.append(chunk);
        }
        while (true) {
            const qsizetype sep = buffer.indexOf("\n\n", offset);
            if (sep < 0)
                break;
            const QString frame = QString::fromUtf8(buffer.constData() + offset, sep - offset);
            offset = sep + 2;
            processFrame(frame, onSearch, onHermes);
        }
        if (offset >= buffer.size()) {
            buffer.clear();
            offset = 0;
        } else if (offset > 4096 && offset * 2 >= buffer.size()) {
            buffer.remove(0, offset);
            offset = 0;
        }
    }

    void finish(const std::function<void(const QString &)> &onSearch,
                const std::function<void(const QVariantMap &)> &onHermes = nullptr) {
        if (offset < buffer.size()) {
            QByteArray rem = buffer.mid(offset);
            rem.replace("\r\n", "\n");
            if (!rem.trimmed().isEmpty())
                processFrame(QString::fromUtf8(rem), onSearch, onHermes);
        }
        buffer.clear();
        offset = 0;
    }
};

} // namespace

QString Backend::aiProvider() const {
    return m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("provider")).toString(QStringLiteral("XAI")).toUpper();
}

QString Backend::aiModel() const {
    return m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("model")).toString().trimmed();
}

QString Backend::aiBaseUrl() const {
    return m_doc.value(QStringLiteral("settings")).toObject().value(QStringLiteral("hermesBaseUrl")).toString().trimmed();
}

QString Backend::aiAccessStatus() const {
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    const QString provider = aiProvider();
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (oauthValid(settings, now)) {
        const QString account = settings.value(QStringLiteral("oauthAccount")).toString().trimmed();
        return account.isEmpty() ? tr("Signed in via OAuth") : tr("Signed in via OAuth (%1)").arg(account);
    }
    if (needsOauthRefresh(settings, provider, now))
        return tr("OAuth refresh on next question");
    if (!settings.value(QStringLiteral("apiKey")).toString().trimmed().isEmpty())
        return tr("Using API key");
    if (provider == QLatin1String("HERMES")) {
        const auto resolved = hermesResolvedUrls(hermesWebUrl(), hermesBaseUrl());
        const QString target = !resolved.webUrl.isEmpty() ? resolved.webUrl : resolved.apiBase;
        return target.isEmpty() ? tr("No Hermes URL set") : tr("Using Hermes at %1").arg(target);
    }
    if (provider == QLatin1String("OLLAMA") || provider == QLatin1String("LMSTUDIO")) {
        const QString label = provider == QLatin1String("OLLAMA") ? QStringLiteral("Ollama") : QStringLiteral("LM Studio");
        return tr("Using %1 at %2").arg(label, providerBase(provider, settings));
    }
    return tr("No API key set");
}

QVariantList Backend::chatThreads() const {
    const auto chats = m_doc.value(QStringLiteral("chats")).toArray();
    struct Entry {
        QString id;
        QString title;
        double stamp = 0;
    };
    QVector<Entry> entries;
    entries.reserve(chats.size());
    for (const auto &value : chats) {
        const auto thread = value.toObject();
        const QString id = thread.value(QStringLiteral("id")).toString();
        if (id.isEmpty())
            continue;
        QString title = thread.value(QStringLiteral("title")).toString().trimmed();
        if (title.isEmpty()) {
            const auto msgs = thread.value(QStringLiteral("messages")).toArray();
            if (!msgs.isEmpty())
                title = msgs.first().toObject().value(QStringLiteral("content")).toString().simplified();
        }
        if (title.isEmpty())
            title = tr("Chat");
        if (title.size() > 48)
            title = title.left(47) + QStringLiteral("…");
        const double updated = thread.value(QStringLiteral("updatedAt")).toDouble();
        const double created = thread.value(QStringLiteral("createdAt")).toDouble();
        entries.append(Entry{id, title, qMax(updated, created)});
    }
    std::stable_sort(entries.begin(), entries.end(), [](const Entry &a, const Entry &b) {
        return a.stamp > b.stamp;
    });
    QVariantList out;
    for (const auto &e : entries) {
        out.append(QVariantMap{{QStringLiteral("id"), e.id},
                               {QStringLiteral("title"), e.title},
                               {QStringLiteral("updatedAt"), e.stamp}});
    }
    return out;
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

void Backend::setAiModel(const QString &model) {
    const QString clean = model.trimmed();
    if (clean == aiModel())
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("model"), clean);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    setStatus(clean.isEmpty() ? tr("Cleared model.") : tr("Saved model."));
}

void Backend::setAiBaseUrl(const QString &url) {
    const QString clean = url.trimmed();
    if (!clean.isEmpty() && normalizeHermesUrl(clean).isEmpty()) {
        setStatus(tr("Enter a valid http:// or https:// URL."));
        return;
    }
    if (clean == aiBaseUrl())
        return;
    auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    settings.insert(QStringLiteral("hermesBaseUrl"), clean);
    auto next = m_doc;
    next.insert(QStringLiteral("settings"), settings);
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
    setStatus(clean.isEmpty() ? tr("Cleared base URL.") : tr("Saved base URL."));
}

void Backend::newChat() {
    m_newChatDraft = true;
    m_detailId.clear();
    m_page = QStringLiteral("chat");
    m_prompt = QStringLiteral("?");
    m_status.clear();
    rebuild();
}

void Backend::selectChat(const QString &id) {
    const QString trimmed = id.trimmed();
    if (trimmed.isEmpty())
        return;
    if (findById(m_doc.value(QStringLiteral("chats")).toArray(), trimmed).isEmpty())
        return;
    m_newChatDraft = false;
    m_detailId = trimmed;
    m_page = QStringLiteral("chat");
    m_prompt = QStringLiteral("?");
    m_status.clear();
    rebuild();
}

void Backend::deleteChat(const QString &id) {
    const QString trimmed = id.trimmed();
    if (trimmed.isEmpty())
        return;
    const auto chats = m_doc.value(QStringLiteral("chats")).toArray();
    QJsonArray kept;
    bool removed = false;
    for (const auto &value : chats) {
        if (value.toObject().value(QStringLiteral("id")).toString() == trimmed) {
            removed = true;
            continue;
        }
        kept.append(value);
    }
    if (!removed)
        return;
    QJsonArray deleted = m_doc.value(QStringLiteral("deletedChatIds")).toArray();
    deleted.append(trimmed);
    auto next = m_doc;
    next.insert(QStringLiteral("chats"), kept);
    next.insert(QStringLiteral("deletedChatIds"), deleted);
    if (m_detailId == trimmed) {
        m_detailId.clear();
        m_newChatDraft = false;
    }
    mutate(touchExported(next, QDateTime::currentMSecsSinceEpoch()));
}

void Backend::copyText(const QString &text) {
    if (text.isEmpty())
        return;
    if (QClipboard *cb = QGuiApplication::clipboard())
        cb->setText(text);
    setStatus(tr("Copied."));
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
            if (ok) {
                m_hermesProbeStatus = tr("Hermes connected");
                fetchHermesModels();
            } else if (code == 401 || code == 403)
                m_hermesProbeStatus = tr("Unauthorized");
            else
                m_hermesProbeStatus = msg.isEmpty() ? tr("Could not reach Hermes.") : msg;
            setStatus(m_hermesProbeStatus);
        });
}

QString Backend::hermesModelLabel() const {
    return hermesModelDisplayLabel(aiModel(), m_hermesModelGroups, m_hermesDefaultModel);
}

QVariantList Backend::filteredHermesModels(const QString &query) const {
    return filterHermesModelGroups(m_hermesModelGroups, query);
}

void Backend::fetchHermesModels() {
    const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
    const QString rawWeb = settings.value(QStringLiteral("hermesWebUrl")).toString().trimmed();
    const QString rawBase = settings.value(QStringLiteral("hermesBaseUrl")).toString().trimmed();
    const QString apiKey = settings.value(QStringLiteral("apiKey")).toString().trimmed();
    const auto resolved = hermesResolvedUrls(rawWeb, rawBase);
    if (resolved.webUrl.isEmpty() && resolved.apiBase.isEmpty()) {
        m_hermesModelGroups.clear();
        m_hermesDefaultModel.clear();
        m_hermesModelsLoading = false;
        m_hermesModelsStatus = tr("Set a Hermes Web UI or API URL first.");
        emit changed();
        return;
    }

    const int gen = ++m_hermesModelsGen;
    m_hermesModelsLoading = true;
    m_hermesModelsStatus = tr("Loading models…");
    emit changed();

    const bool preferDirect = isLocalOrLanUrl(resolved.webUrl) || isLocalOrLanUrl(resolved.apiBase) ||
                              (!isPublicHttpsUrl(resolved.webUrl) && !isPublicHttpsUrl(resolved.apiBase)) ||
                              m_token.isEmpty();
    if (preferDirect) {
        fetchHermesModelsDirect(resolved.webUrl, resolved.apiBase, apiKey, gen);
        return;
    }

    QJsonObject body;
    body.insert(QStringLiteral("webUrl"), rawWeb);
    body.insert(QStringLiteral("apiBase"), rawBase);
    body.insert(QStringLiteral("apiKey"), apiKey);
    api(QStringLiteral("POST"), QStringLiteral("/api/ai/hermes/models"), body, true,
        [this, gen](QJsonObject res, QString error) {
            if (gen != m_hermesModelsGen)
                return;
            m_hermesModelsLoading = false;
            if (!error.isEmpty() || !res.value(QStringLiteral("ok")).toBool()) {
                m_hermesModelsStatus = !error.isEmpty()
                                           ? error
                                           : res.value(QStringLiteral("message")).toString(tr("Could not load models."));
                emit changed();
                return;
            }
            const QVariantMap catalog = parseHermesModelsCatalog(QJsonDocument(res).toJson(QJsonDocument::Compact));
            m_hermesModelGroups = catalog.value(QStringLiteral("groups")).toList();
            m_hermesDefaultModel = catalog.value(QStringLiteral("defaultModel")).toString();
            int total = 0;
            for (const auto &g : m_hermesModelGroups)
                total += g.toMap().value(QStringLiteral("models")).toList().size();
            m_hermesModelsStatus = total > 0
                                       ? tr("%1 models across %2 provider(s)").arg(total).arg(m_hermesModelGroups.size())
                                       : tr("No models returned.");
            emit changed();
        });
}

void Backend::fetchHermesModelsDirect(const QString &webUrl, const QString &apiBase, const QString &apiKey, int gen) {
    auto applyCatalog = [this, gen](const QVariantMap &catalog) -> bool {
        if (gen != m_hermesModelsGen)
            return true;
        const QVariantList groups = catalog.value(QStringLiteral("groups")).toList();
        if (groups.isEmpty())
            return false;
        m_hermesModelsLoading = false;
        m_hermesModelGroups = groups;
        m_hermesDefaultModel = catalog.value(QStringLiteral("defaultModel")).toString();
        int total = 0;
        for (const auto &g : groups)
            total += g.toMap().value(QStringLiteral("models")).toList().size();
        m_hermesModelsStatus = tr("%1 models across %2 provider(s)").arg(total).arg(groups.size());
        emit changed();
        return true;
    };

    auto tryApiFallback = [this, apiBase, apiKey, gen, applyCatalog](const QString &errFallback) {
        if (gen != m_hermesModelsGen)
            return;
        const QString root = hermesChatRoot(apiBase);
        if (root.isEmpty()) {
            m_hermesModelsLoading = false;
            m_hermesModelsStatus = errFallback;
            emit changed();
            return;
        }
        m_http.request(
            QStringLiteral("GET"), QUrl(root + QStringLiteral("/models")), {}, apiKey,
            QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
            [this, gen, applyCatalog, errFallback](int status, const QString &, const QByteArray &body, const QString &) {
                if (gen != m_hermesModelsGen)
                    return;
                if (status >= 200 && status < 300 && applyCatalog(parseHermesModelsCatalog(body)))
                    return;
                m_hermesModelsLoading = false;
                m_hermesModelsStatus = errFallback;
                emit changed();
            });
    };

    const QString webRoot = normalizeHermesUrl(webUrl);
    if (webRoot.isEmpty()) {
        tryApiFallback(tr("Could not load models."));
        return;
    }

    auto fetchFromWeb = [this, webRoot, apiKey, gen, applyCatalog, tryApiFallback]() {
        m_http.request(
            QStringLiteral("GET"), QUrl(webRoot + QStringLiteral("/api/models")), {}, apiKey,
            QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
            [this, webRoot, apiKey, gen, applyCatalog, tryApiFallback](int status, const QString &,
                                                                       const QByteArray &body, const QString &) {
                if (gen != m_hermesModelsGen)
                    return;
                if (status >= 200 && status < 300 && applyCatalog(parseHermesModelsCatalog(body)))
                    return;
                m_http.request(
                    QStringLiteral("GET"), QUrl(webRoot + QStringLiteral("/api/providers")), {}, apiKey,
                    QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
                    [this, gen, applyCatalog, tryApiFallback](int pStatus, const QString &, const QByteArray &pBody, const QString &) {
                        if (gen != m_hermesModelsGen)
                            return;
                        if (pStatus >= 200 && pStatus < 300 && applyCatalog(parseHermesModelsCatalog(pBody)))
                            return;
                        tryApiFallback(tr("Could not load models from Hermes."));
                    });
            });
    };

    m_http.request(
        QStringLiteral("GET"), QUrl(webRoot + QStringLiteral("/api/auth/status")), {}, apiKey,
        QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
        [this, webRoot, apiKey, gen, fetchFromWeb, tryApiFallback](int status, const QString &,
                                                                   const QByteArray &body, const QString &) {
            if (gen != m_hermesModelsGen)
                return;
            if (status == 404 || status == 0) {
                tryApiFallback(tr("Could not reach Hermes."));
                return;
            }
            const QString bodyStr = QString::fromUtf8(body);
            static const QRegularExpression authedRe(QStringLiteral("\"authenticated\"\\s*:\\s*true"));
            static const QRegularExpression pwReqRe(QStringLiteral("\"password_required\"\\s*:\\s*true"));
            const bool authed = status >= 200 && status < 300 && authedRe.match(bodyStr).hasMatch();
            const bool needsLogin = !authed && (status == 401 || status == 403 || pwReqRe.match(bodyStr).hasMatch());
            if (needsLogin) {
                if (apiKey.isEmpty()) {
                    tryApiFallback(tr("Hermes Web UI needs a password in settings."));
                    return;
                }
                QJsonObject loginBody;
                loginBody.insert(QStringLiteral("password"), apiKey);
                m_http.request(
                    QStringLiteral("POST"), QUrl(webRoot + QStringLiteral("/api/auth/login")),
                    QJsonDocument(loginBody).toJson(QJsonDocument::Compact), apiKey,
                    QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
                    [this, gen, fetchFromWeb, tryApiFallback](int code, const QString &, const QByteArray &, const QString &) {
                        if (gen != m_hermesModelsGen)
                            return;
                        if (code >= 200 && code < 300)
                            fetchFromWeb();
                        else
                            tryApiFallback(tr("Unauthorized"));
                    });
                return;
            }
            fetchFromWeb();
        });
}

void Backend::flushHermesStreamNotify() {
    m_hermesStreamTimer.stop();
    if (!m_hermesStreamPending)
        return;
    m_hermesStreamPending = false;
    emit changed();
}

void Backend::clearHermesLiveState() {
    stopHermesPendingPoll();
    m_hermesStreamTimer.stop();
    m_hermesStreamPending = false;
    m_hermesSessionId.clear();
    m_hermesActiveRoot.clear();
    m_hermesActiveKey.clear();
    m_hermesActiveDirect = false;
    m_hermesActivity.clear();
    m_hermesStreamDraft.clear();
    m_hermesPendingApproval.clear();
    m_hermesPendingClarify.clear();
    m_hermesActionBusy = false;
}

void Backend::stopHermesPendingPoll() {
    m_hermesPollTimer.stop();
    m_hermesPollTimer.disconnect();
}

void Backend::startHermesPendingPoll(const QString &root, const QString &apiKey, const QString &sessionId) {
    stopHermesPendingPoll();
    if (root.isEmpty() || sessionId.isEmpty())
        return;
    m_hermesPollTimer.setInterval(1500);
    m_hermesPollTimer.setSingleShot(false);
    QObject::connect(&m_hermesPollTimer, &QTimer::timeout, this, [this, root, apiKey, sessionId]() {
        if (!m_asking || m_hermesSessionId != sessionId) {
            stopHermesPendingPoll();
            return;
        }
        const QString enc = QString::fromUtf8(QUrl::toPercentEncoding(sessionId));
        m_http.request(
            QStringLiteral("GET"), QUrl(root + QStringLiteral("/api/approval/pending?session_id=") + enc), {}, apiKey,
            QByteArrayLiteral("application/json"), 4000, nullptr,
            [this, sessionId](int status, const QString &, const QByteArray &body, const QString &) {
                if (!m_asking || m_hermesSessionId != sessionId || status < 200 || status >= 300)
                    return;
                const QVariantMap ev = parseHermesStreamEvent(QStringLiteral("approval"), QString::fromUtf8(body));
                const QVariantMap next = ev.value(QStringLiteral("pending")).toMap();
                if (next != m_hermesPendingApproval) {
                    m_hermesPendingApproval = next;
                    emit changed();
                }
            });
        m_http.request(
            QStringLiteral("GET"), QUrl(root + QStringLiteral("/api/clarify/pending?session_id=") + enc), {}, apiKey,
            QByteArrayLiteral("application/json"), 4000, nullptr,
            [this, sessionId](int status, const QString &, const QByteArray &body, const QString &) {
                if (!m_asking || m_hermesSessionId != sessionId || status < 200 || status >= 300)
                    return;
                const QVariantMap ev = parseHermesStreamEvent(QStringLiteral("clarify"), QString::fromUtf8(body));
                const QVariantMap next = ev.value(QStringLiteral("pending")).toMap();
                if (next != m_hermesPendingClarify) {
                    m_hermesPendingClarify = next;
                    emit changed();
                }
            });
    });
    m_hermesPollTimer.start();
}

void Backend::applyHermesStreamEvent(const QVariantMap &ev) {
    const QString type = ev.value(QStringLiteral("type")).toString();
    if (type == QLatin1String("session")) {
        const QString sid = ev.value(QStringLiteral("sessionId")).toString().trimmed();
        if (!sid.isEmpty())
            m_hermesSessionId = sid;
        return;
    }
    if (type == QLatin1String("token")) {
        m_hermesStreamDraft += ev.value(QStringLiteral("text")).toString();
        m_hermesStreamPending = true;
        if (!m_hermesStreamTimer.isActive())
            m_hermesStreamTimer.start();
        return;
    }
    if (type == QLatin1String("delta")) {
        m_hermesStreamDraft = ev.value(QStringLiteral("text")).toString();
        m_hermesStreamPending = true;
        if (!m_hermesStreamTimer.isActive())
            m_hermesStreamTimer.start();
        return;
    }
    if (type == QLatin1String("tool")) {
        const QString toolName = ev.value(QStringLiteral("name")).toString();
        const QString safeName = toolName.isEmpty() ? QStringLiteral("tool") : toolName;
        m_hermesActivity.append(QVariantMap{
            {QStringLiteral("kind"), QStringLiteral("tool")},
            {QStringLiteral("id"), ev.value(QStringLiteral("id")).toString()},
            {QStringLiteral("name"), safeName},
            {QStringLiteral("summary"), ev.value(QStringLiteral("summary")).toString()},
            {QStringLiteral("preview"), QString()},
            {QStringLiteral("duration"), -1.0},
            {QStringLiteral("status"), QStringLiteral("running")},
        });
        m_hermesStreamTimer.stop();
        m_hermesStreamPending = false;
        setStatus(tr("Running %1…").arg(safeName));
        emit changed();
        return;
    }
    if (type == QLatin1String("tool_complete")) {
        const QString id = ev.value(QStringLiteral("id")).toString();
        const QString rawName = ev.value(QStringLiteral("name")).toString();
        const QString name = rawName.isEmpty() ? QStringLiteral("tool") : rawName;
        int idx = -1;
        for (int i = m_hermesActivity.size() - 1; i >= 0; --i) {
            const auto row = m_hermesActivity.at(i).toMap();
            if (row.value(QStringLiteral("kind")).toString() != QLatin1String("tool") ||
                row.value(QStringLiteral("status")).toString() != QLatin1String("running"))
                continue;
            if ((!id.isEmpty() && row.value(QStringLiteral("id")).toString() == id) ||
                (id.isEmpty() && row.value(QStringLiteral("name")).toString() == name)) {
                idx = i;
                break;
            }
        }
        QString summary = ev.value(QStringLiteral("summary")).toString();
        if (summary.isEmpty() && idx >= 0)
            summary = m_hermesActivity.at(idx).toMap().value(QStringLiteral("summary")).toString();
        const QVariantMap completed{
            {QStringLiteral("kind"), QStringLiteral("tool")},
            {QStringLiteral("id"), id},
            {QStringLiteral("name"), name},
            {QStringLiteral("summary"), summary},
            {QStringLiteral("preview"), ev.value(QStringLiteral("preview")).toString()},
            {QStringLiteral("duration"), ev.contains(QStringLiteral("duration")) ? ev.value(QStringLiteral("duration")).toDouble() : -1.0},
            {QStringLiteral("status"), ev.value(QStringLiteral("isError")).toBool() ? QStringLiteral("error") : QStringLiteral("done")},
        };
        if (idx >= 0)
            m_hermesActivity[idx] = completed;
        else
            m_hermesActivity.append(completed);
        m_hermesStreamTimer.stop();
        m_hermesStreamPending = false;
        emit changed();
        return;
    }
    if (type == QLatin1String("reasoning")) {
        const QString text = ev.value(QStringLiteral("text")).toString();
        if (!m_hermesActivity.isEmpty() &&
            m_hermesActivity.last().toMap().value(QStringLiteral("kind")).toString() == QLatin1String("reasoning")) {
            QVariantMap last = m_hermesActivity.last().toMap();
            last.insert(QStringLiteral("text"), last.value(QStringLiteral("text")).toString() + text);
            m_hermesActivity[m_hermesActivity.size() - 1] = last;
        } else {
            m_hermesActivity.append(QVariantMap{
                {QStringLiteral("kind"), QStringLiteral("reasoning")},
                {QStringLiteral("text"), text},
            });
        }
        m_hermesStreamPending = true;
        if (!m_hermesStreamTimer.isActive())
            m_hermesStreamTimer.start();
        return;
    }
    if (type == QLatin1String("interim")) {
        m_hermesActivity.append(QVariantMap{
            {QStringLiteral("kind"), QStringLiteral("interim")},
            {QStringLiteral("text"), ev.value(QStringLiteral("text")).toString()},
        });
        m_hermesStreamTimer.stop();
        m_hermesStreamPending = false;
        emit changed();
        return;
    }
    if (type == QLatin1String("approval")) {
        const QString sid = ev.value(QStringLiteral("sessionId")).toString().trimmed();
        if (!sid.isEmpty())
            m_hermesSessionId = sid;
        m_hermesPendingApproval = ev.value(QStringLiteral("pending")).toMap();
        m_hermesStreamTimer.stop();
        m_hermesStreamPending = false;
        if (!m_hermesPendingApproval.isEmpty())
            setStatus(tr("Approval required"));
        emit changed();
        return;
    }
    if (type == QLatin1String("clarify")) {
        const QString sid = ev.value(QStringLiteral("sessionId")).toString().trimmed();
        if (!sid.isEmpty())
            m_hermesSessionId = sid;
        m_hermesPendingClarify = ev.value(QStringLiteral("pending")).toMap();
        m_hermesStreamTimer.stop();
        m_hermesStreamPending = false;
        if (!m_hermesPendingClarify.isEmpty())
            setStatus(tr("Hermes needs clarification"));
        emit changed();
    }
}

void Backend::respondHermesApproval(const QString &choice) {
    if (m_hermesActionBusy || m_hermesSessionId.isEmpty() || m_hermesPendingApproval.isEmpty())
        return;
    const QString clean = choice.trimmed().toLower();
    if (clean != QLatin1String("once") && clean != QLatin1String("session") &&
        clean != QLatin1String("always") && clean != QLatin1String("deny"))
        return;
    const QVariantMap pending = m_hermesPendingApproval;
    m_hermesActionBusy = true;
    emit changed();

    auto onDone = [this, clean, pending](bool ok, const QString &err) {
        m_hermesActionBusy = false;
        if (ok) {
            m_hermesPendingApproval.clear();
            const QString cmd = pending.value(QStringLiteral("command")).toString();
            const QString summary = cmd.isEmpty() ? pending.value(QStringLiteral("description")).toString() : cmd;
            m_hermesActivity.append(QVariantMap{
                {QStringLiteral("kind"), QStringLiteral("approval")},
                {QStringLiteral("status"), clean == QLatin1String("deny") ? QStringLiteral("denied") : QStringLiteral("done")},
                {QStringLiteral("name"), clean == QLatin1String("deny") ? tr("Denied approval") : tr("Approved (%1)").arg(clean)},
                {QStringLiteral("summary"), summary},
            });
        } else {
            setStatus(err.isEmpty() ? tr("Could not send approval response.") : err);
        }
        emit changed();
    };

    if (m_hermesActiveDirect && !m_hermesActiveRoot.isEmpty()) {
        QJsonObject payload;
        payload.insert(QStringLiteral("session_id"), m_hermesSessionId);
        payload.insert(QStringLiteral("choice"), clean);
        const QString aid = pending.value(QStringLiteral("approvalId")).toString();
        if (!aid.isEmpty())
            payload.insert(QStringLiteral("approval_id"), aid);
        m_http.request(
            QStringLiteral("POST"), QUrl(m_hermesActiveRoot + QStringLiteral("/api/approval/respond")),
            QJsonDocument(payload).toJson(QJsonDocument::Compact), m_hermesActiveKey,
            QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
            [onDone](int status, const QString &, const QByteArray &, const QString &err) {
                onDone(status >= 200 && status < 300, err);
            });
    } else {
        const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
        QJsonObject body;
        body.insert(QStringLiteral("webUrl"), settings.value(QStringLiteral("hermesWebUrl")).toString().trimmed());
        body.insert(QStringLiteral("apiBase"), settings.value(QStringLiteral("hermesBaseUrl")).toString().trimmed());
        body.insert(QStringLiteral("apiKey"), settings.value(QStringLiteral("apiKey")).toString().trimmed());
        body.insert(QStringLiteral("sessionId"), m_hermesSessionId);
        body.insert(QStringLiteral("approvalId"), pending.value(QStringLiteral("approvalId")).toString());
        body.insert(QStringLiteral("choice"), clean);
        api(QStringLiteral("POST"), QStringLiteral("/api/ai/hermes/approval"), body, true,
            [onDone](QJsonObject res, QString err) {
                onDone(err.isEmpty() && res.value(QStringLiteral("ok")).toBool(true), err);
            });
    }
}

void Backend::respondHermesClarify(const QString &answer) {
    const QString clean = answer.trimmed();
    if (m_hermesActionBusy || m_hermesSessionId.isEmpty() || m_hermesPendingClarify.isEmpty() || clean.isEmpty())
        return;
    const QVariantMap pending = m_hermesPendingClarify;
    m_hermesActionBusy = true;
    emit changed();

    auto onDone = [this, clean](bool ok, const QString &err) {
        m_hermesActionBusy = false;
        if (ok) {
            m_hermesPendingClarify.clear();
            m_hermesActivity.append(QVariantMap{
                {QStringLiteral("kind"), QStringLiteral("clarify")},
                {QStringLiteral("status"), QStringLiteral("done")},
                {QStringLiteral("name"), tr("Answered Hermes")},
                {QStringLiteral("summary"), clean},
            });
        } else {
            setStatus(err.isEmpty() ? tr("Could not send reply to Hermes.") : err);
        }
        emit changed();
    };

    if (m_hermesActiveDirect && !m_hermesActiveRoot.isEmpty()) {
        QJsonObject payload;
        payload.insert(QStringLiteral("session_id"), m_hermesSessionId);
        payload.insert(QStringLiteral("response"), clean);
        const QString cid = pending.value(QStringLiteral("clarifyId")).toString();
        if (!cid.isEmpty())
            payload.insert(QStringLiteral("clarify_id"), cid);
        m_http.request(
            QStringLiteral("POST"), QUrl(m_hermesActiveRoot + QStringLiteral("/api/clarify/respond")),
            QJsonDocument(payload).toJson(QJsonDocument::Compact), m_hermesActiveKey,
            QByteArrayLiteral("application/json"), kHermesProbeTimeoutMs, nullptr,
            [onDone](int status, const QString &, const QByteArray &, const QString &err) {
                onDone(status >= 200 && status < 300, err);
            });
    } else {
        const auto settings = m_doc.value(QStringLiteral("settings")).toObject();
        QJsonObject body;
        body.insert(QStringLiteral("webUrl"), settings.value(QStringLiteral("hermesWebUrl")).toString().trimmed());
        body.insert(QStringLiteral("apiBase"), settings.value(QStringLiteral("hermesBaseUrl")).toString().trimmed());
        body.insert(QStringLiteral("apiKey"), settings.value(QStringLiteral("apiKey")).toString().trimmed());
        body.insert(QStringLiteral("sessionId"), m_hermesSessionId);
        body.insert(QStringLiteral("clarifyId"), pending.value(QStringLiteral("clarifyId")).toString());
        body.insert(QStringLiteral("response"), clean);
        api(QStringLiteral("POST"), QStringLiteral("/api/ai/hermes/clarify"), body, true,
            [onDone](QJsonObject res, QString err) {
                onDone(err.isEmpty() && res.value(QStringLiteral("ok")).toBool(true), err);
            });
    }
}

void Backend::probeHermesDirect(const QString &webUrl, const QString &apiBase, const QString &apiKey, bool apiFirst,
                                int gen) {
    auto finish = [this, gen](bool ok, const QString &msg) {
        if (gen != m_hermesProbeGen)
            return;
        m_hermesProbing = false;
        m_hermesProbeStatus = ok ? tr("Hermes connected") : msg;
        setStatus(m_hermesProbeStatus);
        if (ok)
            fetchHermesModels();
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
                                 const QJsonArray &turns,
                                 const std::function<void(const QString &, const QString &)> &finishReply) {
    const QString root = hermesChatRoot(apiBase);
    if (root.isEmpty()) {
        finishReply({}, tr("Set a base URL first."));
        return;
    }
    const auto selected = parseHermesModelValue(model);
    QJsonObject payload;
    payload.insert(QStringLiteral("model"), selected.model.isEmpty() ? QStringLiteral("default") : selected.model);
    payload.insert(QStringLiteral("messages"), turns);
    payload.insert(QStringLiteral("stream"), false);

    m_http.request(
        QStringLiteral("POST"), QUrl(root + QStringLiteral("/chat/completions")),
        QJsonDocument(payload).toJson(QJsonDocument::Compact), apiKey, QByteArrayLiteral("application/json"),
        kAiChatTimeoutMs, nullptr,
        [finishReply](int status, const QString &, const QByteArray &body, const QString &transport) {
            if (status == 0 && !transport.isEmpty()) {
                finishReply({}, transport);
                return;
            }
            if (status == 401 || status == 403) {
                finishReply({}, tr("Unauthorized"));
                return;
            }
            if (status < 200 || status >= 300) {
                QString err;
                parseOpenAiChatReply(body, &err);
                finishReply({}, !err.isEmpty() ? err
                                               : (status == 0 ? tr("Could not reach the model.")
                                                              : QStringLiteral("HTTP %1").arg(status)));
                return;
            }
            QString apiErr;
            const QString reply = parseOpenAiChatReply(body, &apiErr);
            if (!apiErr.isEmpty()) {
                finishReply({}, apiErr);
                return;
            }
            finishReply(reply, {});
        });
}

void Backend::askHermesDirect(const QString &webUrl, const QString &apiBase, const QString &model,
                              const QString &apiKey, const QJsonArray &turns, bool preferApi,
                              const std::function<void(const QString &, const QString &)> &finishReply) {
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
        const auto selected = parseHermesModelValue(model);
        QJsonObject sessionPayload;
        if (!selected.model.isEmpty()) {
            sessionPayload.insert(QStringLiteral("model"), selected.model);
            if (!selected.providerId.isEmpty())
                sessionPayload.insert(QStringLiteral("model_provider"), selected.providerId);
        }
        m_http.request(
            QStringLiteral("POST"), QUrl(root + QStringLiteral("/api/session/new")),
            QJsonDocument(sessionPayload).toJson(QJsonDocument::Compact), apiKey,
            QByteArrayLiteral("application/json"), kAiChatTimeoutMs, nullptr,
            [this, root, apiBase, model, selected, apiKey, turns, finishReply](int status, const QString &,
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
                    finishReply({}, status == 401 || status == 403 ? tr("Unauthorized") : tr("Could not reach Hermes."));
                    return;
                }
                const QString sessionId = jsonStringField(body, QStringLiteral("session_id"));
                if (sessionId.isEmpty()) {
                    if (!apiBase.isEmpty()) {
                        askHermesDirectApi(apiBase, model, apiKey, turns, finishReply);
                        return;
                    }
                    finishReply({}, tr("Could not reach Hermes."));
                    return;
                }
                m_hermesSessionId = sessionId;
                m_hermesActiveRoot = root;
                m_hermesActiveKey = apiKey;
                m_hermesActiveDirect = true;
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
                if (!selected.model.isEmpty()) {
                    startBody.insert(QStringLiteral("model"), selected.model);
                    if (!selected.providerId.isEmpty())
                        startBody.insert(QStringLiteral("model_provider"), selected.providerId);
                    startBody.insert(QStringLiteral("explicit_model_pick"), true);
                }
                m_http.request(
                    QStringLiteral("POST"), QUrl(root + QStringLiteral("/api/chat/start")),
                    QJsonDocument(startBody).toJson(QJsonDocument::Compact), apiKey,
                    QByteArrayLiteral("application/json"), kAiChatTimeoutMs, nullptr,
                    [this, root, apiKey, sessionId, finishReply](int sCode, const QString &, const QByteArray &sBody,
                                                                 const QString &sErr) {
                        if (sCode < 200 || sCode >= 300) {
                            finishReply({}, !sErr.isEmpty() ? sErr : QStringLiteral("HTTP %1").arg(sCode));
                            return;
                        }
                        const QString streamId = jsonStringField(sBody, QStringLiteral("stream_id"));
                        if (streamId.isEmpty()) {
                            finishReply({}, tr("Could not reach Hermes."));
                            return;
                        }
                        startHermesPendingPoll(root, apiKey, sessionId);
                        auto parser = std::make_shared<ChatSseParser>();
                        auto onHermes = [this](const QVariantMap &ev) { applyHermesStreamEvent(ev); };
                        const QUrl streamUrl(root + QStringLiteral("/api/chat/stream?stream_id=") +
                                             QString::fromUtf8(QUrl::toPercentEncoding(streamId)));
                        m_http.request(
                            QStringLiteral("GET"), streamUrl, {}, apiKey, QByteArrayLiteral("text/event-stream"),
                            kAiChatTimeoutMs,
                            [parser, onHermes](const QByteArray &chunk) { parser->feed(chunk, nullptr, onHermes); },
                            [this, parser, onHermes, finishReply](int stCode, const QString &, const QByteArray &stBody, const QString &stErr) {
                                stopHermesPendingPoll();
                                parser->finish(nullptr, onHermes);
                                if (stCode < 200 || stCode >= 300) {
                                    finishReply({}, !stErr.isEmpty() ? stErr : QStringLiteral("HTTP %1").arg(stCode));
                                    return;
                                }
                                if (parser->sawError) {
                                    finishReply({}, parser->errorText.isEmpty() ? tr("Could not reach Hermes.") : parser->errorText);
                                    return;
                                }
                                QString reply = m_hermesStreamDraft;
                                if (reply.isEmpty()) {
                                    QString sseErr;
                                    reply = parseHermesSseReply(stBody, &sseErr);
                                    if (!sseErr.isEmpty()) {
                                        finishReply({}, sseErr);
                                        return;
                                    }
                                }
                                finishReply(reply, {});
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
                finishReply({}, tr("Could not reach Hermes."));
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
                    finishReply({}, tr("Unauthorized"));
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
                            finishReply({}, tr("Unauthorized"));
                        else
                            finishReply({}, !err.isEmpty() ? err : tr("Could not reach Hermes."));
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
    const bool isCustomOpenAi = (provider == QLatin1String("OLLAMA") || provider == QLatin1String("LMSTUDIO") ||
                                 provider == QLatin1String("GENERIC"));
    const QString base = providerBase(provider, settings);
    const bool hermesDirect =
        isHermes && (!hermesUrls.webUrl.isEmpty() || !hermesUrls.apiBase.isEmpty()) &&
        (isLocalOrLanUrl(hermesUrls.webUrl) || isLocalOrLanUrl(hermesUrls.apiBase) ||
         (!isPublicHttpsUrl(hermesUrls.webUrl) && !isPublicHttpsUrl(hermesUrls.apiBase)) || m_token.isEmpty());
    const bool openAiDirect =
        isCustomOpenAi && !base.isEmpty() &&
        (isLocalOrLanUrl(base) || !isPublicHttpsUrl(base) || m_token.isEmpty());

    if (!m_includeAi && !hermesDirect && !openAiDirect) {
        go(QStringLiteral("settings"));
        setStatus(tr("Turn on Include AI credentials in settings. The key stays out of sync until then."));
        return;
    }

    if (base.isEmpty()) {
        setStatus(isHermes ? tr("Set a Hermes Web UI or API URL first.") : tr("Set a base URL first."));
        return;
    }
    const bool willRefresh = needsOauthRefresh(settings, provider, now);
    bool usedOauth = false;
    const QString bearer = chatBearer(settings, now, &usedOauth);
    if (!providerKeyOptional(provider) && !openAiDirect && bearer.isEmpty() && !willRefresh) {
        setStatus(tr("Sign in to the provider on the phone, or save an API key here."));
        return;
    }
    const int auth = m_authGen;
    m_newChatDraft = false;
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
    clearHermesLiveState();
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
    const auto finishReply = [this, threadId, auth](const QString &text, const QString &error) {
        clearHermesLiveState();
        m_asking = false;
        if (auth != m_authGen) {
            emit changed();
            return;
        }
        if (!error.isEmpty()) {
            setStatus(error);
            emit changed();
            return;
        }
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

    if (openAiDirect) {
        askHermesDirectApi(base, settings.value(QStringLiteral("model")).toString(), bearer, turns, finishReply);
        return;
    }

    auto sendChat = std::make_shared<std::function<void(const QJsonObject &, bool, bool)>>();
    std::weak_ptr<std::function<void(const QJsonObject &, bool, bool)>> weakSendChat = sendChat;
    *sendChat = [this, provider, base, turns, auth, finishReply, weakSendChat](const QJsonObject &activeSettings,
                                                                               bool allowAuthRetry,
                                                                               bool allowOauthRetry) {
        if (auth != m_authGen) {
            finishReply({}, {});
            return;
        }
        bool oauth = false;
        const QString tok = chatBearer(activeSettings, QDateTime::currentMSecsSinceEpoch(), &oauth);
        if (!providerKeyOptional(provider) && tok.isEmpty()) {
            finishReply({}, tr("Sign in to the provider on the phone, or save an API key here."));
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
        auto retrySend = (allowAuthRetry || allowOauthRetry) ? weakSendChat.lock() : nullptr;
        const auto onSearch = [this, auth](const QString &progress) {
            if (auth == m_authGen && m_asking && !progress.isEmpty())
                setStatus(progress);
        };
        const auto onHermes = [this, auth](const QVariantMap &ev) {
            if (auth == m_authGen && m_asking)
                applyHermesStreamEvent(ev);
        };
        const auto handleDoneText = [this, provider, activeSettings, oauth, tok, allowOauthRetry, auth, retrySend, finishReply](
                                        const QString &replyText) {
            if (oauth && allowOauthRetry && retrySend && isLlmAuthFailureText(replyText)) {
                const QString refreshTok = activeSettings.value(QStringLiteral("oauthRefresh")).toString().trimmed();
                const QString fallbackKey = activeSettings.value(QStringLiteral("apiKey")).toString().trimmed();
                if (provider == QLatin1String("XAI") && !refreshTok.isEmpty()) {
                    QJsonObject refreshBody;
                    refreshBody.insert(QStringLiteral("provider"), provider);
                    refreshBody.insert(QStringLiteral("refreshToken"), refreshTok);
                    api(QStringLiteral("POST"), QStringLiteral("/api/ai/refresh"), refreshBody, true,
                        [this, activeSettings, tok, fallbackKey, auth, retrySend, finishReply, replyText](QJsonObject tokens, QString error) {
                            if (auth != m_authGen) {
                                finishReply({}, {});
                                return;
                            }
                            const QString access = tokens.value(QStringLiteral("accessToken")).toString().trimmed();
                            if (error.isEmpty() && !access.isEmpty() && access != tok) {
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
                                (*retrySend)(nextSettings, true, false);
                                return;
                            }
                            if (!fallbackKey.isEmpty() && fallbackKey != tok) {
                                auto keySettings = activeSettings;
                                keySettings.insert(QStringLiteral("oauthAccess"), QString());
                                keySettings.insert(QStringLiteral("oauthExpiresAtEpochMs"), 0.0);
                                (*retrySend)(keySettings, true, false);
                                return;
                            }
                            finishReply(replyText, {});
                        });
                    return;
                }
                if (!fallbackKey.isEmpty() && fallbackKey != tok) {
                    auto keySettings = activeSettings;
                    keySettings.insert(QStringLiteral("oauthAccess"), QString());
                    keySettings.insert(QStringLiteral("oauthExpiresAtEpochMs"), 0.0);
                    (*retrySend)(keySettings, true, false);
                    return;
                }
            }
            finishReply(replyText, {});
        };
        m_http.request(
            QStringLiteral("POST"), QUrl(m_api + QStringLiteral("/api/ai/chat")),
            QJsonDocument(plan).toJson(QJsonDocument::Compact), m_token,
            QByteArrayLiteral("text/event-stream, application/json"), kAiChatTimeoutMs,
            [parser, onSearch, onHermes](const QByteArray &chunk) { parser->feed(chunk, onSearch, onHermes); },
            [this, activeSettings, allowAuthRetry, allowOauthRetry, auth, retrySend, parser, onSearch, onHermes, finishReply, handleDoneText](
                int status, const QString &contentType, const QByteArray &body, const QString &transport) {
                parser->finish(onSearch, onHermes);
                if (auth != m_authGen) {
                    finishReply({}, {});
                    return;
                }
                if (status == 401 && allowAuthRetry && retrySend && !m_refresh.isEmpty()) {
                    refreshAuth([retrySend, activeSettings, allowOauthRetry, finishReply](const QString &refreshError) {
                        if (!refreshError.isEmpty()) {
                            finishReply({}, refreshError);
                            return;
                        }
                        (*retrySend)(activeSettings, false, allowOauthRetry);
                    });
                    return;
                }
                if (status == 0 && !transport.isEmpty()) {
                    finishReply({}, transport);
                    return;
                }
                const bool isSse = contentType.contains(QLatin1String("text/event-stream"), Qt::CaseInsensitive) ||
                                   parser->sawSse;
                if (isSse && status >= 200 && status < 300) {
                    if (parser->sawError) {
                        finishReply({}, parser->errorText.isEmpty() ? tr("Could not reach the model.") : parser->errorText);
                        return;
                    }
                    handleDoneText(parser->sawDone ? parser->doneText : QString());
                    return;
                }
                const auto obj = QJsonDocument::fromJson(body).object();
                if (status < 200 || status >= 300) {
                    const QString err = obj.value(QStringLiteral("error")).toString();
                    if (!err.isEmpty())
                        finishReply({}, err);
                    else if (!transport.isEmpty())
                        finishReply({}, transport);
                    else
                        finishReply({}, status == 0 ? tr("Could not reach the model.")
                                                    : QStringLiteral("HTTP %1").arg(status));
                    return;
                }
                const QString text = obj.value(QStringLiteral("text")).toString();
                if (!text.isEmpty()) {
                    handleDoneText(text);
                    return;
                }
                const QString err = obj.value(QStringLiteral("error")).toString();
                if (!err.isEmpty()) {
                    finishReply({}, err);
                    return;
                }
                finishReply({}, {});
            });
    };
    if (willRefresh) {
        QJsonObject refreshBody;
        refreshBody.insert(QStringLiteral("provider"), provider);
        refreshBody.insert(QStringLiteral("refreshToken"), settings.value(QStringLiteral("oauthRefresh")).toString());
        api(QStringLiteral("POST"), QStringLiteral("/api/ai/refresh"), refreshBody, true,
            [this, settings, auth, sendChat, finishReply](QJsonObject tokens, QString error) {
                if (auth != m_authGen) {
                    finishReply({}, {});
                    return;
                }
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
                    (*sendChat)(nextSettings, true, false);
                    return;
                }
                if (!settings.value(QStringLiteral("apiKey")).toString().trimmed().isEmpty()) {
                    (*sendChat)(settings, true, false);
                    return;
                }
                finishReply({}, !error.isEmpty() ? error : tr("OAuth refresh failed"));
            });
        return;
    }
    (*sendChat)(settings, true, true);
}
