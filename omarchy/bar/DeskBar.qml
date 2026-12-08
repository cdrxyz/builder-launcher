import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// The bar keeps the Builder mark. The tasks, the podcast, the open article,
// and the watchlist live in the panel that opens under it. The desk writes
// bar.json; this file only reads it and sends commands back. The desk does
// not need a window on a workspace: a hidden resident serves the same socket.
WidgetButton {
    id: root

    property string moduleName
    property var settings
    property bool popupOpen: false

    hasVisualContent: true
    labelVisible: false
    fixedWidth: vertical ? -1 : Style.bar.iconSlot
    fixedHeight: vertical ? Style.bar.iconSlot : -1
    tooltipText: popupOpen ? "" : strings.t("bar.open")
    onPressed: function (pressedButton) {
        if (pressedButton !== Qt.LeftButton)
            return
        if (!popupOpen)
            probeDesk(true)
        popupOpen = !popupOpen
    }

    onPopupOpenChanged: {
        if (popupOpen)
            Qt.callLater(function () { taskInput.forceActiveFocus() })
    }

    readonly property color ink: Commons.Color.popups.text
    readonly property color dim: Qt.darker(ink, 1.45)
    readonly property color up: "#3DDC97"
    readonly property color down: "#FF5F57"
    readonly property string statusPath: {
        var home = Quickshell.env("XDG_DATA_HOME") || ((Quickshell.env("HOME") || "") + "/.local/share")
        return home + "/cdr/builder-launcher/bar.json"
    }
    readonly property var todos: status.todos instanceof Array ? status.todos.slice(0, 3) : []
    readonly property var quotes: status.quotes instanceof Array ? status.quotes : []
    readonly property bool hasMedia: !!(status.media && status.media.title)
    readonly property bool hasReading: !!(status.reading && status.reading.title)
    readonly property string weatherText: status.weather && status.weather.temp ? String(status.weather.temp) : ""
    readonly property string weatherPlace: status.weather && status.weather.place ? plain(status.weather.place) : ""
    readonly property string alarmText: status.alarm && status.alarm.time ? String(status.alarm.time) : ""
    readonly property string alarmLabel: status.alarm && status.alarm.label ? plain(status.alarm.label) : ""
    readonly property bool hasFoot: weatherText.length > 0 || alarmText.length > 0
    readonly property real taskLeaveMs: Number(status.taskLeaveMs || 700)
    readonly property bool settlingLeave: {
        var list = todos
        for (var i = 0; i < list.length; ++i) {
            if (Number(list[i] && list[i].leaveAt || 0) > 0)
                return true
        }
        return false
    }

    // The desk publishes leaveAt. Progress comes from that clock, so a reload
    // of bar.json does not restart the fade. The curve matches the desk list.
    function leaveShown(leaveAt) {
        var at = Number(leaveAt || 0)
        if (!(at > 0))
            return 1
        var span = taskLeaveMs > 0 ? taskLeaveMs : 700
        var raw = Math.max(0, Math.min(1, (now - at) / span))
        var eased = raw < 0.5 ? 2 * raw * raw : 1 - Math.pow(-2 * raw + 2, 2) / 2
        return 1 - eased
    }

    property var status: ({})
    property double now: 0
    property bool statusPresent: false
    property bool deskAlive: false
    property bool initialLoaded: false
    readonly property bool live: statusPresent && deskAlive

    function close() { popupOpen = false }

    function apply(raw) {
        try {
            var parsed = JSON.parse(raw || "")
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
                return
            status = parsed
        } catch (e) {
        }
    }

    // Tooltips go through the shell's text, which can read markup. The desk
    // already strips it; this is the second gate.
    function plain(value) {
        return String(value || "").replace(/[<>&]/g, "")
    }

    // file:///path from Qt.resolvedUrl. The helper prefers this checkout's
    // build, so a click cannot start an older package that treats `bar` as
    // a reason to open another window.
    readonly property string deskProgram: {
        var text = String(Qt.resolvedUrl("desk"))
        if (text.indexOf("file://") === 0)
            text = decodeURIComponent(text.slice(7))
        return text
    }

    // One try per eight seconds. A click after the desk has quit may try again.
    // The login spawn must not be undone by a later timer, so this is not polled.
    property double residentAttempt: 0
    property var pendingCommands: []
    property int commandTries: 0
    property bool probeSpawnOnFail: false

    function probeDesk(spawnOnFail) {
        if (spawnOnFail)
            probeSpawnOnFail = true
        if (!pingProc.running)
            pingProc.running = true
    }

    function ensureResident() {
        if (live || !bar)
            return
        var nowMs = Date.now()
        if (nowMs - residentAttempt >= 8000) {
            residentAttempt = nowMs
            bar.run(Util.shellQuote(deskProgram) + " --resident")
        }
        if (!commandHold.running) {
            commandTries = 0
            commandHold.start()
        }
    }

    function focusDeskCommand() {
        return "hyprctl dispatch " + Util.shellQuote("focuswindow class:^(builder-launcher)$")
    }

    function formatBarCommand(entry) {
        var all = [deskProgram, "bar"].concat(entry.args)
        var cmd = all.map(function (part) { return Util.shellQuote(part) }).join(" ")
        if (entry.focus)
            cmd += " && " + focusDeskCommand()
        return cmd
    }

    function drainPendingCommands() {
        if (!live || pendingCommands.length === 0)
            return
        commandHold.stop()
        var queue = pendingCommands
        pendingCommands = []
        var parts = []
        for (var i = 0; i < queue.length; ++i)
            parts.push(formatBarCommand(queue[i]))
        if (parts.length > 0 && bar)
            bar.run(parts.join("; "))
    }

    function command(args, focus) {
        var entry = { args: args, focus: !!focus }
        if (live) {
            if (bar)
                bar.run(formatBarCommand(entry))
            return
        }
        pendingCommands = pendingCommands.concat([entry])
        ensureResident()
    }

    Process {
        id: pingProc
        command: [root.deskProgram, "bar", "ping"]
        onExited: function (exitCode) {
            if (exitCode === 0) {
                root.probeSpawnOnFail = false
                root.deskAlive = true
                if (!root.statusPresent)
                    statusFile.reload()
                else
                    root.drainPendingCommands()
                if (root.live && root.pendingCommands.length === 0)
                    commandHold.stop()
            } else {
                root.deskAlive = false
                root.status = ({})
                if (root.probeSpawnOnFail) {
                    root.probeSpawnOnFail = false
                    root.ensureResident()
                }
            }
        }
    }

    Timer {
        id: commandHold
        interval: 200
        repeat: true
        onTriggered: {
            root.commandTries += 1
            if (root.live) {
                stop()
                root.drainPendingCommands()
                return
            }
            root.probeDesk(false)
            if (root.commandTries >= 25) {
                stop()
                root.pendingCommands = []
            }
        }
    }

    Component.onCompleted: root.probeDesk(true)

    function openPage(page, id) {
        popupOpen = false
        var args = ["open"]
        if (page)
            args.push(page)
        if (id)
            args.push(id)
        command(args, true)
    }

    function addTypedTask(raw) {
        var title = String(raw || "").trim()
        if (!title)
            return
        command(["add", title])
        taskInput.text = ""
        taskInput.forceActiveFocus()
    }

    function openDesk() {
        if (live) {
            openPage("home")
            return
        }
        popupOpen = false
        if (bar)
            bar.run(Util.shellQuote(deskProgram) + " open")
    }

    function toneColor(tone) {
        if (tone === "up")
            return up
        if (tone === "down")
            return down
        return dim
    }

    Commons.Translations {
        id: strings
        directory: Qt.resolvedUrl("i18n")
    }

    FileView {
        id: statusFile
        path: root.statusPath
        watchChanges: true
        printErrors: false
        onLoaded: {
            root.statusPresent = true
            root.now = Date.now()
            root.apply(text())
            if (root.initialLoaded) {
                root.deskAlive = true
                root.drainPendingCommands()
            } else {
                root.initialLoaded = true
                if (root.deskAlive)
                    root.drainPendingCommands()
            }
        }
        onLoadFailed: {
            root.statusPresent = false
            root.deskAlive = false
            root.status = ({})
        }
        onFileChanged: reload()
    }

    Timer {
        interval: 32
        repeat: true
        running: root.settlingLeave
        onTriggered: root.now = Date.now()
    }

    component Plain: Text {
        textFormat: Text.PlainText
        color: root.ink
        font.family: root.fontFamily
        font.pixelSize: Style.font.body
        elide: Text.ElideRight
    }

    // The letter only, in the bar's foreground. Its ink is centered the way
    // the shell centers its own glyphs, so the line box does not ride high.
    // The letter is a logo, so a right-to-left layout leaves it facing forward.
    component Mark: Item {
        id: mark
        property real glyphSize: Style.bar.iconSize
        property color markColor: root.foreground
        implicitWidth: glyphSize
        implicitHeight: glyphSize
        LayoutMirroring.enabled: false

        readonly property int renderedFontSize: Math.max(1, Math.round(glyphSize))
        readonly property int metricsScale: 100
        readonly property rect ink: Qt.rect(metrics.tightBoundingRect.x / metricsScale,
                                             metrics.tightBoundingRect.y / metricsScale,
                                             metrics.tightBoundingRect.width / metricsScale,
                                             metrics.tightBoundingRect.height / metricsScale)
        readonly property real tightW: Math.max(1, ink.width)
        readonly property real tightH: Math.max(1, ink.height)
        readonly property real paintedScale: width > 0 && height > 0
            ? Math.min(glyphSize, width, height) / Math.max(tightW, tightH)
            : 1

        TextMetrics {
            id: metrics
            font.family: "sans-serif"
            font.bold: true
            font.pixelSize: mark.renderedFontSize * mark.metricsScale
            text: "B"
        }

        Text {
            text: "B"
            textFormat: Text.PlainText
            color: mark.markColor
            font.family: "sans-serif"
            font.bold: true
            font.pixelSize: mark.renderedFontSize
            renderType: Text.QtRendering
            transformOrigin: Item.TopLeft
            scale: mark.paintedScale
            x: mark.width / 2 - (mark.ink.x + mark.tightW / 2) * mark.paintedScale
            y: mark.height / 2 - (baselineOffset + mark.ink.y + mark.tightH / 2) * mark.paintedScale
        }
    }

    Mark {
        anchors.fill: parent
        glyphSize: Style.bar.iconSize
        scale: root.pressScale
        transformOrigin: Item.Center
    }

    // The bar surface does not take the keyboard, and a PopupCard is an xdg
    // popup hung off that surface, so keystrokes never arrive in the field.
    // KeyboardPanel is a layer-shell surface that takes the keyboard while
    // it is open, which is how the shell's own text fields get their input.
    KeyboardPanel {
        id: popup
        anchorItem: root
        bar: root.bar
        owner: root
        open: root.popupOpen
        focusTarget: taskInput
        contentWidth: popup.fittedContentWidth(Style.space(300))
        contentHeight: popup.fittedContentHeight(Math.min(body.implicitHeight, Style.space(420)))

        Flickable {
            id: flick
            anchors.fill: parent
            contentWidth: width
            contentHeight: body.implicitHeight
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            flickableDirection: Flickable.VerticalFlick
            interactive: contentHeight > height

            Column {
                id: body
                width: flick.width
                spacing: Style.space(8)

                MouseArea {
                    width: body.width
                    height: heading.implicitHeight
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: root.openDesk()

                    Row {
                        id: heading
                        spacing: Style.space(8)

                        Mark { glyphSize: Style.font.body; markColor: root.ink }

                        Column {
                            width: body.width - Style.space(26)
                            spacing: 0

                            Plain {
                                width: parent.width
                                text: strings.t("bar.idle")
                                font.bold: true
                            }
                            Plain {
                                width: parent.width
                                text: strings.t("bar.open")
                                color: root.dim
                                font.pixelSize: Style.font.caption
                                visible: !root.live
                            }
                        }
                    }
                }

                Column {
                    visible: root.hasMedia
                    width: body.width
                    spacing: Style.space(4)

                    Rectangle { width: parent.width; height: 1; color: Qt.alpha(root.ink, 0.16) }

                    Row {
                        spacing: Style.space(4)
                        LayoutMirroring.enabled: false
                        LayoutMirroring.childrenInherit: true

                        Button {
                            text: root.status.media && root.status.media.playing ? "❚❚" : "▶"
                            tooltipText: root.status.media && root.status.media.playing ? strings.t("bar.pause") : strings.t("bar.play")
                            foreground: root.ink
                            horizontalPadding: Style.space(8)
                            verticalPadding: Style.space(4)
                            onClicked: root.command(["play-pause"])
                        }
                        Button {
                            text: "−15"
                            tooltipText: strings.t("bar.back")
                            foreground: root.ink
                            horizontalPadding: Style.space(8)
                            verticalPadding: Style.space(4)
                            onClicked: root.command(["back"])
                        }
                        Button {
                            text: "+30"
                            tooltipText: strings.t("bar.forward")
                            foreground: root.ink
                            horizontalPadding: Style.space(8)
                            verticalPadding: Style.space(4)
                            onClicked: root.command(["forward"])
                        }
                    }

                    MouseArea {
                        width: parent.width
                        height: mediaTextCol.implicitHeight
                        hoverEnabled: root.hasMedia
                        cursorShape: hoverEnabled ? Qt.PointingHandCursor : Qt.ArrowCursor
                        onClicked: {
                            if (!root.status.media)
                                return
                            var kind = String(root.status.media.kind || "")
                            var id = root.status.media.id ? String(root.status.media.id) : ""
                            if (kind === "article") {
                                if (id)
                                    root.openPage("article", id)
                                else
                                    root.openPage("articles")
                            } else if (kind === "video") {
                                if (id)
                                    root.openPage("video", id)
                                else
                                    root.openPage("videos")
                            } else {
                                root.openPage("podcasts")
                            }
                        }
                        Column {
                            id: mediaTextCol
                            width: parent.width
                            spacing: Style.space(2)
                            Plain {
                                width: parent.width
                                text: root.plain(root.status.media ? root.status.media.title : "")
                            }
                            Plain {
                                width: parent.width
                                color: root.dim
                                font.pixelSize: Style.font.caption
                                text: root.plain((root.status.media && root.status.media.detail ? root.status.media.detail : "") + (root.status.media && root.status.media.position ? "  " + root.status.media.position : ""))
                                visible: text.length > 0
                            }
                        }
                    }
                }

                MouseArea {
                    visible: root.hasReading
                    width: body.width
                    height: Math.max(readingRow.implicitHeight, Style.space(22))
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: {
                        var id = root.status.reading && root.status.reading.id ? String(root.status.reading.id) : ""
                        if (id)
                            root.openPage("article", id)
                        else
                            root.openPage("articles")
                    }

                    Column {
                        id: readingRow
                        width: parent.width
                        spacing: Style.space(4)

                        Rectangle { width: parent.width; height: 1; color: Qt.alpha(root.ink, 0.16) }
                        Plain {
                            width: parent.width
                            text: strings.t("bar.reading") + "  " + root.plain(root.status.reading ? root.status.reading.title : "")
                            color: root.dim
                        }
                    }
                }

                Column {
                    width: body.width
                    spacing: Style.space(4)

                    Rectangle { width: parent.width; height: 1; color: Qt.alpha(root.ink, 0.16) }

                    TextField {
                        id: taskInput
                        width: parent.width
                        placeholderText: strings.t("bar.add")
                        foreground: root.ink
                        font.family: root.fontFamily
                        font.pixelSize: Style.font.body
                        horizontalPadding: Style.space(8)
                        verticalPadding: Style.space(3)
                        maximumLength: 400
                        selectByMouse: true
                        onAccepted: root.addTypedTask(text)
                    }

                    Repeater {
                        model: root.todos
                        delegate: Item {
                            id: todo
                            required property var modelData
                            readonly property string phase: String(modelData.phase || "")
                            readonly property real leaveAt: Number(modelData.leaveAt || 0)
                            readonly property bool marked: phase === "hold" || phase === "leave" || leaveAt > 0
                            readonly property real shown: root.leaveShown(leaveAt)
                            width: body.width
                            height: Math.max(0, Style.space(26) * shown)
                            opacity: shown
                            clip: true

                            Plain {
                                id: circle
                                anchors.verticalCenter: parent.verticalCenter
                                text: todo.marked ? "●" : "○"
                                color: root.dim
                            }
                            Plain {
                                id: titleLabel
                                x: circle.implicitWidth + Style.space(8)
                                width: parent.width - x
                                anchors.verticalCenter: parent.verticalCenter
                                text: root.plain(todo.modelData.title || "")
                                font.strikeout: todo.marked
                            }
                            MouseArea {
                                width: circle.implicitWidth + Style.space(10)
                                anchors.left: parent.left
                                anchors.top: parent.top
                                anchors.bottom: parent.bottom
                                hoverEnabled: true
                                cursorShape: Qt.PointingHandCursor
                                onClicked: if (todo.modelData.id) root.command(["toggle", todo.modelData.id])
                            }
                            MouseArea {
                                anchors.left: titleLabel.left
                                anchors.right: parent.right
                                anchors.top: parent.top
                                anchors.bottom: parent.bottom
                                hoverEnabled: true
                                cursorShape: Qt.PointingHandCursor
                                onClicked: root.openPage("tasks")
                            }
                        }
                    }
                }

                Column {
                    visible: root.quotes.length > 0
                    width: body.width
                    spacing: Style.space(2)

                    Rectangle { width: parent.width; height: 1; color: Qt.alpha(root.ink, 0.16) }

                    Repeater {
                        model: root.quotes
                        delegate: MouseArea {
                            id: quote
                            required property var modelData
                            width: body.width
                            height: Style.space(22)
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                var symbol = quote.modelData.symbol ? String(quote.modelData.symbol) : ""
                                if (symbol)
                                    root.openPage("stock", symbol)
                                else
                                    root.openPage("stocks")
                            }

                            Plain {
                                anchors.left: parent.left
                                anchors.verticalCenter: parent.verticalCenter
                                width: parent.width * 0.34
                                text: root.plain(quote.modelData.symbol || "")
                            }
                            Plain {
                                anchors.right: changeLabel.left
                                anchors.rightMargin: Style.space(8)
                                anchors.verticalCenter: parent.verticalCenter
                                width: Math.max(0, parent.width * 0.4)
                                horizontalAlignment: Text.AlignRight
                                color: root.dim
                                text: root.plain(quote.modelData.price || "")
                            }
                            Plain {
                                id: changeLabel
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                horizontalAlignment: Text.AlignRight
                                text: root.plain(quote.modelData.change || "")
                                color: root.toneColor(quote.modelData.tone)
                            }
                        }
                    }
                }

                Column {
                    id: foot
                    visible: root.hasFoot
                    width: body.width
                    spacing: Style.space(4)

                    Rectangle { width: parent.width; height: 1; color: Qt.alpha(root.ink, 0.16) }
                    Row {
                        id: footRow
                        width: parent.width
                        spacing: Style.space(12)
                        readonly property bool bothVisible: root.weatherText.length > 0 && root.alarmText.length > 0
                        readonly property real availHalf: Math.max(0, (footRow.width - Style.space(12)) / 2)

                        MouseArea {
                            visible: root.weatherText.length > 0
                            width: footRow.bothVisible
                                ? Math.min(weatherFootLabel.implicitWidth, footRow.availHalf)
                                : Math.min(weatherFootLabel.implicitWidth, footRow.width)
                            height: Math.max(weatherFootLabel.implicitHeight, Style.space(22))
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.openPage("weather")

                            Plain {
                                id: weatherFootLabel
                                width: parent.width
                                anchors.verticalCenter: parent.verticalCenter
                                text: root.plain(root.weatherPlace.length > 0 ? root.weatherPlace + "  " + root.weatherText : root.weatherText)
                                color: root.dim
                            }
                        }
                        MouseArea {
                            visible: root.alarmText.length > 0
                            width: footRow.bothVisible
                                ? Math.min(alarmFootLabel.implicitWidth, footRow.availHalf)
                                : Math.min(alarmFootLabel.implicitWidth, footRow.width)
                            height: Math.max(alarmFootLabel.implicitHeight, Style.space(22))
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.openPage("clock")

                            Plain {
                                id: alarmFootLabel
                                width: parent.width
                                anchors.verticalCenter: parent.verticalCenter
                                text: root.plain(root.alarmLabel.length > 0 ? root.alarmText + "  " + root.alarmLabel : root.alarmText)
                                color: root.dim
                            }
                        }
                    }
                }
            }
        }
    }
}
