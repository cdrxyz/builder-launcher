import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

Flickable {
    id: scroller
    clip: true
    contentWidth: width
    contentHeight: form.implicitHeight + 16
    boundsBehavior: Flickable.StopAtBounds
    flickableDirection: Flickable.VerticalFlick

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

    WheelHandler {
        blocking: true
        onWheel: wheel => {
            const dy = scroller.wheelDistance(wheel)
            if (dy !== 0) {
                scroller.cancelFlick()
                scroller.contentY = scroller.clampedContentY(scroller.contentY - dy)
            }
            wheel.accepted = true
        }
    }

    ScrollBar.vertical: ScrollBar {
        policy: ScrollBar.AsNeeded
    }

    ColumnLayout {
        id: form
        width: scroller.width - 12
        spacing: 8
        Label { text: qsTr("Account"); color: "#9a9aa3" }
        TextField {
            id: email
            property string accountEmail: backend.email
            placeholderText: qsTr("Email")
            text: accountEmail
            Material.accent: theme.accent
            Layout.fillWidth: true
            onAccountEmailChanged: if (!activeFocus) text = accountEmail
        }
        TextField {
            id: password
            placeholderText: qsTr("Password")
            echoMode: TextInput.Password
            Material.accent: theme.accent
            Layout.fillWidth: true
            onAccepted: if (!backend.syncing) backend.signIn(email.text, password.text)
        }
        TextField {
            id: code
            placeholderText: qsTr("Invite code")
            Material.accent: theme.accent
            Layout.fillWidth: true
            onAccepted: if (!backend.syncing) (backend.signupOpens(code.text) ? backend.signUp(email.text, password.text, code.text) : backend.joinWaitlist(email.text))
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Button {
                text: qsTr("Sign in")
                enabled: !backend.syncing
                Material.accent: theme.accent
                onClicked: backend.signIn(email.text, password.text)
            }
            Button {
                text: qsTr("Sign out")
                visible: backend.signedIn
                enabled: !backend.syncing
                onClicked: backend.signOut()
            }
            Button {
                text: backend.signupOpens(code.text) ? qsTr("Create account") : qsTr("Join waitlist")
                visible: !backend.signedIn
                enabled: !backend.syncing
                onClicked: backend.signupOpens(code.text) ? backend.signUp(email.text, password.text, code.text) : backend.joinWaitlist(email.text)
            }
            Button {
                text: qsTr("Sync down")
                enabled: !backend.syncing
                onClicked: backend.pull()
            }
            Button {
                text: qsTr("Sync up")
                enabled: !backend.syncing
                onClicked: backend.push()
            }
        }
        Label { text: qsTr("AI"); color: "#9a9aa3"; Layout.topMargin: 4 }
        CheckBox {
            text: qsTr("Include AI credentials")
            checked: backend.includeAi
            onToggled: backend.setIncludeAi(checked)
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            TextField {
                id: apiKey
                placeholderText: qsTr("API key")
                echoMode: TextInput.Password
                Material.accent: theme.accent
                Layout.fillWidth: true
                onAccepted: backend.saveApiKey(text)
            }
            Button {
                text: qsTr("Save")
                Material.accent: theme.accent
                onClicked: backend.saveApiKey(apiKey.text)
            }
        }
        Label {
            text: qsTr("The Worker forwards the key and does not store it. A home Hermes box on the LAN stays on the phone.")
            wrapMode: Text.WordWrap
            color: "#9a9aa3"
            Layout.fillWidth: true
        }
        Label { text: qsTr("Weather"); color: "#9a9aa3"; Layout.topMargin: 4 }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            TextField {
                id: place
                property string savedPlace: backend.weatherPlace
                placeholderText: qsTr("Place")
                text: savedPlace
                Material.accent: theme.accent
                Layout.fillWidth: true
                onSavedPlaceChanged: if (!activeFocus) text = savedPlace
                onAccepted: backend.setWeatherPlace(text)
            }
            Button {
                text: qsTr("Save")
                Material.accent: theme.accent
                onClicked: backend.setWeatherPlace(place.text)
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Temperature units"); color: "#9a9aa3" }
            Button {
                text: "°C"
                highlighted: backend.weatherUnits !== "IMPERIAL"
                Material.accent: theme.accent
                onClicked: backend.setWeatherUnits("METRIC")
            }
            Button {
                text: "°F"
                highlighted: backend.weatherUnits === "IMPERIAL"
                Material.accent: theme.accent
                onClicked: backend.setWeatherUnits("IMPERIAL")
            }
        }
        Label { text: qsTr("Backup"); color: "#9a9aa3"; Layout.topMargin: 4 }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Button {
                text: qsTr("Export JSON")
                onClicked: backend.exportBackup()
            }
        }
    }
}
