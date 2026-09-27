/// The furniture the deck sits in: the rail of thumbnails, and the notes.
///
/// A thumbnail is not a copy of the page. The pages never leave the deck. It
/// is a caption, an `<svg>` the runtime points at whichever frame the page is
/// showing, and the position dots. A position is a frame at one of its steps:
/// to the audience both are "one more press", so both are one dot. The dots are
/// read by position, in order, and carry no indices.

/// `number` is the page number, `title` its caption. The browser flattens the
/// title to text, and the runtime reads it back as the page's.
#let caption(number, title) = html.div(class: "vit-cap", {
  html.b(str(number))
  html.span(if title == none { "" } else { title })
})

/// `steps` is one step count per frame of the page; the dots are its positions
/// flattened, a frame's own steps included. A page with a single position has
/// nothing to indicate.
#let dots(steps) = {
  let positions = steps.map(count => count + 1).sum(default: 0)
  if positions < 2 { return }
  html.div(class: "vit-dots", range(positions).map(position => html.i(title: "Step " + str(position + 1), "")).join())
}

/// One thumbnail per page, in order: `pages` is `(title:, steps:)` each, as the
/// deck collected them from the document. The `<svg>` is left empty. The
/// runtime fills it with a `<use>` of the page's own drawing, so the picture is
/// the page itself and there is no second rendering of anything.
#let rail(pages) = html.div(
  class: "vit-rail",
  pages
    .enumerate()
    .map(((index, entry)) => html.div(class: "vit-thumb", {
      caption(index + 1, entry.title)
      html.elem("svg", attrs: (class: "vit-stand", "aria-hidden": "true"), "")
      dots(entry.steps)
    }))
    .join(),
)

/// The cell the deck sits in at the desk. The deck's size has to answer to the
/// cell's, and the cell only acts as a box if something in it is one. This
/// element is that box.
/// Everywhere else it is `display: contents` and might as well not be there.
///
/// The `<svg>` under the deck is the page's ground: the same `<use>` a
/// thumbnail is, aimed by the runtime at whatever the deck is showing, so that
/// the frame in which the deck is captured is not a hole. The runtime fills it.
#let pane(body) = html.div(class: "vit-pane", {
  html.elem("svg", attrs: (class: "vit-plate", "aria-hidden": "true"), "")
  body
})

/// The current page's speaker notes, under the deck at the desk. It is left
/// empty, and the runtime fills it from the page the deck is on.
#let notes() = html.div(class: "vit-notes", "")

/// The boundary between two parts of the desk, and the handle for moving it.
/// `kind` says what moves: `"rail"` the width of the pages down the left,
/// `"notes"` the height the deck leaves the notes underneath it.
///
/// Empty: the grid gives it the track the gap used to be, and the three dots
/// are the stylesheet's.
#let grip(kind) = html.elem(
  "div",
  attrs: (
    class: "vit-grip",
    "data-grip": kind,
    role: "separator",
    "aria-orientation": if kind == "rail" { "vertical" } else { "horizontal" },
  ),
  "",
)
