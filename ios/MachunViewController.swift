import UIKit
import WebKit

@MainActor
final class MachunViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private let webView: WKWebView
    private let exporter = MachunFileExporter()
    private static let interfaceBackground = UIColor(red: 245 / 255, green: 247 / 255, blue: 252 / 255, alpha: 1)

    init(services: MachunNativeServices) {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.setURLSchemeHandler(MachunAssetHandler(covers: services.covers), forURLScheme: "machun")
        let bridge = MachunBridge(services: services)
        configuration.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "machun")
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init(nibName: nil, bundle: nil)
        bridge.exporter = exporter
        exporter.presenter = self
    }

    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.interfaceBackground
        webView.backgroundColor = Self.interfaceBackground
        webView.underPageBackgroundColor = Self.interfaceBackground
        webView.isOpaque = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        let area = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: area.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: area.trailingAnchor),
            webView.topAnchor.constraint(equalTo: area.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])
        loadWorkspace()
    }

    private func loadWorkspace() {
        webView.load(URLRequest(url: MachunAssetHandler.origin))
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if MachunAssetHandler.isLocal(url) {
            if action.targetFrame == nil {
                webView.load(action.request)
                return .cancel
            }
            return .allow
        }
        if action.navigationType == .linkActivated, MachunAssetHandler.isLocal(action.sourceFrame.request.url) {
            openExternalLink(url)
        }
        return .cancel
    }

    private func openExternalLink(_ url: URL) {
        guard url.scheme == "https",
              let host = url.host, ["maimai.lxns.net", "assets2.lxns.net"].contains(host),
              url.user == nil, url.password == nil, url.port == nil else { return }
        UIApplication.shared.open(url)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadWorkspace()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled, presentedViewController == nil else { return }
        let alert = UIAlertController(title: "无法打开工作台", message: nil, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "重试", style: .default) { [weak self] _ in self?.loadWorkspace() })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable () -> Void) {
        guard canDisplayPrompt(from: frame) else { completionHandler(); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable (Bool) -> Void) {
        guard canDisplayPrompt(from: frame) else { completionHandler(false); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    private func canDisplayPrompt(from frame: WKFrameInfo) -> Bool {
        frame.isMainFrame && MachunAssetHandler.isLocal(frame.request.url) && presentedViewController == nil
    }
}

@MainActor
private final class MachunBridge: NSObject, WKScriptMessageHandlerWithReply {
    let services: MachunNativeServices
    weak var exporter: MachunFileExporter?

    init(services: MachunNativeServices) { self.services = services }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, MachunAssetHandler.isLocal(message.frameInfo.request.url),
              let body = message.body as? [String: Any],
              let operation = body["operation"] as? String,
              let params = body["params"] as? [String: Any] else {
            return (nil, "无效的应用请求。")
        }
        do {
            if operation == "file.export" {
                guard let exporter else { return (nil, "文件导出不可用。") }
                return (try await exporter.export(params), nil)
            }
            return (try await services.perform(operation: operation, params: params), nil)
        } catch {
            return (nil, error.localizedDescription)
        }
    }
}
