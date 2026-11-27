import SwiftUI
import MapKit
import UIKit

struct DriverLoginView: View {
    @ObservedObject var state: DriverAppState
    @State private var account = UserDefaults.standard.string(forKey: "lastAccount") ?? ""
    @State private var password = ""
    @State private var consent = UserDefaults.standard.bool(forKey: "privacyAccepted")
    @State private var settings = false

    var body: some View {
        NavigationStack {
            Form {
                Section("车夫账号") {
                    TextField("账号或手机号", text: $account)
                        .textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("密码", text: $password).textContentType(.password)
                }
                Section {
                    Toggle("我已了解并同意", isOn: $consent)
                } footer: {
                    Text("共享位置后，游客可跟随车夫的位置。开启麦克风后，讲话会发送到房间进行转写和翻译。锁屏期间已开启的共享或讲解可以继续。")
                }
                Section {
                    Button(state.busy ? "正在登录…" : "登录") {
                        state.login(account.trimmingCharacters(in: .whitespacesAndNewlines), password: password)
                    }.disabled(state.busy || !consent || account.trimmingCharacters(in: .whitespaces).isEmpty || password.isEmpty)
                }
                if !state.message.isEmpty { Text(state.message) }
            }
            .navigationTitle("寻迹车夫")
            .toolbar { Button("连接设置") { settings = true }.disabled(state.busy) }
            .sheet(isPresented: $settings) { DriverSettings(state: state) }
        }
    }
}

private struct DriverSettings: View {
    @ObservedObject var state: DriverAppState
    @Environment(\.dismiss) private var dismiss
    @State private var address = ""
    @State private var error = ""
    var body: some View {
        NavigationStack {
            Form {
                Section("服务地址") {
                    TextField("HTTPS 后台地址", text: $address).keyboardType(.URL)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .disabled(state.savedRoom != nil)
                }
                if state.isLoggedIn {
                    Section("讲话语言") {
                        Picker("语言", selection: $state.language) {
                            ForEach(DriverRoom.languages, id: \.0) { item in Text(item.1).tag(item.0) }
                        }.disabled(state.savedRoom != nil)
                    }
                    Button("退出登录", role: .destructive) { dismiss(); state.signOut() }
                        .disabled(state.savedRoom != nil)
                    if state.savedRoom != nil { Text("结束房间后可修改配置或退出登录。").font(.footnote) }
                }
                if !error.isEmpty { Text(error).foregroundStyle(.red) }
            }
            .navigationTitle("设置").navigationBarTitleDisplayMode(.inline)
            .onAppear { address = state.api.base }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("保存") {
                        do { try state.configure(address); dismiss() }
                        catch { self.error = error.localizedDescription }
                    }.disabled(state.savedRoom != nil || state.busy)
                }
            }
        }
    }
}

struct DriverConsoleView: View {
    @ObservedObject var state: DriverAppState
    @Environment(\.scenePhase) private var scene
    @Environment(\.verticalSizeClass) private var verticalSize
    @State private var settings = false
    @State private var showTrip = false
    @State private var showQuestions = false

