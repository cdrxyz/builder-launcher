#if canImport(CoreFoundation)
import CoreFoundation
#endif
import Foundation

/// Dynamic JSON value matching the cross-platform Builder Launcher vault schema
/// used by the web client (`merge.js`) and desktop client (`omarchy/src/merge.cpp`).
public enum JsonValue: Equatable, Hashable, Sendable, Codable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JsonValue])
    case object([String: JsonValue])

    // MARK: - Convenience Initializers

    public static func int(_ value: Int) -> JsonValue {
        .number(Double(value))
    }

    public static func int64(_ value: Int64) -> JsonValue {
        .number(Double(value))
    }

    // MARK: - Accessors

    public var isNull: Bool {
        if case .null = self { return true }
        return false
    }

    public var boolValue: Bool? {
        if case .bool(let value) = self { return value }
        return nil
    }

    public var doubleValue: Double? {
        if case .number(let value) = self { return value }
        return nil
    }

    public var intValue: Int? {
        guard case .number(let value) = self, value.isFinite else { return nil }
        return Int(value)
    }

    public var int64Value: Int64? {
        guard case .number(let value) = self, value.isFinite else { return nil }
        return Int64(value)
    }

    public var stringValue: String? {
        if case .string(let value) = self { return value }
        return nil
    }

    public var arrayValue: [JsonValue]? {
        if case .array(let value) = self { return value }
        return nil
    }

    public var objectValue: [String: JsonValue]? {
        if case .object(let value) = self { return value }
        return nil
    }

    public subscript(key: String) -> JsonValue? {
        get {
            guard case .object(let dict) = self else { return nil }
            return dict[key]
        }
        set {
            guard case .object(var dict) = self else { return }
            dict[key] = newValue
            self = .object(dict)
        }
    }

    public subscript(index: Int) -> JsonValue? {
        guard case .array(let list) = self, index >= 0, index < list.count else { return nil }
        return list[index]
    }

    // MARK: - Codable

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let boolVal = try? container.decode(Bool.self) {
            self = .bool(boolVal)
        } else if let numVal = try? container.decode(Double.self) {
            self = .number(numVal)
        } else if let strVal = try? container.decode(String.self) {
            self = .string(strVal)
        } else if let arrVal = try? container.decode([JsonValue].self) {
            self = .array(arrVal)
        } else if let objVal = try? container.decode([String: JsonValue].self) {
            self = .object(objVal)
        } else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Unsupported JSON value"
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null:
            try container.encodeNil()
        case .bool(let value):
            try container.encode(value)
        case .number(let value):
            if value.isFinite && value.rounded(.towardZero) == value && abs(value) <= 9_007_199_254_740_991.0 {
                try container.encode(Int64(value))
            } else {
                try container.encode(value)
            }
        case .string(let value):
            try container.encode(value)
        case .array(let value):
            try container.encode(value)
        case .object(let value):
            try container.encode(value)
        }
    }

    // MARK: - JSON Serialization

    public static func parse(_ data: Data) throws -> JsonValue {
        let raw = try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
        return try fromJsonObject(raw)
    }

    public static func parse(_ text: String) throws -> JsonValue {
        try parse(Data(text.utf8))
    }

    public func encodeData(sortedKeys: Bool = true, prettyPrinted: Bool = false) throws -> Data {
        var bytes: [UInt8] = []
        switch self {
        case .object(let dict):
            bytes.reserveCapacity(max(64, dict.count * 32))
        case .array(let arr):
            bytes.reserveCapacity(max(64, arr.count * 16))
        case .string(let s):
            bytes.reserveCapacity(s.utf8.count + 2)
        default:
            bytes.reserveCapacity(16)
        }
        try Self.appendValue(self, to: &bytes, sortedKeys: sortedKeys, prettyPrinted: prettyPrinted, depth: 0)
        return Data(bytes)
    }

    public func encodeString(sortedKeys: Bool = true, prettyPrinted: Bool = false) throws -> String {
        let data = try encodeData(sortedKeys: sortedKeys, prettyPrinted: prettyPrinted)
        return String(decoding: data, as: UTF8.self)
    }

    // MARK: - Fast Non-Throwing Parse & UTF-8 Encode Helpers

    private static let hexDigits: [UInt8] = [
        0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37,
        0x38, 0x39, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66,
    ]
    private static let nullBytes: [UInt8] = [0x6E, 0x75, 0x6C, 0x6C] // "null"
    private static let trueBytes: [UInt8] = [0x74, 0x72, 0x75, 0x65] // "true"
    private static let falseBytes: [UInt8] = [0x66, 0x61, 0x6C, 0x73, 0x65] // "false"

    private static func fromJsonObject(_ raw: Any) throws -> JsonValue {
        if raw is NSNull {
            return .null
        }
        if let str = raw as? String {
            return .string(str)
        }
        #if canImport(CoreFoundation)
        if let num = raw as? NSNumber {
            if CFGetTypeID(num) == CFBooleanGetTypeID() {
                return .bool(num.boolValue)
            }
            return .number(num.doubleValue)
        }
        #else
        if let boolVal = raw as? Bool {
            return .bool(boolVal)
        }
        if let num = raw as? NSNumber {
            return .number(num.doubleValue)
        }
        #endif
        if let arr = raw as? [Any] {
            var out: [JsonValue] = []
            out.reserveCapacity(arr.count)
            for item in arr {
                out.append(try fromJsonObject(item))
            }
            return .array(out)
        }
        if let dict = raw as? [String: Any] {
            var out: [String: JsonValue] = [:]
            out.reserveCapacity(dict.count)
            for (key, value) in dict {
                out[key] = try fromJsonObject(value)
            }
            return .object(out)
        }
        throw DecodingError.dataCorrupted(
            DecodingError.Context(codingPath: [], debugDescription: "Unsupported JSON value")
        )
    }

    private static func appendValue(
        _ value: JsonValue,
        to out: inout [UInt8],
        sortedKeys: Bool,
        prettyPrinted: Bool,
        depth: Int
    ) throws {
        switch value {
        case .null:
            out.append(contentsOf: nullBytes)
        case .bool(let flag):
            out.append(contentsOf: flag ? trueBytes : falseBytes)
        case .number(let num):
            guard num.isFinite else {
                throw EncodingError.invalidValue(
                    num,
                    EncodingError.Context(
                        codingPath: [],
                        debugDescription: "Non-finite number cannot be encoded as JSON"
                    )
                )
            }
            if num.rounded(.towardZero) == num && abs(num) <= 9_007_199_254_740_991.0 {
                appendInt64(Int64(num), to: &out)
            } else {
                out.append(contentsOf: String(num).utf8)
            }
        case .string(let str):
            appendEscapedString(str, to: &out)
        case .array(let items):
            if items.isEmpty {
                out.append(0x5B) // '['
                out.append(0x5D) // ']'
                return
            }
            out.append(0x5B) // '['
            let nextDepth = depth + 1
            for i in 0..<items.count {
                if i > 0 {
                    out.append(0x2C) // ','
                }
                if prettyPrinted {
                    out.append(0x0A) // '\n'
                    appendIndent(nextDepth, to: &out)
                }
                try appendValue(items[i], to: &out, sortedKeys: sortedKeys, prettyPrinted: prettyPrinted, depth: nextDepth)
            }
            if prettyPrinted {
                out.append(0x0A) // '\n'
                appendIndent(depth, to: &out)
            }
            out.append(0x5D) // ']'
        case .object(let dict):
            if dict.isEmpty {
                out.append(0x7B) // '{'
                out.append(0x7D) // '}'
                return
            }
            out.append(0x7B) // '{'
            let nextDepth = depth + 1
            if sortedKeys {
                let keys = dict.keys.sorted()
                for i in 0..<keys.count {
                    if i > 0 {
                        out.append(0x2C) // ','
                    }
                    if prettyPrinted {
                        out.append(0x0A) // '\n'
                        appendIndent(nextDepth, to: &out)
                    }
                    let key = keys[i]
                    appendEscapedString(key, to: &out)
                    if prettyPrinted {
                        out.append(0x20) // ' '
                        out.append(0x3A) // ':'
                        out.append(0x20) // ' '
                    } else {
                        out.append(0x3A) // ':'
                    }
                    if let val = dict[key] {
                        try appendValue(val, to: &out, sortedKeys: sortedKeys, prettyPrinted: prettyPrinted, depth: nextDepth)
                    } else {
                        out.append(contentsOf: nullBytes)
                    }
                }
            } else {
                var first = true
                for (key, val) in dict {
                    if !first {
                        out.append(0x2C) // ','
                    }
                    first = false
                    if prettyPrinted {
                        out.append(0x0A) // '\n'
                        appendIndent(nextDepth, to: &out)
                    }
                    appendEscapedString(key, to: &out)
                    if prettyPrinted {
                        out.append(0x20) // ' '
                        out.append(0x3A) // ':'
                        out.append(0x20) // ' '
                    } else {
                        out.append(0x3A) // ':'
                    }
                    try appendValue(val, to: &out, sortedKeys: sortedKeys, prettyPrinted: prettyPrinted, depth: nextDepth)
                }
            }
            if prettyPrinted {
                out.append(0x0A) // '\n'
                appendIndent(depth, to: &out)
            }
            out.append(0x7D) // '}'
        }
    }

    private static func appendIndent(_ depth: Int, to out: inout [UInt8]) {
        guard depth > 0 else { return }
        for _ in 0..<(depth * 2) {
            out.append(0x20) // ' '
        }
    }

    private static func appendInt64(_ value: Int64, to out: inout [UInt8]) {
        if value == 0 {
            out.append(0x30) // '0'
            return
        }
        if value < 0 {
            out.append(0x2D) // '-'
        }
        var v: UInt64 = value.magnitude
        let startIdx = out.count
        while v > 0 {
            out.append(UInt8(0x30 + (v % 10)))
            v /= 10
        }
        var lo = startIdx
        var hi = out.count - 1
        while lo < hi {
            out.swapAt(lo, hi)
            lo += 1
            hi -= 1
        }
    }

    private static func appendEscapedString(_ value: String, to out: inout [UInt8]) {
        out.append(0x22) // '"'
        let utf8 = value.utf8
        var chunkStart = utf8.startIndex
        var idx = chunkStart
        while idx < utf8.endIndex {
            let byte = utf8[idx]
            if byte < 0x20 || byte == 0x22 || byte == 0x5C {
                if chunkStart < idx {
                    out.append(contentsOf: utf8[chunkStart..<idx])
                }
                switch byte {
                case 0x22:
                    out.append(0x5C)
                    out.append(0x22) // \"
                case 0x5C:
                    out.append(0x5C)
                    out.append(0x5C) // \\
                case 0x08:
                    out.append(0x5C)
                    out.append(0x62) // \b
                case 0x0C:
                    out.append(0x5C)
                    out.append(0x66) // \f
                case 0x0A:
                    out.append(0x5C)
                    out.append(0x6E) // \n
                case 0x0D:
                    out.append(0x5C)
                    out.append(0x72) // \r
                case 0x09:
                    out.append(0x5C)
                    out.append(0x74) // \t
                default:
                    out.append(0x5C) // '\'
                    out.append(0x75) // 'u'
                    out.append(0x30) // '0'
                    out.append(0x30) // '0'
                    out.append(hexDigits[Int(byte >> 4)])
                    out.append(hexDigits[Int(byte & 0x0F)])
                }
                utf8.formIndex(after: &idx)
                chunkStart = idx
            } else {
                utf8.formIndex(after: &idx)
            }
        }
        if chunkStart < utf8.endIndex {
            out.append(contentsOf: utf8[chunkStart..<utf8.endIndex])
        }
        out.append(0x22) // '"'
    }
}

