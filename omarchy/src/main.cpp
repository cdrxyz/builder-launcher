// Builder Launcher — the desk for the builder.cdr.xyz account.

#include <QApplication>
#include <QCoreApplication>
#include <QIcon>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QTimer>
#include <QUrl>
#include <cstdio>

#include "backend.h"
#include "library.h"
#include "theme.h"
#include "translator.h"

namespace {

constexpr const char *kVersion = "0.1.0";

void printUsage(FILE *stream) {
    std::fprintf(stream,
                 "Usage: builder-launcher [COMMAND | OPTIONS]\n"
                 "\n"
                 "Commands:\n"
                 "  open                  Open or raise the desk window\n"
                 "  tasks                 Open the tasks page\n"
                 "  bar [CMD ...]         Send a command to the running desk\n"
                 "\n"
                 "Options:\n"
                 "  --demo                Run with sample data (does not touch live socket)\n"
                 "  --resident            Start hidden in the background for the bar\n"
                 "  --theme NAME          Set UI theme (cyberpunk, minimal, material, ios)\n"
                 "  --tone TONE           Set UI tone (dark, light)\n"
                 "  --page PAGE           Open directly on PAGE (home, tasks, notes, clock, ...)\n"
                 "  --screenshot PATH     Grab a screenshot to PATH and exit\n"
                 "  -h, --help            Show this help and exit\n"
                 "  -v, --version         Show version and exit\n");
}

} // namespace

int main(int argc, char *argv[]) {
    const QStringList args = [&] {
        QStringList out;
        for (int i = 1; i < argc; ++i)
            out.append(QString::fromLocal8Bit(argv[i]));
        return out;
    }();
    if (!args.isEmpty() && args.first() == QLatin1String("bar")) {
        QCoreApplication core(argc, argv);
        core.setApplicationName(QStringLiteral("builder-launcher"));
        core.setOrganizationName(QStringLiteral("cdr"));
        return sendBarCommand(args.mid(1));
    }

    bool demo = false;
    bool resident = false;
    QString screenshotPath;
    QString cliTheme;
    QString cliTone;
    QString cliPage;
    QString command;
    for (int i = 0; i < args.size(); ++i) {
        const QString &arg = args.at(i);
        if (arg == QLatin1String("-h") || arg == QLatin1String("--help")) {
            printUsage(stdout);
            return 0;
        }
        if (arg == QLatin1String("-v") || arg == QLatin1String("--version")) {
            std::printf("builder-launcher %s\n", kVersion);
            return 0;
        }
        if (arg == QLatin1String("--demo")) {
            demo = true;
            continue;
        }
        if (arg == QLatin1String("--resident")) {
            resident = true;
            continue;
        }
        if (arg == QLatin1String("--screenshot")) {
            if (i + 1 >= args.size() || args.at(i + 1).isEmpty()) {
                std::fprintf(stderr, "builder-launcher: --screenshot requires a file path\n");
                printUsage(stderr);
                return 2;
            }
            screenshotPath = args.at(++i);
            continue;
        }
        if (arg == QLatin1String("--theme")) {
            if (i + 1 >= args.size() || args.at(i + 1).isEmpty()) {
                std::fprintf(stderr, "builder-launcher: --theme requires a theme name\n");
                printUsage(stderr);
                return 2;
            }
            cliTheme = args.at(++i);
            continue;
        }
        if (arg == QLatin1String("--tone")) {
            if (i + 1 >= args.size() || args.at(i + 1).isEmpty()) {
                std::fprintf(stderr, "builder-launcher: --tone requires dark or light\n");
                printUsage(stderr);
                return 2;
            }
            cliTone = args.at(++i);
            continue;
        }
        if (arg == QLatin1String("--page")) {
            if (i + 1 >= args.size() || args.at(i + 1).isEmpty()) {
                std::fprintf(stderr, "builder-launcher: --page requires a page name\n");
                printUsage(stderr);
                return 2;
            }
            cliPage = args.at(++i);
            continue;
        }
        if ((arg == QLatin1String("open") || arg == QLatin1String("tasks")) && command.isEmpty()) {
            command = arg;
            continue;
        }
        std::fprintf(stderr, "builder-launcher: unknown argument: %s\n", qPrintable(arg));
        printUsage(stderr);
        return 2;
    }

    const bool takingShot = !screenshotPath.isEmpty();
    // The bar can start a windowless desk. A later launch, including one that
    // asks for a window, talks to the desk that already holds the socket.
    if (!demo && !takingShot) {
        QCoreApplication probe(argc, argv);
        probe.setApplicationName(QStringLiteral("builder-launcher"));
        probe.setOrganizationName(QStringLiteral("cdr"));
        if (barDeskListening()) {
            if (!cliTheme.isEmpty())
                sendBarCommand({QStringLiteral("theme"), cliTheme});
            if (!cliTone.isEmpty())
                sendBarCommand({QStringLiteral("tone"), cliTone});
            if (resident)
                return 0;
            const QString targetPage = !cliPage.isEmpty() ? cliPage
                : command == QLatin1String("tasks")       ? QStringLiteral("tasks")
                                                          : QString();
            if (!targetPage.isEmpty())
                return sendBarCommand({QStringLiteral("open"), targetPage});
            return sendBarCommand({QStringLiteral("open")});
        }
    }

    // The print dialog is a widget. QApplication is that dialog's app object.
    QApplication app(argc, argv);
    app.setApplicationName(QStringLiteral("builder-launcher"));
    app.setOrganizationName(QStringLiteral("cdr"));
    app.setApplicationVersion(QString::fromLatin1(kVersion));
    app.setDesktopFileName(QStringLiteral("builder-launcher"));
    app.setWindowIcon(QIcon::fromTheme(QStringLiteral("builder-launcher")));
    // Closing the window hides it. The process keeps the bar socket. Demo and
    // screenshots still quit with the window.
    app.setQuitOnLastWindowClosed(demo || takingShot);
    QQuickStyle::setStyle(QStringLiteral("Material"));

    Translator translator;
    app.installTranslator(&translator);
    Theme theme;
    Backend backend;
    QObject::connect(&translator, &Translator::changed, &backend, &Backend::refreshLocale);
    if (demo)
        backend.loadDemo();
    backend.start();
    if (!cliTheme.isEmpty())
        backend.setUiTheme(cliTheme);
    if (!cliTone.isEmpty())
        backend.setUiTone(cliTone);
    if (!cliPage.isEmpty())
        backend.go(cliPage);
    else if (command == QLatin1String("tasks"))
        backend.go(QStringLiteral("tasks"));

    QQmlApplicationEngine engine;
    QObject::connect(&translator, &Translator::changed, &engine, &QQmlEngine::retranslate);
    engine.rootContext()->setContextProperty(QStringLiteral("translator"), &translator);
    engine.rootContext()->setContextProperty(QStringLiteral("theme"), &theme);
    engine.rootContext()->setContextProperty(QStringLiteral("backend"), &backend);
    engine.rootContext()->setContextProperty(QStringLiteral("startHidden"), resident);
    engine.rootContext()->setContextProperty(QStringLiteral("stayResident"), !demo && !takingShot);
    engine.load(QUrl(QStringLiteral("qrc:/Main.qml")));
    if (engine.rootObjects().isEmpty())
        return 1;

    if (takingShot) {
        const QString path = screenshotPath;
        QTimer::singleShot(500, &app, [&engine, path, &app] {
            auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().constFirst());
            if (window)
                window->grabWindow().save(path);
            app.quit();
        });
    }
    return app.exec();
}
