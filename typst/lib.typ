/// vit: lay out whole pages in Typst, `mark` what should morph, and let the
/// browser do the rest.
///
/// The identity channel is a *name*: the page records what it marked and where
/// the layout put it, and the browser moves each region's ink, drawn once by
/// its page, into an element of its own carrying `data-vit-key`. That element
/// is the boundary, and it is a CSS box, which is what the browser needs to
/// morph it. In the browser a deck is a bundle: every frame a page exported as
/// an SVG of its own, and one HTML page that plays them.
///
/// There are three kinds of motion. A *transition* is a change of layout state (page to page,
/// frame to frame) and runs on the View Transitions API. An *element animation*
/// is one object varying with a parameter (`mark` with several states, stepped
/// with `→`) and runs on Web Animations. A *continuous animation* is an object
/// moving on its own, without keys. Both of those are `tween`'s and are
/// imported from it; vit itself handles the first. To tell them apart, ask
/// whether the layout changed or one object is moving. Design trade-offs and
/// browser pitfalls are in the README.

// The package's entry point, and nothing else: each part of the API is a
// module of its own, by what it is responsible for, and is re-exported here.
#import "transitions.typ": transitions
#import "elements.typ": anchor, frame-number, mark, medium, page-count, passthrough, slide, turning, veil
#import "compose.typ": build, layers, reveal
#import "player.typ": deck, player, version
