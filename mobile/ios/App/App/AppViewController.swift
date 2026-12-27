import Capacitor
import UIKit

/// The app's one screen. A plugin that lives in the app rather than a package has to be registered here.
class AppViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(AuthPlugin())
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // The page draws under the clock and scrolls its own lists.
        webView?.scrollView.contentInsetAdjustmentBehavior = .never
        webView?.scrollView.bounces = false
    }
}
