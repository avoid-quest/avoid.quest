// A finger for the shell: real taps, Home and pictures of the whole screen, over HTTP on 127.0.0.1:8766.
//   /tap?x=1&y=2 (the window's points) · /home · /front · /state · /shot · /quit    each with the header `X-Lab: 1`
import Network
import XCTest

final class Taps: XCTestCase {
  func testServe() throws {
    let app = XCUIApplication()
    for (key, value) in ProcessInfo.processInfo.environment where key.hasPrefix("LAB_") { app.launchEnvironment[key] = value }
    app.launch()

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
      var body = Data("{\"ok\":true}".utf8)
      switch path {
      case "/tap":
        let at = CGVector(dx: Double(query["x"] ?? "") ?? 0, dy: Double(query["y"] ?? "") ?? 0)
        app.coordinate(withNormalizedOffset: .zero).withOffset(at).tap()
      case "/home": XCUIDevice.shared.press(.home)
      case "/front": app.activate()
      case "/state": body = Data("{\"ok\":\(app.state.rawValue)}".utf8)
      case "/shot": body = XCUIScreen.main.screenshot().pngRepresentation
      case "/quit": isDone = true
      default: body = Data("{\"error\":\"no such thing\"}".utf8)
      }
      let head = "HTTP/1.1 200 OK\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
      connection.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in connection.cancel() })
    }
    RunLoop.main.run(until: Date().addingTimeInterval(0.3))
  }
}
