QT += core gui widgets printsupport qml quick quickcontrols2 network multimedia testlib
CONFIG += c++17 testcase
CONFIG -= app_bundle
TARGET = builder-launcher_tests
TEMPLATE = app
INCLUDEPATH += ../src

HEADERS += ../src/library.h ../src/merge.h ../src/theme.h ../src/translator.h ../src/backend.h ../src/http.h \
    ../src/crypto.h ../src/hermes.h ../src/s3.h ../src/video_captions.h ../src/video_extractor.h
SOURCES += builder-launcher_tests.cpp ../src/library.cpp ../src/stock.cpp ../src/merge.cpp ../src/theme.cpp ../src/translator.cpp \
    ../src/backend.cpp ../src/backend_ai.cpp ../src/backend_articles.cpp ../src/backend_shares.cpp ../src/backend_sync.cpp \
    ../src/backend_remote.cpp ../src/backend_videos.cpp ../src/http.cpp \
    ../src/crypto.cpp ../src/hermes.cpp ../src/s3.cpp ../src/video_captions.cpp ../src/video_extractor.cpp
LIBS += -lcrypto
