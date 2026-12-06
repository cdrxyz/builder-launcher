import BuilderCore
import SwiftUI

@main
struct BuilderLauncherApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
        }
    }
}

private struct ContentView: View {
    @State private var doc: JsonValue = VaultMerge.emptyDoc()
    @State private var input: String = ""
    @State private var statusText: String = "BuilderCore ready"

    private let background = Color(red: 11.0 / 255.0, green: 11.0 / 255.0, blue: 11.0 / 255.0)
    private let foreground = Color(red: 232.0 / 255.0, green: 228.0 / 255.0, blue: 217.0 / 255.0)
    private let muted = Color(red: 158.0 / 255.0, green: 154.0 / 255.0, blue: 144.0 / 255.0)
    private let accent = Color(red: 183.0 / 255.0, green: 201.0 / 255.0, blue: 168.0 / 255.0)

    private var openTasks: [[String: JsonValue]] {
        VaultMerge.openTodos(doc)
    }

    var body: some View {
        NavigationStack {
            ZStack {
                background.ignoresSafeArea()
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Builder")
                            .font(.system(size: 32, weight: .semibold, design: .default))
                            .foregroundStyle(foreground)
                        Text(statusText)
                            .font(.subheadline)
                            .foregroundStyle(muted)
                    }

                    HStack(spacing: 10) {
                        TextField("Add task, =math, or /route", text: $input)
                            .textFieldStyle(.plain)
                            .foregroundStyle(foreground)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 12)
                            .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                            .onSubmit(submitInput)

                        Button("Run", action: submitInput)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(background)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 12)
                            .background(accent, in: RoundedRectangle(cornerRadius: 12))
                    }

                    if openTasks.isEmpty {
                        Text("No open tasks yet. Type above to test BuilderCore.")
                            .font(.callout)
                            .foregroundStyle(muted)
                            .padding(.top, 8)
                    } else {
                        List {
                            ForEach(Array(openTasks.enumerated()), id: \.offset) { _, task in
                                let id = task["id"]?.stringValue ?? ""
                                let text = task["text"]?.stringValue ?? ""
                                Button {
                                    doc = VaultMerge.toggleTask(doc, id: id)
                                } label: {
                                    HStack(spacing: 12) {
                                        Image(systemName: "circle")
                                            .foregroundStyle(accent)
                                        Text(text)
                                            .foregroundStyle(foreground)
                                        Spacer()
                                    }
                                }
                                .listRowBackground(background)
                            }
                        }
                        .listStyle(.plain)
                        .scrollContentBackground(.hidden)
                    }

                    Spacer()
                }
                .padding(20)
            }
            .toolbar(.hidden, for: .navigationBar)
        }
    }

    private func submitInput() {
        let intent = CommandCore.classifyCommand(input)
        switch intent {
        case .empty:
            return
        case .math(let expr, let result):
            statusText = "\(expr) = \(result)"
        case .route(let route):
            statusText = "Route /\(route)"
        case .ask(let question):
            statusText = "Ask: \(question)"
        case .task(let text):
            doc = VaultMerge.addTask(doc, text: text)
            statusText = "Added task"
        }
        input = ""
    }
}
