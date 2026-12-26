// A lab for sound in a web view: one WKWebView, set up as an in-app browser has it, driven over HTTP from
// 127.0.0.1. One file for macOS and for the iPhone simulator, which shares the Mac's network.
//
//   POST /load?tap=1&mute=1&inline=1   body: address      a new web view (tap=1: media needs a tap)
//   POST /eval?gesture=0               body: JavaScript    an async function's body; answers {"ok":…} or {"error":…}
//   POST /tap?x=1&y=2                  a real click (macOS only; the simulator gets taps from the XCUITest)
//   GET  /shot                         PNG
//   GET  /log                          console, page errors, navigation
//   GET  /info · POST /quit
//
// Every request needs the header `X-Lab: 1`, so that no web page in another browser can use the bridge.

import Foundation
import Network
import AVFoundation
import WebKit

#if os(macOS)
import AppKit
typealias PlatformImage = NSImage
#else
import UIKit
typealias PlatformImage = UIImage
#endif

let env = ProcessInfo.processInfo.environment
let port = NWEndpoint.Port(rawValue: UInt16(env["LAB_PORT"] ?? "8765")!)!
let safariUserAgent = env["LAB_UA"]
let startScriptPath = env["LAB_START_SCRIPT"]

// MARK: - The web view

@MainActor
final class Lab: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
  static let shared = Lab()
  var webView: WKWebView?
  var logs: [[String: Any]] = []
  var pending: [String: (String) -> Void] = [:]
  var host: ((WKWebView) -> Void)?
  let size = CGSize(width: 393, height: 852)
  var options: [String: Bool] = [:]
  var background: [[String: Any]] = []

  func note(_ kind: String, _ text: String) {
    logs.append(["t": Date().timeIntervalSince1970, "kind": kind, "text": text])
  }

  static let consoleScript = """
  (() => {
    const send = (kind, text) => window.webkit.messageHandlers.lab.postMessage({ kind, text });
    const show = (value) => {
      if (value instanceof Error) return value.name + ": " + value.message + "\\n" + (value.stack || "");
      if (typeof value === "object" && value) { try { return JSON.stringify(value); } catch { return String(value); } }
      return String(value);
    };
    for (const level of ["log", "info", "warn", "error", "debug"]) {
      const original = console[level].bind(console);
      console[level] = (...args) => { send("console." + level, args.map(show).join(" ")); original(...args); };
    }
    addEventListener("error", (event) => {
      if (event.target && event.target !== window && event.target.tagName) {
        send("resource-error", event.target.tagName + " " + (event.target.currentSrc || event.target.src || event.target.href || ""));
      } else send("page-error", event.message + " @" + event.filename + ":" + event.lineno + " " + (event.error?.stack || ""));
    }, true);
    addEventListener("unhandledrejection", (event) => send("rejection", show(event.reason)));
  })();
  """

  func load(_ address: String, tap: Bool, mute: Bool, inline: Bool) {
    webView?.stopLoading()
    webView?.removeFromSuperview()
    webView?.configuration.userContentController.removeAllScriptMessageHandlers()

    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.mediaTypesRequiringUserActionForPlayback = tap ? .all : []
    #if os(iOS)
    config.allowsInlineMediaPlayback = inline
    #endif
    let content = config.userContentController
    content.add(self, name: "lab")
    content.addUserScript(WKUserScript(source: Self.consoleScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    if let path = startScriptPath, let source = try? String(contentsOfFile: path, encoding: .utf8) {
      content.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    let view = WKWebView(frame: CGRect(origin: .zero, size: size), configuration: config)
    view.navigationDelegate = self
    view.uiDelegate = self
    if let safariUserAgent { view.customUserAgent = safariUserAgent }
    var muted = false
    if mute {
      muted = Self.setPageMuted(view)
      if !muted {
        note("lab", "This web view can't be muted, so nothing is loaded.")
        return
      }
    }
    options = ["tap": tap, "muted": muted, "inline": inline]
    webView = view
    host?(view)
    note("lab", "load \(address) tap=\(tap) pageMuted=\(muted)")
    if let url = URL(string: address) { view.load(URLRequest(url: url)) }
  }

  /// What Safari's "Mute Tab" does. Of a private interface, so for a lab only.
  static func setPageMuted(_ view: WKWebView) -> Bool {
    let selector = NSSelectorFromString("_setPageMuted:")
    guard view.responds(to: selector), let method = class_getInstanceMethod(type(of: view), selector) else { return false }
    typealias SetMuted = @convention(c) (AnyObject, Selector, UInt) -> Void
    unsafeBitCast(method_getImplementation(method), to: SetMuted.self)(view, selector, 1)
    return mutedState(view) & 1 == 1
  }

  /// Read back from WebKit: 1 is "its sound is muted".
  static func mutedState(_ view: WKWebView) -> UInt {
    let selector = NSSelectorFromString("_mediaMutedState")
    guard view.responds(to: selector), let method = class_getInstanceMethod(type(of: view), selector) else { return 0 }
    typealias Get = @convention(c) (AnyObject, Selector) -> UInt
    return unsafeBitCast(method_getImplementation(method), to: Get.self)(view, selector)
  }

  func eval(_ body: String, gesture: Bool, done: @escaping (String) -> Void) {
    guard let webView else { return done("{\"error\":\"nothing is loaded\"}") }
    let id = UUID().uuidString
    pending[id] = done
    let script = """
    (async () => { \(body)
    })().then(
      (value) => window.webkit.messageHandlers.lab.postMessage({ id: "\(id)", result: JSON.stringify({ ok: value === undefined ? null : value }) }),
      (error) => window.webkit.messageHandlers.lab.postMessage({ id: "\(id)", result: JSON.stringify({ error: String(error), stack: String(error?.stack ?? "") }) })
    ); undefined;
    """
    let failed: (Error?) -> Void = { [weak self] error in
      guard let error else { return }
      let text = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription
      Task { @MainActor in self?.answer(id, Self.json(["error": text])) }
    }
    let silent = NSSelectorFromString("_evaluateJavaScriptWithoutUserGesture:completionHandler:")
    if !gesture, webView.responds(to: silent) {
      typealias Block = @convention(block) (Any?, Error?) -> Void
      let block: Block = { _, error in failed(error) }
      webView.perform(silent, with: script, with: block)
    } else {
      if !gesture { note("lab", "no way to run a script without a gesture here") }
      webView.evaluateJavaScript(script) { _, error in failed(error) }
    }
  }

  func answer(_ id: String, _ text: String) {
    pending.removeValue(forKey: id)?(text)
  }

  static func json(_ value: Any) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: value) else { return "null" }
    return String(decoding: data, as: UTF8.self)
  }

  func shot(_ done: @escaping (Data?) -> Void) {
    guard let webView else { return done(nil) }
    let config = WKSnapshotConfiguration()
    config.afterScreenUpdates = true
    webView.takeSnapshot(with: config) { image, _ in
      #if os(macOS)
      guard let tiff = image?.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff) else { return done(nil) }
      done(bitmap.representation(using: .png, properties: [:]))
      #else
      done(image?.pngData())
      #endif
    }
  }

  nonisolated func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    MainActor.assumeIsolated {
      guard let body = message.body as? [String: Any] else { return }
      if let id = body["id"] as? String {
        answer(id, body["result"] as? String ?? "null")
      } else {
        note(body["kind"] as? String ?? "?", body["text"] as? String ?? "")
      }
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { note("navigation", "finished \(webView.url?.absoluteString ?? "")") }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { note("navigation", "failed \(error)") }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { note("navigation", "failed \(error)") }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { note("navigation", "THE WEB CONTENT PROCESS ENDED") }
  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable () -> Void) {
    note("alert", message)
    completionHandler()
  }

  func info() -> [String: Any] {
    var pid = 0
    if let webView, webView.responds(to: NSSelectorFromString("_webProcessIdentifier")) {
      pid = (webView.value(forKey: "_webProcessIdentifier") as? Int) ?? 0
    }
    var gpu = 0
    if let webView, webView.responds(to: NSSelectorFromString("_gpuProcessIdentifier")) {
      gpu = (webView.value(forKey: "_gpuProcessIdentifier") as? Int) ?? 0
    }
    // Where the page starts in the window: a tap is given in the window's points.
    #if os(macOS)
    let origin = CGPoint.zero  // There /tap takes the page's own points.
    #else
    let origin = webView.map { $0.convert(CGPoint.zero, to: nil) } ?? .zero
    #endif
    return [
      "origin": [Double(origin.x), Double(origin.y)], "gpuProcess": gpu, "mutedState": webView.map { Int(Self.mutedState($0)) } ?? 0,
      "url": webView?.url?.absoluteString ?? "", "options": options, "webProcess": pid,
      "app": Int(ProcessInfo.processInfo.processIdentifier), "os": ProcessInfo.processInfo.operatingSystemVersionString,
      "webkit": Bundle(for: WKWebView.self).infoDictionary?["CFBundleVersion"] as? String ?? "",
    ]
  }
}

