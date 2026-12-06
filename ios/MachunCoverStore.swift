import Foundation

@MainActor
final class MachunCoverStore {
    private static let maximumBytes = 5 * 1024 * 1024
    private static let parallelDownloads = 4
    private static let pngHeader: [UInt8] = [137, 80, 78, 71, 13, 10, 26, 10]
    private static let pngEnd: [UInt8] = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]

    private let directory: URL
    private let client = MachunHTTPClient(timeout: 15, limit: MachunCoverStore.maximumBytes, connections: MachunCoverStore.parallelDownloads)
    private var cached = Set<String>()
    private var failed = Set<String>()
    private var state = "idle"
    private var batch: Task<Void, Never>?

    init(directory: URL) {
        self.directory = directory
        cached = scanCache()
    }

    nonisolated static func isSongID(_ id: String) -> Bool {
        !id.isEmpty && id.utf8.count <= 12 && id.utf8.allSatisfy { (48...57).contains($0) }
    }

    func status(songIDs: Set<String>) -> [String: Any] {
        [
            "state": state,
            "total": songIDs.count,
            "cached": songIDs.intersection(cached).count,
            "failed": songIDs.intersection(failed).count,
        ]
    }

    func start(songIDs: Set<String>) -> [String: Any] {
        guard batch == nil else { return status(songIDs: songIDs) }
        cached = scanCache()
        failed.removeAll()
        let missing = songIDs.subtracting(cached).sorted()
        guard !missing.isEmpty else {
            state = "complete"
            return status(songIDs: songIDs)
        }
        state = "downloading"
        batch = Task {
            await downloadAll(missing)
            state = "complete"
            batch = nil
        }
        return status(songIDs: songIDs)
    }

    func image(filename: String) async throws -> Data {
        guard let id = Self.songID(filename) else { throw MachunServiceError("曲绘路径无效。") }
        if let data = cachedImage(id) { return data }

        let url = URL(string: "https://assets2.lxns.net/chunithm/jacket/")!.appendingPathComponent(filename)
        var request = URLRequest(url: url)
        request.setValue("image/png", forHTTPHeaderField: "Accept")
        let response = try await client.fetch(request)
        guard response.status == 200, response.mimeType == "image/png", Self.isPNG(response.data) else {
            throw MachunServiceError("曲绘不可用或响应格式无效。")
        }
        return response.data
    }

    private func downloadAll(_ songIDs: [String]) async {
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        } catch {
            failed.formUnion(songIDs)
            return
        }
        await withTaskGroup(of: Void.self) { group in
            var remaining = songIDs.makeIterator()
            for _ in 0..<Self.parallelDownloads {
                guard let id = remaining.next() else { break }
                group.addTask { await self.saveImage(id) }
            }
            while await group.next() != nil, let id = remaining.next() {
                group.addTask { await self.saveImage(id) }
            }
        }
    }

    private func saveImage(_ id: String) async {
        do {
            let data = try await image(filename: "\(id).png")
            try Task.checkCancellation()
            try data.write(to: cacheURL(id), options: .atomic)
            cached.insert(id)
            failed.remove(id)
        } catch {
            if !cached.contains(id) { failed.insert(id) }
        }
    }

    private func cacheURL(_ id: String) -> URL { directory.appendingPathComponent("\(id).png") }

    private func cachedImage(_ id: String) -> Data? {
        let file = cacheURL(id)
        guard isCacheFile(file), let data = try? Data(contentsOf: file), Self.isPNG(data) else {
            cached.remove(id)
            return nil
        }
        cached.insert(id)
        failed.remove(id)
        return data
    }

    private func isCacheFile(_ file: URL) -> Bool {
        guard let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
              values.isSymbolicLink != true, values.isRegularFile == true,
              let size = values.fileSize, size >= 57, size <= Self.maximumBytes else { return false }
        return true
    }

    private func scanCache() -> Set<String> {
        let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles])) ?? []
        return Set(files.compactMap { file in
            guard isCacheFile(file) else { return nil }
            return Self.songID(file.lastPathComponent)
        })
    }

    private static func songID(_ filename: String) -> String? {
        guard filename.hasSuffix(".png") else { return nil }
        let id = String(filename.dropLast(4))
        return isSongID(id) ? id : nil
    }

    private static func isPNG(_ data: Data) -> Bool {
        guard data.count >= 57, data.count <= maximumBytes,
              data.starts(with: pngHeader), data.suffix(pngEnd.count).elementsEqual(pngEnd),
              data[12..<16].elementsEqual([73, 72, 68, 82]) else { return false }
        let width = data[16..<20].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        let height = data[20..<24].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        return (1...4_096).contains(width) && (1...4_096).contains(height)
    }
}
