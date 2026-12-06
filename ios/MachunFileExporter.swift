import Foundation
import QuickLook
import UIKit

@MainActor
final class MachunFileExporter: NSObject, UIDocumentPickerDelegate, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    weak var presenter: UIViewController?
    private var file: URL?
    private var pending: CheckedContinuation<String, any Error>?

    func export(_ params: [String: Any]) async throws -> String {
        guard let presenter, presenter.viewIfLoaded?.window != nil,
              presenter.presentedViewController == nil, pending == nil else {
            throw ExportError.busy
        }
        guard let filename = params["filename"] as? String,
              !filename.isEmpty, filename.utf8.count <= 200,
              filename.first != ".", !filename.contains("/"), !filename.contains("\\"),
              !filename.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              let mime = params["mime"] as? String,
              let action = params["action"] as? String, ["save", "share", "open"].contains(action),
              let encoded = params["base64"] as? String, encoded.utf8.count <= 48 * 1024 * 1024,
              let data = Data(base64Encoded: encoded), !data.isEmpty else { throw ExportError.invalidFile }

        let ext = (filename as NSString).pathExtension.lowercased()
        guard (ext == "png" && mime == "image/png") || (ext == "json" && mime == "application/json") else {
            throw ExportError.invalidFile
        }

        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("machun-export-" + UUID().uuidString, isDirectory: true)
        let output = directory.appendingPathComponent(filename)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
            try data.write(to: output, options: .atomic)
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw ExportError.write
        }

        return try await withCheckedThrowingContinuation { continuation in
            file = output
            pending = continuation
            switch action {
            case "save":
                let picker = UIDocumentPickerViewController(forExporting: [output], asCopy: true)
                picker.delegate = self
                presenter.present(picker, animated: true)
            case "open":
                let preview = QLPreviewController()
                preview.dataSource = self
                preview.delegate = self
                presenter.present(preview, animated: true)
            default:
                let share = UIActivityViewController(activityItems: [output], applicationActivities: nil)
                share.popoverPresentationController?.sourceView = presenter.view
                share.popoverPresentationController?.sourceRect = presenter.view.bounds
                share.completionWithItemsHandler = { [weak self] _, completed, _, error in
                    Task { @MainActor in
                        if error != nil { self?.finish(.failure(ExportError.share)) }
                        else { self?.finish(.success(completed ? "completed" : "cancelled")) }
                    }
                }
                presenter.present(share, animated: true)
            }
        }
    }

    private func finish(_ outcome: Result<String, any Error>) {
        if let file { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        let continuation = pending
        pending = nil
        file = nil
        continuation?.resume(with: outcome)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(.success("cancelled"))
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(.success(urls.isEmpty ? "cancelled" : "completed"))
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { file == nil ? 0 : 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem {
        (file ?? FileManager.default.temporaryDirectory) as NSURL
    }

    nonisolated func previewControllerDidDismiss(_ controller: QLPreviewController) {
        Task { @MainActor [weak self] in self?.finish(.success("completed")) }
    }

    private enum ExportError: LocalizedError {
        case busy, invalidFile, write, share

        var errorDescription: String? {
            switch self {
            case .busy: return "请先关闭正在显示的系统窗口。"
            case .invalidFile: return "导出的文件格式无效或过大。"
            case .write: return "无法准备导出的文件。"
            case .share: return "系统分享未能完成。"
            }
        }
    }
}
