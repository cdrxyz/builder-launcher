QT += core gui widgets printsupport qml quick quickcontrols2 network multimedia
CONFIG += c++17 release
CONFIG -= app_bundle
TARGET = builder-launcher
TEMPLATE = app

HEADERS += \
    src/backend.h \
    src/crypto.h \
    src/hermes.h \
    src/http.h \
    src/library.h \
    src/merge.h \
    src/s3.h \
    src/theme.h \
    src/translator.h \
    src/video_captions.h \
    src/video_extractor.h

SOURCES += \
    src/main.cpp \
    src/backend.cpp \
    src/backend_ai.cpp \
    src/backend_articles.cpp \
    src/backend_remote.cpp \
    src/backend_shares.cpp \
    src/backend_sync.cpp \
    src/backend_videos.cpp \
    src/crypto.cpp \
    src/hermes.cpp \
    src/http.cpp \
    src/library.cpp \
    src/s3.cpp \
    src/stock.cpp \
    src/merge.cpp \
    src/theme.cpp \
    src/translator.cpp \
    src/video_captions.cpp \
    src/video_extractor.cpp

LIBS += -lcrypto

RESOURCES += src/resources.qrc
