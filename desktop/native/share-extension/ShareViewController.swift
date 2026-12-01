// The Mac app's Share extension (docs/decisions/20261130-mac-share-extension.md): Share → <app> in Finder, Photos,
// Safari or any app with the share menu. It draws nothing of its own: it copies what came into the App Group container
// the app shares with it (build.sh writes the group and the link scheme into config.swift) and opens
// `<scheme>://share-in?id=<id>`. The running app (desktop/src/common/share-in.ts) moves the copy into its own data
// folder, checks it again and shows the team page's share sheet, the same one the phone shows.
// On disk the files are named 0, 1, 2… (never the name the sharing app gave); share.json, written last, names them,
// with their types and sizes, the links and text, and what was left out. The phone's limits: 20 files, 50 MiB a file,
// 200 MiB together. Shares older than 30 minutes that the app never took are deleted here at the next share.
import Cocoa
import UniformTypeIdentifiers

let maxFiles = 20
let maxFileBytes: Int64 = 50 * 1024 * 1024
let maxTotalBytes: Int64 = 200 * 1024 * 1024
let maxTextChars = 4_000
let keepSeconds: TimeInterval = 30 * 60

struct SharedFile: Codable { let name: String; let type: String; let size: Int64 }
struct Manifest: Codable {
  let v: Int
  let id: String
  let createdAt: Int64
  let files: [SharedFile]
  let text: String?
  let leftOut: [String]
}

/// One share being copied: everything runs on one serial queue, one item after another (the order the person picked).
final class Collector {
  let dir: URL
  var files: [SharedFile] = []
  var texts: [String] = []
  var leftOut: [String] = []
  var total: Int64 = 0
  /// set when an item did not come in time: its late answer changes nothing
  var closed = false
  init(dir: URL) { self.dir = dir }

  func leave(_ name: String) { if !closed { leftOut.append(String(name.prefix(200))) } }

  /// a copy of a file the sharing app gave (a Finder file, a photo's export): regular files only, within the limits
  func add(file src: URL, name rawName: String?, type typeId: String?) {
    if closed { return }
    let name = (rawName?.isEmpty == false ? rawName! : src.lastPathComponent)
    let scoped = src.startAccessingSecurityScopedResource()
    defer { if scoped { src.stopAccessingSecurityScopedResource() } }
    let real = src.resolvingSymlinksInPath()
    guard let vals = try? real.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]), vals.isRegularFile == true else { return leave(name) }
    let size = Int64(vals.fileSize ?? 0)
    if files.count >= maxFiles || size > maxFileBytes || total + size > maxTotalBytes { return leave(name) }
    let dst = dir.appendingPathComponent(String(files.count), isDirectory: false)
    // a copy that failed half-way leaves nothing behind for the next file's number
    try? FileManager.default.removeItem(at: dst)
    do { try FileManager.default.copyItem(at: real, to: dst) } catch {
      try? FileManager.default.removeItem(at: dst)
      return leave(name)
    }
    // the size of the copy, not what the sharing app said
    let copied = Int64((try? dst.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? -1)
    if copied < 0 || copied > maxFileBytes || total + copied > maxTotalBytes {
      try? FileManager.default.removeItem(at: dst)
      return leave(name)
    }
    if closed { try? FileManager.default.removeItem(at: dst); return }
    total += copied
    files.append(SharedFile(name: String(name.prefix(255)), type: mime(name: name, typeId: typeId), size: copied))
  }

  func add(text: String) {
    if closed { return }
    let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if !t.isEmpty && !texts.contains(t) { texts.append(t) }
  }

  func mime(name: String, typeId: String?) -> String {
    let ext = (name as NSString).pathExtension
    if !ext.isEmpty, let m = UTType(filenameExtension: ext)?.preferredMIMEType { return m }
    if let id = typeId, let m = UTType(id)?.preferredMIMEType { return m }
    return "application/octet-stream"
  }

  func manifest(id: String) -> Manifest {
    var text = texts.joined(separator: "\n")
    if text.count > maxTextChars { text = String(text.prefix(maxTextChars)) }
    return Manifest(v: 1, id: id, createdAt: Int64(Date().timeIntervalSince1970 * 1000), files: files, text: text.isEmpty ? nil : text, leftOut: leftOut)
  }
}

@objc(ShareViewController)
final class ShareViewController: NSViewController {
  private var started = false
  private let queue = DispatchQueue(label: "share-in")

