import Foundation

// The choices a message ends on. When the chief (or a session's Claude)
// lists numbered options and asks which one, a client offers them as
// buttons, so answering is one tap instead of typing "1". The same rules as
// the desktop's `domain/options.ts`.

/// One numbered choice of a message.
public struct ReplyOption: Equatable, Sendable, Identifiable {
    public var n: Int
    /// A few words naming it: its bold lead, or its first clause.
    public var title: String

    public var id: Int { n }

    public init(n: Int, title: String) {
        self.n = n
        self.title = title
    }

    /// What a tap on it sends.
    public var message: String { "Go with \(n): \(title)" }

    /// The longest a button's title gets.
    static let titleChars = 44

    /// The options a message offers: its last numbered list, counting from
    /// 1, with two to six items, when it asks which one, after the list or
    /// in the line that leads into it. A list of steps is a plan, and "want
    /// me to start?" under a list is a yes or no, so those give `nil`.
    public static func options(in text: String) -> [ReplyOption]? {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var options: [ReplyOption] = []
        var first = 0
        var begun = 0
        var end = -1
        var current: [ReplyOption] = []
        var fenced = false
        for (index, line) in lines.enumerated() {
            let trimmed = line.drop { $0 == " " || $0 == "\t" }
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") { fenced.toggle() }
            if fenced { continue }
            guard let item = item(line) else { continue }
            if item.n == 1 {
                current = []
                begun = index
            } else if item.n != current.count + 1 {
                current = []
                continue
            }
            current.append(ReplyOption(n: item.n, title: title(of: item.text)))
            if current.count >= 2 {
                options = current
                first = begun
                end = index
            }
        }
        guard (2...6).contains(options.count), !options.contains(where: { $0.title.isEmpty }) else { return nil }
        // What follows the list, past the last item's own wrapped lines.
        var start = end + 1
        while start < lines.count, isContinuation(lines[start]) { start += 1 }
        if asksToChoose(lines[start...].joined(separator: "\n")) { return options }
        let lead = lines[..<first].last { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        return lead.map(asksToChoose) == true ? options : nil
    }

    /// `1. Text` or `2) Text`, indented by three spaces at most.
    private static func item(_ line: String) -> (n: Int, text: String)? {
        let indent = line.prefix { $0 == " " }.count
        guard indent <= 3 else { return nil }
        let rest = line.dropFirst(indent)
        let digits = rest.prefix { $0.isASCII && $0.isNumber }
        guard (1...2).contains(digits.count), let n = Int(digits) else { return nil }
        let after = rest.dropFirst(digits.count)
        guard let mark = after.first, mark == "." || mark == ")" else { return nil }
        let spaced = after.dropFirst()
        let text = spaced.drop { $0 == " " || $0 == "\t" }
        guard text.count < spaced.count, !text.isEmpty else { return nil }
        return (n, String(text))
    }

    /// A wrapped line of the item above: indented, with something on it.
    private static func isContinuation(_ line: String) -> Bool {
        let indent = line.prefix { $0 == " " || $0 == "\t" }.count
        return indent >= 2 && indent < line.count
    }

    private static let choice = try! NSRegularExpression(pattern: #"\b(which|pick|choose|prefer|options?)\b[^.?!\n]*\?"#, options: [.caseInsensitive])
    private static let link = try! NSRegularExpression(pattern: #"\[([^\]]+)\]\([^)]*\)"#)
    private static let bold = try! NSRegularExpression(pattern: #"^\*\*(.+?)\*\*"#)
    private static let lead = try! NSRegularExpression(pattern: #"^(.+?)(?::\s|\.\s| - | — |$)"#)

    /// A question that asks you to choose: "Which should I start?", "Do you prefer…?".
    private static func asksToChoose(_ text: String) -> Bool {
        choice.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }

    private static func firstGroup(_ regex: NSRegularExpression, in text: String) -> String? {
        guard let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
            let range = Range(match.range(at: 1), in: text)
        else { return nil }
        return String(text[range])
    }

    /// Markdown marks off, links as their text.
    private static func plain(_ text: String) -> String {
        let linked = link.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: "$1")
        return linked.filter { !"*_`~".contains($0) }
            .split(whereSeparator: \.isWhitespace)
            .joined(separator: " ")
    }

    private static func title(of item: String) -> String {
        let lead = firstGroup(bold, in: item) ?? firstGroup(lead, in: item) ?? item
        var text = plain(lead)
        while let last = text.last, ":.,;".contains(last) { text.removeLast() }
        guard text.count > titleChars else { return text }
        let cut = String(text.prefix(titleChars))
        if let space = cut.lastIndex(of: " "), cut.distance(from: cut.startIndex, to: space) > titleChars * 6 / 10 {
            return cut[..<space].trimmingCharacters(in: .whitespaces) + "…"
        }
        return cut.trimmingCharacters(in: .whitespaces) + "…"
    }
}
