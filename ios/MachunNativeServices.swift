import Foundation
import Security
import SQLite3

struct MachunServiceError: LocalizedError {
    var errorDescription: String?

    init(_ message: String) {
        errorDescription = message
    }
}

@MainActor
final class MachunNativeServices {
    let covers: MachunCoverStore
    private let storage: MachunSQLiteStore
    private let keychain = MachunTokenStore()
    private let lxns = MachunHTTPClient(timeout: 30, limit: 16 * 1024 * 1024, connections: 2)

    convenience init() throws {
        let files = FileManager.default
        let support = try files.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let cache = try files.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        try self.init(
            databaseDirectory: support.appendingPathComponent("MACHUN1-CN", isDirectory: true),
            coverDirectory: cache.appendingPathComponent("MACHUN1-CN/cover-cache", isDirectory: true)
        )
    }

    init(databaseDirectory: URL, coverDirectory: URL) throws {
        storage = try MachunSQLiteStore(directory: databaseDirectory)
        covers = MachunCoverStore(directory: coverDirectory)
    }

    func perform(operation: String, params: [String: Any]) async throws -> Any {
        switch operation {
        case "storage.read":
            return try storage.read(key: storageKey(in: params))
        case "storage.write":
            guard let value = params["value"] as? [String: Any], JSONSerialization.isValidJSONObject(value) else {
                throw MachunServiceError("本地数据格式无效。")
            }
            try storage.write(key: storageKey(in: params), value: value)
            return true
        case "token.present":
            return try keychain.read() != nil
        case "token.write":
            if params["token"] is NSNull {
                try keychain.delete()
            } else {
                try keychain.write(verifiedToken(params["token"]))
            }
            return true
        case "lxns.request":
            guard let scores = params["scores"] as? Bool else {
                throw MachunServiceError("落雪请求无效。")
            }
            let token = try params["token"].map(verifiedToken) ?? keychain.read()
            return try await requestLxns(scores: scores, token: token)
        case "covers.status", "covers.start":
            guard let songIds = params["songIds"] as? [String], songIds.count <= 10_000,
                  songIds.allSatisfy(MachunCoverStore.isSongID) else {
                throw MachunServiceError("曲绘下载请求无效。")
            }
            return operation == "covers.status" ? covers.status(songIDs: Set(songIds)) : covers.start(songIDs: Set(songIds))
        default:
            throw MachunServiceError("该操作在当前版本不可用。")
        }
    }

    private func storageKey(in params: [String: Any]) throws -> String {
        guard let key = params["key"] as? String, key == "workspace" || key == "source" else {
            throw MachunServiceError("本地数据请求无效。")
        }
        return key
    }

    private func verifiedToken(_ value: Any?) throws -> String {
        guard let token = value as? String,
              !token.isEmpty, token.utf8.count <= 4096,
              token.utf8.allSatisfy({ (33...126).contains($0) }) else {
            throw MachunServiceError("落雪 Token 格式无效。")
        }
        return token
    }

    private func requestLxns(scores: Bool, token: String?) async throws -> [String: Any] {
        guard let token else { return ["status": 401, "body": ""] }
        let playerURL = URL(string: "https://maimai.lxns.net/api/v0/user/chunithm/player")!
        var request = URLRequest(url: scores ? playerURL.appendingPathComponent("scores") : playerURL)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(token, forHTTPHeaderField: "X-User-Token")

        let response: MachunHTTPResponse
        do {
            response = try await lxns.fetch(request)
        } catch {
            throw MachunServiceError("落雪连接失败或响应过大，请稍后重试。")
        }
        guard let body = String(data: response.data, encoding: .utf8) else {
            throw MachunServiceError("落雪返回的数据格式无效。")
        }
        return ["status": response.status, "body": body]
    }
}

private final class MachunSQLiteStore {
    private let handle: OpaquePointer
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    private static let maximumValueBytes = 32 * 1024 * 1024

