import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

ApplicationWindow {
    id: win
    width: 960
    height: 680
    minimumWidth: 720
    minimumHeight: 480
    // Shown from onCompleted unless this process was started for the bar alone.
    // A binding would pin a resident window hidden after the bar asks it to open.
    visible: false
    title: "Builder Launcher"
    color: skin.bg

    function contrastOnColor(hex) {
        const c = Qt.color(hex)
        const lin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
        const lum = 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
        return lum > 0.179 ? "#111111" : "#ffffff"
    }

    readonly property var skin: {
        const t = backend.uiTheme
        const light = backend.uiTone === "LIGHT"
        const customAccent = backend.accentHex
        let s
        if (t === "PLAIN") {
            s = light ? ({
                isLight: true, isTui: false, isPlain: true, isMaterial: false, isIos: false,
                bg: "#faf9f6", surface: "#ffffff", surfaceAlt: "#f2f1ec", fg: "#111111", muted: "#636360",
                line: "#d6d5cf", accent: "#e04828", onAccent: "#ffffff",
                selectedBg: "#f6f5f0", selectedBorder: "#e04828", hoverBg: "#eeede8", downBg: "#e3e2dc",
                up: "#2e7d45", down: "#e04828", cardRadius: 12, commandRadius: 18, fontFamily: "sans-serif"
            }) : ({
                isLight: false, isTui: false, isPlain: true, isMaterial: false, isIos: false,
                bg: "#000000", surface: "#050505", surfaceAlt: "#0a0a0a", fg: "#f5f5f5", muted: "#888888",
                line: "#2e2e2e", accent: "#f05232", onAccent: "#ffffff",
                selectedBg: "#0d0d0d", selectedBorder: "#f05232", hoverBg: "#121212", downBg: "#1c1c1c",
                up: "#4caf6a", down: "#f05232", cardRadius: 12, commandRadius: 18, fontFamily: "sans-serif"
            })
        } else if (t === "MATERIAL") {
            s = light ? ({
                isLight: true, isTui: false, isPlain: false, isMaterial: true, isIos: false,
                bg: "#fef7ff", surface: "#f3edf7", surfaceAlt: "#ece6f0", fg: "#1d1b20", muted: "#49454f",
                line: "#cac4d0", accent: "#6750a4", onAccent: "#ffffff",
                selectedBg: "#e8def8", selectedBorder: "transparent", hoverBg: "#ebe4f0", downBg: "#dfd6e8",
                up: "#146c2e", down: "#b3261e", cardRadius: 16, commandRadius: 24, fontFamily: "sans-serif"
            }) : ({
                isLight: false, isTui: false, isPlain: false, isMaterial: true, isIos: false,
                bg: "#141218", surface: "#211f26", surfaceAlt: "#2b2930", fg: "#e6e0e9", muted: "#cac4d0",
                line: "#49454f", accent: "#d0bcff", onAccent: "#381e72",
                selectedBg: "#4a4458", selectedBorder: "transparent", hoverBg: "#2b2930", downBg: "#36343b",
                up: "#6dd58c", down: "#f2b8b5", cardRadius: 16, commandRadius: 24, fontFamily: "sans-serif"
            })
        } else if (t === "IOS") {
            s = light ? ({
                isLight: true, isTui: false, isPlain: false, isMaterial: false, isIos: true,
                bg: "#f2f2f7", surface: "#ffffff", surfaceAlt: "#e3e3e8", fg: "#000000", muted: "#6c6c70",
                line: "#c6c6c8", accent: "#007aff", onAccent: "#ffffff",
                selectedBg: "#ffffff", selectedBorder: "#007aff", hoverBg: "#e5e5ea", downBg: "#d8d8de",
                up: "#34c759", down: "#ff3b30", cardRadius: 12, commandRadius: 12, fontFamily: "sans-serif"
            }) : ({
                isLight: false, isTui: false, isPlain: false, isMaterial: false, isIos: true,
                bg: "#000000", surface: "#1c1c1e", surfaceAlt: "#2c2c2e", fg: "#ffffff", muted: "#98989f",
                line: "#38383a", accent: "#0a84ff", onAccent: "#ffffff",
                selectedBg: "#1c1c1e", selectedBorder: "#0a84ff", hoverBg: "#2c2c2e", downBg: "#3a3a3c",
                up: "#30d158", down: "#ff453a", cardRadius: 12, commandRadius: 12, fontFamily: "sans-serif"
            })
        } else {
            s = light ? ({
                isLight: true, isTui: true, isPlain: false, isMaterial: false, isIos: false,
                bg: "#f4f1e8", surface: "#ebe6da", surfaceAlt: "#ffffff", fg: "#1a1a1a", muted: "#6a665c",
                line: "#d4cfc4", accent: "#008c28", onAccent: "#f4f1e8",
                selectedBg: "#e6e0d2", selectedBorder: "#008c28", hoverBg: "#eae4d6", downBg: "#ddd7c8",
                up: "#1e8e3e", down: "#c5221f", cardRadius: Math.min(8, theme.radius), commandRadius: Math.min(6, theme.radius), fontFamily: "monospace"
            }) : ({
                isLight: false, isTui: true, isPlain: false, isMaterial: false, isIos: false,
                bg: "#0e0e10", surface: "#16161a", surfaceAlt: "#1c1c22", fg: "#f4f4f5", muted: "#9a9aa3",
                line: "#2a2a30", accent: theme.accent, onAccent: theme.accentForeground,
                selectedBg: "#1c1c22", selectedBorder: theme.accent, hoverBg: "#1c1c22", downBg: "#2a2a30",
                up: "#3DDC97", down: "#FF5F57", cardRadius: Math.min(8, theme.radius), commandRadius: Math.min(6, theme.radius), fontFamily: "monospace"
            })
        }
        if (customAccent && customAccent.length === 7) {
            s.accent = customAccent
            s.onAccent = contrastOnColor(customAccent)
            if (s.selectedBorder !== "transparent")
                s.selectedBorder = customAccent
        }
        return s
    }

    Material.theme: skin.isLight ? Material.Light : Material.Dark
    Material.accent: skin.accent
    Material.roundedScale: skin.cardRadius

    property bool helpVisible: false
    property int pad: skin.cardRadius

    property bool quitForReal: false

    // Closing the window takes it off the workspace. The desk keeps running so
    // the bar can mark tasks and drive playback with no window open.
    function leave() {
        win.quitForReal = true
        Qt.quit()
    }

    Component.onCompleted: {
        win.syncVideoSink()
        if (!startHidden)
            win.show()
    }

    onClosing: function (close) {
        if (!stayResident || win.quitForReal) {
            close.accepted = true
            return
        }
        close.accepted = false
        win.hide()
    }

    Connections {
        target: backend
        function onRaiseRequested() {
            win.show()
            win.raise()
            win.requestActivate()
        }
    }
    Shortcut {
        sequence: "Ctrl+Q"
        context: Qt.ApplicationShortcut
        onActivated: {
            list.commitTaskEdit()
            backend.dirty ? quitDialog.open() : win.leave()
        }
    }
    Shortcut { sequences: [StandardKey.Undo]; context: Qt.ApplicationShortcut; enabled: list.editingId === "" && !editor.editorFocused; onActivated: backend.undo() }
    Shortcut { sequences: [StandardKey.Redo]; context: Qt.ApplicationShortcut; enabled: list.editingId === "" && !editor.editorFocused; onActivated: backend.redo() }
    Shortcut { sequence: "Ctrl+/"; context: Qt.ApplicationShortcut; onActivated: win.helpVisible = !win.helpVisible }
    Shortcut {
        sequence: StandardKey.Print
        context: Qt.ApplicationShortcut
        enabled: backend.page === "note"
        onActivated: backend.printOpenNote()
    }
    Shortcut {
        sequence: "Ctrl+E"
        context: Qt.ApplicationShortcut
        enabled: backend.page === "note"
        onActivated: backend.toggleNotePreview()
    }
    // Omarchy delivers Cmd+[ and Cmd+] as Alt+Left and Alt+Right. That is
    // StandardKey.Back and Forward here, along with the Back and Forward keys.
    // Meta+[ is the same chord when the compositor does not translate it.
    Shortcut {
        sequences: [StandardKey.Back, "Meta+["]
        context: Qt.ApplicationShortcut
        enabled: backend.canBack
        onActivated: { list.commitTaskEdit(); backend.back() }
    }
    Shortcut {
        sequences: [StandardKey.Forward, "Meta+]"]
        context: Qt.ApplicationShortcut
        enabled: backend.canForward
        onActivated: { list.commitTaskEdit(); backend.forward() }
    }
    Shortcut {
        sequence: "Esc"
        context: Qt.ApplicationShortcut
        enabled: list.editingId === ""
        onActivated: {
            if (quitDialog.visible)
                quitDialog.close()
            else if (backend.linkPreviewOpen)
                backend.closeArticleLinkPreview()
            else if (win.helpVisible)
                win.helpVisible = false
            else
                backend.navigateUp()
        }
    }

    Connections {
        target: backend
        function onHelpRequested() { win.helpVisible = true }
    }

    Item {
        anchors.fill: parent
        LayoutMirroring.enabled: Qt.application.layoutDirection === Qt.RightToLeft
        LayoutMirroring.childrenInherit: true

        ColumnLayout {
            anchors.fill: parent
            anchors.margins: 18
            spacing: 10

            RowLayout {
                Layout.fillWidth: true
                spacing: 2
                AbstractButton {
                    id: backButton
                    enabled: backend.canBack
                    hoverEnabled: true
                    onClicked: { list.commitTaskEdit(); backend.back() }
                    Layout.preferredWidth: 32
                    Layout.preferredHeight: 32
                    Layout.alignment: Qt.AlignVCenter
                    Accessible.name: qsTr("Back")
                    contentItem: Text {
                        text: Qt.application.layoutDirection === Qt.RightToLeft ? "→" : "←"
                        color: backButton.enabled ? (win.skin.isIos ? win.skin.accent : win.skin.fg) : win.skin.line
                        font.pixelSize: 20
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: backButton.down ? win.skin.downBg : (backButton.hovered ? win.skin.hoverBg : "transparent")
                        radius: Math.min(6, win.skin.cardRadius)
                    }
                    ToolTip.visible: backButton.hovered && backButton.enabled
                    ToolTip.text: qsTr("Back")
                    ToolTip.delay: 500
                }
                AbstractButton {
                    id: forwardButton
                    enabled: backend.canForward
                    hoverEnabled: true
                    onClicked: { list.commitTaskEdit(); backend.forward() }
                    Layout.preferredWidth: 32
                    Layout.preferredHeight: 32
                    Layout.alignment: Qt.AlignVCenter
                    Accessible.name: qsTr("Forward")
                    contentItem: Text {
                        text: Qt.application.layoutDirection === Qt.RightToLeft ? "←" : "→"
                        color: forwardButton.enabled ? (win.skin.isIos ? win.skin.accent : win.skin.fg) : win.skin.line
                        font.pixelSize: 20
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: forwardButton.down ? win.skin.downBg : (forwardButton.hovered ? win.skin.hoverBg : "transparent")
                        radius: Math.min(6, win.skin.cardRadius)
                    }
                    ToolTip.visible: forwardButton.hovered && forwardButton.enabled
                    ToolTip.text: qsTr("Forward")
                    ToolTip.delay: 500
                }
                Label {
                    text: win.skin.isPlain ? backend.title.toLowerCase() : backend.title
                    color: win.skin.fg
                    font.pixelSize: win.skin.isIos ? 28 : 22
                    font.bold: win.skin.isIos || win.skin.isTui
                    font.family: win.skin.fontFamily
                    Layout.leftMargin: 6
                }
                RowLayout {
                    visible: backend.page === "home"
                    spacing: win.skin.isPlain ? 14 : 4
                    Layout.leftMargin: 12
                    Layout.alignment: Qt.AlignVCenter
                    AbstractButton {
                        id: homeTasksTab
                        hoverEnabled: true
                        onClicked: backend.nudgeHomePane(80)
                        Layout.preferredWidth: homeTasksLabel.implicitWidth + (win.skin.isPlain ? 8 : 18)
                        Layout.preferredHeight: 28
                        Accessible.name: qsTr("Tasks")
                        contentItem: Text {
                            id: homeTasksLabel
                            text: win.skin.isPlain ? qsTr("Tasks").toUpperCase() : qsTr("Tasks")
                            color: backend.homePane === 0
                                ? (win.skin.isPlain ? win.skin.fg : (win.skin.isIos ? win.skin.fg : win.skin.accent))
                                : win.skin.muted
                            font.pixelSize: win.skin.isPlain ? 12 : 13
                            font.letterSpacing: win.skin.isPlain ? 1.0 : 0
                            font.bold: backend.homePane === 0
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: backend.homePane === 0 && !win.skin.isTui && !win.skin.isPlain
                                ? (win.skin.isMaterial ? win.skin.selectedBg : win.skin.surface)
                                : (homeTasksTab.down ? win.skin.downBg : (homeTasksTab.hovered ? win.skin.hoverBg : "transparent"))
                            radius: win.skin.isMaterial ? 14 : (win.skin.isIos ? 7 : Math.min(4, theme.radius))
                            Rectangle {
                                visible: win.skin.isPlain && backend.homePane === 0
                                anchors.left: parent.left
                                anchors.right: parent.right
                                anchors.bottom: parent.bottom
                                height: 2
                                color: win.skin.accent
                            }
                        }
                    }
                    AbstractButton {
                        id: homeHabitsTab
                        hoverEnabled: true
                        onClicked: backend.nudgeHomePane(-80)
                        Layout.preferredWidth: homeHabitsLabel.implicitWidth + (win.skin.isPlain ? 8 : 18)
                        Layout.preferredHeight: 28
                        Accessible.name: qsTr("Habits")
                        contentItem: Text {
                            id: homeHabitsLabel
                            text: win.skin.isPlain ? qsTr("Habits").toUpperCase() : qsTr("Habits")
                            color: backend.homePane === 1
                                ? (win.skin.isPlain ? win.skin.fg : (win.skin.isIos ? win.skin.fg : win.skin.accent))
                                : win.skin.muted
                            font.pixelSize: win.skin.isPlain ? 12 : 13
                            font.letterSpacing: win.skin.isPlain ? 1.0 : 0
                            font.bold: backend.homePane === 1
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: backend.homePane === 1 && !win.skin.isTui && !win.skin.isPlain
                                ? (win.skin.isMaterial ? win.skin.selectedBg : win.skin.surface)
                                : (homeHabitsTab.down ? win.skin.downBg : (homeHabitsTab.hovered ? win.skin.hoverBg : "transparent"))
                            radius: win.skin.isMaterial ? 14 : (win.skin.isIos ? 7 : Math.min(4, theme.radius))
                            Rectangle {
                                visible: win.skin.isPlain && backend.homePane === 1
                                anchors.left: parent.left
                                anchors.right: parent.right
                                anchors.bottom: parent.bottom
                                height: 2
                                color: win.skin.accent
                            }
                        }
                    }
                }
                Item { Layout.fillWidth: true }
                RowLayout {
                    visible: backend.page === "clock"
                    spacing: 4
                    Layout.alignment: Qt.AlignVCenter
                    Repeater {
                        model: [
                            { label: "+1m", secs: 60 },
                            { label: "+5m", secs: 300 },
                            { label: "+10m", secs: 600 },
                            { label: "+15m", secs: 900 },
                            { label: "+25m", secs: 1500 },
                            { label: "+30m", secs: 1800 }
                        ]
                        AbstractButton {
                            id: timerPreset
                            required property var modelData
                            hoverEnabled: true
                            onClicked: backend.startTimer(modelData.secs)
                            Layout.preferredWidth: presetLabel.implicitWidth + 14
                            Layout.preferredHeight: 28
                            contentItem: Text {
                                id: presetLabel
                                text: timerPreset.modelData.label
                                color: win.skin.fg
                                font.pixelSize: 12
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: timerPreset.down ? win.skin.downBg : (timerPreset.hovered ? win.skin.hoverBg : win.skin.surface)
                                border.color: win.skin.line
                                border.width: win.skin.isLight ? 1 : 0
                                radius: Math.min(4, win.skin.cardRadius)
                            }
                        }
                    }
                }
                AbstractButton {
                    id: showOrderButton
                    visible: backend.page === "show"
                    hoverEnabled: true
                    onClicked: backend.toggleShowEpisodeOrder()
                    Layout.preferredWidth: showOrderLabel.implicitWidth + 16
                    Layout.preferredHeight: 32
                    Layout.alignment: Qt.AlignVCenter
                    Accessible.name: qsTr("Episode order")
                    contentItem: Text {
                        id: showOrderLabel
                        text: backend.showEpisodeOrder === "OLDEST" ? qsTr("Oldest first") : qsTr("Newest first")
                        color: win.skin.fg
                        font.pixelSize: 13
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: showOrderButton.down ? win.skin.downBg : (showOrderButton.hovered ? win.skin.hoverBg : "transparent")
                        radius: Math.min(4, win.skin.cardRadius)
                    }
                }
                RowLayout {
                    visible: backend.page === "article"
                    spacing: 4
                    Layout.alignment: Qt.AlignVCenter
                    AbstractButton {
                        id: listenArticleButton
                        hoverEnabled: true
                        onClicked: backend.playArticleAudio()
                        Layout.preferredWidth: listenArticleLabel.implicitWidth + 16
                        Layout.preferredHeight: 32
                        Accessible.name: backend.articlePlaying ? qsTr("Pause") : qsTr("Listen")
                        contentItem: Text {
                            id: listenArticleLabel
                            text: backend.articlePlaying
                                  ? qsTr("Pause")
                                  : backend.articleAudioStatus === "preparing"
                                    ? qsTr("Preparing…")
                                    : qsTr("Listen")
                            color: backend.articlePlaying || backend.articleAudioStatus === "ready" ? win.skin.accent : win.skin.fg
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: listenArticleButton.down ? win.skin.downBg : (listenArticleButton.hovered ? win.skin.hoverBg : "transparent")
                            radius: Math.min(4, win.skin.cardRadius)
                        }
                    }
                    AbstractButton {
                        id: retryArticleButton
                        visible: backend.articleAudioStatus === "failed"
                        hoverEnabled: true
                        onClicked: backend.retryArticleAudio()
                        Layout.preferredWidth: retryArticleLabel.implicitWidth + 16
                        Layout.preferredHeight: 32
                        Accessible.name: qsTr("Retry")
                        contentItem: Text {
                            id: retryArticleLabel
                            text: qsTr("Retry")
                            color: win.skin.down
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: retryArticleButton.down ? win.skin.downBg : (retryArticleButton.hovered ? win.skin.hoverBg : "transparent")
                            radius: Math.min(4, win.skin.cardRadius)
                        }
                    }
                    AbstractButton {
                        id: voiceButton
                        hoverEnabled: true
                        onClicked: voiceMenu.open()
                        Layout.preferredWidth: voiceLabel.implicitWidth + 16
                        Layout.preferredHeight: 32
                        Accessible.name: qsTr("Voice")
                        contentItem: Text {
                            id: voiceLabel
                            text: backend.articleVoice.length > 0
                                  ? backend.articleVoice.charAt(0).toUpperCase() + backend.articleVoice.slice(1)
                                  : "Leo"
                            color: win.skin.fg
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: voiceButton.down ? win.skin.downBg : (voiceButton.hovered ? win.skin.hoverBg : "transparent")
                            radius: Math.min(4, win.skin.cardRadius)
                        }
                        ToolTip.visible: voiceButton.hovered
                        ToolTip.text: qsTr("Article voice")
                        ToolTip.delay: 500
                        Menu {
                            id: voiceMenu
                            y: voiceButton.height
                            Repeater {
                                model: backend.articleVoices
                                MenuItem {
                                    required property string modelData
                                    text: modelData.charAt(0).toUpperCase() + modelData.slice(1)
                                    highlighted: backend.articleVoice === modelData
                                    onTriggered: backend.setArticleVoice(modelData)
                                }
                            }
                        }
                    }
                }
                AbstractButton {
                    id: refreshFeedButton
                    visible: backend.page === "videos" && backend.videoChannels.length > 0
                    hoverEnabled: true
                    onClicked: backend.refreshChannelFeed()
                    Layout.preferredWidth: refreshFeedLabel.implicitWidth + 16
                    Layout.preferredHeight: 32
                    Layout.alignment: Qt.AlignVCenter
                    Accessible.name: qsTr("Refresh feed")
                    contentItem: Text {
                        id: refreshFeedLabel
                        text: qsTr("Refresh feed")
                        color: win.skin.fg
                        font.pixelSize: 13
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: refreshFeedButton.down ? win.skin.downBg : (refreshFeedButton.hovered ? win.skin.hoverBg : "transparent")
                        radius: Math.min(4, win.skin.cardRadius)
                    }
                }
                RowLayout {
                    visible: backend.page === "chat"
                    spacing: 4
                    Layout.alignment: Qt.AlignVCenter
                    AbstractButton {
                        id: chatThreadsButton
                        visible: backend.chatThreads.length > 0
                        hoverEnabled: true
                        onClicked: chatThreadsMenu.open()
                        Layout.preferredWidth: chatThreadsLabel.implicitWidth + 16
                        Layout.preferredHeight: 32
                        Accessible.name: qsTr("Threads")
                        contentItem: Text {
                            id: chatThreadsLabel
                            text: qsTr("Threads ▾")
                            color: win.skin.fg
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: chatThreadsButton.down ? win.skin.downBg : (chatThreadsButton.hovered ? win.skin.hoverBg : "transparent")
                            radius: Math.min(4, win.skin.cardRadius)
                        }
                        Menu {
                            id: chatThreadsMenu
                            y: chatThreadsButton.height
                            Repeater {
                                model: backend.chatThreads
                                MenuItem {
                                    required property var modelData
                                    text: modelData.title
                                    highlighted: backend.activeChatId === modelData.id
                                    onTriggered: backend.selectChat(modelData.id)
                                }
                            }
                        }
                    }
                    AbstractButton {
                        id: newChatButton
                        hoverEnabled: true
                        onClicked: backend.newChat()
                        Layout.preferredWidth: newChatLabel.implicitWidth + 16
                        Layout.preferredHeight: 32
                        Accessible.name: qsTr("New chat")
                        contentItem: Text {
                            id: newChatLabel
                            text: qsTr("New chat")
                            color: win.skin.fg
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: newChatButton.down ? win.skin.downBg : (newChatButton.hovered ? win.skin.hoverBg : "transparent")
                            radius: Math.min(4, win.skin.cardRadius)
                        }
                    }
                    AbstractButton {
                        id: deleteChatButton
                        visible: backend.activeChatId.length > 0
                        hoverEnabled: true
                        onClicked: backend.deleteChat(backend.activeChatId)
                        Layout.preferredWidth: 32
                        Layout.preferredHeight: 32
                        Accessible.name: qsTr("Delete chat")
                        contentItem: Text {
                            text: "×"
                            color: win.skin.muted
                            font.pixelSize: 20
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: deleteChatButton.down ? win.skin.downBg : (deleteChatButton.hovered ? win.skin.hoverBg : "transparent")
                            radius: Math.min(4, win.skin.cardRadius)
                        }
                        ToolTip.visible: deleteChatButton.hovered
                        ToolTip.text: qsTr("Delete chat")
                        ToolTip.delay: 500
                    }
                }
                AbstractButton {
                    id: openHermesButton
                    visible: backend.page === "chat" && (backend.aiProvider === "HERMES" || backend.hermesWebUrl.length > 0 || backend.hermesBaseUrl.length > 0)
                    hoverEnabled: true
                    onClicked: backend.openInHermes(backend.draft)
                    Layout.preferredWidth: openHermesLabel.implicitWidth + 16
                    Layout.preferredHeight: 32
                    Layout.alignment: Qt.AlignVCenter
                    Accessible.name: qsTr("Open in Hermes")
                    contentItem: Text {
                        id: openHermesLabel
                        text: qsTr("Open in Hermes")
                        color: win.skin.accent
                        font.pixelSize: 13
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: openHermesButton.down ? win.skin.downBg : (openHermesButton.hovered ? win.skin.hoverBg : "transparent")
                        radius: Math.min(4, win.skin.cardRadius)
                    }
                }
                AbstractButton {
                    id: previewNoteButton
                    visible: backend.page === "note"
                    hoverEnabled: true
                    onClicked: backend.toggleNotePreview()
                    Layout.preferredWidth: previewNoteLabel.implicitWidth + 16
                    Layout.preferredHeight: 32
                    Layout.alignment: Qt.AlignVCenter
                    Accessible.name: backend.notePreview ? qsTr("Edit note") : qsTr("Preview note")
                    contentItem: Text {
                        id: previewNoteLabel
                        text: backend.notePreview ? qsTr("Edit") : qsTr("Preview")
                        color: backend.notePreview ? win.skin.accent : win.skin.fg
                        font.pixelSize: 13
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: previewNoteButton.down ? win.skin.downBg : (previewNoteButton.hovered ? win.skin.hoverBg : "transparent")
                        radius: Math.min(4, win.skin.cardRadius)
                    }
                    ToolTip.visible: previewNoteButton.hovered
                    ToolTip.text: backend.notePreview ? qsTr("Edit note") : qsTr("Preview Markdown")
                    ToolTip.delay: 500
                }
                AbstractButton {
                    id: printNoteButton
                    visible: backend.page === "note"
                    hoverEnabled: true
                    onClicked: backend.printOpenNote()
                    Layout.preferredWidth: printNoteLabel.implicitWidth + 16
                    Layout.preferredHeight: 32
                    Layout.alignment: Qt.AlignVCenter
                    Accessible.name: qsTr("Print note")
                    contentItem: Text {
                        id: printNoteLabel
                        text: qsTr("Print")
                        color: win.skin.fg
                        font.pixelSize: 13
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: printNoteButton.down ? win.skin.downBg : (printNoteButton.hovered ? win.skin.hoverBg : "transparent")
                        radius: Math.min(4, win.skin.cardRadius)
                    }
                    ToolTip.visible: printNoteButton.hovered
                    ToolTip.text: qsTr("Print note")
                    ToolTip.delay: 500
                }
                AbstractButton {
                    id: deleteNoteButton
                    visible: backend.page === "note"
                    hoverEnabled: true
                    onClicked: backend.deleteOpenNote()
                    Layout.preferredWidth: 32
                    Layout.preferredHeight: 32
                    Layout.alignment: Qt.AlignVCenter
                    Accessible.name: qsTr("Delete note")
                    contentItem: Text {
                        text: "×"
                        color: win.skin.muted
                        font.pixelSize: 20
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: deleteNoteButton.down ? win.skin.downBg : (deleteNoteButton.hovered ? win.skin.hoverBg : "transparent")
                        radius: Math.min(4, win.skin.cardRadius)
                    }
                    ToolTip.visible: deleteNoteButton.hovered
                    ToolTip.text: qsTr("Delete note")
                    ToolTip.delay: 500
                }
                Label { text: backend.syncLabel; color: win.skin.muted; font.pixelSize: 12 }
            }

            Label {
                visible: backend.status.length > 0
                text: backend.status
                color: win.skin.accent
                wrapMode: Text.WordWrap
                Layout.fillWidth: true
            }

            StackLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                currentIndex: backend.page === "settings" ? 1 : backend.page === "note" || backend.page === "article" ? 2 : backend.page === "stock" ? 3 : backend.page === "video" ? 4 : 0

                ColumnLayout {
                    spacing: 8
                    ColumnLayout {
                        visible: win.skin.isPlain && backend.page === "home" && !backend.menuOpen
                        Layout.fillWidth: true
                        Layout.bottomMargin: 4
                        spacing: 10
                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 10
                            ColumnLayout {
                                spacing: 3
                                Label {
                                    text: backend.peekDate
                                    color: win.skin.fg
                                    font.pixelSize: 24
                                    font.family: win.skin.fontFamily
                                }
                                RowLayout {
                                    visible: backend.homeWeather.length > 0
                                    spacing: 6
                                    Rectangle {
                                        width: 8
                                        height: 8
                                        radius: 4
                                        color: win.skin.accent
                                    }
                                    Label {
                                        text: backend.homeWeather
                                        color: win.skin.muted
                                        font.pixelSize: 13
                                        font.family: win.skin.fontFamily
                                        MouseArea {
                                            anchors.fill: parent
                                            cursorShape: Qt.PointingHandCursor
                                            onClicked: backend.go("weather")
                                        }
                                    }
                                }
                            }
                            Item { Layout.fillWidth: true }
                            Label {
                                text: backend.peekTime
                                color: backend.clockFace === "DIGITAL" ? win.skin.fg : win.skin.muted
                                font.pixelSize: backend.clockFace === "DIGITAL" ? 22 : 14
                                font.bold: backend.clockFace === "DIGITAL"
                                font.family: backend.clockFace === "DIGITAL" ? "monospace" : win.skin.fontFamily
                                Layout.alignment: Qt.AlignVCenter
                            }
                            Rectangle {
                                visible: backend.openTaskCount > 0
                                radius: 999
                                color: win.skin.accent
                                implicitWidth: openCountLbl.implicitWidth + 16
                                implicitHeight: 22
                                Layout.alignment: Qt.AlignVCenter
                                Label {
                                    id: openCountLbl
                                    anchors.centerIn: parent
                                    text: backend.openTaskCount.toString()
                                    color: win.skin.onAccent
                                    font.pixelSize: 12
                                    font.bold: true
                                }
                                MouseArea {
                                    anchors.fill: parent
                                    cursorShape: Qt.PointingHandCursor
                                    onClicked: backend.go("tasks")
                                }
                            }
                        }
                        Item {
                            visible: backend.clockFace !== "DIGITAL"
                            Layout.fillWidth: true
                            implicitHeight: 10
                            Row {
                                anchors.fill: parent
                                spacing: Math.max(2, (parent.width - 24 * 7) / 23.0)
                                Repeater {
                                    model: backend.dayDots
                                    Rectangle {
                                        required property var modelData
                                        width: 7
                                        height: 7
                                        radius: 3.5
                                        anchors.verticalCenter: parent.verticalCenter
                                        color: modelData === "accent"
                                            ? win.skin.accent
                                            : (modelData === "done" ? win.skin.fg : win.skin.line)
                                    }
                                }
                            }
                        }
                    }
                    Rectangle {
                        visible: backend.page === "habits" && !backend.menuOpen && backend.habitGraph.length > 0
                        Layout.fillWidth: true
                        implicitHeight: 92
                        radius: win.pad
                        color: win.skin.surface
                        border.color: win.skin.line
                        border.width: win.skin.isLight ? 1 : 0
                        RowLayout {
                            anchors.fill: parent
                            anchors.margins: 10
                            spacing: 6
                            Repeater {
                                model: backend.habitGraph
                                ColumnLayout {
                                    required property var modelData
                                    Layout.fillWidth: true
                                    Layout.fillHeight: true
                                    spacing: 4
                                    Item {
                                        Layout.fillWidth: true
                                        Layout.fillHeight: true
                                        Rectangle {
                                            anchors.fill: parent
                                            radius: Math.min(3, win.skin.cardRadius)
                                            color: win.skin.surfaceAlt
                                        }
                                        Rectangle {
                                            anchors.left: parent.left
                                            anchors.right: parent.right
                                            anchors.bottom: parent.bottom
                                            height: modelData.due > 0 ? Math.max(modelData.completed > 0 ? 4 : 0, Math.round(parent.height * modelData.ratio)) : 0
                                            radius: Math.min(3, win.skin.cardRadius)
                                            color: modelData.isToday ? win.skin.accent : win.skin.up
                                            opacity: modelData.isToday ? 1.0 : 0.78
                                        }
                                        ToolTip.visible: barHover.hovered
                                        ToolTip.text: modelData.day + " · " + modelData.completed + "/" + modelData.due
                                        HoverHandler { id: barHover }
                                    }
                                    Label {
                                        text: modelData.label
                                        color: modelData.isToday ? win.skin.accent : win.skin.muted
                                        font.pixelSize: 11
                                        font.bold: modelData.isToday
                                        Layout.alignment: Qt.AlignHCenter
                                    }
                                }
                            }
                        }
                    }

                ListView {
                    id: list
                    objectName: "mainList"
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true
                    spacing: 4
                    reuseItems: true
                    ScrollBar.vertical: ScrollBar {
                        policy: ScrollBar.AsNeeded
                        minimumSize: 0.1
                        interactive: true
                    }
                    model: backend.menuOpen ? backend.menu : backend.rows
                    // A press on a list that can be reordered is a drag, not a flick.
                    interactive: backend.reorderCount < 2
                    // Wheel scrolling is handled by listWheel below so Mouse, TouchPad,
                    // and Wayland virtual/unknown pointer devices all scroll reliably,
                    // even when interactive is false for drag-to-reorder lists.
                    property int followedSelection: -1
                    property real savedContentY: 0
                    property string savedPage: ""
                    property bool dragging: false
                    property int dragFrom: -1
                    property int dragTo: -1
                    property real dragDy: 0
                    property real dragStep: 1
                    property real dragPressContentY: 0
                    property string dragIds: ""
                    function reorderSignature() {
                        const rows = backend.rows
                        const count = Math.min(backend.reorderCount, rows.length)
                        let ids = ""
                        for (let i = 0; i < count; ++i)
                            ids += rows[i].id + "\n"
                        return ids
                    }
                    function clampedContentY(y) {
                        const top = originY
                        const bottom = originY + Math.max(0, contentHeight - height)
                        return Math.max(top, Math.min(bottom, y))
                    }
                    function wheelDistance(wheel) {
                        const notch = Math.max(1, Application.styleHints.wheelScrollLines) * 24 * 3
                        if (wheel.angleDelta && Math.abs(wheel.angleDelta.y) >= 120)
                            return wheel.angleDelta.y / 120 * notch
                        if (wheel.pixelDelta && wheel.pixelDelta.y !== 0)
                            return wheel.pixelDelta.y * 3
                        if (wheel.angleDelta && wheel.angleDelta.y !== 0)
                            return wheel.angleDelta.y / 120 * notch
                        return 0
                    }
                    function restoreScroll() {
                        if (dragging || backend.menuOpen || backend.page !== savedPage)
                            return
                        contentY = clampedContentY(savedContentY)
                    }
                    onContentYChanged: {
                        if (!dragging && !backend.menuOpen && count > 0 && backend.page === savedPage)
                            savedContentY = contentY
                    }
                    function beginDrag(index, step, sceneX, sceneY) {
                        cancelFlick()
                        dragging = true
                        dragFrom = index
                        dragTo = index
                        dragStep = Math.max(1, step)
                        const local = mapFromGlobal(sceneX, sceneY)
                        dragPressContentY = local.y + contentY
                        dragDy = 0
                        dragIds = reorderSignature()
                    }
                    function trackDrag(sceneX, sceneY) {
                        if (!dragging)
                            return
                        const local = mapFromGlobal(sceneX, sceneY)
                        if (local.y < 36)
                            contentY = clampedContentY(contentY - 12)
                        else if (local.y > height - 36)
                            contentY = clampedContentY(contentY + 12)
                        dragDy = local.y + contentY - dragPressContentY
                        const shift = Math.round(dragDy / dragStep)
                        const limit = Math.max(0, backend.reorderCount - 1)
                        dragTo = Math.max(0, Math.min(limit, dragFrom + shift))
                    }
                    // Drop the gesture before saving. The save rebuilds the rows, and that
                    // signal must not treat the drop as a cancelled drag.
                    function finishDrag() {
                        if (!dragging)
                            return
                        const from = dragFrom
                        const to = dragTo
                        cancelDrag()
                        if (from !== to && from >= 0 && to >= 0)
                            backend.moveRow(from, to)
                    }
                    function cancelDrag() {
                        dragging = false
                        dragFrom = -1
                        dragTo = -1
                        dragDy = 0
                    }
                    // The open task editor. Empty means no row is being renamed.
                    property string editingId: ""
                    property string editingDraft: ""
                    // True while a row press is down, so a focus loss from that press
                    // does not save and rebuild before the release lands.
                    property bool taskPress: false
                    function beginTaskEdit(id, title) {
                        editingDraft = title
                        editingId = id
                    }
                    function commitTaskEdit() {
                        if (editingId.length === 0)
                            return
                        const id = editingId
                        const draft = editingDraft
                        editingId = ""
                        editingDraft = ""
                        backend.renameTask(id, draft)
                    }
                    function cancelTaskEdit() {
                        editingId = ""
                        editingDraft = ""
                    }
                    function commitTaskEditAndFocusCommand() {
                        commitTaskEdit()
                        command.forceActiveFocus()
                    }
                    function cancelTaskEditAndFocusCommand() {
                        cancelTaskEdit()
                        command.forceActiveFocus()
                    }
                    // Runs on the list, not the row. rename rebuilds the rows, and a
                    // closure owned by the row would be destroyed mid-call.
                    function commitTaskEditIfCurrent(id) {
                        if (taskPress || editingId !== id)
                            return
                        commitTaskEditAndFocusCommand()
                    }
                    function finishCircleTap(rowIndex) {
                        backend.moveSelection(rowIndex - backend.selected)
                        commitTaskEdit()
                        backend.toggleSelection()
                    }
                    function openTaskFromTap(rowIndex, id, title, kind, onCircle) {
                        backend.moveSelection(rowIndex - backend.selected)
                        if (kind === "todo" || kind === "done") {
                            commitTaskEdit()
                            if (onCircle)
                                backend.toggleSelection()
                            return
                        }
                        commitTaskEdit()
                        backend.activateSelection()
                        if (backend.page !== "note")
                            command.forceActiveFocus()
                    }
                    function editTaskFromButton(rowIndex, id, title) {
                        backend.moveSelection(rowIndex - backend.selected)
                        commitTaskEdit()
                        beginTaskEdit(id, title)
                    }
                    Component.onCompleted: {
                        followedSelection = backend.selected
                        savedPage = backend.page
                    }
                    delegate: Item {
                        id: taskRow
                        width: list.width
                        required property var modelData
                        required property int index
                        // taskSettleTick is read so the phase follows the timer without
                        // rebuilding the list. A rebuild would restart the leave.
                        // A note or a podcast uses the same phase while it is being removed.
                        readonly property string phase: backend.taskSettleTick >= 0 ? backend.taskPhase(modelData.id) : ""
                        readonly property bool marked: phase === "hold" || phase === "leave" || modelData.kind === "done"
                        readonly property int fullHeight: Math.max(52, row.implicitHeight + 16)
                        property bool animateShown: false
                        property string boundId: modelData.id
                        property real shown: phase === "leave" ? 0 : 1
                        Timer {
                            id: animateEnableTimer
                            interval: 0
                            repeat: false
                            onTriggered: taskRow.animateShown = true
                        }
                        onBoundIdChanged: {
                            animateShown = false
                            shown = phase === "leave" ? 0 : 1
                            animateEnableTimer.restart()
                        }
                        ListView.onPooled: {
                            animateEnableTimer.stop()
                            animateShown = false
                            shown = 1
                        }
                        ListView.onReused: {
                            animateShown = false
                            shown = phase === "leave" ? 0 : 1
                            animateEnableTimer.restart()
                        }
                        Component.onCompleted: animateShown = true
                        implicitHeight: fullHeight * shown
                        height: implicitHeight
                        opacity: shown
                        clip: true
                        Behavior on shown {
                            enabled: taskRow.animateShown
                            NumberAnimation { duration: backend.taskLeaveMs; easing.type: Easing.InOutQuad }
                        }
                        z: list.dragging && index === list.dragFrom ? 2 : 0
                        // Layout slots stay put. The paint position moves, so the pointer
                        // delta is not measured on the row that is already sliding.
                        transform: Translate {
                            y: {
                                if (!list.dragging || list.dragFrom < 0)
                                    return 0
                                if (index === list.dragFrom)
                                    return list.dragDy
                                if (list.dragFrom < list.dragTo && index > list.dragFrom && index <= list.dragTo)
                                    return -list.dragStep
                                if (list.dragFrom > list.dragTo && index >= list.dragTo && index < list.dragFrom)
                                    return list.dragStep
                                return 0
                            }
                        }
                        Rectangle {
                            anchors.fill: parent
                            radius: win.skin.cardRadius
                            color: list.dragging && index === list.dragFrom
                                ? win.skin.downBg
                                : index === backend.selected
                                    ? win.skin.selectedBg
                                    : (win.skin.isTui ? "transparent" : win.skin.surface)
                            border.color: index === backend.selected
                                ? win.skin.selectedBorder
                                : (win.skin.isPlain ? win.skin.line : "transparent")
                            border.width: index === backend.selected || win.skin.isPlain ? 1 : 0
                            MouseArea {
                                id: rowMouse
                                anchors.fill: parent
                                z: 0
                                enabled: list.editingId !== modelData.id
                                acceptedButtons: Qt.LeftButton
                                readonly property bool canReorder: list.editingId === "" && index < backend.reorderCount && backend.reorderCount > 1
                                property real pressX: 0
                                property real pressY: 0
                                property bool startedDrag: false
                                property bool swipedHome: false
                                preventStealing: startedDrag
                                cursorShape: canReorder
                                    ? (startedDrag ? Qt.ClosedHandCursor : Qt.OpenHandCursor)
                                    : Qt.PointingHandCursor
                                onPressed: mouse => {
                                    pressX = mouse.x
                                    pressY = mouse.y
                                    startedDrag = false
                                    swipedHome = false
                                    list.taskPress = true
                                }
                                onPositionChanged: mouse => {
                                    if (!pressed)
                                        return
                                    const dx = mouse.x - pressX
                                    const dy = mouse.y - pressY
                                    if (!startedDrag && !swipedHome && backend.page === "home" && !backend.menuOpen
                                            && Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy) * 1.5) {
                                        swipedHome = true
                                        backend.nudgeHomePane(Math.round(dx))
                                        return
                                    }
                                    if (swipedHome)
                                        return
                                    if (!startedDrag && canReorder && Math.abs(dy) >= 6) {
                                        startedDrag = true
                                        const g = rowMouse.mapToGlobal(mouse.x, mouse.y)
                                        list.beginDrag(index, taskRow.height + list.spacing, g.x, g.y)
                                    }
                                    if (startedDrag) {
                                        const g = rowMouse.mapToGlobal(mouse.x, mouse.y)
                                        list.trackDrag(g.x, g.y)
                                    }
                                }
                                onReleased: {
                                    list.taskPress = false
                                    if (startedDrag) {
                                        startedDrag = false
                                        Qt.callLater(list.finishDrag)
                                        return
                                    }
                                    if (swipedHome) {
                                        swipedHome = false
                                        return
                                    }
                                    const rowIndex = index
                                    const id = modelData.id
                                    const title = modelData.title
                                    const kind = modelData.kind
                                    Qt.callLater(list.openTaskFromTap, rowIndex, id, title, kind, false)
                                }
                                onCanceled: {
                                    list.taskPress = false
                                    swipedHome = false
                                    if (startedDrag) {
                                        startedDrag = false
                                        list.cancelDrag()
                                    }
                                }
                            }
                            RowLayout {
                                id: row
                                z: 1
                                anchors.left: parent.left
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                anchors.margins: 10
                                Item {
                                    id: mark
                                    visible: modelData.kind === "todo" || modelData.kind === "done"
                                    implicitWidth: 36
                                    implicitHeight: 36
                                    Layout.preferredWidth: implicitWidth
                                    Layout.preferredHeight: implicitHeight
                                    Layout.alignment: Qt.AlignVCenter
                                    Label {
                                        anchors.centerIn: parent
                                        text: taskRow.marked ? "●" : "○"
                                        color: win.skin.accent
                                        font.pixelSize: 18
                                    }
                                    MouseArea {
                                        anchors.fill: parent
                                        anchors.margins: -4
                                        enabled: mark.visible
                                        cursorShape: Qt.PointingHandCursor
                                        onPressed: list.taskPress = true
                                        onReleased: list.taskPress = false
                                        onCanceled: list.taskPress = false
                                        onClicked: Qt.callLater(list.finishCircleTap, index)
                                    }
                                }
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    spacing: 0
                                    Label {
                                        id: titleLabel
                                        visible: modelData.id !== list.editingId
                                        text: modelData.title
                                        textFormat: modelData.kind === "message" && modelData.subtitle === "assistant"
                                            ? Text.MarkdownText
                                            : Text.PlainText
                                        linkColor: win.skin.accent
                                        onLinkActivated: link => backend.openExternalUrl(link)
                                        color: win.skin.fg
                                        font.family: win.skin.fontFamily
                                        font.strikeout: taskRow.phase === "hold" || taskRow.phase === "leave"
                                        readonly property bool wrapTitle: modelData.kind === "message" || (backend.page === "show" && modelData.kind === "episode")
                                        wrapMode: wrapTitle ? Text.Wrap : Text.NoWrap
                                        elide: wrapTitle ? Text.ElideNone : Text.ElideRight
                                        Layout.fillWidth: true
                                    }
                                    TextField {
                                        id: taskField
                                        // No text: binding. The first keystroke would break it and the
                                        // next task would keep this draft. Fill once when the row opens.
                                        visible: (modelData.kind === "todo" || modelData.kind === "done") && modelData.id === list.editingId
                                        Layout.fillWidth: true
                                        Layout.preferredHeight: Math.max(20, titleLabel.implicitHeight)
                                        padding: 0
                                        leftPadding: 0
                                        rightPadding: 0
                                        topPadding: 0
                                        bottomPadding: 0
                                        color: titleLabel.color
                                        font.pixelSize: titleLabel.font.pixelSize
                                        font.family: titleLabel.font.family
                                        selectByMouse: true
                                        verticalAlignment: TextInput.AlignVCenter
                                        background: Item {}
                                        property bool applying: false
                                        function showDraft() {
                                            if (!visible || (activeFocus && text === list.editingDraft))
                                                return
                                            applying = true
                                            text = list.editingDraft
                                            applying = false
                                            selectAll()
                                            forceActiveFocus()
                                        }
                                        onVisibleChanged: {
                                            if (visible)
                                                showDraft()
                                            else if (text.length > 0) {
                                                applying = true
                                                text = ""
                                                applying = false
                                            }
                                        }
                                        onTextEdited: if (!applying) list.editingDraft = text
                                        onAccepted: Qt.callLater(list.commitTaskEditAndFocusCommand)
                                        onActiveFocusChanged: {
                                            if (activeFocus || list.editingId !== modelData.id)
                                                return
                                            Qt.callLater(list.commitTaskEditIfCurrent, modelData.id)
                                        }
                                        Keys.onPressed: event => {
                                            if (event.key === Qt.Key_Escape) {
                                                event.accepted = true
                                                Qt.callLater(list.cancelTaskEditAndFocusCommand)
                                            } else if (event.key === Qt.Key_Up || event.key === Qt.Key_Down) {
                                                event.accepted = true
                                            }
                                        }
                                    }
                                    Label {
                                        text: modelData.subtitle
                                        color: win.skin.muted
                                        font.pixelSize: 12
                                        visible: text.length > 0
                                        wrapMode: modelData.kind === "message" ? Text.Wrap : Text.NoWrap
                                        elide: modelData.kind === "message" ? Text.ElideNone : Text.ElideRight
                                        Layout.fillWidth: true
                                    }
                                }
                                Label {
                                    text: modelData.trailing || ""
                                    color: win.skin.muted
                                    visible: text.length > 0
                                }
                                Rectangle {
                                    id: taskEdit
                                    objectName: "taskEditButton"
                                    visible: (modelData.kind === "todo" || modelData.kind === "done") && modelData.id !== list.editingId
                                    radius: Math.min(4, win.skin.cardRadius)
                                    color: taskEditMouse.containsMouse ? win.skin.hoverBg : "transparent"
                                    border.color: taskEditMouse.containsMouse ? win.skin.line : "transparent"
                                    border.width: 1
                                    implicitWidth: taskEditLbl.implicitWidth + 16
                                    implicitHeight: 28
                                    Layout.preferredWidth: implicitWidth
                                    Layout.preferredHeight: implicitHeight
                                    Layout.alignment: Qt.AlignVCenter
                                    z: 2
                                    Label {
                                        id: taskEditLbl
                                        anchors.centerIn: parent
                                        text: qsTr("edit")
                                        color: win.skin.accent
                                        font.pixelSize: 12
                                    }
                                    MouseArea {
                                        id: taskEditMouse
                                        anchors.fill: parent
                                        hoverEnabled: true
                                        cursorShape: Qt.PointingHandCursor
                                        Accessible.role: Accessible.Button
                                        Accessible.name: qsTr("Edit task")
                                        onPressed: list.taskPress = true
                                        onReleased: list.taskPress = false
                                        onCanceled: list.taskPress = false
                                        onClicked: Qt.callLater(list.editTaskFromButton, index, modelData.id, modelData.title)
                                    }
                                }
                                Rectangle {
                                    id: taskSave
                                    visible: (modelData.kind === "todo" || modelData.kind === "done") && modelData.id === list.editingId
                                    radius: Math.min(4, win.skin.cardRadius)
                                    color: taskSaveMouse.containsMouse ? win.skin.hoverBg : "transparent"
                                    border.color: win.skin.accent
                                    border.width: 1
                                    implicitWidth: taskSaveLbl.implicitWidth + 16
                                    implicitHeight: 28
                                    Layout.preferredWidth: implicitWidth
                                    Layout.preferredHeight: implicitHeight
                                    Layout.alignment: Qt.AlignVCenter
                                    z: 2
                                    Label {
                                        id: taskSaveLbl
                                        anchors.centerIn: parent
                                        text: qsTr("Save")
                                        color: win.skin.accent
                                        font.pixelSize: 12
                                    }
                                    MouseArea {
                                        id: taskSaveMouse
                                        anchors.fill: parent
                                        hoverEnabled: true
                                        cursorShape: Qt.PointingHandCursor
                                        onPressed: list.taskPress = true
                                        onReleased: list.taskPress = false
                                        onCanceled: list.taskPress = false
                                        onClicked: Qt.callLater(list.commitTaskEditAndFocusCommand)
                                    }
                                }
                                Rectangle {
                                    id: habitEdit
                                    visible: modelData.kind === "habit" && backend.page === "habits"
                                    radius: Math.min(4, win.skin.cardRadius)
                                    color: habitEditMouse.containsMouse ? win.skin.hoverBg : "transparent"
                                    border.color: habitEditMouse.containsMouse ? win.skin.line : "transparent"
                                    border.width: 1
                                    implicitWidth: habitEditLbl.implicitWidth + 16
                                    implicitHeight: 28
                                    Layout.preferredWidth: implicitWidth
                                    Layout.preferredHeight: implicitHeight
                                    Layout.alignment: Qt.AlignVCenter
                                    z: 2
                                    Label {
                                        id: habitEditLbl
                                        anchors.centerIn: parent
                                        text: qsTr("edit")
                                        color: win.skin.accent
                                        font.pixelSize: 12
                                    }
                                    MouseArea {
                                        id: habitEditMouse
                                        anchors.fill: parent
                                        hoverEnabled: true
                                        cursorShape: Qt.PointingHandCursor
                                        onClicked: {
                                            backend.moveSelection(index - backend.selected)
                                            backend.editSelection()
                                        }
                                    }
                                }
                                Label {
                                    id: timerReset
                                    text: modelData.kind === "timer" && backend.page === "clock" ? qsTr("reset") : ""
                                    color: win.skin.accent
                                    visible: text.length > 0
                                    z: 2
                                    MouseArea {
                                        anchors.fill: parent
                                        anchors.margins: -8
                                        cursorShape: Qt.PointingHandCursor
                                        onClicked: backend.resetTimer(modelData.id)
                                    }
                                }
                                Label {
                                    id: msgCopy
                                    text: modelData.kind === "message" ? qsTr("copy") : ""
                                    color: win.skin.accent
                                    visible: text.length > 0
                                    z: 2
                                    MouseArea {
                                        anchors.fill: parent
                                        anchors.margins: -8
                                        cursorShape: Qt.PointingHandCursor
                                        onClicked: backend.copyText(modelData.title)
                                    }
                                }
                                Rectangle {
                                    visible: (modelData.change || "").length > 0
                                    radius: win.skin.isMaterial ? 8 : 6
                                    color: win.skin.isIos
                                        ? (modelData.tone === "up" ? win.skin.up : modelData.tone === "down" ? win.skin.down : "transparent")
                                        : "transparent"
                                    border.color: win.skin.isPlain
                                        ? (modelData.tone === "up" ? win.skin.up : modelData.tone === "down" ? win.skin.down : win.skin.line)
                                        : "transparent"
                                    border.width: win.skin.isPlain ? 1 : 0
                                    implicitWidth: changeLbl.implicitWidth + (win.skin.isTui ? 0 : 14)
                                    implicitHeight: changeLbl.implicitHeight + (win.skin.isTui ? 0 : 6)
                                    Label {
                                        id: changeLbl
                                        anchors.centerIn: parent
                                        text: modelData.change || ""
                                        font.bold: win.skin.isIos || win.skin.isMaterial
                                        color: win.skin.isIos && (modelData.tone === "up" || modelData.tone === "down")
                                            ? "#ffffff"
                                            : (modelData.tone === "up" ? win.skin.up : modelData.tone === "down" ? win.skin.down : win.skin.muted)
                                    }
                                }
                                Item {
                                    id: deleteMark
                                    visible: modelData.kind === "note" || modelData.kind === "show" || modelData.kind === "channel"
                                    z: 2
                                    implicitWidth: visible ? 36 : 0
                                    implicitHeight: 36
                                    Layout.preferredWidth: implicitWidth
                                    Layout.preferredHeight: implicitHeight
                                    Layout.alignment: Qt.AlignVCenter
                                    Label {
                                        anchors.centerIn: parent
                                        text: "×"
                                        color: taskRow.phase === "hold" || taskRow.phase === "leave" ? win.skin.accent : win.skin.muted
                                        font.pixelSize: 20
                                    }
                                }
                            }
                            MouseArea {
                                id: deleteTap
                                z: 2
                                width: 44
                                anchors.right: parent.right
                                anchors.top: parent.top
                                anchors.bottom: parent.bottom
                                visible: deleteMark.visible
                                enabled: deleteMark.visible
                                cursorShape: Qt.PointingHandCursor
                                Accessible.role: Accessible.Button
                                Accessible.name: (modelData.kind === "show" || modelData.kind === "channel") ? qsTr("Unsubscribe") : qsTr("Delete note")
                                function removeNote() {
                                    backend.moveSelection(index - backend.selected)
                                    backend.deleteSelection()
                                }
                                Accessible.onPressAction: removeNote()
                                onClicked: removeNote()
                            }
                        }
                    }
                    Connections {
                        target: backend
                        function onChanged() {
                            if (backend.page !== list.savedPage) {
                                list.savedPage = backend.page
                                list.savedContentY = 0
                                list.followedSelection = backend.selected
                                return
                            }
                            if (list.followedSelection === backend.selected)
                                return
                            const index = backend.selected
                            list.followedSelection = index
                            Qt.callLater(function() {
                                if (index >= 0 && index < list.count)
                                    list.positionViewAtIndex(index, ListView.Contain)
                            })
                        }
                        function onRowsChanged() {
                            if (list.dragging) {
                                if (list.reorderSignature() !== list.dragIds)
                                    list.cancelDrag()
                            }
                            if (backend.page === list.savedPage && !backend.menuOpen && list.savedContentY > 0)
                                Qt.callLater(list.restoreScroll)
                        }
                    }
                    Keys.onPressed: event => {
                        if (event.isAutoRepeat && (event.key === Qt.Key_Space || event.key === Qt.Key_X || event.key === Qt.Key_Delete || event.key === Qt.Key_Backspace)) {
                            event.accepted = true
                            return
                        }
                        if (event.key === Qt.Key_J || event.key === Qt.Key_Down) { backend.moveSelection(1); event.accepted = true }
                        if (event.key === Qt.Key_K || event.key === Qt.Key_Up) { backend.moveSelection(-1); event.accepted = true }
                        if (event.key === Qt.Key_Space) { backend.toggleSelection(); event.accepted = true }
                        if (event.key === Qt.Key_X || event.key === Qt.Key_Delete || event.key === Qt.Key_Backspace) { backend.deleteSelection(); event.accepted = true }
                        if (event.key === Qt.Key_E && backend.page === "habits") { backend.editSelection(); event.accepted = true }
                        if (event.key === Qt.Key_E && (backend.page === "tasks" || backend.page === "home")) {
                            const rows = backend.rows
                            const sel = backend.selected
                            if (sel >= 0 && sel < rows.length && (rows[sel].kind === "todo" || rows[sel].kind === "done")) {
                                list.editTaskFromButton(sel, rows[sel].id, rows[sel].title)
                                event.accepted = true
                            }
                        }
                        if (event.key === Qt.Key_Left && backend.page === "home") { backend.nudgeHomePane(80); event.accepted = true }
                        if (event.key === Qt.Key_Right && backend.page === "home") { backend.nudgeHomePane(-80); event.accepted = true }
                        if (event.key === Qt.Key_Question) { win.helpVisible = !win.helpVisible; event.accepted = true }
                    }
                    // Catch wheel events from every pointer device (mouse, touchpad, and
                    // Wayland virtual/unknown seat devices) while letting all clicks,
                    // hovers, drags, and scrollbar interactions pass through untouched.
                    MouseArea {
                        id: listWheel
                        anchors.fill: parent
                        z: 10
                        acceptedButtons: Qt.NoButton
                        onWheel: wheel => {
                            if (list.dragging) {
                                wheel.accepted = true
                                return
                            }
                            const dy = list.wheelDistance(wheel)
                            if (dy !== 0) {
                                list.cancelFlick()
                                list.contentY = list.clampedContentY(list.contentY - dy)
                            }
                            wheel.accepted = true
                        }
                    }
                    DragHandler {
                        id: homeSwipe
                        target: null
                        enabled: backend.page === "home" && !backend.menuOpen && list.editingId === "" && !list.dragging
                        yAxis.enabled: false
                        property real dragDx: 0
                        onActiveChanged: {
                            if (active) {
                                dragDx = translation.x
                            } else {
                                const dx = Math.round(dragDx)
                                dragDx = 0
                                if (dx !== 0)
                                    backend.nudgeHomePane(dx)
                            }
                        }
                        onTranslationChanged: {
                            if (active)
                                dragDx = translation.x
                        }
                    }
                }
                Rectangle {
                    id: hermesLivePanel
                    property bool hasApproval: backend.hermesPendingApproval && Object.keys(backend.hermesPendingApproval).length > 0
                    property bool hasClarify: backend.hermesPendingClarify && Object.keys(backend.hermesPendingClarify).length > 0
                    visible: backend.page === "chat" && (backend.hermesActivity.length > 0 || backend.hermesStreamDraft.length > 0 || hasApproval || hasClarify)
                    Layout.fillWidth: true
                    Layout.topMargin: 6
                    implicitHeight: Math.min(280, hermesLiveCol.implicitHeight + 16)
                    color: win.skin.surface
                    border.color: (hasApproval || hasClarify) ? win.skin.accent : win.skin.line
                    border.width: 1
                    radius: Math.min(8, win.skin.cardRadius)
                    Flickable {
                        anchors.fill: parent
                        anchors.margins: 8
                        contentWidth: width
                        contentHeight: hermesLiveCol.implicitHeight
                        clip: true
                        ColumnLayout {
                            id: hermesLiveCol
                            width: parent.width
                            spacing: 6
                            Repeater {
                                model: backend.hermesActivity
                                ColumnLayout {
                                    required property var modelData
                                    Layout.fillWidth: true
                                    spacing: 2
                                    RowLayout {
                                        Layout.fillWidth: true
                                        spacing: 6
                                        Label {
                                            text: modelData.kind === "tool"
                                                  ? (modelData.status === "running" ? "●" : (modelData.status === "error" ? "!" : "✓"))
                                                  : (modelData.kind === "reasoning" ? "…" : (modelData.status === "denied" ? "×" : "✓"))
                                            color: (modelData.status === "error" || modelData.status === "denied") ? win.skin.down : win.skin.accent
                                            font.bold: true
                                        }
                                        Label {
                                            text: modelData.kind === "reasoning"
                                                  ? qsTr("Reasoning")
                                                  : (modelData.kind === "interim" ? qsTr("Note") : String(modelData.name || "tool"))
                                            color: win.skin.fg
                                            font.pixelSize: 12
                                            font.bold: true
                                        }
                                        Label {
                                            visible: String(modelData.summary || "").length > 0
                                            text: String(modelData.summary || "")
                                            color: win.skin.muted
                                            font.pixelSize: 12
                                            elide: Text.ElideRight
                                            Layout.fillWidth: true
                                        }
                                        Label {
                                            visible: Number(modelData.duration) >= 0
                                            text: Number(modelData.duration) < 10
                                                  ? Number(modelData.duration).toFixed(1) + "s"
                                                  : Math.round(Number(modelData.duration)) + "s"
                                            color: win.skin.muted
                                            font.pixelSize: 11
                                        }
                                    }
                                    Label {
                                        visible: String(modelData.preview || modelData.text || "").length > 0
                                        text: String(modelData.preview || modelData.text || "").slice(0, 220)
                                        color: win.skin.muted
                                        font.pixelSize: 11
                                        wrapMode: Text.WordWrap
                                        Layout.fillWidth: true
                                        Layout.leftMargin: 16
                                    }
                                }
                            }
                            ColumnLayout {
                                visible: hermesLivePanel.hasApproval
                                Layout.fillWidth: true
                                spacing: 4
                                Label {
                                    text: qsTr("APPROVAL REQUIRED")
                                    color: win.skin.accent
                                    font.pixelSize: 11
                                    font.bold: true
                                }
                                Label {
                                    visible: String(backend.hermesPendingApproval.command || "").length > 0
                                    text: String(backend.hermesPendingApproval.command || "")
                                    color: win.skin.fg
                                    font.pixelSize: 12
                                    wrapMode: Text.WrapAnywhere
                                    Layout.fillWidth: true
                                }
                                Label {
                                    visible: String(backend.hermesPendingApproval.description || "").length > 0
                                    text: String(backend.hermesPendingApproval.description || "")
                                    color: win.skin.muted
                                    font.pixelSize: 12
                                    wrapMode: Text.WordWrap
                                    Layout.fillWidth: true
                                }
                                Flow {
                                    Layout.fillWidth: true
                                    spacing: 6
                                    Button {
                                        text: qsTr("Allow once")
                                        enabled: !backend.hermesActionBusy
                                        Material.accent: win.skin.accent
                                        onClicked: backend.respondHermesApproval("once")
                                    }
                                    Button {
                                        text: qsTr("Session")
                                        enabled: !backend.hermesActionBusy
                                        onClicked: backend.respondHermesApproval("session")
                                    }
                                    Button {
                                        text: qsTr("Always")
                                        enabled: !backend.hermesActionBusy
                                        onClicked: backend.respondHermesApproval("always")
                                    }
                                    Button {
                                        text: qsTr("Deny")
                                        enabled: !backend.hermesActionBusy
                                        onClicked: backend.respondHermesApproval("deny")
                                    }
                                }
                            }
                            ColumnLayout {
                                visible: hermesLivePanel.hasClarify
                                Layout.fillWidth: true
                                spacing: 4
                                Label {
                                    text: qsTr("HERMES ASKS")
                                    color: win.skin.accent
                                    font.pixelSize: 11
                                    font.bold: true
                                }
                                Label {
                                    text: String(backend.hermesPendingClarify.question || "")
                                    color: win.skin.fg
                                    font.pixelSize: 12
                                    wrapMode: Text.WordWrap
                                    Layout.fillWidth: true
                                }
                                Flow {
                                    visible: (backend.hermesPendingClarify.choices || []).length > 0
                                    Layout.fillWidth: true
                                    spacing: 6
                                    Repeater {
                                        model: backend.hermesPendingClarify.choices || []
                                        Button {
                                            required property var modelData
                                            text: String(modelData)
                                            enabled: !backend.hermesActionBusy
                                            onClicked: backend.respondHermesClarify(String(modelData))
                                        }
                                    }
                                }
                                RowLayout {
                                    Layout.fillWidth: true
                                    spacing: 6
                                    TextField {
                                        id: hermesClarifyInput
                                        Layout.fillWidth: true
                                        placeholderText: qsTr("Reply to Hermes…")
                                        enabled: !backend.hermesActionBusy
                                        onAccepted: {
                                            const ans = text.trim()
                                            if (ans.length > 0) {
                                                text = ""
                                                backend.respondHermesClarify(ans)
                                            }
                                        }
                                    }
                                    Button {
                                        text: qsTr("Reply")
                                        enabled: !backend.hermesActionBusy && hermesClarifyInput.text.trim().length > 0
                                        onClicked: {
                                            const ans = hermesClarifyInput.text.trim()
                                            hermesClarifyInput.text = ""
                                            backend.respondHermesClarify(ans)
                                        }
                                    }
                                }
                            }
                            Label {
                                visible: backend.hermesStreamDraft.length > 0
                                text: backend.hermesStreamDraft
                                textFormat: Text.MarkdownText
                                color: win.skin.fg
                                wrapMode: Text.WordWrap
                                Layout.fillWidth: true
                            }
                        }
                    }
                }
                    RowLayout {
                        visible: win.skin.isPlain && backend.page === "home" && !backend.menuOpen
                        Layout.fillWidth: true
                        Layout.topMargin: 4
                        spacing: 8
                        Repeater {
                            model: [
                                { page: "notes", label: qsTr("Notes"), glyph: "≡" },
                                { page: "tasks", label: qsTr("Tasks"), glyph: "✓" },
                                { page: "habits", label: qsTr("Habits"), glyph: "◎" },
                                { page: "clock", label: qsTr("Clock"), glyph: "◷" },
                                { page: "stocks", label: qsTr("Stocks"), glyph: "↗" },
                                { page: "podcasts", label: qsTr("Podcasts"), glyph: "♫" },
                                { page: "articles", label: qsTr("Articles"), glyph: "▤" },
                                { page: "settings", label: qsTr("Settings"), glyph: "◇" }
                            ]
                            AbstractButton {
                                id: quickTile
                                required property var modelData
                                hoverEnabled: true
                                Layout.fillWidth: true
                                Layout.preferredWidth: 1
                                Layout.preferredHeight: 54
                                onClicked: backend.go(modelData.page)
                                contentItem: ColumnLayout {
                                    spacing: 2
                                    Label {
                                        text: quickTile.modelData.glyph
                                        color: quickTile.hovered ? win.skin.accent : win.skin.fg
                                        font.pixelSize: 16
                                        Layout.alignment: Qt.AlignHCenter
                                    }
                                    Label {
                                        text: quickTile.modelData.label
                                        color: win.skin.muted
                                        font.pixelSize: 11
                                        font.family: win.skin.fontFamily
                                        Layout.alignment: Qt.AlignHCenter
                                    }
                                }
                                background: Rectangle {
                                    radius: win.skin.cardRadius
                                    color: quickTile.down ? win.skin.downBg : (quickTile.hovered ? win.skin.hoverBg : win.skin.surface)
                                    border.color: quickTile.hovered ? win.skin.accent : win.skin.line
                                    border.width: 1
                                }
                            }
                        }
                    }
                }

                SettingsForm { }
                DetailPane { id: editor }
                StockPane { }
                VideoControlsBar {
                    id: videoPane
                    pad: win.pad
                }
                Connections {
                    target: backend
                    property string seenPage: ""
                    function onChanged() {
                        const page = backend.page
                        if (page === "note" && seenPage !== "note")
                            Qt.callLater(function() {
                                editor.focusEditor()
                                editor.cursorPosition = editor.length
                            })
                        if (page !== "note" && seenPage === "note")
                            Qt.callLater(function() { command.forceActiveFocus() })
                        seenPage = page
                    }
                }
            }

            Rectangle {
                visible: backend.nowPlaying.length > 0
                Layout.fillWidth: true
                implicitHeight: playerCol.implicitHeight + 12
                radius: win.skin.cardRadius
                color: win.skin.surface
                border.color: win.skin.isPlain ? win.skin.line : "transparent"
                border.width: win.skin.isPlain ? 1 : 0
                ColumnLayout {
                    id: playerCol
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.leftMargin: 10
                    anchors.rightMargin: 10
                    spacing: 2
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        AbstractButton {
                            id: skipBackBtn
                            hoverEnabled: true
                            onClicked: backend.skipPlayback(-15000)
                            Layout.preferredWidth: 36
                            Layout.preferredHeight: 28
                            Accessible.name: qsTr("Back 15 seconds")
                            contentItem: Text {
                                text: "-15s"
                                color: win.skin.fg
                                font.pixelSize: 12
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: skipBackBtn.down ? win.skin.downBg : (skipBackBtn.hovered ? win.skin.hoverBg : "transparent")
                                radius: Math.min(4, win.skin.cardRadius)
                            }
                            ToolTip.visible: skipBackBtn.hovered
                            ToolTip.text: qsTr("Back 15 seconds")
                            ToolTip.delay: 500
                        }
                        AbstractButton {
                            id: playPauseBtn
                            hoverEnabled: true
                            onClicked: backend.playPause()
                            Layout.preferredWidth: 32
                            Layout.preferredHeight: 28
                            Accessible.name: backend.playing ? qsTr("Pause") : qsTr("Play")
                            contentItem: Text {
                                text: backend.playing ? "❚❚" : "▶"
                                color: win.skin.accent
                                font.pixelSize: 14
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: playPauseBtn.down ? win.skin.downBg : (playPauseBtn.hovered ? win.skin.hoverBg : "transparent")
                                radius: Math.min(4, win.skin.cardRadius)
                            }
                            ToolTip.visible: playPauseBtn.hovered
                            ToolTip.text: backend.playing ? qsTr("Pause") : qsTr("Play")
                            ToolTip.delay: 500
                        }
                        AbstractButton {
                            id: skipFwdBtn
                            hoverEnabled: true
                            onClicked: backend.skipPlayback(30000)
                            Layout.preferredWidth: 38
                            Layout.preferredHeight: 28
                            Accessible.name: qsTr("Forward 30 seconds")
                            contentItem: Text {
                                text: "+30s"
                                color: win.skin.fg
                                font.pixelSize: 12
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: skipFwdBtn.down ? win.skin.downBg : (skipFwdBtn.hovered ? win.skin.hoverBg : "transparent")
                                radius: Math.min(4, win.skin.cardRadius)
                            }
                            ToolTip.visible: skipFwdBtn.hovered
                            ToolTip.text: qsTr("Forward 30 seconds")
                            ToolTip.delay: 500
                        }
                        Label {
                            text: backend.nowPlaying
                            color: win.skin.fg
                            elide: Text.ElideRight
                            Layout.fillWidth: true
                            Layout.leftMargin: 4
                        }
                        Label { text: backend.positionLabel; color: win.skin.muted; font.pixelSize: 12 }
                        AbstractButton {
                            id: speedBtn
                            hoverEnabled: true
                            onClicked: speedMenu.open()
                            Layout.preferredWidth: speedLabel.implicitWidth + 14
                            Layout.preferredHeight: 28
                            Accessible.name: qsTr("Playback speed")
                            contentItem: Text {
                                id: speedLabel
                                text: (Math.round(backend.playbackRate * 10) / 10) + "×"
                                color: win.skin.accent
                                font.pixelSize: 12
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: speedBtn.down ? win.skin.downBg : (speedBtn.hovered ? win.skin.hoverBg : "transparent")
                                radius: Math.min(4, win.skin.cardRadius)
                            }
                            ToolTip.visible: speedBtn.hovered
                            ToolTip.text: qsTr("Playback speed")
                            ToolTip.delay: 500
                            Menu {
                                id: speedMenu
                                y: -height
                                Repeater {
                                    model: [0.8, 1.0, 1.2, 1.5, 1.8, 2.0]
                                    MenuItem {
                                        required property real modelData
                                        text: (Math.round(modelData * 10) / 10) + "×"
                                        highlighted: Math.abs(backend.playbackRate - modelData) < 0.05
                                        onTriggered: backend.setPlaybackRate(modelData)
                                    }
                                }
                            }
                        }
                    }
                    Slider {
                        id: seekSlider
                        visible: backend.playbackSeekable
                        Layout.fillWidth: true
                        implicitHeight: 20
                        from: 0.0
                        to: 1.0
                        Material.accent: win.skin.accent
                        onMoved: backend.seekPlayback(value)
                        Binding {
                            target: seekSlider
                            property: "value"
                            value: backend.playbackPosition
                            when: !seekSlider.pressed
                        }
                    }
                }
            }

            Rectangle {
                Layout.fillWidth: true
                implicitHeight: 50
                radius: win.skin.commandRadius
                color: win.skin.isTui ? "transparent" : win.skin.surfaceAlt
                border.color: win.skin.isPlain ? win.skin.line : "transparent"
                border.width: win.skin.isPlain ? 1 : 0
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: win.skin.isTui ? 0 : 14
                    anchors.rightMargin: win.skin.isTui ? 0 : 12
                    spacing: 8
                    Label {
                        text: backend.prompt
                        color: win.skin.accent
                        font.pixelSize: 20
                        font.family: win.skin.fontFamily
                        Layout.alignment: Qt.AlignVCenter
                    }
                    Item {
                        Layout.fillWidth: true
                        implicitHeight: 48
                        TextField {
                            id: command
                            anchors.fill: parent
                            placeholderText: ""
                            color: win.skin.fg
                            font.family: win.skin.fontFamily
                            font.pixelSize: 16
                            leftPadding: win.skin.isTui ? 12 : 4
                            Material.accent: win.skin.accent
                            background: Rectangle {
                                color: "transparent"
                                Rectangle {
                                    visible: win.skin.isTui
                                    anchors.left: parent.left
                                    anchors.right: parent.right
                                    anchors.bottom: parent.bottom
                                    height: command.activeFocus ? 2 : 1
                                    color: command.activeFocus ? win.skin.accent : win.skin.line
                                }
                            }
                        // Typing breaks a text: binding, so user edits go in through
                        // textEdited and the field is filled back only when the draft changes.
                        onTextEdited: if (text !== backend.draft) backend.draft = text
                        onAccepted: backend.submit()
                        Connections {
                            target: backend
                            function onChanged() {
                                if (command.text !== backend.draft)
                                    command.text = backend.draft
                            }
                        }
                        Keys.onTabPressed: event => {
                            const order = ["-", "+", "$", "?", "/", ">"]
                            const index = order.indexOf(backend.prompt)
                            backend.setPrompt(order[(index < 0 ? 0 : index + 1) % order.length])
                            event.accepted = true
                        }
                        Keys.onPressed: event => {
                            if (event.isAutoRepeat && (event.key === Qt.Key_Space || event.key === Qt.Key_Delete)) {
                                event.accepted = true
                                return
                            }
                            // An Apple keyboard labels this key Delete, and it sends Backspace.
                            // Holding it must keep deleting characters, then stop once the bar is empty.
                            if (event.isAutoRepeat && event.key === Qt.Key_Backspace && text.length === 0) {
                                event.accepted = true
                                return
                            }
                            if (event.key === Qt.Key_Up || event.key === Qt.Key_Down) {
                                backend.moveSelection(event.key === Qt.Key_Down ? 1 : -1)
                                event.accepted = true
                            } else if (event.key === Qt.Key_Space && text.length === 0) {
                                backend.toggleSelection()
                                event.accepted = true
                            } else if ((event.key === Qt.Key_Delete || event.key === Qt.Key_Backspace) && text.length === 0) {
                                backend.deleteSelection()
                                event.accepted = true
                            } else if (event.key === Qt.Key_Left && text.length === 0 && backend.page === "home" && !backend.menuOpen) {
                                backend.nudgeHomePane(80)
                                event.accepted = true
                            } else if (event.key === Qt.Key_Right && text.length === 0 && backend.page === "home" && !backend.menuOpen) {
                                backend.nudgeHomePane(-80)
                                event.accepted = true
                            } else if (text.length === 0 && backend.page === "stock" && !backend.menuOpen && event.key >= Qt.Key_1 && event.key <= Qt.Key_6) {
                                const ranges = backend.stockRanges
                                const idx = event.key - Qt.Key_1
                                if (idx >= 0 && idx < ranges.length) {
                                    backend.setStockRange(ranges[idx])
                                    event.accepted = true
                                }
                            } else if (text.length === 0 && backend.page === "stock" && !backend.menuOpen && event.key === Qt.Key_Left) {
                                backend.stepStockScrub(-1)
                                event.accepted = true
                            } else if (text.length === 0 && backend.page === "stock" && !backend.menuOpen && event.key === Qt.Key_Right) {
                                backend.stepStockScrub(1)
                                event.accepted = true
                            }
                        }
                        Component.onCompleted: forceActiveFocus()
                    }
                    Label {
                        anchors.left: parent.left
                        anchors.leftMargin: win.skin.isTui ? 14 : 6
                        anchors.verticalCenter: parent.verticalCenter
                        text: command.text.length === 0 ? backend.commandHint : ""
                        color: win.skin.muted
                        font.family: win.skin.fontFamily
                        font.pixelSize: 16
                        enabled: false
                    }
                }
                }
            }

            Text {
                // Material's Label paints links in the accent color. A plain Text
                // with an explicit font color keeps Cedar Labs legible on both tones.
                text: qsTr("Sign-in merges this desk with the account. It does not replace either side. Built by <a href=\"https://cdr.xyz\"><font color=\"#d7d7de\"><u>Cedar Labs</u></font></a>.").replace("#d7d7de", win.skin.fg)
                textFormat: Text.RichText
                color: win.skin.muted
                linkColor: win.skin.fg
                font.pixelSize: 11
                wrapMode: Text.WordWrap
                Layout.fillWidth: true
                onLinkActivated: link => Qt.openUrlExternally(link)
            }
        }

        Rectangle {
            visible: win.helpVisible || backend.alert.length > 0
            anchors.fill: parent
            color: Qt.alpha(win.skin.bg, 0.92)
            MouseArea {
                anchors.fill: parent
                onClicked: if (backend.alert.length === 0) win.helpVisible = false
            }
            Flickable {
                id: overlayScroll
                anchors.centerIn: parent
                width: Math.min(480, parent.width - 48)
                height: Math.min(overlayCol.implicitHeight, parent.height - 48)
                contentWidth: width
                contentHeight: overlayCol.implicitHeight
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                flickableDirection: Flickable.VerticalFlick
                ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
                MouseArea {
                    anchors.fill: parent
                    z: 10
                    acceptedButtons: Qt.NoButton
                    onWheel: wheel => {
                        const dy = list.wheelDistance(wheel)
                        if (dy !== 0) {
                            overlayScroll.cancelFlick()
                            const bottom = Math.max(0, overlayScroll.contentHeight - overlayScroll.height)
                            overlayScroll.contentY = Math.max(0, Math.min(bottom, overlayScroll.contentY - dy))
                        }
                        wheel.accepted = true
                    }
                }
                Column {
                    id: overlayCol
                    width: overlayScroll.width - 12
                    spacing: 8
                    Label {
                        text: backend.alert.length > 0 ? backend.alert : qsTr("Shortcuts")
                        font.pixelSize: 22
                        color: win.skin.accent
                        width: parent.width
                        wrapMode: Text.WordWrap
                    }
                    Label { text: backend.alertTime; visible: backend.alert.length > 0; color: win.skin.fg; font.pixelSize: 28 }
                    Repeater {
                        model: (win.helpVisible && backend.alert.length === 0) ? backend.shortcutRows() : []
                        Label { required property string modelData; text: modelData; color: win.skin.fg; width: parent.width; wrapMode: Text.WordWrap }
                    }
                    Row {
                        spacing: 8
                        visible: backend.alert.length > 0
                        Button { text: qsTr("Snooze"); onClicked: backend.snoozeAlert(); Material.accent: win.skin.accent }
                        Button { text: qsTr("Dismiss"); onClicked: backend.dismissAlert() }
                    }
                }
            }
        }

        Rectangle {
            id: linkPreviewOverlay
            anchors.fill: parent
            color: Qt.rgba(0, 0, 0, 0.72)
            visible: backend.linkPreviewOpen
            z: 9
            MouseArea {
                anchors.fill: parent
                onClicked: backend.closeArticleLinkPreview()
            }
            Rectangle {
                anchors.fill: parent
                anchors.margins: 20
                color: win.skin.bg
                border.color: win.skin.line
                border.width: 1
                radius: win.skin.cardRadius
                MouseArea { anchors.fill: parent }
                ColumnLayout {
                    anchors.fill: parent
                    anchors.margins: 14
                    spacing: 10
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8
                        Button {
                            text: "×"
                            onClicked: backend.closeArticleLinkPreview()
                        }
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 2
                            Label {
                                text: backend.linkPreviewTitle.length > 0 ? backend.linkPreviewTitle : backend.linkPreviewPublication
                                color: win.skin.fg
                                font.bold: true
                                elide: Text.ElideRight
                                Layout.fillWidth: true
                            }
                            Label {
                                text: backend.linkPreviewUrl
                                color: win.skin.muted
                                font.pixelSize: 12
                                elide: Text.ElideMiddle
                                Layout.fillWidth: true
                            }
                        }
                        Button {
                            text: backend.linkPreviewSaved ? qsTr("Saved") : qsTr("+ Save article")
                            enabled: !backend.linkPreviewSaved
                            Material.accent: win.skin.accent
                            onClicked: backend.savePreviewedArticle()
                        }
                        Button {
                            text: qsTr("Copy URL")
                            onClicked: backend.copyPreviewUrl()
                        }
                        Button {
                            text: qsTr("Open in browser")
                            onClicked: backend.openExternalUrl(backend.linkPreviewUrl)
                        }
                    }
                    Rectangle { Layout.fillWidth: true; height: 1; color: win.skin.line }
                    Label {
                        visible: backend.linkPreviewLoading
                        text: qsTr("Loading preview…")
                        color: win.skin.muted
                    }
                    Label {
                        visible: !backend.linkPreviewLoading && backend.linkPreviewError.length > 0
                        text: backend.linkPreviewError
                        color: win.skin.muted
                        wrapMode: Text.WordWrap
                        Layout.fillWidth: true
                    }
                    Flickable {
                        id: previewLinkScroll
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        visible: !backend.linkPreviewLoading && backend.linkPreviewError.length === 0
                        clip: true
                        contentWidth: width
                        contentHeight: previewLinkBody.implicitHeight + 24
                        boundsBehavior: Flickable.StopAtBounds
                        flickableDirection: Flickable.VerticalFlick
                        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
                        MouseArea {
                            anchors.fill: parent
                            z: 10
                            acceptedButtons: Qt.NoButton
                            onWheel: wheel => {
                                const dy = list.wheelDistance(wheel)
                                if (dy !== 0) {
                                    previewLinkScroll.cancelFlick()
                                    const bottom = Math.max(0, previewLinkScroll.contentHeight - previewLinkScroll.height)
                                    previewLinkScroll.contentY = Math.max(0, Math.min(bottom, previewLinkScroll.contentY - dy))
                                }
                                wheel.accepted = true
                            }
                        }
                        TextArea {
                            id: previewLinkBody
                            width: previewLinkScroll.width - 12
                            readOnly: true
                            selectByMouse: true
                            wrapMode: TextArea.Wrap
                            textFormat: TextEdit.RichText
                            text: backend.linkPreviewOpen ? backend.linkPreviewHtml(String(win.skin.accent)) : ""
                            color: win.skin.fg
                            Material.accent: win.skin.accent
                            background: Item {}
                            onLinkActivated: link => backend.openArticleLinkPreview(link)
                        }
                    }
                }
            }
        }

        FloatingVideoMini {
            id: floatingMiniPlayer
            pad: win.pad
        }

        // Side buttons only. Left clicks and the wheel still reach the page.
        MouseArea {
            anchors.fill: parent
            acceptedButtons: Qt.BackButton | Qt.ForwardButton
            onPressed: mouse => {
                if (mouse.button === Qt.BackButton) {
                    list.commitTaskEdit()
                    backend.back()
                } else if (mouse.button === Qt.ForwardButton) {
                    list.commitTaskEdit()
                    backend.forward()
                }
                mouse.accepted = true
            }
        }
    }

    VideoPopup {
        id: videoPopup
    }

    property var currentVideoSink: null

    function syncVideoSink() {
        const target = backend.videoPoppedOut
            ? videoPopup.videoSink
            : (backend.videoFloatingActive ? floatingMiniPlayer.videoSink : videoPane.videoSink)
        if (target === win.currentVideoSink)
            return
        win.currentVideoSink = target
        backend.setVideoSink(target)
    }

    Connections {
        target: backend
        function onPlaybackChanged() { win.syncVideoSink() }
    }

    Component.onDestruction: {
        win.currentVideoSink = null
        backend.setVideoSink(null)
    }

    Dialog {
        id: quitDialog
        title: qsTr("Quit")
        modal: true
        anchors.centerIn: parent
        width: 440
        standardButtons: Dialog.NoButton
        contentItem: Label {
            width: 400
            text: qsTr("Unsynced edits stay on this desk. Quit anyway?")
            wrapMode: Text.WordWrap
            color: win.skin.fg
        }
        footer: DialogButtonBox {
            Button { text: qsTr("Quit"); DialogButtonBox.buttonRole: DialogButtonBox.AcceptRole; onClicked: win.leave() }
            Button { text: qsTr("Stay"); DialogButtonBox.buttonRole: DialogButtonBox.RejectRole }
        }
    }
}
