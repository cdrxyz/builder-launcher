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
        Label { text: qsTr("Appearance"); color: win.skin.muted }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Theme"); color: win.skin.muted }
            Flow {
                Layout.fillWidth: true
                spacing: 6
                Repeater {
                    model: [
                        { id: "CYBERPUNK", label: "Cyberpunk" },
                        { id: "PLAIN", label: "Minimal" },
                        { id: "MATERIAL", label: "Material" },
                        { id: "IOS", label: "iOS" }
                    ]
                    Button {
                        required property var modelData
                        text: modelData.label
                        highlighted: backend.uiTheme === modelData.id
                        Material.accent: win.skin.accent
                        onClicked: backend.setUiTheme(modelData.id)
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Tone"); color: win.skin.muted }
            Button {
                text: qsTr("Dark")
                highlighted: backend.uiTone !== "LIGHT"
                Material.accent: win.skin.accent
                onClicked: backend.setUiTone("DARK")
            }
            Button {
                text: qsTr("Light")
                highlighted: backend.uiTone === "LIGHT"
                Material.accent: win.skin.accent
                onClicked: backend.setUiTone("LIGHT")
            }
        }
        Label { text: qsTr("Account"); color: win.skin.muted; Layout.topMargin: 4 }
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
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: qsTr("Provider"); color: "#9a9aa3" }
            ComboBox {
                id: providerCombo
                property string savedProvider: backend.aiProvider
                model: ["XAI", "OPENAI", "ANTHROPIC", "GEMINI", "GROQ", "OPENROUTER", "DEEPSEEK", "MISTRAL", "HERMES"]
                currentIndex: Math.max(0, model.indexOf(savedProvider))
                Material.accent: theme.accent
                Layout.fillWidth: true
                onActivated: backend.setAiProvider(currentText)
                onSavedProviderChanged: {
                    const idx = model.indexOf(savedProvider)
                    if (idx >= 0 && currentIndex !== idx)
                        currentIndex = idx
                }
            }
        }
        CheckBox {
            text: qsTr("Include AI credentials")
            checked: backend.includeAi
            onToggled: backend.setIncludeAi(checked)
        }
        ColumnLayout {
            visible: backend.aiProvider === "HERMES"
            Layout.fillWidth: true
            spacing: 6
            TextField {
                id: hermesWebField
                property string savedVal: backend.hermesWebUrl
                placeholderText: qsTr("Hermes Web UI URL (e.g. http://192.168.1.50:9119)")
                text: savedVal
                Material.accent: theme.accent
                Layout.fillWidth: true
                onSavedValChanged: if (!activeFocus) text = savedVal
                onAccepted: backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
            }
            TextField {
                id: hermesBaseField
                property string savedVal: backend.hermesBaseUrl
                placeholderText: qsTr("Hermes API Base URL (optional, e.g. :8642)")
                text: savedVal
                Material.accent: theme.accent
                Layout.fillWidth: true
                onSavedValChanged: if (!activeFocus) text = savedVal
                onAccepted: backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                Button {
                    text: qsTr("Save Hermes")
                    Material.accent: theme.accent
                    onClicked: backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
                }
                Button {
                    text: backend.hermesProbing ? qsTr("Testing…") : qsTr("Test Hermes")
                    enabled: !backend.hermesProbing
                    onClicked: {
                        backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
                        backend.probeHermesAccess()
                    }
                }
                Button {
                    text: qsTr("Open in Hermes")
                    onClicked: {
                        backend.setHermesUrls(hermesWebField.text, hermesBaseField.text)
                        backend.openInHermes("")
                    }
                }
            }
            Label {
                visible: backend.hermesProbeStatus.length > 0
                text: backend.hermesProbeStatus
                color: backend.hermesProbeStatus === qsTr("Hermes connected") ? "#3DDC97" : theme.accent
                wrapMode: Text.WordWrap
                Layout.fillWidth: true
            }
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
            text: qsTr("The Worker forwards the key and does not store it. Local, LAN, and Tailscale Hermes boxes connect directly from this desk.")
            wrapMode: Text.WordWrap
            color: "#9a9aa3"
            Layout.fillWidth: true
        }
        Label { text: qsTr("Videos"); color: "#9a9aa3"; Layout.topMargin: 4 }
        CheckBox {
            text: qsTr("Skip sponsors (SponsorBlock)")
            checked: backend.sponsorBlockEnabled
            onToggled: backend.setSponsorBlockEnabled(checked)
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
        Label { text: qsTr("Encrypted S3 backup"); color: "#9a9aa3"; Layout.topMargin: 4 }
        TextField {
            id: s3Endpoint
            property string savedVal: backend.s3Endpoint
            placeholderText: qsTr("S3 endpoint URL")
            text: savedVal
            Material.accent: theme.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        TextField {
            id: s3Bucket
            property string savedVal: backend.s3Bucket
            placeholderText: qsTr("Bucket")
            text: savedVal
            Material.accent: theme.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        TextField {
            id: s3AccessKey
            property string savedVal: backend.s3AccessKey
            placeholderText: qsTr("Access key")
            text: savedVal
            Material.accent: theme.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        TextField {
            id: s3SecretKey
            property string savedVal: backend.s3SecretKey
            placeholderText: qsTr("Secret key")
            echoMode: TextInput.Password
            text: savedVal
            Material.accent: theme.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        TextField {
            id: s3EncryptionKey
            property string savedVal: backend.s3EncryptionKey
            placeholderText: qsTr("Encryption key")
            echoMode: TextInput.Password
            text: savedVal
            Material.accent: theme.accent
            Layout.fillWidth: true
            onSavedValChanged: if (!activeFocus) text = savedVal
        }
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Button {
                text: qsTr("Save S3")
                enabled: !backend.syncing
                Material.accent: theme.accent
                onClicked: backend.saveS3Config(s3Endpoint.text, s3Bucket.text, s3AccessKey.text, s3SecretKey.text, s3EncryptionKey.text)
            }
            Button {
                text: qsTr("S3 Pull")
                enabled: !backend.syncing
                onClicked: {
                    backend.saveS3Config(s3Endpoint.text, s3Bucket.text, s3AccessKey.text, s3SecretKey.text, s3EncryptionKey.text)
                    backend.s3Pull()
                }
            }
            Button {
                text: qsTr("S3 Push")
                enabled: !backend.syncing
                onClicked: {
                    backend.saveS3Config(s3Endpoint.text, s3Bucket.text, s3AccessKey.text, s3SecretKey.text, s3EncryptionKey.text)
                    backend.s3Push()
                }
            }
        }
        Label {
            text: qsTr("S3 credentials stay on this desk and are never synced into the vault.")
            wrapMode: Text.WordWrap
            color: "#9a9aa3"
            Layout.fillWidth: true
        }
    }
}
