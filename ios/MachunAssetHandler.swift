import Foundation
import WebKit

@MainActor
final class MachunAssetHandler: NSObject, WKURLSchemeHandler {
    static let origin = URL(string: "machun://app/")!
    private let covers: MachunCoverStore
    private let root = Bundle.main.resourceURL!.appendingPathComponent("www", isDirectory: true)
    private var coverRequests: [ObjectIdentifier: Task<Void, Never>] = [:]

    init(covers: MachunCoverStore) { self.covers = covers }

    static func isLocal(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == "machun" && url.host == "app"
            && url.user == nil && url.password == nil && url.port == nil
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url, Self.isLocal(url),
              let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath.removingPercentEncoding,
              !path.contains("\\"), !path.utf8.contains(0) else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let components = path.split(separator: "/", omittingEmptySubsequences: true)
        guard components.allSatisfy({ $0 != "." && $0 != ".." }) else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        if let filename = components.last, components.count == 3,
           components[0] == "api", components[1] == "covers",
           filename.range(of: #"^[0-9]+\.png$"#, options: .regularExpression) != nil {
            let key = ObjectIdentifier(task)
            coverRequests[key] = Task { [weak self] in
                guard let self else { return }
                do {
                    let data = try await covers.image(filename: String(filename))
                    guard coverRequests.removeValue(forKey: key) != nil else { return }
                    send(data, mime: "image/png", url: url, to: task)
                } catch {
                    guard coverRequests.removeValue(forKey: key) != nil else { return }
                    task.didFailWithError(URLError(.resourceUnavailable))
                }
            }
            return
        }

        let relative = components.isEmpty ? "index.html" : components.joined(separator: "/")
        let asset = root.appendingPathComponent(relative).resolvingSymlinksInPath()
        guard asset.path.hasPrefix(root.resolvingSymlinksInPath().path + "/"),
              let mime = Self.mimeTypes[asset.pathExtension.lowercased()],
              let data = try? Data(contentsOf: asset, options: .mappedIfSafe) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        send(data, mime: mime, url: url, to: task)
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        coverRequests.removeValue(forKey: ObjectIdentifier(task))?.cancel()
    }

    private func send(_ data: Data, mime: String, url: URL, to task: any WKURLSchemeTask) {
        var headers = [
            "Content-Type": mime,
            "Content-Length": String(data.count),
            "Access-Control-Allow-Origin": "*",
            "X-Content-Type-Options": "nosniff",
        ]
        if mime.hasPrefix("text/html") {
            headers["Content-Security-Policy"] = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://assets2.lxns.net; base-uri 'none'; form-action 'none'"
        }
        guard let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) else {
            task.didFailWithError(URLError(.badServerResponse))
            return
        }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    private static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
        "json": "application/json", "png": "image/png", "jpeg": "image/jpeg", "jpg": "image/jpeg",
        "svg": "image/svg+xml", "webp": "image/webp", "woff2": "font/woff2",
    ]
}
