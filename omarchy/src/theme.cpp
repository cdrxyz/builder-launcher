// Theme watching follows Omacut (MIT, David Heinemeier Hansson).
#include "theme.h"

#include <QColor>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QStandardPaths>
#include <cmath>

Theme::Theme(const QString &directory, QObject *parent, const QString &hyprctl, const QString &hyprSocket)
    : QObject(parent),
      m_directory(directory.isEmpty() ? QDir::homePath() + "/.local/state/omarchy/current" : directory) {
    m_debounce.setSingleShot(true);
    m_debounce.setInterval(80);
    connect(&m_watcher, &QFileSystemWatcher::directoryChanged, this, [this] { m_debounce.start(); });
    connect(&m_watcher, &QFileSystemWatcher::fileChanged, this, [this] { m_debounce.start(); });
    connect(&m_debounce, &QTimer::timeout, this, &Theme::reload);

    // Corners follow Hyprland's effective rounding, which themes and personal
    // overrides can both set, so ask hyprctl rather than reading its config.
    // Without Hyprland the corners stay sharp, like Omarchy's default.
    const QString signature = qEnvironmentVariable("HYPRLAND_INSTANCE_SIGNATURE");
    const QString runtimeDir = qEnvironmentVariable("XDG_RUNTIME_DIR");
    m_hyprctl = !hyprctl.isEmpty() ? hyprctl
              : directory.isEmpty() && !signature.isEmpty()
                  ? QStandardPaths::findExecutable("hyprctl") : QString();
    if (!hyprSocket.isEmpty()) {
        m_hyprSocketPath = hyprSocket;
    } else if (directory.isEmpty() && !signature.isEmpty()) {
        const QString base = !runtimeDir.isEmpty() ? runtimeDir : QStringLiteral("/tmp");
        m_hyprSocketPath = base + QStringLiteral("/hypr/") + signature + QStringLiteral("/.socket2.sock");
    }

    m_roundingTimeout.setSingleShot(true);
    m_roundingTimeout.setInterval(500);
    connect(&m_roundingTimeout, &QTimer::timeout, &m_roundingProcess, &QProcess::kill);
    connect(&m_roundingProcess, &QProcess::errorOccurred, this, [this] { m_roundingTimeout.stop(); });
    connect(&m_roundingProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        m_roundingTimeout.stop();
        const auto value = QJsonDocument::fromJson(m_roundingProcess.readAllStandardOutput()).object().value("int");
        if (code != 0 || status != QProcess::NormalExit || !value.isDouble() || value.toInt(-1) < 0)
            return;
        if (value.toInt() != m_radius) {
            m_radius = value.toInt();
            emit changed();
        }
    });

    m_hyprReconnect.setSingleShot(true);
    connect(&m_hyprReconnect, &QTimer::timeout, this, &Theme::connectHyprSocket);
    connect(&m_hyprSocket, &QLocalSocket::connected, this, [this] {
        m_hyprBackoffMs = 1000;
        m_hyprBuffer.clear();
        refreshRounding();
    });
    connect(&m_hyprSocket, &QLocalSocket::readyRead, this, [this] {
        m_hyprBuffer.append(m_hyprSocket.readAll());
        if (m_hyprBuffer.size() > 65536)
            m_hyprBuffer.clear();
        bool reloaded = false;
        while (true) {
            const int nl = m_hyprBuffer.indexOf('\n');
            if (nl < 0)
                break;
            const QByteArray line = m_hyprBuffer.left(nl).trimmed();
            m_hyprBuffer.remove(0, nl + 1);
            if (line == QByteArrayLiteral("configreloaded") || line.startsWith(QByteArrayLiteral("configreloaded>>")))
                reloaded = true;
        }
        if (reloaded)
            refreshRounding();
    });
    connect(&m_hyprSocket, &QLocalSocket::disconnected, this, &Theme::scheduleHyprReconnect);
    connect(&m_hyprSocket, &QLocalSocket::errorOccurred, this, [this](QLocalSocket::LocalSocketError) {
        scheduleHyprReconnect();
    });

    reload();
    if (!m_hyprctl.isEmpty() && !m_hyprSocketPath.isEmpty())
        connectHyprSocket();
}

Theme::~Theme() {
    m_hyprReconnect.stop();
    m_hyprSocket.disconnect(this);
    m_hyprSocket.abort();
    m_roundingTimeout.stop();
    if (m_roundingProcess.state() != QProcess::NotRunning) {
        m_roundingProcess.kill();
        m_roundingProcess.waitForFinished(1000);
    }
}

void Theme::connectHyprSocket() {
    if (m_hyprctl.isEmpty() || m_hyprSocketPath.isEmpty())
        return;
    if (m_hyprSocket.state() != QLocalSocket::UnconnectedState)
        return;
    m_hyprSocket.connectToServer(m_hyprSocketPath, QIODevice::ReadOnly);
}

void Theme::scheduleHyprReconnect() {
    if (m_hyprctl.isEmpty() || m_hyprSocketPath.isEmpty() || m_hyprReconnect.isActive())
        return;
    m_hyprReconnect.start(m_hyprBackoffMs);
    m_hyprBackoffMs = qMin(m_hyprBackoffMs * 2, 30000);
}

void Theme::refreshRounding() {
    if (m_hyprctl.isEmpty() || m_roundingProcess.state() != QProcess::NotRunning)
        return;
    m_roundingProcess.start(m_hyprctl, {"-j", "getoption", "decoration:rounding"});
    m_roundingTimeout.start();
}

QString Theme::readAccent(const QString &path) {
    QFile file(path);
    if (file.open(QIODevice::ReadOnly)) {
        const QRegularExpression expression(R"re(^\s*accent\s*=\s*["'](#[0-9a-fA-F]{6})["'])re",
                                            QRegularExpression::MultilineOption);
        const auto match = expression.match(QString::fromUtf8(file.readAll()));
        if (match.hasMatch())
            return match.captured(1);
    }
    return "#FFD60A";
}

// Black or white, whichever reads on the accent (WCAG relative luminance).
QString Theme::accentForeground() const {
    const QColor c(m_accent);
    auto linear = [](double v) { return v <= .04045 ? v / 12.92 : std::pow((v + .055) / 1.055, 2.4); };
    const double luminance = .2126 * linear(c.redF()) + .7152 * linear(c.greenF()) + .0722 * linear(c.blueF());
    return luminance > .179 ? "black" : "white";
}

void Theme::reload() {
    refreshRounding();
    const auto paths = m_watcher.files() + m_watcher.directories();
    if (!paths.isEmpty())
        m_watcher.removePaths(paths);

    // A theme switch replaces symlinks and files, so watch the parents too and
    // re-arm after every change. Watching the nearest existing ancestor means
    // installing Omarchy later works without restarting the app.
    QString ancestor = m_directory;
    while (!QFileInfo::exists(ancestor) && ancestor != "/")
        ancestor = QFileInfo(ancestor).absolutePath();
    QStringList candidates{ancestor, QFileInfo(ancestor).absolutePath(), m_directory,
                           m_directory + "/theme", m_directory + "/theme/colors.toml"};
    candidates.removeDuplicates();
    for (const auto &path : candidates)
        if (QFileInfo::exists(path))
            m_watcher.addPath(path);

    const auto accent = readAccent(m_directory + "/theme/colors.toml");
    if (accent != m_accent) {
        m_accent = accent;
        emit changed();
    }
}
