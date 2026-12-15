import Foundation
import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let screen = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: screen)
        window.rootViewController = GameViewController()
        self.window = window
        window.makeKeyAndVisible()
    }

    func sceneWillResignActive(_ scene: UIScene) {
        (window?.rootViewController as? GameViewController)?.releaseControls()
    }
}

// Serve static resources from the signed application, including match
// logic for Quick Play. No listener, filesystem URL or device JS bridge.
final class GameAssets: NSObject, WKURLSchemeHandler {
    static let scheme = "beezers"
    static let host = "app.beezers.io"
    static let home = URL(string: "\(scheme)://\(host)/index.html")!
    private let root = Bundle.main.bundleURL.appendingPathComponent("Game", isDirectory: true)
    private let types = [
        "html": "text/html", "js": "text/javascript", "css": "text/css",
        "svg": "image/svg+xml", "wav": "audio/wav", "webp": "image/webp", "png": "image/png",
        "bin": "application/octet-stream", "woff": "font/woff", "woff2": "font/woff2",
        "txt": "text/plain",
    ]

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, url.scheme == Self.scheme, url.host == Self.host,
              url.port == nil, url.user == nil, url.password == nil,
              urlSchemeTask.request.httpMethod == "GET", let type = types[url.pathExtension],
              url.path.range(of: #"^/[a-zA-Z0-9_./-]+$"#, options: .regularExpression) != nil,
              !url.path.contains(".."), !url.path.contains("//") else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }
        let file = root.appendingPathComponent(String(url.path.dropFirst())).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/") else {
            urlSchemeTask.didFailWithError(URLError(.noPermissionsToReadFile))
            return
        }
        do {
            let data = try Data(contentsOf: file, options: .mappedIfSafe)
            let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": type, "Content-Length": String(data.count),
                               "Access-Control-Allow-Origin": "\(Self.scheme)://\(Self.host)",
                               "Cache-Control": "no-store"])
            guard let response else { throw URLError(.badServerResponse) }
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } catch {
            urlSchemeTask.didFailWithError(error)
        }
    }

    // Delivery is synchronous and finishes in the start callback.
    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

final class GameViewController: UIViewController, WKNavigationDelegate {
    private var arena: WKWebView!
    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { [.left, .right, .bottom] }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .landscape }

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(GameAssets(), forURLScheme: GameAssets.scheme)
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        view.backgroundColor = UIColor(red: 0.045, green: 0.10, blue: 0.14, alpha: 1)
        let web = WKWebView(frame: .zero, configuration: config)
        arena = web
        web.isOpaque = false
        web.backgroundColor = view.backgroundColor
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.scrollView.isScrollEnabled = false
        web.allowsLinkPreview = false
        web.navigationDelegate = self
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
        ])
        web.load(URLRequest(url: GameAssets.home))
    }

    func releaseControls() {
        arena?.evaluateJavaScript("window.dispatchEvent(new Event('blur'))", completionHandler: nil)
        arena?.pauseAllMediaPlayback(completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url == GameAssets.home && action.targetFrame?.isMainFrame == true
                        ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url: GameAssets.home))
    }

    #if DEBUG && targetEnvironment(simulator)
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if ProcessInfo.processInfo.arguments.contains("--smoke") { probe(0) }
    }

    private func probe(_ attempt: Int) {
        let script = """
        (() => {
          const b = document.querySelector('.home .go')
          if (b && !window.__started) {
            window.__started = true
            window.__issues = []
            addEventListener('error', e => window.__issues.push(e.message))
            addEventListener('unhandledrejection', e => window.__issues.push(String(e.reason)))
            b.click()
          }
          // Wait for compositing. The HUD can mount while WebKit is still
          // presenting the last menu frame on a cold simulator.
          const pad = document.querySelector('.touch-play .stick')
          const time = document.querySelector('.field-timer strong')?.textContent
          if (!window.__entered && pad?.getBoundingClientRect().width && document.querySelector('#world')?.width > 1) {
            window.__entered = performance.now()
            window.__time = time
            requestAnimationFrame(() => requestAnimationFrame(() => { window.__painted = true }))
          }
          // Confirm that the input channel reached the worker. A mounted
          // HUD alone is insufficient if the clock never started moving.
          if (window.__painted && time && window.__time !== time &&
              !document.querySelector('[role=dialog]') && !document.querySelector('.field-timer .late')) {
            window.__progress = window.__progress || time
            if (performance.now() - window.__entered > 33000 && window.__progress !== time) return 'ARENA_READY'
          }
          const flags = [!!pad, !!window.__painted, time, window.__progress].join('/')
          return [location.origin, flags, ...(window.__issues || []), document.body.innerText.replace(/\\s+/g,' ')]
            .join(' ').slice(0,480)
        })()
        """
        arena.evaluateJavaScript(script) { [weak self] result, error in
            let state = result as? String ?? error?.localizedDescription ?? "..."
            let dest = URL.documentsDirectory.appendingPathComponent("probe.txt")
            try? Data(state.utf8).write(to: dest, options: .atomic)
            if state != "ARENA_READY" && attempt < 150 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    self?.probe(attempt + 1)
                }
            }
        }
    }
    #endif
}
