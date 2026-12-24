import Foundation
import UIKit
import WebKit
import StoreKit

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
        "svg": "image/svg+xml", "wav": "audio/wav", "webp": "image/webp", "png": "image/png", "jpg": "image/jpeg",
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

final class GameViewController: UIViewController, WKNavigationDelegate, SKStoreProductViewControllerDelegate {
    private var checkedStore = false
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !checkedStore else { return }
        checkedStore = true
        Task { [weak self] in
            guard let update = await AppStoreUpdate.check(), let self,
                  self.view.window != nil, self.presentedViewController == nil else { return }
            // Don't cover an active match if the storefront was slow to answer.
            let idle = try? await self.arena.evaluateJavaScript("!document.querySelector('.hud, .scrim')")
            guard idle as? Bool == true, self.view.window != nil,
                  self.presentedViewController == nil else { return }
            let alert = UIAlertController(title: "Beezers \(update.version) is available",
                message: "Get the latest version from the App Store? Your settings will be kept.",
                preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Later", style: .cancel))
            alert.addAction(UIAlertAction(title: "Update now", style: .default) { [weak self] _ in
                self?.openStore(update.trackId)
            })
            self.present(alert, animated: true)
        }
    }

    private func openStore(_ id: Int) {
        let store = SKStoreProductViewController()
        store.delegate = self
        let parameters: [String: Any] = [SKStoreProductParameterITunesItemIdentifier: NSNumber(value: id)]
        store.loadProduct(withParameters: parameters) { [weak self] loaded, _ in
            guard let self, self.view.window != nil else { return }
            if loaded && self.presentedViewController == nil {
                self.present(store, animated: true)
            } else if let url = URL(string: "https://apps.apple.com/app/id\(id)") {
                UIApplication.shared.open(url)
            }
        }
    }

    func productViewControllerDidFinish(_ viewController: SKStoreProductViewController) {
        viewController.dismiss(animated: true)
    }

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
          // Quick Play is untimed. Enter through the real spawn button and
          // wait for the worker to acknowledge the request with live controls.
          const spawn = document.querySelector('.respawn')
          if (spawn?.closest('.spawn')) window.__spawned = true
          spawn?.click()
          const pad = document.querySelector('.touch-play .stick')
          const playing = window.__spawned && pad?.getBoundingClientRect().width &&
            document.querySelector('#world')?.width > 1 && !document.querySelector('[role=dialog]') &&
            !!document.querySelector('.field-timer span:not(.late)')
          if (playing && !window.__entered) window.__entered = performance.now()
          // A stalled worker marks the HUD late after 1.6 s. Require a fresh
          // paint after the cold launch window, including after a respawn.
          if (playing && performance.now() - window.__entered > 33000) {
            if (window.__painted === pad) return 'ARENA_READY'
            requestAnimationFrame(() => requestAnimationFrame(() => { window.__painted = pad }))
          }
          const flags = [!!window.__spawned, !!pad, !!playing, !!window.__painted].join('/')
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
// Ask Apple's public catalog about the signed bundle. An unpublished app or
// unavailable storefront must never turn a normal launch into an error.
private struct AppStoreUpdate: Decodable {
    struct Lookup: Decodable { let results: [AppStoreUpdate] }
    let bundleId: String
    let trackId: Int
    let version: String
    let minimumOsVersion: String

    static func newer(_ candidate: String, than installed: String) -> Bool {
        func components(_ value: String) -> [Int]? {
            let parts = value.split(separator: ".", omittingEmptySubsequences: false)
            guard (1...3).contains(parts.count),
                  parts.allSatisfy({ !$0.isEmpty && $0.count < 9 && $0.allSatisfy { $0.isASCII && $0.isNumber } })
                  else { return nil }
            return parts.compactMap { Int($0) } + Array(repeating: 0, count: 3 - parts.count)
        }
        guard let a = components(candidate), let b = components(installed) else { return false }
        return b.lexicographicallyPrecedes(a)
    }

    @MainActor static func check() async -> AppStoreUpdate? {
        guard let id = Bundle.main.bundleIdentifier,
              let current = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
              var endpoint = URLComponents(string: "https://itunes.apple.com/lookup") else { return nil }
        var params = [URLQueryItem(name: "bundleId", value: id), URLQueryItem(name: "entity", value: "software")]
        if let region = Locale.current.region?.identifier, region.count == 2 {
            params.append(URLQueryItem(name: "country", value: region))
        }
        endpoint.queryItems = params
        guard let url = endpoint.url else { return nil }
        let session = URLSession(configuration: .ephemeral)
        defer { session.finishTasksAndInvalidate() }
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)
        guard let (data, response) = try? await session.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200, data.count <= 1_048_576,
              let result = try? JSONDecoder().decode(Lookup.self, from: data) else { return nil }
        return result.results.first {
            $0.bundleId == id && $0.trackId > 0 && newer($0.version, than: current)
                && !newer($0.minimumOsVersion, than: UIDevice.current.systemVersion)
        }
    }
}
