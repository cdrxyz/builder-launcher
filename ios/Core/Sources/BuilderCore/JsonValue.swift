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
        try JSONDecoder().decode(JsonValue.self, from: data)
    }

    public static func parse(_ text: String) throws -> JsonValue {
        try parse(Data(text.utf8))
    }

    public func encodeData(sortedKeys: Bool = true, prettyPrinted: Bool = false) throws -> Data {
        let encoder = JSONEncoder()
        var formatting: JSONEncoder.OutputFormatting = [.withoutEscapingSlashes]
        if sortedKeys { formatting.insert(.sortedKeys) }
        if prettyPrinted { formatting.insert(.prettyPrinted) }
        encoder.outputFormatting = formatting
        return try encoder.encode(self)
    }

    public func encodeString(sortedKeys: Bool = true, prettyPrinted: Bool = false) throws -> String {
        let data = try encodeData(sortedKeys: sortedKeys, prettyPrinted: prettyPrinted)
        return String(decoding: data, as: UTF8.self)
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