extension JsonValue: ExpressibleByBooleanLiteral {
    public init(booleanLiteral value: Bool) { self = .bool(value) }
}

extension JsonValue: ExpressibleByIntegerLiteral {
    public init(integerLiteral value: Int) { self = .number(Double(value)) }
}

extension JsonValue: ExpressibleByFloatLiteral {
    public init(floatLiteral value: Double) { self = .number(value) }
}

extension JsonValue: ExpressibleByStringLiteral {
    public init(stringLiteral value: String) { self = .string(value) }
}

extension JsonValue: ExpressibleByArrayLiteral {
    public init(arrayLiteral elements: JsonValue...) { self = .array(elements) }
}

extension JsonValue: ExpressibleByDictionaryLiteral {
    public init(dictionaryLiteral elements: (String, JsonValue)...) {
        var dict: [String: JsonValue] = [:]
        dict.reserveCapacity(elements.count)
        for (k, v) in elements {
            dict[k] = v
        }
        self = .object(dict)
    }
}

/// Key-order-independent JSON equality matching `omarchy/src/merge.cpp` `jsonEqual`.
public func jsonEqual(_ left: JsonValue, _ right: JsonValue) -> Bool {
    switch (left, right) {
    case (.null, .null):
        return true
    case (.bool(let a), .bool(let b)):
        return a == b
    case (.number(let a), .number(let b)):
        return a == b || (a.isNaN && b.isNaN)
    case (.string(let a), .string(let b)):
        return a == b
    case (.array(let a), .array(let b)):
        guard a.count == b.count else { return false }
        for i in 0..<a.count {
            if !jsonEqual(a[i], b[i]) { return false }
        }
        return true
    case (.object(let a), .object(let b)):
        guard a.count == b.count else { return false }
        for (key, value) in a {
            guard let other = b[key], jsonEqual(value, other) else { return false }
        }
        return true
    default:
        return false
    }
}
