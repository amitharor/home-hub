import SwiftUI
import Charts

struct RootView: View {
    @ObservedObject private var store = Store.shared
    @Environment(\.scenePhase) private var phase
    @State private var pairing: (URL, String)?
    @State private var asking = false
    @State private var tab = "levels"
    private let screen = ProcessInfo.processInfo.arguments.drop { $0 != "-screen" }.dropFirst().first

    var body: some View {
        Group {
            if screen == "detail", let first = store.sorted.first {
                NavigationStack { DetailView(store: store, battery: first) }
            } else {
                TabView(selection: $tab) {
                    NavigationStack { LevelsView(store: store) }
                        .tabItem { Label("Levels", systemImage: "battery.50percent") }.tag("levels")
                    NavigationStack { ShoppingView(store: store) }
                        .tabItem { Label("To buy", systemImage: "cart") }.tag("buy")
                    NavigationStack { SettingsView(store: store) }
                        .tabItem { Label("Settings", systemImage: "slider.horizontal.3") }.tag("settings")
                }
                .onAppear { if let screen { tab = screen } }
            }
        }
        .tint(.ink)
        .task { await store.start() }
        // A spare phone or iPad left open on a charger reads again every 15 minutes.
        .task(id: store.stayAwake) {
            UIApplication.shared.isIdleTimerDisabled = store.stayAwake
            while store.stayAwake && !Task.isCancelled {
                try? await Task.sleep(for: .seconds(900))
                await store.refresh()
            }
        }
        .onChange(of: phase) { _, new in
            if new == .active { Task { await store.refresh() } }
            if new == .background { BackgroundRefresh.schedule() }
        }
        .onOpenURL { url in
            if let found = Hub.parse(url) { pairing = found; asking = true }
        }
        .alert("Connect to your hub?", isPresented: $asking, presenting: pairing) { found in
            Button("Connect") {
                Hub.save(address: found.0, key: found.1)
                Task { await store.refresh() }
            }
            Button("Cancel", role: .cancel) {}
        } message: { found in
            Text("Battery names and levels will be sent to \(found.0.host() ?? "").")
        }
    }
}

struct LevelsView: View {
    @ObservedObject var store: Store

    var body: some View {
        let low = store.batteries.filter { $0.needsAttention(threshold: store.threshold) }.count
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 4) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(store.batteries.isEmpty ? "No batteries yet" : low == 0 ? "All good" : "\(low) need\(low == 1 ? "s" : "") you")
                        .font(.wide(40))
                        .minimumScaleFactor(0.6)
                    Text(status).font(.body).foregroundStyle(Color.soft)
                }
                .padding(.horizontal, 20).padding(.vertical, 16)

                ForEach(store.sorted) { battery in
                    NavigationLink { DetailView(store: store, battery: battery) } label: {
                        Band(battery: battery, threshold: store.threshold)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .background(Color.paper)
        .foregroundStyle(Color.ink)
        .refreshable { await store.refresh() }
    }

    private var status: String {
        if store.denied { return "Turn on Home access in Settings, Privacy and Security, HomeKit." }
        if store.reading { return "Reading your home" }
        if let date = store.lastRead { return "\(store.batteries.count) batteries, read \(date.formatted(date: .omitted, time: .shortened))" }
        return "Waiting for Apple Home"
    }
}

/// One battery as a full width band, filled as far as it is charged.
struct Band: View {
    let battery: Battery
    let threshold: Int

    var body: some View {
        let tint = battery.tint(threshold: threshold)
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(battery.name).font(.title3.weight(.bold))
                Text([battery.room, battery.outlook(threshold: threshold)].filter { !$0.isEmpty }.joined(separator: ". "))
                    .font(.subheadline)
            }
            Spacer(minLength: 8)
            Text(battery.level.map(String.init) ?? "?")
                .font(.wide(44))
                .strikethrough(!battery.answering)
        }
        .padding(.horizontal, 20).padding(.vertical, 18)
        .background(alignment: .leading) {
            GeometryReader { space in
                ZStack(alignment: .leading) {
                    tint.opacity(0.12)
                    tint.opacity(0.42).frame(width: space.size.width * CGFloat(battery.level ?? 0) / 100)
                    tint.frame(width: 6)
                }
            }
        }
        .contentShape(Rectangle())
    }
}

struct DetailView: View {
    @ObservedObject var store: Store
    let battery: Battery

    private var current: Battery { store.batteries.first { $0.id == battery.id } ?? battery }