// MARK: - The bridge

struct Request {
  var method = "", path = ""
  var query: [String: String] = [:]
  var headers: [String: String] = [:]
  var body = Data()

  /// `nil` until all of it is there.
  init?(_ data: Data) {
    guard let end = data.range(of: Data("\r\n\r\n".utf8)) else { return nil }
    let lines = String(decoding: data[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
    let first = lines[0].split(separator: " ")
    guard first.count >= 2 else { return nil }
    method = String(first[0])
    let parts = URLComponents(string: String(first[1]))
    path = parts?.path ?? ""
    for item in parts?.queryItems ?? [] { query[item.name] = item.value ?? "" }
    for line in lines.dropFirst() {
      guard let colon = line.firstIndex(of: ":") else { continue }
      headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
    }
    let length = Int(headers["content-length"] ?? "0") ?? 0
    guard data.count >= end.upperBound + length else { return nil }
    body = data[end.upperBound..<(end.upperBound + length)]
  }
}

final class Bridge {
  let listener: NWListener

  init() throws {
    let parameters = NWParameters.tcp
    parameters.allowLocalEndpointReuse = true
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
    listener = try NWListener(using: parameters)
    listener.newConnectionHandler = { [weak self] connection in
      connection.start(queue: .main)
      self?.read(connection, Data())
    }
    listener.stateUpdateHandler = { print("bridge \($0)"); fflush(stdout) }
    listener.start(queue: .main)
  }

  func read(_ connection: NWConnection, _ before: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, isDone, error in
      let all = before + (data ?? Data())
      if let request = Request(all) {
        MainActor.assumeIsolated { self?.handle(request) { type, status, body in Self.send(connection, type, status, body) } }
      } else if isDone || error != nil {
        connection.cancel()
      } else {
        self?.read(connection, all)
      }
    }
  }

  static func send(_ connection: NWConnection, _ type: String, _ status: String, _ body: Data) {
    let head = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
    connection.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in connection.cancel() })
  }

  @MainActor
  func handle(_ request: Request, _ reply: @escaping (String, String, Data) -> Void) {
    let json = "application/json"
    guard request.headers["x-lab"] == "1" else { return reply("text/plain", "403 Forbidden", Data("X-Lab: 1 is missing\n".utf8)) }
    let lab = Lab.shared
    let text = String(decoding: request.body, as: UTF8.self)
    let on = { (name: String, fallback: Bool) in request.query[name].map { $0 == "1" } ?? fallback }
    switch request.path {
    case "/load":
      #if os(macOS)
      // Always, on somebody's own Mac. One page of our own may do without: all it can play is at -90 dBFS.
      let mute = text.trimmingCharacters(in: .whitespacesAndNewlines) != "http://localhost:8780/quiet.html" || on("mute", true)
      #else
      let mute = on("mute", false)
      #endif
      lab.load(text.trimmingCharacters(in: .whitespacesAndNewlines), tap: on("tap", true), mute: mute, inline: on("inline", true))
      reply(json, "200 OK", Data(Lab.json(lab.info()).utf8))
    case "/eval":
      lab.eval(text, gesture: on("gesture", false)) { reply(json, "200 OK", Data($0.utf8)) }
    case "/shot":
      lab.shot { data in data.map { reply("image/png", "200 OK", $0) } ?? reply("text/plain", "500 No picture", Data()) }
    case "/log":
      let since = Double(request.query["since"] ?? "0") ?? 0
      reply(json, "200 OK", Data(Lab.json(lab.logs.filter { ($0["t"] as! Double) > since }).utf8))
    case "/info":
      reply(json, "200 OK", Data(Lab.json(lab.info()).utf8))
    case "/tap":
      #if os(macOS)
      guard let x = Double(request.query["x"] ?? ""), let y = Double(request.query["y"] ?? "") else { return reply("text/plain", "400 Bad", Data()) }
      click(x, y)
      reply(json, "200 OK", Data("{\"ok\":true}".utf8))
      #else
      reply("text/plain", "501 Ask the XCUITest", Data())
      #endif
    case "/quit":
      reply(json, "200 OK", Data("{\"ok\":true}".utf8))
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { exit(0) }
    default:
      reply("text/plain", "404 Not Found", Data())
    }
  }

  #if os(macOS)
  /// A mouse click given to our own window alone: it needs no permission and moves nobody's pointer.
  @MainActor
  func click(_ x: Double, _ y: Double) {
    guard let window = labWindow, let view = Lab.shared.webView else { return }
    let point = view.convert(NSPoint(x: x, y: view.isFlipped ? y : view.bounds.height - y), to: nil)
    for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
      guard let event = NSEvent.mouseEvent(
        with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: type == .leftMouseDown ? 1 : 0
      ) else { continue }
      // Straight to the view: a window that isn't the key one swallows its first click.
      if type == .leftMouseDown { view.mouseDown(with: event) } else { view.mouseUp(with: event) }
    }
  }
  #endif
}