    init(directory: URL) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        var connection: OpaquePointer?
        let status = sqlite3_open_v2(
            directory.appendingPathComponent("machun1.sqlite").path,
            &connection,
            SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX,
            nil
        )
        guard status == SQLITE_OK, let connection else {
            sqlite3_close(connection)
            throw MachunServiceError("无法打开 iPhone 本地数据库。")
        }
        guard sqlite3_exec(connection, "CREATE TABLE IF NOT EXISTS local_state (key TEXT PRIMARY KEY NOT NULL, value BLOB NOT NULL)", nil, nil, nil) == SQLITE_OK else {
            sqlite3_close(connection)
            throw MachunServiceError("无法初始化 iPhone 本地数据库。")
        }
        handle = connection
    }

    deinit { sqlite3_close(handle) }

    func read(key: String) throws -> Any {
        let statement = try prepare("SELECT value FROM local_state WHERE key = ?")
        defer { sqlite3_finalize(statement) }
        guard sqlite3_bind_text(statement, 1, key, -1, Self.transient) == SQLITE_OK else { throw readError() }
        let result = sqlite3_step(statement)
        if result == SQLITE_DONE { return NSNull() }
        let size = Int(sqlite3_column_bytes(statement, 0))
        guard result == SQLITE_ROW, size > 0, size <= Self.maximumValueBytes,
              let bytes = sqlite3_column_blob(statement, 0),
              let object = try? JSONSerialization.jsonObject(with: Data(bytes: bytes, count: size)) as? [String: Any] else {
            throw readError()
        }
        return object
    }

    func write(key: String, value: [String: Any]) throws {
        let data = try JSONSerialization.data(withJSONObject: value)
        guard data.count <= Self.maximumValueBytes else { throw MachunServiceError("本地数据过大，无法保存。") }
        let statement = try prepare("INSERT INTO local_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        defer { sqlite3_finalize(statement) }
        let binding = data.withUnsafeBytes { buffer in
            sqlite3_bind_blob(statement, 2, buffer.baseAddress, Int32(buffer.count), Self.transient)
        }
        guard sqlite3_bind_text(statement, 1, key, -1, Self.transient) == SQLITE_OK,
              binding == SQLITE_OK, sqlite3_step(statement) == SQLITE_DONE else {
            throw MachunServiceError("本地数据库写入失败，数据未保存。")
        }
    }

    private func prepare(_ sql: String) throws -> OpaquePointer {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &statement, nil) == SQLITE_OK, let statement else {
            sqlite3_finalize(statement)
            throw MachunServiceError("无法访问本地数据库。")
        }
        return statement
    }

    private func readError() -> MachunServiceError { MachunServiceError("无法读取本地数据库中的数据。") }
}

private struct MachunTokenStore {
    private let item: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: (Bundle.main.bundleIdentifier ?? "com.mak1ma.machun1cn"),
        kSecAttrAccount as String: "lxns-personal-token",
    ]

    func read() throws -> String? {
        var query = item
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = result as? Data, let token = String(data: bytes, encoding: .utf8) else {
            throw MachunServiceError("无法从钥匙串读取落雪 Token。")
        }
        return token
    }

    func write(_ token: String) throws {
        let data = Data(token.utf8)
        let attributes = [kSecValueData as String: data]
        let result = SecItemUpdate(item as CFDictionary, attributes as CFDictionary)
        if result == errSecSuccess { return }
        if result == errSecItemNotFound {
            var entry = item
            entry[kSecValueData as String] = data
            entry[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            if SecItemAdd(entry as CFDictionary, nil) == errSecSuccess { return }
        }
        throw MachunServiceError("无法把落雪 Token 保存到钥匙串。")
    }

    func delete() throws {
        let result = SecItemDelete(item as CFDictionary)
        guard result == errSecSuccess || result == errSecItemNotFound else {
            throw MachunServiceError("无法从钥匙串删除落雪 Token。")
        }
    }
}

struct MachunHTTPResponse: Sendable {
    let data: Data
    let status: Int
    let mimeType: String?
}

actor MachunHTTPClient {
    private let session: URLSession
    private let limit: Int

    init(timeout: TimeInterval, limit: Int, connections: Int) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = timeout
        configuration.timeoutIntervalForResource = timeout
        configuration.httpMaximumConnectionsPerHost = connections
        session = URLSession(configuration: configuration, delegate: MachunNoRedirect(), delegateQueue: nil)
        self.limit = limit
    }

    deinit { session.invalidateAndCancel() }

    func fetch(_ request: URLRequest) async throws -> MachunHTTPResponse {
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.expectedContentLength <= Int64(limit) else {
            bytes.task.cancel()
            throw MachunServiceError("网络响应无效或超出大小限制。")
        }
        var data = Data()
        if http.expectedContentLength > 0 { data.reserveCapacity(Int(http.expectedContentLength)) }
        for try await byte in bytes {
            guard data.count < limit else {
                bytes.task.cancel()
                throw MachunServiceError("网络响应超出大小限制。")
            }
            data.append(byte)
        }
        return MachunHTTPResponse(data: data, status: http.statusCode, mimeType: http.mimeType)
    }
}

private final class MachunNoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest,
        completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}
