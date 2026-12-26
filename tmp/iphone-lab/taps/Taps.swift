// A finger for the shell: real taps, keys, turns and pictures of the whole screen, over HTTP on 127.0.0.1:8766, in any app.
//   ?app=safari | lab | springboard (the default, for the screen's own points) | a bundle identifier
//   /tap?x&y  /hold?x&y&s  /drag?x&y&x2&y2&s  /press?label&part=1&type&index&wait  /frame?label…  /tree  /type?text  /state
//   /home  /front  /launch  /end  /lock  /turn?to=left|right|up  /shot  /quit      each with the header `X-Lab: 1`
import Network
import XCTest

final class Taps: XCTestCase {
  func testServe() throws {
    continueAfterFailure = true
    let kinds: [String: XCUIElement.ElementType] = ["button": .button, "link": .link, "text": .staticText, "field": .textField, "key": .key, "switch": .switch, "web": .webView, "cell": .cell, "image": .image, "other": .other, "icon": .icon, "keyboard": .keyboard, "window": .window]
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    let lab = XCUIApplication()
    for (key, value) in ProcessInfo.processInfo.environment where key.hasPrefix("LAB_") { lab.launchEnvironment[key] = value }
    func app(_ query: [String: String]) -> XCUIApplication {
      switch query["app"] ?? "springboard" {
      case "springboard": return springboard
      case "safari": return safari
      case "lab": return lab
      default: return XCUIApplication(bundleIdentifier: query["app"]!)
      }
    }
    func number(_ query: [String: String], _ name: String, _ fallback: Double = 0) -> Double { Double(query[name] ?? "") ?? fallback }
    func point(_ query: [String: String], _ x: String, _ y: String) -> XCUICoordinate {
      app(query).coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: number(query, x), dy: number(query, y)))
    }
    func element(_ query: [String: String]) -> XCUIElement {
      let label = query["label"] ?? ""
      let all = app(query).descendants(matching: kinds[query["type"] ?? ""] ?? .any)
      if label.isEmpty { return all.element(boundBy: Int(number(query, "index"))) }
      let format = query["part"] == "1" ? "label CONTAINS[c] %@ OR identifier CONTAINS[c] %@" : "label ==[c] %@ OR identifier ==[c] %@"
      return all.matching(NSPredicate(format: format, label, label)).element(boundBy: Int(number(query, "index")))
    }
    func json(_ value: Any) -> Data { (try? JSONSerialization.data(withJSONObject: value)) ?? Data("null".utf8) }
    func box(_ frame: CGRect) -> [String: Double] { ["x": Double(frame.minX), "y": Double(frame.minY), "w": Double(frame.width), "h": Double(frame.height)] }

    var jobs: [(String, [String: String], NWConnection)] = []
    let parameters = NWParameters.tcp
    parameters.allowLocalEndpointReuse = true
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: 8766)
    let listener = try NWListener(using: parameters)
    listener.newConnectionHandler = { connection in
      connection.start(queue: .main)
      connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, _, _ in
        let head = String(decoding: data ?? Data(), as: UTF8.self)
        let target = head.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
        guard head.lowercased().contains("x-lab: 1") else { return connection.cancel() }
        let parts = URLComponents(string: target)
        var query: [String: String] = [:]
        for item in parts?.queryItems ?? [] { query[item.name] = item.value }
        jobs.append((parts?.path ?? "/", query, connection))
      }
    }
    listener.start(queue: .main)

    var isDone = false
    while !isDone {
      RunLoop.main.run(until: Date().addingTimeInterval(0.02))
      guard !jobs.isEmpty else { continue }
      let (path, query, connection) = jobs.removeFirst()
      var body = json(["ok": true])
      switch path {
      case "/tap": point(query, "x", "y").tap()
      case "/hold": point(query, "x", "y").press(forDuration: number(query, "s", 1))
      case "/drag": point(query, "x", "y").press(forDuration: number(query, "s", 0.05), thenDragTo: point(query, "x2", "y2"))
      case "/press":
        let found = element(query)
        if found.waitForExistence(timeout: number(query, "wait", 5)) {
          // Read before the tap: what a tap closes can't be asked any more.
          body = json(["ok": true, "label": found.label, "frame": box(found.frame)] as [String: Any])
          found.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        } else { body = json(["error": "not there"]) }
      case "/frame":
        let found = element(query)
        body = found.waitForExistence(timeout: number(query, "wait", 3)) ? json(["ok": true, "label": found.label, "enabled": found.isEnabled, "value": found.value as? String ?? "", "frame": box(found.frame)] as [String: Any]) : json(["error": "not there"])
      case "/tree": body = Data(app(query).debugDescription.utf8)
      case "/type":
        // Without a keyboard, XCTest ends the whole test.
        if app(query).keyboards.firstMatch.waitForExistence(timeout: 2) { app(query).typeText(query["text"] ?? "") } else { body = json(["error": "no keyboard"]) }
      case "/state": body = json(["ok": app(query).state.rawValue])
      case "/home": XCUIDevice.shared.press(.home)
      case "/front": app(query).activate()
      case "/launch": app(query).launch()
      case "/end": app(query).terminate()
      case "/lock": XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
      case "/turn":
        switch query["to"] ?? "up" {
        case "left": XCUIDevice.shared.orientation = .landscapeLeft
        case "right": XCUIDevice.shared.orientation = .landscapeRight
        default: XCUIDevice.shared.orientation = .portrait
        }
      case "/shot": body = XCUIScreen.main.screenshot().pngRepresentation
      case "/quit": isDone = true
      default: body = json(["error": "no such thing"])
      }
      let head = "HTTP/1.1 200 OK\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
      connection.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in connection.cancel() })
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.3))
  }
}
