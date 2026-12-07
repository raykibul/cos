import SwiftUI

extension View {
    /// A chat's scrolling: see `ChatScroll`.
    func chatScroll(count: Int, mineIsLast: Bool) -> some View {
        modifier(ChatScroll(count: count, mineIsLast: mineIsLast))
    }
}

/// How a chat's list scrolls. It opens at its end, and stays there as rows
/// arrive, as a row grows and as the keyboard comes up, for as long as you
/// are reading the end. Once you scroll up it leaves you where you are, with
/// a button that jumps back and counts what arrived meanwhile; a message of
/// your own brings you back too. A chat shorter than the screen starts at
/// the top, never hanging at the bottom of an empty page.
///
/// Whether you are at the end changes only when a scroll of your own comes
/// to rest, so the keyboard or a row arriving can't be mistaken for you
/// scrolling away.
struct ChatScroll: ViewModifier {
    /// The rows in the chat: more of them is a new row.
    var count: Int
    /// The last row is a message you just sent.
    var mineIsLast: Bool

    @State private var position = ScrollPosition(edge: .bottom)
    @State private var atEnd = true
    @State private var userScrolled = false
    /// The rows there were when you scrolled away from the end.
    @State private var countWhenLeft = 0

    /// How far from the end still counts as reading it.
    static let slack: CGFloat = 80

    func body(content: Content) -> some View {
        content
            .scrollPosition($position)
            .defaultScrollAnchor(.bottom, for: .initialOffset)
            .defaultScrollAnchor(atEnd ? .bottom : nil, for: .sizeChanges)
            .defaultScrollAnchor(.top, for: .alignment)
            .onScrollPhaseChange { _, phase, context in
                switch phase {
                case .tracking, .interacting, .decelerating:
                    userScrolled = true
                case .idle:
                    guard userScrolled else { return }
                    userScrolled = false
                    let nowAtEnd = Extent(context.geometry).isAtEnd
                    if atEnd, !nowAtEnd { countWhenLeft = count }
                    atEnd = nowAtEnd
                default:
                    break
                }
            }
            .onScrollGeometryChange(for: Extent.self) { geometry in
                Extent(geometry)
            } action: { old, new in
                guard atEnd, !userScrolled, new.end > 0 else { return }
                // The keyboard and the composer move with an animation; a row
                // that grows doesn't.
                if old.container != new.container || old.insetBottom != new.insetBottom {
                    withAnimation(.easeOut(duration: 0.25)) { position.scrollTo(y: new.end) }
                } else {
                    position.scrollTo(y: new.end)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if !atEnd {
                    JumpToLatest(fresh: Self.fresh(count: count, whenLeft: countWhenLeft)) {
                        atEnd = true
                        withAnimation(.easeOut(duration: 0.25)) { position.scrollTo(edge: .bottom) }
                    }
                    .padding(.trailing, 12)
                    .padding(.bottom, 10)
                    .transition(.scale(scale: 0.8).combined(with: .opacity))
                }
            }
            .animation(.snappy(duration: 0.2), value: atEnd)
            .onChange(of: count) { old, new in
                if old == 0 {
                    // The first rows: open at the end, once they are laid out.
                    atEnd = true
                    Task { @MainActor in
                        await Task.yield()
                        position.scrollTo(edge: .bottom)
                    }
                } else if new > old, atEnd || mineIsLast {
                    atEnd = true
                    withAnimation(.easeOut(duration: 0.2)) { position.scrollTo(edge: .bottom) }
                }
            }
    }

    /// The rows that arrived since you scrolled away from the end.
    static func fresh(count: Int, whenLeft: Int) -> Int {
        max(0, count - whenLeft)
    }

    /// What decides where the end is.
    struct Extent: Equatable {
        var offset: CGFloat = 0
        var content: CGFloat
        var container: CGFloat
        var insetBottom: CGFloat

        init(offset: CGFloat = 0, content: CGFloat, container: CGFloat, insetBottom: CGFloat) {
            self.offset = offset
            self.content = content
            self.container = container
            self.insetBottom = insetBottom
        }

        /// A scroll view's extent, without where it is scrolled to: that
        /// changes on every frame of a scroll.
        init(_ geometry: ScrollGeometry) {
            self.init(
                offset: geometry.contentOffset.y,
                content: geometry.contentSize.height,
                container: geometry.containerSize.height,
                insetBottom: geometry.contentInsets.bottom
            )
        }

        /// The offset that shows the last row just above the composer. Zero
        /// or less when everything fits.
        var end: CGFloat { content + insetBottom - container }

        /// Scrolled to the end, or close enough to be reading it.
        var isAtEnd: Bool { end <= 0 || offset >= end - ChatScroll.slack }

        static func == (a: Extent, b: Extent) -> Bool {
            a.content == b.content && a.container == b.container && a.insetBottom == b.insetBottom
        }
    }
}

/// The way back to a chat's end once you have scrolled up, with how many
/// rows arrived meanwhile.
struct JumpToLatest: View {
    var fresh: Int
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Image(systemName: "arrow.down")
                    .font(.footnote.weight(.bold))
                if fresh > 0 {
                    Text("\(fresh) new")
                        .font(.footnote.weight(.semibold))
                }
            }
            .foregroundStyle(.white)
            .padding(.horizontal, fresh > 0 ? 13 : 0)
            .frame(minWidth: 38, minHeight: 38)
            .background(Palette.ink, in: Capsule())
            .shadow(color: .black.opacity(0.2), radius: 5, y: 2)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(fresh > 0 ? "Jump to the latest, \(fresh) new" : "Jump to the latest")
    }
}