    var body: some View {
        NavigationStack {
            Group {
                if verticalSize == .compact {
                    HStack(alignment: .top, spacing: 12) {
                        map
                        ScrollView { VStack(spacing: 12) { roomHeader; controls } }
                    }.padding(.vertical, 8)
                } else {
                    ViewThatFits(in: .vertical) {
                        content
                        ScrollView { content }
                    }
                }
            }
            .padding(.horizontal, 16)
            .background(DriverTheme.soft.ignoresSafeArea())
            .navigationTitle("车夫工作台").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("行程") { showTrip = true } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { settings = true } label: { Image(systemName: "gearshape").accessibilityLabel("设置") }
                        .disabled(state.busy)
                }
            }
            .sheet(isPresented: $settings) { DriverSettings(state: state) }
            .sheet(isPresented: $showTrip) { TripView(state: state, location: state.location) }
            .sheet(isPresented: $showQuestions) { QuestionView(commentary: state.commentary, questions: state.commentary.questions) }
            .sheet(isPresented: $state.showInvitation) {
                if let room = state.room { InvitationView(code: room.code) }
            }
            .task(id: scene) {
                guard scene == .active else { return }
                while !Task.isCancelled {
                    await state.refresh()
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                }
            }
        }
    }

    private var content: some View {
        VStack(spacing: 12) {
            roomHeader
            map
            controls
        }.padding(.vertical, 10)
    }

    private var map: some View {
        TripMap(location: state.location).frame(minHeight: 185, idealHeight: 290)
            .clipShape(RoundedRectangle(cornerRadius: 18))
    }

    @ViewBuilder private var controls: some View {
        CommentaryPanel(commentary: state.commentary, roomID: state.room?.id) { showQuestions = true }
        if !state.message.isEmpty { Text(state.message).font(.footnote) }
    }

    private var roomHeader: some View {
        HStack {
            VStack(alignment: .leading, spacing: 6) {
                Text("翻译房间").font(.caption)
                Text(state.room?.code ?? (state.savedRoom == nil ? "尚未开房" : "等待恢复"))
                    .font(.title2.bold()).monospacedDigit()
                if let room = state.room {
                    let language = DriverRoom.languages.first { $0.0 == room.language }?.1 ?? room.language
                    Text("\(room.listeners) 人收听 · \(language)").font(.footnote)
                }
            }
            Spacer()
            Button {
                if state.room != nil { state.showInvitation = true }
                else if state.savedRoom != nil { Task { await state.refresh() } }
                else { state.createRoom() }
            } label: {
                Text(state.room != nil ? "游客扫码" : state.savedRoom != nil ? "重试" : "创建房间")
            }.buttonStyle(.borderedProminent).disabled(state.busy)
        }
        .padding(16).foregroundStyle(.white)
        .background(DriverTheme.deep, in: RoundedRectangle(cornerRadius: 18))
    }
}

private struct TripMap: View {
    @ObservedObject var location: DriverLocation
    @State private var position: MapCameraPosition = .region(MKCoordinateRegion(
        center: .init(latitude: 39.937, longitude: 116.383), latitudinalMeters: 1200, longitudinalMeters: 1200))
    @State private var follow = true
    var body: some View {
        Map(position: $position) {
            if let fix = location.fix {
                MapCircle(center: fix.coordinate, radius: fix.horizontalAccuracy)
                    .foregroundStyle(DriverTheme.teal.opacity(0.15))
                Annotation("车夫", coordinate: fix.coordinate) {
                    Image(systemName: fix.course >= 0 ? "location.north.fill" : "circle.fill")
                        .rotationEffect(.degrees(max(0, fix.course))).foregroundStyle(DriverTheme.teal)
                }
            }
        }
        .onChange(of: position.positionedByUser) { _, user in if user { follow = false } }
        .onChange(of: location.fix?.timestamp) { _, _ in if follow { center() } }
        .overlay(alignment: .bottomTrailing) {
            Button { follow = true; center() } label: {
                Image(systemName: "location.fill").padding(10).background(.regularMaterial, in: Circle())
            }.accessibilityLabel("回到车夫位置").padding(10).disabled(location.fix == nil)
        }
    }
    private func center() {
        guard let fix = location.fix else { return }
        position = .region(MKCoordinateRegion(center: fix.coordinate, latitudinalMeters: 600, longitudinalMeters: 600))
    }
}

