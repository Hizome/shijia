import AppKit
import WebKit

struct Session: Decodable {
  let port: Int
  let token: String
  let library: String
}

@MainActor
final class Desktop: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate,
  WKNavigationDelegate, WKDownloadDelegate, WKScriptMessageHandler
{
  private var window: NSWindow!
  var web: WKWebView!
  private var service = Process()
  private var lifetime = Pipe()
  private var root: URL?
  private var library: URL?
  private var candidate: Process?
  private var nextPipe: Pipe?
  private var nextURL: URL?
  private var returnedToOriginal = false
  private var testingFailure = false
  private var recent = NSMenu(title: "最近打开")
  private var pointer: URL {
    if let checkFolder { return checkFolder.appendingPathComponent("资料库路径.txt") }
    return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
      "Library/Application Support/时夹/资料库路径.txt")
  }
  private var recents: [String] {
    if verify || ProcessInfo.processInfo.environment["SHIJIA_HOME"] != nil { return [] }
    return UserDefaults.standard.stringArray(forKey: "recentProjectPaths") ?? []
  }

  private func updateRecent(_ path: String) {
    guard !verify, ProcessInfo.processInfo.environment["SHIJIA_HOME"] == nil else { return }
    let list = Array(([path] + recents.filter { $0 != path }).prefix(10))
    UserDefaults.standard.set(list, forKey: "recentProjectPaths")
    recent.removeAllItems()
    for entry in list {
      let url = URL(fileURLWithPath: entry)
      let item = recent.addItem(
        withTitle: url.lastPathComponent + "   ·   " + url.deletingLastPathComponent().path,
        action: #selector(projectCommand(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = entry
      item.state = entry == path ? .on : .off
    }
  }
  private var quitting = false
  private var checkFolder: URL?
  private var activeDownloads = Set<ObjectIdentifier>()
  private let verify = CommandLine.arguments.contains("--self-check")
  private let resources = Bundle.main.resourceURL!

  func applicationDidFinishLaunching(_ notification: Notification) {
    buildMenu()
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.userContentController.add(self, name: "projects")
    web = WKWebView(frame: .zero, configuration: config)
    web.uiDelegate = self
    web.navigationDelegate = self
    web.allowsBackForwardNavigationGestures = false
    let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1360, height: 900)
    window = NSWindow(
      contentRect: NSRect(
        x: 0, y: 0, width: min(1480, screen.width * 0.93), height: min(970, screen.height * 0.90)),
      styleMask: [.titled, .resizable, .miniaturizable, .closable],
      backing: .buffered, defer: false)
    window.title = "时夹"
    window.contentMinSize = NSSize(width: 850, height: 570)
    window.contentView = web
    window.delegate = self
    window.isReleasedWhenClosed = false
    window.center()
    if !verify {
      window.setFrameAutosaveName("ShijiaMain")
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    }
    startService()
    DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
      guard let self, !self.quitting else { return }
      if self.verify { self.failed("本地服务或日历加载超时。") }
    }
  }

  private func startService(_ replacement: Process? = nil) {
    let service = replacement ?? self.service
    let lifetime = nextPipe ?? self.lifetime
    let ready = Pipe()
    let errors = Pipe()
    service.executableURL = resources.appendingPathComponent("shijia")
    if verify && checkFolder == nil {
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent(
        "Shijia-Check-" + UUID().uuidString)
      do {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
      } catch {
        failed(error.localizedDescription)
        return
      }
      checkFolder = dir
      var env = ProcessInfo.processInfo.environment
      let initial = dir.appendingPathComponent("原项目")
      do {
        try FileManager.default.createDirectory(at: initial, withIntermediateDirectories: false)
      } catch {
        failed(error.localizedDescription)
        return
      }
      env["SHIJIA_HOME"] = initial.path
      service.environment = env
    }
    service.arguments = ["--desktop-service"]
    service.currentDirectoryURL = resources
    service.standardInput = lifetime
    service.standardOutput = ready
    service.standardError = errors
    service.terminationHandler = { [weak self] task in
      let note = String(decoding: errors.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
      DispatchQueue.main.async {
        guard let self, !self.quitting else { return }
        if self.candidate === task {
          self.abandonSwitch(note.isEmpty ? "无法连接新项目。" : note)
          return
        }
        guard self.service === task else { return }
        if self.root == nil && !self.verify {
          self.endProject()
          self.recoverProject()
          return
        }
        self.failed(note.isEmpty ? "本地服务意外退出，请重新打开时夹。" : note)
      }
    }
    do { try service.run() } catch {
      if self.candidate === service {
        abandonSwitch(error.localizedDescription)
        return
      }
      failed(error.localizedDescription)
      return
    }
    DispatchQueue.global(qos: .userInitiated).async { [self] in
      var bytes = Data()
      while bytes.count < 65536 && !bytes.contains(10) {
        let piece = ready.fileHandleForReading.availableData
        if piece.isEmpty { return }
        bytes.append(piece)
      }
      let session = try? JSONDecoder().decode(Session.self, from: bytes)
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.quitting else { return }
        guard self.service === service || self.candidate === service else { return }
        guard let session else {
          if self.candidate === service {
            self.abandonSwitch("无法读取新项目数据。")
            return
          }
          self.failed("无法读取服务启动信息。")
          return
        }
        if self.candidate === service {
          guard let pending = self.nextPipe, let nextURL = self.nextURL,
            nextURL.resolvingSymlinksInPath().path
              == URL(fileURLWithPath: session.library).resolvingSymlinksInPath().path
          else {
            self.abandonSwitch("新项目的实际路径与选择不一致。")
            return
          }
          let oldPipe = self.lifetime
          self.service = service
          self.lifetime = pending
          self.candidate = nil
          self.nextPipe = nil
          self.nextURL = nil
          try? oldPipe.fileHandleForWriting.close()
        }
        self.connect(session)
      }
    }
  }

  private func connect(_ session: Session) {
    let url = URL(string: "http://127.0.0.1:\(session.port)/")!
    if changing && (verify || ProcessInfo.processInfo.environment["SHIJIA_HOME"] == nil) {
      do {
        let config = pointer
        try FileManager.default.createDirectory(
          at: config.deletingLastPathComponent(), withIntermediateDirectories: true)
        try (session.library + "\n").write(to: config, atomically: true, encoding: .utf8)
      } catch { alert("当前项目已打开，但无法记住路径", error.localizedDescription).runModal() }
    }
    updateRecent(session.library)
    root = url
    library = URL(fileURLWithPath: session.library, isDirectory: true)
    let cookie = HTTPCookie(properties: [
      .name: "shijia", .value: session.token, .path: "/", .domain: "127.0.0.1",
      .discard: "TRUE", HTTPCookiePropertyKey("HttpOnly"): "TRUE",
    ])!
    web.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) { [weak self] in
      self?.web.load(URLRequest(url: url))
    }
  }

  private func stopService() {
    quitting = true
    try? nextPipe?.fileHandleForWriting.close()
    try? lifetime.fileHandleForWriting.close()
  }
  private func failed(_ message: String) {
    guard !quitting else { return }
    changing = false
    stopService()
    if verify {
      fputs(message + "\n", stderr)
      exit(1)
    }
    alert("时夹无法继续运行", message).runModal()
    NSApp.terminate(nil)
  }
  private func alert(_ title: String, _ message: String) -> NSAlert {
    let box = NSAlert()
    box.messageText = title
    box.informativeText = message
    return box
  }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    NSApp.terminate(nil)
    return false
  }
  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if changing { return .terminateCancel }
    if quitting || web == nil || root == nil { return .terminateNow }
    web.evaluateJavaScript(
      """
      (() => {
        if (typeof importing!='undefined' && importing || typeof busy!='undefined' && busy
            || typeof savingNotes!='undefined' && savingNotes.size) return 2;
        return (typeof dirty!='undefined' && dirty || document.querySelector('#quickNote')?.value.trim()
            || !!document.querySelector('dialog[open] form')) ? 1 : 0;
      })()
      """
    ) { [weak self] value, _ in
      guard let self else {
        sender.reply(toApplicationShouldTerminate: true)
        return
      }
      var allow = true
      if (value as? Int) == 2 || !self.activeDownloads.isEmpty {
        self.alert("正在处理文件", "请等待文件保存完成后再退出。").runModal()
        allow = false
      } else if (value as? Int) == 1 {
        let box = self.alert("退出时夹？", "尚未保存的输入将被丢弃。")
        box.addButton(withTitle: "继续编辑")
        box.addButton(withTitle: "放弃并退出")
        allow = box.runModal() == .alertSecondButtonReturn
      }
      if allow { self.stopService() }
      sender.reply(toApplicationShouldTerminate: allow)
    }
    return .terminateLater
  }
  func applicationWillTerminate(_ notification: Notification) {
    stopService()
    if let checkFolder { try? FileManager.default.removeItem(at: checkFolder) }
  }

  private var changing = false
  private var projectMenu = NSMenu(title: "项目")
  private var statusSheet: NSWindow?

  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.port == root?.port,
      message.body as? String == "menu"
    else { return }
    (projectMenu.copy() as? NSMenu)?.popUp(
      positioning: nil, at: window.mouseLocationOutsideOfEventStream, in: window.contentView)
  }

  private func setupProjects(_ bar: NSMenu) {
    bar.addItem(withTitle: "项目", action: nil, keyEquivalent: "").submenu = projectMenu
    for (op, title, key) in [
      ("create", "新建项目…", "N"), ("check", "打开项目…", "o"), ("save", "保存项目", "s"),
      ("copy", "项目另存为…", "S"), ("export", "导出项目包…", "e"), ("import", "导入项目…", "i"),
    ] {
      let item = projectMenu.addItem(
        withTitle: title, action: #selector(projectCommand(_:)), keyEquivalent: key)
      item.representedObject = op
      item.target = self
    }
    projectMenu.item(at: 1)?.keyEquivalentModifierMask = [.command]
    projectMenu.addItem(withTitle: "最近打开", action: nil, keyEquivalent: "").submenu = recent
    projectMenu.addItem(.separator())
    let show = projectMenu.addItem(
      withTitle: "在 Finder 中显示当前项目", action: #selector(showLibrary), keyEquivalent: "")
    show.target = self
  }

  @objc private func projectCommand(_ item: NSMenuItem) {
    guard !changing, let action = item.representedObject as? String else { return }
    web.evaluateJavaScript(
      """
      Boolean((typeof importing!='undefined' && importing) || (typeof busy!='undefined' && busy)
      || (typeof savingNotes!='undefined' && savingNotes.size) || document.querySelector('#quickNote')?.value.trim()
      || (typeof dirty!='undefined' && dirty) || document.querySelector('dialog[open] form'))
      """
    ) { [weak self] value, _ in
      guard let self, !self.changing else { return }
      if value as? Bool == true || !self.activeDownloads.isEmpty {
        self.alert("还有未完成的操作", "请先保存输入、关闭编辑框或等待文件传输完成。").runModal()
        return
      }
      if action.hasPrefix("/") {
        if action != self.library?.path { self.runProject(["projects", "check", action]) }
      } else {
        self.pickProject(action)
      }
    }
  }

  private func pickProject(_ action: String) {
    var args = ["projects", action]
    var name = library?.lastPathComponent ?? "时夹项目"
    if action == "check" || action == "import" {
      let panel = NSOpenPanel()
      panel.allowsMultipleSelection = false
      panel.canChooseDirectories = true
      panel.canChooseFiles = true
      panel.prompt = action == "check" ? "打开项目" : "选择来源"
      panel.message =
        action == "check"
        ? "选择项目文件夹或其中的 shijia.json。直接打开会在原位置保存。" : "选择时夹项目文件夹或 .shijia.zip 包。随后会创建独立副本。"
      guard panel.runModal() == .OK, var url = panel.url else { return }
      if url.lastPathComponent == "shijia.json" { url = url.deletingLastPathComponent() }
      args.append(url.path)
      name = url.lastPathComponent.replacingOccurrences(of: ".shijia.zip", with: "")
    }
    if ["create", "copy", "export", "import"].contains(action) {
      let panel = NSSavePanel()
      panel.canCreateDirectories = true
      panel.nameFieldStringValue =
        action == "create" ? "新项目" : name + (action == "export" ? ".shijia.zip" : " 副本")
      panel.message =
        action == "export" ? "保存完整项目包。原地引用只保存路径，关联的代码项目不会打包。" : "选择保存位置并输入新文件夹名称。不会覆盖已有项目。"
      panel.isExtensionHidden = false
      guard panel.runModal() == .OK, var url = panel.url else { return }
      if action == "export" && url.pathExtension.lowercased() != "zip" {
        url = url.appendingPathExtension("shijia.zip")
      }
      if FileManager.default.fileExists(atPath: url.path) {
        alert("目标已存在", "请选择一个新名称，原文件保持不变。").runModal()
        return
      }
      args.append(url.path)
    }
    runProject(args)
  }

  private func runProject(_ args: [String]) {
    changing = true
    let task = Process()
    let result = Pipe()
    task.executableURL = resources.appendingPathComponent("shijia")
    task.arguments = args
    task.standardOutput = result
    task.standardError = result
    if let library {
      var env = ProcessInfo.processInfo.environment
      env["SHIJIA_HOME"] = library.path
      task.environment = env
    }
    window.title = "时夹 · 正在处理项目…"
    let sheet = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 350, height: 90), styleMask: [.titled],
      backing: .buffered, defer: false)
    let label = NSTextField(labelWithString: "正在处理项目文件，请稍候…")
    label.frame = NSRect(x: 32, y: 47, width: 300, height: 24)
    let progress = NSProgressIndicator(frame: NSRect(x: 32, y: 20, width: 286, height: 16))
    progress.isIndeterminate = true
    progress.startAnimation(nil)
    sheet.contentView?.addSubview(label)
    sheet.contentView?.addSubview(progress)
    statusSheet = sheet
    if !verify { window.beginSheet(sheet) }
    do { try task.run() } catch {
      endProject()
      alert("操作失败", error.localizedDescription).runModal()
      return
    }
    DispatchQueue.global(qos: .userInitiated).async { [self] in
      let data = result.fileHandleForReading.readDataToEndOfFile()
      task.waitUntilExit()
      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        self.endProject()
        guard task.terminationStatus == 0,
          let info = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let path = info["path"] as? String
        else {
          if self.verify {
            self.failed(String(decoding: data, as: UTF8.self))
            return
          }
          self.alert("项目操作未完成", String(decoding: data.prefix(1500), as: UTF8.self)).runModal()
          if self.root == nil { self.recoverProject() }
          return
        }
        let count = info["meetings"] as? Int ?? 0
        let refs = info["references"] as? Int ?? 0
        if args[1] == "save" || args[1] == "export" {
          let saved = info["archive"] as? String ?? path
          let box = self.alert(
            args[1] == "save" ? "项目已保存" : "项目包已导出", "共 \(count) 个事件，\(refs) 个原地引用。\n\(saved)")
          box.addButton(withTitle: "完成")
          box.addButton(withTitle: "在 Finder 中显示")
          if box.runModal() == .alertSecondButtonReturn {
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: saved)])
          }
        } else {
          self.switchProject(URL(fileURLWithPath: path, isDirectory: true))
        }
      }
    }
  }

  private func endProject() {
    if let sheet = statusSheet, !verify {
      window.endSheet(sheet)
      statusSheet = nil
    }
    changing = false
    window.title = "时夹 · " + (library?.lastPathComponent ?? "")
  }

  private func abandonSwitch(_ reason: String) {
    try? nextPipe?.fileHandleForWriting.close()
    candidate = nil
    nextPipe = nil
    nextURL = nil
    web.isHidden = false
    endProject()
    if verify {
      if testingFailure, let checkFolder {
        testingFailure = false
        web.callAsyncJavaScript(
          "const d=await api('/events'); return d.events[0].title", arguments: [:], in: nil,
          in: .page
        ) { result in
          guard case .success(let title) = result, title as? String == "仅在副本中修改",
            (try? String(contentsOf: self.pointer, encoding: .utf8).trimmingCharacters(
              in: .newlines)) == self.library?.path
          else {
            self.failed("切换失败后原项目不可用")
            return
          }
          self.returnedToOriginal = true
          self.runProject(["projects", "check", checkFolder.appendingPathComponent("原项目").path])
        }
        return
      }
      failed(reason)
      return
    }
    alert("未切换项目", reason).runModal()
    if root == nil { recoverProject() }
  }

  private func switchProject(_ url: URL) {
    changing = true
    web.isHidden = true
    window.title = "时夹 · 正在打开 " + url.lastPathComponent
    let process = Process()
    candidate = process
    nextPipe = Pipe()
    nextURL = url
    var env = ProcessInfo.processInfo.environment
    env["SHIJIA_HOME"] = url.path
    env["SHIJIA_EXPECT_PROJECT"] = "1"
    process.environment = env
    startService(process)
    DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in
      if self?.candidate === process { self?.abandonSwitch("启动超时。") }
    }
  }

  private func recoverProject() {
    let box = alert("无法载入项目", "可选择其他项目或新建项目。原项目不会被修改。")
    box.addButton(withTitle: "打开其他项目…")
    box.addButton(withTitle: "新建项目…")
    box.addButton(withTitle: "退出")
    let choice = box.runModal()
    if choice == .alertThirdButtonReturn {
      NSApp.terminate(nil)
      return
    }
    pickProject(choice == .alertFirstButtonReturn ? "check" : "create")
    if !changing && root == nil { NSApp.terminate(nil) }
  }

  private func buildMenu() {
    let bar = NSMenu()
    func menu(_ title: String) -> NSMenu {
      let m = NSMenu(title: title)
      bar.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = m
      return m
    }
    func add(
      _ m: NSMenu, _ title: String, _ action: Selector, _ key: String = "",
      _ target: AnyObject? = nil
    ) {
      let item = m.addItem(withTitle: title, action: action, keyEquivalent: key)
      item.target = target
    }
    let app = menu("时夹")
    add(app, "关于时夹", #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
    app.addItem(.separator())
    add(app, "隐藏时夹", #selector(NSApplication.hide(_:)), "h")
    add(app, "退出时夹", #selector(NSApplication.terminate(_:)), "q")
    setupProjects(bar)
    let file = menu("文件")
    add(file, "新建事件", #selector(createEvent), "n", self)
    add(file, "返回日历", #selector(calendar), "1", self)
    add(file, "在 Finder 中打开资料库", #selector(showLibrary), "O", self)
    add(file, "复制资料库路径", #selector(copyLibrary), "", self)
    add(file, "复制命令行工具路径", #selector(copyCLI), "", self)
    add(file, "复制 AI 操作指南路径", #selector(copyGuide), "", self)
    file.addItem(.separator())
    add(file, "关闭窗口", #selector(NSWindow.performClose(_:)), "w")
    let edit = menu("编辑")
    for (t, a, k) in [
      ("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"),
      ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a"),
    ] {
      add(edit, t, Selector(a), k)
    }
    let win = menu("窗口")
    add(win, "最小化", #selector(NSWindow.performMiniaturize(_:)), "m")
    add(win, "缩放", #selector(NSWindow.performZoom(_:)))
    NSApp.windowsMenu = win
    NSApp.mainMenu = bar
  }

  @objc private func calendar() {
    web.evaluateJavaScript("document.getElementById('back')?.click()")
  }
  @objc private func createEvent() {
    web.evaluateJavaScript(
      """
      if(!document.querySelector('dialog[open]')){
        if(document.getElementById("new")) document.getElementById("new").click();
        else if(typeof leave === 'function' && leave()) location.href='/?new=1';
      }
      """)
  }
  private func copy(_ text: String) {
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(text, forType: .string)
  }
  @objc private func copyLibrary() { if let library { copy(library.path) } }
  @objc private func copyCLI() { copy(resources.appendingPathComponent("shijia").path) }
  @objc private func copyGuide() { copy(resources.appendingPathComponent("AGENTS.md").path) }
  @objc private func showLibrary() { if let library { NSWorkspace.shared.open(library) } }

  func webView(
    _ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.canChooseFiles = !parameters.allowsDirectories
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.beginSheetModal(for: window) { result in
      completionHandler(result == .OK ? panel.urls : nil)
    }
  }
  func webView(
    _ view: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void
  ) {
    alert("时夹", message).beginSheetModal(for: window) { _ in completionHandler() }
  }
  func webView(
    _ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
  ) {
    let box = alert("时夹", message)
    box.addButton(withTitle: "确认")
    box.addButton(withTitle: "取消")
    box.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
  }
  func webView(
    _ view: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void
  ) {
    let box = alert("时夹", prompt)
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 400, height: 26))
    field.stringValue = defaultText ?? ""
    box.accessoryView = field
    box.addButton(withTitle: "确认")
    box.addButton(withTitle: "取消")
    box.beginSheetModal(for: window) {
      completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil)
    }
    field.selectText(nil)
  }

  func webView(
    _ view: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url, let root else {
      decisionHandler(.cancel)
      return
    }
    let local = url.host == root.host && url.port == root.port && url.scheme == root.scheme
    if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
      action.targetFrame == nil, !local, ["https", "http"].contains(url.scheme ?? "")
    {
      decisionHandler(.cancel)
      NSWorkspace.shared.open(url)
    } else if action.shouldPerformDownload && (local || url.scheme == "blob") {
      decisionHandler(.download)
    } else if local
      || (url.absoluteString == "about:blank" && action.targetFrame?.isMainFrame == false)
    {
      decisionHandler(.allow)
    } else {
      decisionHandler(.cancel)
    }
  }
  func webView(
    _ view: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
  ) { download.delegate = self }
  func webView(
    _ view: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload
  ) { download.delegate = self }
  func download(
    _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
    completionHandler: @escaping (URL?) -> Void
  ) {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = suggestedFilename
    panel.beginSheetModal(for: window) { result in
      guard result == .OK, let url = panel.url else {
        completionHandler(nil)
        return
      }
      if FileManager.default.fileExists(atPath: url.path) {
        completionHandler(nil)
        self.alert("请使用新的文件名", "为保留原件，请重新导出并选择空闲路径。").runModal()
        return
      }
      self.activeDownloads.insert(ObjectIdentifier(download))
      completionHandler(url)
    }
  }
  func downloadDidFinish(_ download: WKDownload) {
    activeDownloads.remove(ObjectIdentifier(download))
  }
  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    if activeDownloads.remove(ObjectIdentifier(download)) != nil {
      alert("保存失败", error.localizedDescription).runModal()
    }
  }

  func webView(
    _ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    if (error as NSError).code != NSURLErrorCancelled { failed(error.localizedDescription) }
  }
  func webViewWebContentProcessDidTerminate(_ view: WKWebView) { view.reload() }
  func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
    guard view.url?.port == root?.port else { return }
    web.isHidden = false
    changing = false
    window.title = "时夹 · " + (library?.lastPathComponent ?? "")
    if verify { checkPage() }
  }
  private func checkWrite() {
    guard let checkFolder,
      library?.deletingLastPathComponent().standardizedFileURL.resolvingSymlinksInPath().path
        == checkFolder.resolvingSymlinksInPath().path
    else {
      failed("Check library not isolated")
      return
    }
    if returnedToOriginal {
      web.evaluateJavaScript(
        "document.querySelector('#projectName').textContent==='原项目' && events.length===1 && events[0].title==='窗口测试'"
      ) { [weak self] ok, error in
        guard let self else { return }
        guard ok as? Bool == true,
          (try? String(contentsOf: self.pointer, encoding: .utf8).trimmingCharacters(in: .newlines))
            == self.library?.path
        else {
          self.failed("切回原项目或恢复路径检查失败")
          return
        }
        print(
          "PASS desktop WebKit · project A → copy B → edit B → reject missing → reopen A · path + isolation"
        )
        fflush(stdout)
        NSApp.terminate(nil)
      }
      return
    }
    if library?.lastPathComponent == "验证副本" {
      web.evaluateJavaScript(
        "document.getElementById('projectName').textContent==='验证副本' && events.length===1 && events[0].total===1 && workspace.calendars.length===2"
      ) { [weak self] value, error in
        guard let self else { return }
        if value as? Bool != true {
          self.failed(error?.localizedDescription ?? "项目切换失败")
          return
        }
        self.web.callAsyncJavaScript(
          "const e=events[0]; const result=await api(eventPath(e.id)+'event',{title:'仅在副本中修改'});return result.title;",
          arguments: [:], in: nil, in: .page
        ) { result in
          guard case .success(let name) = result, name as? String == "仅在副本中修改" else {
            self.failed("修改副本失败")
            return
          }
          self.testingFailure = true
          self.switchProject(checkFolder.appendingPathComponent("无效项目"))
        }
      }
      return
    }
    web.callAsyncJavaScript(
      """
          const cal=await api('/project/calendar',{name:'研发'});
          const e=await api('/events',{title:'窗口测试',calendar:cal.id,date:ymd(new Date()),start:'10:00',end:'11:00'});
          const path=eventPath(e.id);
          await upload(path,new File(['meeting note'],'会议.txt'));
          const data=await api(path+'meeting');
          data.tasks.push({id:1,title:'新任务',origin:'我',owner:'我',state:'todo'});
          await api(path+'tasks',data);
          await reload(true);
          await select(e.id);
          if(!document.querySelector('#inspector').textContent.includes('会议.txt') ||
             !document.querySelector('#inspector').textContent.includes('新任务'))throw Error('Missing data');
          const input=document.querySelector('#quickNote');
          input.value='评审链接 https://example.org/review';
          input.dispatchEvent(new Event('input'));
          document.querySelector('#noteForm [data-level="5"]').click();
          await document.querySelector('#noteForm').onsubmit(new Event('submit'));
          const saved=await api(path+'meeting');
          if(!saved.files.some(f=>isQuickNote(f) && f.importance===5) || document.querySelector('#quickNote').value)
            throw Error('Sidebar note was not saved');
          return true;
      """, arguments: [:], in: nil, in: .page
    ) { [weak self] result in
      guard let self else { return }
      switch result {
      case .success:
        self.runProject(["projects", "copy", checkFolder.appendingPathComponent("验证副本").path])
      case .failure(let error): self.failed(String(describing: error))
      }
    }
  }
  private func checkPage() {
    web.evaluateJavaScript(
      "!!document.querySelector('.col') && document.querySelectorAll('.col').length === 7 && document.querySelector('#connection').textContent.includes('已连接')"
    ) { [weak self] result, error in
      guard let self else { return }
      if let error {
        self.failed(error.localizedDescription)
        return
      }
      if result as? Bool == true {
        self.checkWrite()
      } else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.checkPage() }
      }
    }
  }
}

@main
struct Boot {
  @MainActor static func main() {
    let app = NSApplication.shared
    let delegate = Desktop()
    app.delegate = delegate
    app.setActivationPolicy(CommandLine.arguments.contains("--self-check") ? .accessory : .regular)
    withExtendedLifetime(delegate) { app.run() }
  }
}
