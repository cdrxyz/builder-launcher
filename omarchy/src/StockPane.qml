import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

Flickable {
    id: pane
    clip: true
    contentWidth: width
    contentHeight: column.height
    boundsBehavior: Flickable.StopAtBounds

    property string seenSymbol: ""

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

    function toneColor(tone) {
        if (tone === "down")
            return "#FF5F57"
        if (tone === "flat")
            return "#9a9aa3"
        return "#3DDC97"
    }

    Connections {
        target: backend
        function onStockChanged() {
            chart.requestPaint()
            if (backend.stockSymbol !== pane.seenSymbol) {
                pane.seenSymbol = backend.stockSymbol
                pane.contentY = 0
            }
        }
    }

    WheelHandler {
        blocking: true
        onWheel: wheel => {
            const dy = pane.wheelDistance(wheel)
            if (dy !== 0) {
                pane.cancelFlick()
                pane.contentY = pane.clampedContentY(pane.contentY - dy)
            }
            wheel.accepted = true
        }
    }

    ScrollBar.vertical: ScrollBar {
        policy: ScrollBar.AsNeeded
    }

    Keys.onPressed: event => {
        if (event.key >= Qt.Key_1 && event.key <= Qt.Key_6) {
            const ranges = backend.stockRanges
            const idx = event.key - Qt.Key_1
            if (idx >= 0 && idx < ranges.length) {
                backend.setStockRange(ranges[idx])
                event.accepted = true
            }
        } else if (event.key === Qt.Key_Left) {
            backend.stepStockScrub(-1)
            event.accepted = true
        } else if (event.key === Qt.Key_Right) {
            backend.stepStockScrub(1)
            event.accepted = true
        }
    }

    ColumnLayout {
        id: column
        width: pane.width
        height: implicitHeight
        spacing: 0

        Label {
            text: backend.stockSymbol
            color: "#f4f4f5"
            font.pixelSize: 28
            font.bold: true
            Layout.fillWidth: true
        }
        Label {
            text: backend.stockName
            color: "#9a9aa3"
            font.pixelSize: 14
            wrapMode: Text.WordWrap
            Layout.fillWidth: true
            visible: text.length > 0
        }
        Label {
            text: backend.stockPrice
            color: "#f4f4f5"
            font.pixelSize: 28
            font.bold: true
            Layout.fillWidth: true
            Layout.topMargin: 12
        }
        Label {
            text: backend.stockChange
            color: pane.toneColor(backend.stockTone)
            font.pixelSize: 14
            Layout.fillWidth: true
            visible: text.length > 0
        }
        Label {
            text: backend.stockDate
            color: "#9a9aa3"
            font.pixelSize: 14
            Layout.fillWidth: true
            visible: text.length > 0
        }
        Label {
            text: backend.stockExtended
            color: pane.toneColor(backend.stockExtendedTone)
            font.pixelSize: 14
            wrapMode: Text.WordWrap
            Layout.fillWidth: true
            visible: text.length > 0
        }

        Item {
            Layout.fillWidth: true
            Layout.topMargin: 16
            implicitHeight: 160

            Canvas {
                id: chart
                anchors.fill: parent
                onWidthChanged: requestPaint()
                onHeightChanged: requestPaint()
                onPaint: {
                    const ctx = getContext("2d")
                    ctx.clearRect(0, 0, width, height)
                    const closes = backend.stockCloses
                    if (!closes || closes.length < 2 || width <= 0 || height <= 0)
                        return
                    let min = Number(closes[0])
                    let max = min
                    for (let i = 1; i < closes.length; ++i) {
                        const value = Number(closes[i])
                        if (value < min)
                            min = value
                        if (value > max)
                            max = value
                    }
                    const span = max - min > 0 ? max - min : 1
                    const tone = backend.stockChartTone
                    const color = pane.toneColor(tone)
                    const fill = tone === "down" ? "rgba(255,95,87,0.18)"
                                 : tone === "flat" ? "rgba(154,154,163,0.18)"
                                 : "rgba(61,220,151,0.18)"
                    function xOf(i) { return i * width / (closes.length - 1) }
                    function yOf(close) { return height - (close - min) / span * height }
                    ctx.beginPath()
                    ctx.moveTo(xOf(0), yOf(Number(closes[0])))
                    for (let i = 1; i < closes.length; ++i)
                        ctx.lineTo(xOf(i), yOf(Number(closes[i])))
                    ctx.lineTo(width, height)
                    ctx.lineTo(0, height)
                    ctx.closePath()
                    ctx.fillStyle = fill
                    ctx.fill()
                    ctx.beginPath()
                    ctx.moveTo(xOf(0), yOf(Number(closes[0])))
                    for (let i = 1; i < closes.length; ++i)
                        ctx.lineTo(xOf(i), yOf(Number(closes[i])))
                    ctx.strokeStyle = color
                    ctx.lineWidth = 2
                    ctx.lineJoin = "round"
                    ctx.lineCap = "round"
                    ctx.stroke()
                    const mark = backend.stockScrub
                    if (mark >= 0 && mark < closes.length) {
                        const x = xOf(mark)
                        const y = yOf(Number(closes[mark]))
                        ctx.beginPath()
                        ctx.strokeStyle = "#f4f4f5"
                        ctx.lineWidth = 1
                        ctx.moveTo(x, 0)
                        ctx.lineTo(x, height)
                        ctx.stroke()
                        ctx.beginPath()
                        ctx.fillStyle = "#f4f4f5"
                        ctx.arc(x, y, 3.5, 0, Math.PI * 2)
                        ctx.fill()
                    }
                }
            }
            Label {
                anchors.centerIn: parent
                text: backend.stockChartNote
                color: "#9a9aa3"
                font.pixelSize: 14
                visible: backend.stockCloses.length < 2 && text.length > 0
            }
            MouseArea {
                anchors.fill: parent
                enabled: backend.stockCloses.length >= 2
                hoverEnabled: true
                preventStealing: true
                cursorShape: enabled ? Qt.CrossCursor : Qt.ArrowCursor
                onPressed: mouse => backend.setStockScrub(mouse.x, width)
                onPositionChanged: mouse => {
                    if (pressed)
                        backend.setStockScrub(mouse.x, width)
                }
                onReleased: backend.clearStockScrub()
                onCanceled: backend.clearStockScrub()
            }
        }

        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 12
            spacing: 4
            Repeater {
                model: backend.stockRanges
                AbstractButton {
                    Layout.fillWidth: true
                    implicitHeight: 32
                    onClicked: backend.setStockRange(modelData)
                    contentItem: Text {
                        text: modelData
                        color: modelData === backend.stockRange ? theme.accent : "#9a9aa3"
                        font.pixelSize: 14
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Item { }
                }
            }
        }

        Item { implicitHeight: 16; Layout.fillWidth: true }

        Repeater {
            model: backend.stockStats
            RowLayout {
                Layout.fillWidth: true
                Layout.topMargin: 6
                Layout.bottomMargin: 6
                spacing: 12
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 0
                    Label {
                        text: modelData.leftLabel
                        color: "#9a9aa3"
                        font.pixelSize: 12
                    }
                    Label {
                        text: modelData.leftValue
                        color: "#f4f4f5"
                        font.pixelSize: 14
                    }
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 0
                    Label {
                        text: modelData.rightLabel
                        color: "#9a9aa3"
                        font.pixelSize: 12
                        horizontalAlignment: Text.AlignRight
                        Layout.fillWidth: true
                    }
                    Label {
                        text: modelData.rightValue
                        color: "#f4f4f5"
                        font.pixelSize: 14
                        horizontalAlignment: Text.AlignRight
                        Layout.fillWidth: true
                    }
                }
            }
        }

        Label {
            text: qsTr("CAGR")
            color: "#9a9aa3"
            font.pixelSize: 12
            Layout.topMargin: 12
            Layout.fillWidth: true
        }
        Repeater {
            model: backend.stockCagr
            RowLayout {
                Layout.fillWidth: true
                Layout.topMargin: 6
                Layout.bottomMargin: 6
                spacing: 12
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 0
                    Label {
                        text: modelData.leftLabel
                        color: "#9a9aa3"
                        font.pixelSize: 12
                    }
                    Label {
                        text: modelData.leftValue
                        color: "#f4f4f5"
                        font.pixelSize: 14
                    }
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 0
                    Label {
                        text: modelData.rightLabel
                        color: "#9a9aa3"
                        font.pixelSize: 12
                        horizontalAlignment: Text.AlignRight
                        Layout.fillWidth: true
                    }
                    Label {
                        text: modelData.rightValue
                        color: "#f4f4f5"
                        font.pixelSize: 14
                        horizontalAlignment: Text.AlignRight
                        Layout.fillWidth: true
                    }
                }
            }
        }
        Item { implicitHeight: 12; Layout.fillWidth: true }
    }
}