    var body: some View {
        let item = current
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.level.map { "\($0)%" } ?? "?").font(.wide(84)).foregroundStyle(item.tint(threshold: store.threshold))
                    Text(item.name).font(.title.weight(.bold))
                    Text(item.outlook(threshold: store.threshold)).font(.title3).foregroundStyle(Color.soft)
                }

                if item.history.count > 1 {
                    Chart(item.history, id: \.date) { sample in
                        AreaMark(x: .value("Date", sample.date), y: .value("Level", sample.level))
                            .foregroundStyle(item.tint(threshold: store.threshold).opacity(0.25))
                        LineMark(x: .value("Date", sample.date), y: .value("Level", sample.level))
                            .foregroundStyle(item.tint(threshold: store.threshold))
                            .lineStyle(StrokeStyle(lineWidth: 4))
                        RuleMark(y: .value("Alert at", store.threshold)).foregroundStyle(Color.soft.opacity(0.5))
                    }
                    .chartYScale(domain: 0...100)
                    .frame(height: 200)
                }

                VStack(alignment: .leading, spacing: 12) {
                    Text("Battery it takes").font(.headline)
                    Picker("Type", selection: Binding(get: { item.cell }, set: { var next = item; next.cell = $0; store.update(next) })) {
                        Text("Not set").tag("")
                        ForEach(Cells.all, id: \.self) { Text($0).tag($0) }
                    }
                    .pickerStyle(.menu)
                    Stepper("Uses \(item.count)", value: Binding(get: { item.count }, set: { var next = item; next.count = $0; store.update(next) }), in: 1...8)
                }

                Button {
                    var next = item
                    next.replaced.append(.now)
                    next.history = []
                    store.update(next)
                    Task { await store.refresh() }
                } label: {
                    Text(item.rechargeable || item.cell == "Rechargeable" ? "I charged it" : "I replaced it")
                        .font(.headline).frame(maxWidth: .infinity).padding(.vertical, 16)
                        .background(Color.ink).foregroundStyle(Color.paper)
                }

                VStack(alignment: .leading, spacing: 10) {
                    fact("Room", item.room)
                    fact("Maker", item.maker)
                    fact("Model", item.model)
                    fact("Firmware", item.firmware)
                    fact("Last changed", item.replaced.last?.formatted(date: .abbreviated, time: .omitted) ?? "")
                    if let search = searchURL(item) { Link("Find the manual", destination: search).font(.headline).underline() }
                }
            }
            .padding(20)
        }
        .background(Color.paper)
        .foregroundStyle(Color.ink)
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func fact(_ label: String, _ value: String) -> some View {
        if !value.isEmpty {
            HStack(alignment: .firstTextBaseline) {
                Text(label).foregroundStyle(Color.soft)
                Spacer()
                Text(value).multilineTextAlignment(.trailing)
            }
        }
    }

    private func searchURL(_ item: Battery) -> URL? {
        guard !item.model.isEmpty else { return nil }
        var parts = URLComponents(string: "https://duckduckgo.com/")
        parts?.queryItems = [URLQueryItem(name: "q", value: "\(item.maker) \(item.model) manual")]
        return parts?.url
    }
}

struct ShoppingView: View {
    @ObservedObject var store: Store

    var body: some View {
        let due = store.batteries.filter { !$0.rechargeable && $0.cell != "Built in" && $0.cell != "Rechargeable" && $0.dueSoon(threshold: store.threshold, now: .now) }
        let names = labels(store.batteries)
        let groups = Dictionary(grouping: due, by: \.cell).sorted { $0.key < $1.key }
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("To buy").font(.wide(40))
                    Text("What runs out in the next 30 days").foregroundStyle(Color.soft)
                }
                if groups.isEmpty { Text("Nothing to buy right now.").font(.title3) }
                ForEach(groups, id: \.key) { cell, items in
                    HStack(alignment: .top, spacing: 16) {
                        Text("\(items.reduce(0) { $0 + $1.count })").font(.wide(56)).frame(minWidth: 72, alignment: .leading)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(cell.isEmpty ? "Type not set" : cell).font(.title.weight(.bold))
                            Text(items.map { names[$0.id] ?? $0.name }.joined(separator: ", ")).foregroundStyle(Color.soft)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
        }
        .background(Color.paper)
        .foregroundStyle(Color.ink)
    }
}

struct SettingsView: View {
    @ObservedObject var store: Store
    @State private var connected = Hub.key != nil

    var body: some View {
        Form {
            Section("Alerts") {
                Stepper("Warn at \(store.threshold)%", value: $store.threshold, in: 5...50, step: 5)
            }
            Section("Let your home watch") {
                Text("Your HomePod or Apple TV checks every battery around the clock and one automation runs your scene when any of them reaches \(store.threshold)%.")
                Picker("Scene to run", selection: $store.scene) {
                    Text("Choose").tag("")
                    ForEach(store.scenes, id: \.self) { Text($0).tag($0) }
                }
                Button(store.settingUp ? "Setting up" : store.watching > 0 ? "Update the automation" : "Start watching") {
                    Task { await store.watch() }
                }
                .disabled(store.scene.isEmpty || store.settingUp)
                if store.watching > 0 {
                    Text("Watching \(store.watching) batteries")
                    Button("Stop watching", role: .destructive) { Task { await store.stopWatching() } }
                }
                if !store.watchNote.isEmpty { Text(store.watchNote) }
            }
            Section("Spare phone or iPad") {
                Toggle("Stay awake and keep reading", isOn: $store.stayAwake)
                Text("Leave this app open on a charger and it reads again every 15 minutes.")
            }
            Section("Home hub") {
                if connected {
                    Text("Connected to \(Hub.address?.host() ?? "")")
                    if let sent = store.sentToHub { Text(sent ? "Last reading sent" : "Last reading did not arrive") }
                    Button("Disconnect", role: .destructive) { Hub.forget(); connected = false }
                } else {
                    Text("On this phone, open your hub dashboard and tap Connect the iPhone app.")
                }
            }
            Section("Good to know") {
                Text("Levels update when you open the app, and now and then in the background when iOS allows. The automation above does not depend on either.")
            }
        }
        .scrollContentBackground(.hidden)
        .background(Color.paper)
        .navigationTitle("Settings")
        .onAppear { connected = Hub.key != nil }
    }
}