// MARK: - The app

#if os(macOS)
final class QuietWindow: NSWindow {
  override var canBecomeKey: Bool { true }
  override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

nonisolated(unsafe) var labWindow: QuietWindow?
nonisolated(unsafe) var bridge: Bridge?

@main
struct Main {
  @MainActor
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    // Out of every screen: nobody sees it, and it never takes the keyboard.
    let window = QuietWindow(
      contentRect: NSRect(x: -20000, y: -20000, width: 393, height: 852), styleMask: [.borderless], backing: .buffered, defer: false
    )
    window.isReleasedWhenClosed = false
    window.ignoresMouseEvents = true
    window.collectionBehavior = [.transient, .ignoresCycle, .stationary]
    labWindow = window
    Lab.shared.host = { view in
      // Else WebKit takes the page for hidden and slows its timers.
      let selector = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
      if view.responds(to: selector), let method = class_getInstanceMethod(type(of: view), selector) {
        typealias SetEnabled = @convention(c) (AnyObject, Selector, Bool) -> Void
        unsafeBitCast(method_getImplementation(method), to: SetEnabled.self)(view, selector, false)
      }
      window.contentView = view
      window.orderBack(nil)
    }
    let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep], reason: "lab")
    do { bridge = try Bridge() } catch { print("no bridge: \(error)"); exit(1) }
    app.run()
    _ = activity
  }
}
#else
nonisolated(unsafe) var bridge: Bridge?

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    do { bridge = try Bridge() } catch { print("no bridge: \(error)") }
    // As a music player says it: it plays on in the background, and stops when another app plays.
    try? AVAudioSession.sharedInstance().setCategory(.playback)
    try? AVAudioSession.sharedInstance().setActive(true)
    return true
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    let controller = UIViewController()
    controller.view.backgroundColor = .white
    window.rootViewController = controller
    window.makeKeyAndVisible()
    self.window = window
    Lab.shared.host = { view in
      view.translatesAutoresizingMaskIntoConstraints = false
      controller.view.addSubview(view)
      let safe = controller.view.safeAreaLayoutGuide
      NSLayoutConstraint.activate([
        view.topAnchor.constraint(equalTo: safe.topAnchor), view.bottomAnchor.constraint(equalTo: controller.view.bottomAnchor),
        view.leadingAnchor.constraint(equalTo: safe.leadingAnchor), view.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      ])
    }
  }

  func sceneDidEnterBackground(_ scene: UIScene) { Lab.shared.note("app", "background") }
  func sceneWillEnterForeground(_ scene: UIScene) { Lab.shared.note("app", "foreground") }
}
#endif