  override var nibName: NSNib.Name? { nil }
  override func loadView() { view = NSView(frame: NSRect(x: 0, y: 0, width: 1, height: 1)) }

  override func viewDidAppear() {
    super.viewDidAppear()
    if started { return }
    started = true
    let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
    queue.async { self.run(items) }
  }

  /// the app opens with the link; when nothing answers it (no app), the share menu says it did not work
  private func finish(_ link: URL?) {
    DispatchQueue.main.async {
      if let link, NSWorkspace.shared.open(link) { self.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil) }
      else { self.extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError)) }
    }
  }

  private func run(_ items: [NSExtensionItem]) {
    guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else { return finish(nil) }
    let root = group.appendingPathComponent("share-in", isDirectory: true)
    clean(root)
    let id = UUID().uuidString.lowercased()
    let dir = root.appendingPathComponent(id, isDirectory: true)
    do { try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) } catch { return finish(nil) }
    let c = Collector(dir: dir)
    for item in items {
      for provider in item.attachments ?? [] { take(provider, into: c) }
    }
    if c.files.isEmpty && c.texts.isEmpty && c.leftOut.isEmpty {
      try? FileManager.default.removeItem(at: dir)
      return finish(nil)
    }
    do {
      let data = try JSONEncoder().encode(c.manifest(id: id))
      let tmp = dir.appendingPathComponent("share.json.tmp")
      try data.write(to: tmp, options: .atomic)
      try FileManager.default.moveItem(at: tmp, to: dir.appendingPathComponent("share.json"))
    } catch {
      try? FileManager.default.removeItem(at: dir)
      return finish(nil)
    }
    finish(URL(string: "\(linkScheme)://share-in?id=\(id)"))
  }

  /// one attachment, waited for before the next: a file (Finder), a link (Safari), a text, or anything else the sharing
  /// app can give as a file (a photo from Photos)
  private func take(_ p: NSItemProvider, into c: Collector) {
    let wait = DispatchSemaphore(value: 0)
    let name = p.suggestedName
    if p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
      p.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, _ in
        if let u = Self.url(item), u.isFileURL { c.add(file: u, name: nil, type: nil) } else { c.leave(name ?? "file") }
        wait.signal()
      }
    } else if p.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      p.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { item, _ in
        if let u = Self.url(item) {
          if u.isFileURL { c.add(file: u, name: nil, type: nil) } else { c.add(text: u.absoluteString) }
        }
        wait.signal()
      }
    } else if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
      p.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { item, _ in
        if let s = item as? String { c.add(text: s) }
        else if let a = item as? NSAttributedString { c.add(text: a.string) }
        else if let d = item as? Data, let s = String(data: d, encoding: .utf8) { c.add(text: s) }
        wait.signal()
      }
    } else if let typeId = p.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .data) == true }) {
      p.loadFileRepresentation(forTypeIdentifier: typeId) { u, _ in
        // the file lives only while this runs: copied here
        if let u {
          var n = name ?? u.lastPathComponent
          if (n as NSString).pathExtension.isEmpty, let ext = UTType(typeId)?.preferredFilenameExtension { n += ".\(ext)" }
          c.add(file: u, name: n, type: typeId)
        } else { c.leave(name ?? "file") }
        wait.signal()
      }
    } else {
      return
    }
    // a sharing app that never answers (an export that hangs) does not hold the share menu: what came so far goes
    if wait.wait(timeout: .now() + 120) == .timedOut {
      c.leave(name ?? "file")
      c.closed = true
    }
  }

  private static func url(_ item: NSSecureCoding?) -> URL? {
    if let u = item as? URL { return u }
    if let u = item as? NSURL { return u as URL }
    if let d = item as? Data { return URL(dataRepresentation: d, relativeTo: nil) }
    if let s = item as? String { return URL(string: s) }
    return nil
  }

  /// shares the app never took (it was not running, or the person did not sign in for long): gone after 30 minutes
  private func clean(_ root: URL) {
    let fm = FileManager.default
    guard let names = try? fm.contentsOfDirectory(atPath: root.path) else { return }
    for n in names {
      let u = root.appendingPathComponent(n)
      let made = (try? fm.attributesOfItem(atPath: u.path)[.creationDate] as? Date) ?? .distantPast
      if Date().timeIntervalSince(made) > keepSeconds { try? fm.removeItem(at: u) }
    }
  }
}
