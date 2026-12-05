import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts
import QtMultimedia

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
    color: "#0e0e10"

    Material.theme: Material.Dark
    Material.accent: theme.accent
    Material.roundedScale: theme.radius

    property bool helpVisible: false
    property int pad: Math.min(8, theme.radius)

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
                        color: backButton.enabled ? "#f4f4f5" : "#3a3a40"
                        font.pixelSize: 20
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: backButton.down ? "#2a2a30" : (backButton.hovered ? "#1c1c22" : "transparent")
                        radius: Math.min(4, theme.radius)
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
                        color: forwardButton.enabled ? "#f4f4f5" : "#3a3a40"
                        font.pixelSize: 20
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: forwardButton.down ? "#2a2a30" : (forwardButton.hovered ? "#1c1c22" : "transparent")
                        radius: Math.min(4, theme.radius)
                    }
                    ToolTip.visible: forwardButton.hovered && forwardButton.enabled
                    ToolTip.text: qsTr("Forward")
                    ToolTip.delay: 500
                }
                Label { text: backend.title; font.pixelSize: 22; font.bold: true; Layout.leftMargin: 6 }
                RowLayout {
                    visible: backend.page === "home"
                    spacing: 4
                    Layout.leftMargin: 10
                    Layout.alignment: Qt.AlignVCenter
                    AbstractButton {
                        id: homeTasksTab
                        hoverEnabled: true
                        onClicked: backend.nudgeHomePane(80)
                        Layout.preferredWidth: homeTasksLabel.implicitWidth + 16
                        Layout.preferredHeight: 28
                        Accessible.name: qsTr("Tasks")
                        contentItem: Text {
                            id: homeTasksLabel
                            text: qsTr("Tasks")
                            color: backend.homePane === 0 ? theme.accent : "#9a9aa3"
                            font.pixelSize: 13
                            font.bold: backend.homePane === 0
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: homeTasksTab.down ? "#2a2a30" : (homeTasksTab.hovered ? "#1c1c22" : "transparent")
                            radius: Math.min(4, theme.radius)
                        }
                    }
                    AbstractButton {
                        id: homeHabitsTab
                        hoverEnabled: true
                        onClicked: backend.nudgeHomePane(-80)
                        Layout.preferredWidth: homeHabitsLabel.implicitWidth + 16
                        Layout.preferredHeight: 28
                        Accessible.name: qsTr("Habits")
                        contentItem: Text {
                            id: homeHabitsLabel
                            text: qsTr("Habits")
                            color: backend.homePane === 1 ? theme.accent : "#9a9aa3"
                            font.pixelSize: 13
                            font.bold: backend.homePane === 1
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: homeHabitsTab.down ? "#2a2a30" : (homeHabitsTab.hovered ? "#1c1c22" : "transparent")
                            radius: Math.min(4, theme.radius)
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
                            { label: "+25m", secs: 1500 }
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
                                color: "#d7d7de"
                                font.pixelSize: 12
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: timerPreset.down ? "#2a2a30" : (timerPreset.hovered ? "#1c1c22" : "#16161a")
                                radius: Math.min(4, theme.radius)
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
                        color: "#d7d7de"
                        font.pixelSize: 13
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: showOrderButton.down ? "#2a2a30" : (showOrderButton.hovered ? "#1c1c22" : "transparent")
                        radius: Math.min(4, theme.radius)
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
                            color: backend.articlePlaying || backend.articleAudioStatus === "ready" ? theme.accent : "#d7d7de"
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: listenArticleButton.down ? "#2a2a30" : (listenArticleButton.hovered ? "#1c1c22" : "transparent")
                            radius: Math.min(4, theme.radius)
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
                            color: "#FF5F57"
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: retryArticleButton.down ? "#2a2a30" : (retryArticleButton.hovered ? "#1c1c22" : "transparent")
                            radius: Math.min(4, theme.radius)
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
                            color: "#d7d7de"
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: voiceButton.down ? "#2a2a30" : (voiceButton.hovered ? "#1c1c22" : "transparent")
                            radius: Math.min(4, theme.radius)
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
                RowLayout {
                    visible: backend.page === "video"
                    spacing: 4
                    Layout.alignment: Qt.AlignVCenter
                    AbstractButton {
                        id: qualityButton
                        visible: backend.videoQualities.length > 0
                        hoverEnabled: true
                        onClicked: qualityMenu.open()
                        Layout.preferredWidth: qualityLabel.implicitWidth + 16
                        Layout.preferredHeight: 32
                        Accessible.name: qsTr("Video quality")
                        contentItem: Text {
                            id: qualityLabel
                            text: backend.videoQuality.length > 0 ? backend.videoQuality : qsTr("Quality")
                            color: theme.accent
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: qualityButton.down ? "#2a2a30" : (qualityButton.hovered ? "#1c1c22" : "transparent")
                            radius: Math.min(4, theme.radius)
                        }
                        Menu {
                            id: qualityMenu
                            y: qualityButton.height
                            Repeater {
                                model: backend.videoQualities
                                MenuItem {
                                    required property var modelData
                                    text: modelData.label
                                    highlighted: backend.videoQuality === modelData.label
                                    onTriggered: backend.selectVideoQuality(modelData.label)
                                }
                            }
                        }
                    }
                    AbstractButton {
                        id: videoAudioToggle
                        hoverEnabled: true
                        onClicked: backend.toggleVideoAudioOnly()
                        Layout.preferredWidth: videoAudioToggleLabel.implicitWidth + 16
                        Layout.preferredHeight: 32
                        Accessible.name: backend.videoAudioOnly ? qsTr("Show video") : qsTr("Audio only")
                        contentItem: Text {
                            id: videoAudioToggleLabel
                            text: backend.videoAudioOnly ? qsTr("Video") : qsTr("Audio only")
                            color: "#d7d7de"
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: videoAudioToggle.down ? "#2a2a30" : (videoAudioToggle.hovered ? "#1c1c22" : "transparent")
                            radius: Math.min(4, theme.radius)
                        }
                    }
                    AbstractButton {
                        id: popOutButton
                        visible: !backend.videoAudioOnly
                        hoverEnabled: true
                        onClicked: backend.videoPoppedOut ? backend.dockVideo() : backend.popOutVideo()
                        Layout.preferredWidth: popOutLabel.implicitWidth + 16
                        Layout.preferredHeight: 32
                        Accessible.name: backend.videoPoppedOut ? qsTr("Dock video") : qsTr("Pop out video")
                        contentItem: Text {
                            id: popOutLabel
                            text: backend.videoPoppedOut ? qsTr("Dock") : qsTr("Pop out")
                            color: "#d7d7de"
                            font.pixelSize: 13
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: popOutButton.down ? "#2a2a30" : (popOutButton.hovered ? "#1c1c22" : "transparent")
                            radius: Math.min(4, theme.radius)
                        }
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
                        color: backend.notePreview ? theme.accent : "#d7d7de"
                        font.pixelSize: 13
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: previewNoteButton.down ? "#2a2a30" : (previewNoteButton.hovered ? "#1c1c22" : "transparent")
                        radius: Math.min(4, theme.radius)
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
                        color: "#d7d7de"
                        font.pixelSize: 13
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: printNoteButton.down ? "#2a2a30" : (printNoteButton.hovered ? "#1c1c22" : "transparent")
                        radius: Math.min(4, theme.radius)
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
                        color: "#9a9aa3"
                        font.pixelSize: 20
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        color: deleteNoteButton.down ? "#2a2a30" : (deleteNoteButton.hovered ? "#1c1c22" : "transparent")
                        radius: Math.min(4, theme.radius)
                    }
                    ToolTip.visible: deleteNoteButton.hovered
                    ToolTip.text: qsTr("Delete note")
                    ToolTip.delay: 500
                }
                Label { text: backend.syncLabel; color: "#9a9aa3"; font.pixelSize: 12 }
            }

            Label {
                visible: backend.status.length > 0
                text: backend.status
                color: theme.accent
                wrapMode: Text.WordWrap
                Layout.fillWidth: true
            }

            StackLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                currentIndex: backend.page === "settings" ? 1 : backend.page === "note" || backend.page === "article" ? 2 : backend.page === "stock" ? 3 : backend.page === "video" ? 4 : 0

                ColumnLayout {
                    spacing: 8
                    Rectangle {
                        visible: backend.page === "habits" && !backend.menuOpen && backend.habitGraph.length > 0
                        Layout.fillWidth: true
                        implicitHeight: 92
                        radius: win.pad
                        color: "#16161a"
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
                                            radius: Math.min(3, theme.radius)
                                            color: "#222228"
                                        }
                                        Rectangle {
                                            anchors.left: parent.left
                                            anchors.right: parent.right
                                            anchors.bottom: parent.bottom
                                            height: modelData.due > 0 ? Math.max(modelData.completed > 0 ? 4 : 0, Math.round(parent.height * modelData.ratio)) : 0
                                            radius: Math.min(3, theme.radius)
                                            color: modelData.isToday ? theme.accent : "#3DDC97"
                                            opacity: modelData.isToday ? 1.0 : 0.78
                                        }
                                        ToolTip.visible: barHover.hovered
                                        ToolTip.text: modelData.day + " · " + modelData.completed + "/" + modelData.due
                                        HoverHandler { id: barHover }
                                    }
                                    Label {
                                        text: modelData.label
                                        color: modelData.isToday ? theme.accent : "#9a9aa3"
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
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true
                    spacing: 4
                    reuseItems: true
                    ScrollBar.vertical: ScrollBar {
                        policy: ScrollBar.AsNeeded
                        minimumSize: 0.1
                    }
                    model: backend.menuOpen ? backend.menu : backend.rows
                    // A press on a list that can be reordered is a drag, not a flick.
                    interactive: backend.reorderCount < 2
                    // Qt's wheel handler on Wayland moves about one row per notch, and a
                    // trackpad pixelDelta is left raw. Four desktop steps matches the
                    // other Omarchy apps. Keyboard movement still follows the selection;
                    // playback and status updates do not pull the list back.
                    property int followedSelection: -1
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
                        const notch = Math.max(1, Application.styleHints.wheelScrollLines) * 24 * 4
                        const device = wheel.device
                        const trackpad = device && (device.type === PointerDevice.TouchPad
                                                     || device.pointerType === PointerDevice.Finger)
                        if (trackpad)
                            return wheel.pixelDelta.y !== 0 ? wheel.pixelDelta.y * 4 : wheel.angleDelta.y / 120 * notch
                        if (wheel.angleDelta.y !== 0)
                            return wheel.angleDelta.y / 120 * notch
                        return wheel.pixelDelta.y * 4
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
                            if (onCircle) {
                                commitTaskEdit()
                                backend.toggleSelection()
                            } else {
                                commitTaskEdit()
                                beginTaskEdit(id, title)
                            }
                            return
                        }
                        commitTaskEdit()
                        backend.activateSelection()
                        if (backend.page !== "note")
                            command.forceActiveFocus()
                    }
                    Component.onCompleted: followedSelection = backend.selected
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
                        onBoundIdChanged: {
                            animateShown = false
                            shown = phase === "leave" ? 0 : 1
                            Qt.callLater(function() { animateShown = true })
                        }
                        ListView.onPooled: {
                            animateShown = false
                            shown = 1
                        }
                        ListView.onReused: {
                            animateShown = false
                            shown = phase === "leave" ? 0 : 1
                            Qt.callLater(function() { animateShown = true })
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
                            radius: win.pad
                            color: list.dragging && index === list.dragFrom ? "#24242b" : index === backend.selected ? "#1c1c22" : "transparent"
                            border.color: index === backend.selected ? theme.accent : "transparent"
                            RowLayout {
                                id: row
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
                                        color: theme.accent
                                        font.pixelSize: 18
                                    }
                                    HoverHandler {
                                        enabled: mark.visible
                                        cursorShape: Qt.PointingHandCursor
                                    }
                                    // The row handler is off while this task is open, so the
                                    // circle keeps its own click for that case.
                                    TapHandler {
                                        gesturePolicy: TapHandler.DragThreshold
                                        enabled: mark.visible && modelData.id === list.editingId
                                        onPressedChanged: list.taskPress = pressed
                                        onTapped: Qt.callLater(list.finishCircleTap, index)
                                    }
                                }
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    spacing: 0
                                    Label {
                                        id: titleLabel
                                        visible: modelData.id !== list.editingId
                                        text: modelData.title
                                        font.strikeout: taskRow.phase === "hold" || taskRow.phase === "leave"
                                        wrapMode: modelData.kind === "message" ? Text.Wrap : Text.NoWrap
                                        elide: modelData.kind === "message" ? Text.ElideNone : Text.ElideRight
                                        Layout.fillWidth: true
                                        HoverHandler {
                                            enabled: titleLabel.visible && (modelData.kind === "todo" || modelData.kind === "done")
                                            cursorShape: Qt.IBeamCursor
                                        }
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
                                        color: "#9a9aa3"
                                        font.pixelSize: 12
                                        visible: text.length > 0
                                        wrapMode: modelData.kind === "message" ? Text.Wrap : Text.NoWrap
                                        elide: modelData.kind === "message" ? Text.ElideNone : Text.ElideRight
                                        Layout.fillWidth: true
                                    }
                                }
                                Label {
                                    text: modelData.trailing || ""
                                    color: "#9a9aa3"
                                    visible: text.length > 0
                                }
                                Label {
                                    id: habitEdit
                                    text: modelData.kind === "habit" && backend.page === "habits" ? qsTr("edit") : ""
                                    color: theme.accent
                                    visible: text.length > 0
                                    z: 2
                                    MouseArea {
                                        anchors.fill: parent
                                        anchors.margins: -8
                                        onClicked: {
                                            backend.moveSelection(index - backend.selected)
                                            backend.editSelection()
                                        }
                                    }
                                }
                                Label {
                                    text: modelData.change || ""
                                    visible: text.length > 0
                                    color: modelData.tone === "up" ? "#3DDC97" : modelData.tone === "down" ? "#FF5F57" : "#9a9aa3"
                                }
                                Item {
                                    id: deleteMark
                                    visible: modelData.kind === "note" || modelData.kind === "show"
                                    z: 2
                                    implicitWidth: visible ? 36 : 0
                                    implicitHeight: 36
                                    Layout.preferredWidth: implicitWidth
                                    Layout.preferredHeight: implicitHeight
                                    Layout.alignment: Qt.AlignVCenter
                                    Label {
                                        anchors.centerIn: parent
                                        text: "×"
                                        color: taskRow.phase === "hold" || taskRow.phase === "leave" ? theme.accent : "#9a9aa3"
                                        font.pixelSize: 20
                                    }
                                }
                            }
                            TapHandler {
                                gesturePolicy: TapHandler.DragThreshold
                                // Off while this row is the editor, so the field can place the cursor.
                                enabled: list.editingId !== modelData.id
                                onPressedChanged: list.taskPress = pressed
                                onTapped: (point) => {
                                    const editAt = habitEdit.mapFromGlobal(point.globalPosition.x, point.globalPosition.y)
                                    if (habitEdit.visible && editAt.x >= -8 && editAt.y >= -8
                                            && editAt.x <= habitEdit.width + 8 && editAt.y <= habitEdit.height + 8)
                                        return
                                    const deleteAt = deleteTap.mapFromGlobal(point.globalPosition.x, point.globalPosition.y)
                                    if (deleteTap.visible && deleteAt.x >= 0 && deleteAt.y >= 0
                                            && deleteAt.x <= deleteTap.width && deleteAt.y <= deleteTap.height)
                                        return
                                    const rowIndex = index
                                    const id = modelData.id
                                    const title = modelData.title
                                    const kind = modelData.kind
                                    const at = mark.mapFromGlobal(point.globalPosition.x, point.globalPosition.y)
                                    const onCircle = mark.visible && at.x >= -4 && at.y >= -8 && at.x <= mark.width + 4 && at.y <= mark.height + 8
                                    // Save after this tap returns. A rebuild inside the press
                                    // drops the handler before the click can land.
                                    Qt.callLater(list.openTaskFromTap, rowIndex, id, title, kind, onCircle)
                                }
                            }
                            DragHandler {
                                id: rowDrag
                                target: null
                                xAxis.enabled: false
                                cursorShape: Qt.ClosedHandCursor
                                enabled: list.editingId === "" && index < backend.reorderCount && backend.reorderCount > 1
                                property int origin: -1
                                onActiveChanged: {
                                    if (active) {
                                        origin = index
                                        const press = centroid.scenePressPosition
                                        list.beginDrag(index, taskRow.height + list.spacing, press.x, press.y)
                                        list.trackDrag(centroid.scenePosition.x, centroid.scenePosition.y)
                                    } else if (origin === list.dragFrom && list.dragging) {
                                        origin = -1
                                        // A rebuild in this same turn cancels first; the drop then sees it.
                                        Qt.callLater(function() { list.finishDrag() })
                                    } else {
                                        origin = -1
                                    }
                                }
                                onTranslationChanged: {
                                    if (active && list.dragging && origin === list.dragFrom)
                                        list.trackDrag(centroid.scenePosition.x, centroid.scenePosition.y)
                                }
                            }
                            HoverHandler {
                                enabled: rowDrag.enabled
                                cursorShape: Qt.OpenHandCursor
                            }
                            // The tap above still sees this press. It returns when the
                            // point lands here, and this area deletes the note.
                            MouseArea {
                                id: deleteTap
                                z: 1
                                width: 44
                                anchors.right: parent.right
                                anchors.top: parent.top
                                anchors.bottom: parent.bottom
                                visible: deleteMark.visible
                                enabled: deleteMark.visible
                                Accessible.role: Accessible.Button
                                Accessible.name: modelData.kind === "show" ? qsTr("Unsubscribe") : qsTr("Delete note")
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
                            if (!list.dragging)
                                return
                            if (list.reorderSignature() === list.dragIds)
                                return
                            list.cancelDrag()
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
                        if (event.key === Qt.Key_Left && backend.page === "home") { backend.nudgeHomePane(80); event.accepted = true }
                        if (event.key === Qt.Key_Right && backend.page === "home") { backend.nudgeHomePane(-80); event.accepted = true }
                        if (event.key === Qt.Key_Question) { win.helpVisible = !win.helpVisible; event.accepted = true }
                    }
                    // The list would otherwise consume the wheel before a child sees it.
                    WheelHandler {
                        blocking: true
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
                        enabled: backend.page === "home" && !backend.menuOpen && list.editingId === ""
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
                }

                SettingsForm { }
                DetailPane { id: editor }
                StockPane { }
                ColumnLayout {
                    spacing: 8
                    Rectangle {
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        radius: win.pad
                        color: "#000000"
                        clip: true
                        VideoOutput {
                            id: videoOutput
                            anchors.fill: parent
                            visible: backend.videoVisible
                            fillMode: VideoOutput.PreserveAspectFit
                        }
                        Column {
                            anchors.centerIn: parent
                            width: parent.width - 32
                            spacing: 10
                            visible: !backend.videoVisible
                            Label {
                                width: parent.width
                                text: backend.videoPoppedOut
                                      ? qsTr("Playing in pop-out window")
                                      : (backend.nowPlaying.length > 0 ? backend.nowPlaying : qsTr("Audio only"))
                                color: "#9a9aa3"
                                wrapMode: Text.WordWrap
                                horizontalAlignment: Text.AlignHCenter
                            }
                            Button {
                                visible: backend.videoPoppedOut
                                anchors.horizontalCenter: parent.horizontalCenter
                                text: qsTr("Dock")
                                Material.accent: theme.accent
                                onClicked: backend.dockVideo()
                            }
                        }
                        MouseArea {
                            anchors.fill: parent
                            enabled: !backend.videoPoppedOut
                            onClicked: backend.playPause()
                        }
                    }
                    ListView {
                        visible: backend.videoChapters.length > 0
                        Layout.fillWidth: true
                        Layout.preferredHeight: 34
                        orientation: ListView.Horizontal
                        spacing: 6
                        clip: true
                        model: backend.videoChapters
                        delegate: AbstractButton {
                            id: chapterChip
                            required property var modelData
                            hoverEnabled: true
                            height: 30
                            width: chapterLabel.implicitWidth + 16
                            onClicked: backend.seekToMs(modelData.startMs)
                            contentItem: Text {
                                id: chapterLabel
                                text: chapterChip.modelData.timeLabel + "  " + chapterChip.modelData.title
                                color: "#d7d7de"
                                font.pixelSize: 12
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: chapterChip.down ? "#2a2a30" : (chapterChip.hovered ? "#222228" : "#16161a")
                                radius: Math.min(4, theme.radius)
                            }
                        }
                    }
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
                radius: win.pad
                color: "#16161a"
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
                                color: "#d7d7de"
                                font.pixelSize: 12
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: skipBackBtn.down ? "#2a2a30" : (skipBackBtn.hovered ? "#222228" : "transparent")
                                radius: Math.min(4, theme.radius)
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
                                color: theme.accent
                                font.pixelSize: 14
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: playPauseBtn.down ? "#2a2a30" : (playPauseBtn.hovered ? "#222228" : "transparent")
                                radius: Math.min(4, theme.radius)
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
                                color: "#d7d7de"
                                font.pixelSize: 12
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: skipFwdBtn.down ? "#2a2a30" : (skipFwdBtn.hovered ? "#222228" : "transparent")
                                radius: Math.min(4, theme.radius)
                            }
                            ToolTip.visible: skipFwdBtn.hovered
                            ToolTip.text: qsTr("Forward 30 seconds")
                            ToolTip.delay: 500
                        }
                        Label {
                            text: backend.nowPlaying
                            elide: Text.ElideRight
                            Layout.fillWidth: true
                            Layout.leftMargin: 4
                        }
                        Label { text: backend.positionLabel; color: "#9a9aa3"; font.pixelSize: 12 }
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
                                color: theme.accent
                                font.pixelSize: 12
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                color: speedBtn.down ? "#2a2a30" : (speedBtn.hovered ? "#222228" : "transparent")
                                radius: Math.min(4, theme.radius)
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
                        Material.accent: theme.accent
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

            RowLayout {
                Layout.fillWidth: true
                spacing: 8
                Label {
                    text: backend.prompt
                    color: theme.accent
                    font.pixelSize: 20
                    font.family: "monospace"
                    Layout.alignment: Qt.AlignVCenter
                }
                Item {
                    Layout.fillWidth: true
                    implicitHeight: 48
                    TextField {
                        id: command
                        anchors.fill: parent
                        placeholderText: ""
                        font.family: "monospace"
                        font.pixelSize: 16
                        leftPadding: 12
                        Material.accent: theme.accent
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
                        anchors.leftMargin: 14
                        anchors.verticalCenter: parent.verticalCenter
                        text: command.text.length === 0 ? backend.commandHint : ""
                        color: "#6e6e78"
                        font.family: "monospace"
                        font.pixelSize: 16
                        enabled: false
                    }
                }
            }

            Text {
                // Material's Label paints links in the accent color. A plain Text
                // with an explicit font color keeps Cedar Labs light grey and underlined.
                text: qsTr("Sign-in merges this desk with the account. It does not replace either side. Built by <a href=\"https://cdr.xyz\"><font color=\"#d7d7de\"><u>Cedar Labs</u></font></a>.")
                textFormat: Text.RichText
                color: "#6e6e78"
                linkColor: "#d7d7de"
                font.pixelSize: 11
                wrapMode: Text.WordWrap
                Layout.fillWidth: true
                onLinkActivated: link => Qt.openUrlExternally(link)
            }
        }

        Rectangle {
            visible: win.helpVisible || backend.alert.length > 0
            anchors.fill: parent
            color: "#cc0e0e10"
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
                WheelHandler {
                    blocking: true
                    onWheel: wheel => {
                        const notch = Math.max(1, Application.styleHints.wheelScrollLines) * 24 * 4
                        const dy = wheel.angleDelta.y !== 0 ? wheel.angleDelta.y / 120 * notch : wheel.pixelDelta.y * 4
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
                        color: theme.accent
                        width: parent.width
                        wrapMode: Text.WordWrap
                    }
                    Label { text: backend.alertTime; visible: backend.alert.length > 0; font.pixelSize: 28 }
                    Repeater {
                        model: backend.alert.length > 0 ? [] : backend.shortcutRows()
                        Label { required property string modelData; text: modelData; color: "#d7d7de"; width: parent.width; wrapMode: Text.WordWrap }
                    }
                    Row {
                        spacing: 8
                        visible: backend.alert.length > 0
                        Button { text: qsTr("Snooze"); onClicked: backend.snoozeAlert(); Material.accent: theme.accent }
                        Button { text: qsTr("Dismiss"); onClicked: backend.dismissAlert() }
                    }
                }
            }
        }

        // In-app draggable floating mini-player while navigated away from the video page.
        Rectangle {
            id: floatingMiniPlayer
            visible: backend.videoFloatingActive
            z: 5
            width: 240
            height: 135
            radius: win.pad
            color: "#000000"
            border.color: theme.accent
            border.width: 1
            clip: true
            property bool positioned: false
            function resetPosition() {
                x = Math.max(18, parent.width - width - 24)
                y = Math.max(56, parent.height - height - 156)
                positioned = true
            }
            onVisibleChanged: {
                if (visible && !positioned)
                    resetPosition()
            }
            onXChanged: {
                const clamped = Math.max(8, Math.min(parent.width - width - 8, x))
                if (x !== clamped)
                    x = clamped
            }
            onYChanged: {
                const clamped = Math.max(8, Math.min(parent.height - height - 8, y))
                if (y !== clamped)
                    y = clamped
            }
            HoverHandler {
                id: miniHover
            }
            VideoOutput {
                id: miniVideoOutput
                anchors.fill: parent
                fillMode: VideoOutput.PreserveAspectFit
            }
            DragHandler {
                id: miniDrag
                target: floatingMiniPlayer
                xAxis.minimum: 8
                xAxis.maximum: Math.max(8, floatingMiniPlayer.parent.width - floatingMiniPlayer.width - 8)
                yAxis.minimum: 8
                yAxis.maximum: Math.max(8, floatingMiniPlayer.parent.height - floatingMiniPlayer.height - 8)
            }
            Rectangle {
                visible: miniHover.hovered || !backend.playing
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.bottom: parent.bottom
                height: 30
                color: "#cc0e0e10"
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 6
                    anchors.rightMargin: 4
                    spacing: 2
                    AbstractButton {
                        id: miniPlayBtn
                        hoverEnabled: true
                        onClicked: backend.playPause()
                        Layout.preferredWidth: 26
                        Layout.preferredHeight: 24
                        Accessible.name: backend.playing ? qsTr("Pause") : qsTr("Play")
                        contentItem: Text {
                            text: backend.playing ? "❚❚" : "▶"
                            color: theme.accent
                            font.pixelSize: 12
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: miniPlayBtn.down ? "#33333c" : (miniPlayBtn.hovered ? "#24242b" : "transparent")
                            radius: 4
                        }
                    }
                    Item { Layout.fillWidth: true }
                    AbstractButton {
                        id: miniExpandBtn
                        hoverEnabled: true
                        onClicked: backend.dockVideo()
                        Layout.preferredWidth: miniExpandLabel.implicitWidth + 10
                        Layout.preferredHeight: 24
                        Accessible.name: qsTr("Expand video")
                        contentItem: Text {
                            id: miniExpandLabel
                            text: qsTr("Expand")
                            color: "#f4f4f5"
                            font.pixelSize: 11
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: miniExpandBtn.down ? "#33333c" : (miniExpandBtn.hovered ? "#24242b" : "transparent")
                            radius: 4
                        }
                    }
                    AbstractButton {
                        id: miniPopBtn
                        hoverEnabled: true
                        onClicked: backend.popOutVideo()
                        Layout.preferredWidth: miniPopLabel.implicitWidth + 10
                        Layout.preferredHeight: 24
                        Accessible.name: qsTr("Pop out video")
                        contentItem: Text {
                            id: miniPopLabel
                            text: qsTr("Pop out")
                            color: "#f4f4f5"
                            font.pixelSize: 11
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: miniPopBtn.down ? "#33333c" : (miniPopBtn.hovered ? "#24242b" : "transparent")
                            radius: 4
                        }
                    }
                    AbstractButton {
                        id: miniCloseBtn
                        hoverEnabled: true
                        onClicked: backend.closeFloatingVideo()
                        Layout.preferredWidth: 24
                        Layout.preferredHeight: 24
                        Accessible.name: qsTr("Close video")
                        contentItem: Text {
                            text: "×"
                            color: "#d7d7de"
                            font.pixelSize: 15
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            color: miniCloseBtn.down ? "#33333c" : (miniCloseBtn.hovered ? "#24242b" : "transparent")
                            radius: 4
                        }
                    }
                }
            }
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

    function syncVideoSink() {
        if (backend.videoPoppedOut)
            backend.setVideoSink(videoPopup.videoSink)
        else if (backend.videoFloatingActive)
            backend.setVideoSink(miniVideoOutput.videoSink)
        else
            backend.setVideoSink(videoOutput.videoSink)
    }

    Connections {
        target: backend
        function onPlaybackChanged() { win.syncVideoSink() }
    }

    Component.onDestruction: backend.setVideoSink(null)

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
            color: "#f4f4f5"
        }
        footer: DialogButtonBox {
            Button { text: qsTr("Quit"); DialogButtonBox.buttonRole: DialogButtonBox.AcceptRole; onClicked: win.leave() }
            Button { text: qsTr("Stay"); DialogButtonBox.buttonRole: DialogButtonBox.RejectRole }
        }
    }
}