private struct CommentaryPanel: View {
    @ObservedObject var commentary: Commentary
    let roomID: String?
    let openQuestions: () -> Void
    var body: some View {
        DriverCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack { Text("实时讲解").font(.headline); Spacer(); Button("游客提问", action: openQuestions) }
                Text(commentary.transcript.isEmpty ? "讲解原文将在这里显示" : commentary.transcript)
                    .frame(maxWidth: .infinity, alignment: .leading)
                ProgressView(value: commentary.level).accessibilityLabel("输入音量")
                Text(commentary.status).font(.footnote).foregroundStyle(.secondary)
                Button {
                    guard let roomID else { return }
                    if commentary.phase == .live { commentary.pause() } else { commentary.start(roomID) }
                } label: {
                    Label(commentary.phase == .live ? "暂停讲解" : commentary.phase == .paused ? "继续讲解" : "开启麦克风",
                          systemImage: commentary.phase == .live ? "pause.fill" : "mic.fill")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(roomID == nil || ![.idle, .paused, .live].contains(commentary.phase))
            }
        }
    }
}

private struct TripView: View {
    @ObservedObject var state: DriverAppState
    @ObservedObject var location: DriverLocation
    @Environment(\.dismiss) private var dismiss
    @State private var close = false
    var body: some View {
        NavigationStack {
            List {
                Section("位置共享") {
                    Text(location.status)
                    if let fix = location.fix {
                        let point = CoordinateConversion.wgs84ToGCJ02(fix.coordinate)
                        Text(String(format: "GCJ-02  %.6f, %.6f  ±%.0f 米", point.longitude, point.latitude, fix.horizontalAccuracy))
                    }
                    if let last = location.lastUpload { LabeledContent("上次上报") { Text(last, style: .time) } }
                    Button(location.active ? "停止共享位置" : "开始共享位置") {
                        if location.active { state.run { try await location.stop() } }
                        else if let id = state.room?.id { location.start(id) }
                    }.disabled(state.busy || state.room == nil)
                }
                Button("断开讲解连接") { state.commentary.disconnect() }
                Button("结束房间", role: .destructive) { close = true }.disabled(state.busy || state.savedRoom == nil)
                if !state.message.isEmpty { Text(state.message).font(.footnote) }
            }
            .navigationTitle("当前行程")
            .toolbar { Button("完成") { dismiss() } }
            .confirmationDialog("结束房间并停止位置共享和讲解？", isPresented: $close, titleVisibility: .visible) {
                Button("结束房间", role: .destructive) { state.closeRoom() }
            }
        }
    }
}

private struct QuestionView: View {
    @ObservedObject var commentary: Commentary
    @ObservedObject var questions: Questions
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List {
                if questions.items.isEmpty { Text("暂无游客提问").foregroundStyle(.secondary) }
                ForEach(questions.items) { question in
                    VStack(alignment: .leading) { Text(question.speaker).font(.headline); Text(question.text) }
                }
                Button(questions.playing ? "停止收听" : "收听提问") {
                    if questions.playing { questions.stop() } else { commentary.pause(listen: true) }
                }.disabled(!questions.playing && (!questions.items.contains(where: { !$0.audio.isEmpty })
                                                || ![.live, .paused].contains(commentary.phase)))
                Text(questions.message.isEmpty ? commentary.status : questions.message).font(.footnote)
            }
            .onAppear { questions.prune() }
            .navigationTitle("游客提问")
            .toolbar { Button("完成") { dismiss() } }
        }
    }
}

private struct InvitationView: View {
    let code: String
    @Environment(\.dismiss) private var dismiss
    @State private var copied = false
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    if let image = RoomInvitation.image(appID: "2021007110628321", code: code) {
                        Image(uiImage: image).interpolation(.none).resizable().scaledToFit()
                            .padding(16).background(.white).frame(maxWidth: 300).accessibilityLabel("支付宝入房二维码")
                    }
                    Text("请游客使用支付宝扫一扫").foregroundStyle(.secondary)
                    Text(code).font(.largeTitle.bold()).monospacedDigit()
                    Button(copied ? "已复制" : "复制房间码") { UIPasteboard.general.string = code; copied = true }
                }.padding()
            }
            .navigationTitle("游客扫码").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("完成") { dismiss() } }
        }
    }
}
