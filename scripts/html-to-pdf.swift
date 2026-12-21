// Renders an HTML file to a paginated A4 PDF with the system's WebKit.
// Used for docs/pattern-analysis.pdf:
//   swift scripts/html-to-pdf.swift docs/pattern-analysis.html docs/pattern-analysis.pdf
import AppKit
import WebKit

let args = CommandLine.arguments
guard args.count == 3 else { print("usage: html-to-pdf.swift in.html out.pdf"); exit(1) }
let input = URL(fileURLWithPath: args[1]).standardizedFileURL
let output = URL(fileURLWithPath: args[2]).standardizedFileURL

class Delegate: NSObject, WKNavigationDelegate {
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    let info = NSPrintInfo()
    info.paperSize = NSSize(width: 595.28, height: 841.89)   // A4 in points
    info.topMargin = 0; info.bottomMargin = 0; info.leftMargin = 0; info.rightMargin = 0
    info.horizontalPagination = .fit
    info.verticalPagination = .automatic
    info.isHorizontallyCentered = false
    info.isVerticallyCentered = false
    info.jobDisposition = .save
    info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = output
    let op = webView.printOperation(with: info)
    op.showsPrintPanel = false
    op.showsProgressPanel = false
    op.view?.frame = webView.bounds
    op.runModal(for: window, delegate: self, didRun: #selector(done), contextInfo: nil)
  }
  @objc func done() { print("wrote " + output.path); exit(0) }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 794, height: 1123), styleMask: [.borderless], backing: .buffered, defer: false)
let web = WKWebView(frame: window.contentView!.bounds)
window.contentView!.addSubview(web)
let delegate = Delegate()
web.navigationDelegate = delegate
web.loadFileURL(input, allowingReadAccessTo: input.deletingLastPathComponent())
DispatchQueue.main.asyncAfter(deadline: .now() + 60) { print("timed out"); exit(2) }
app.run()
