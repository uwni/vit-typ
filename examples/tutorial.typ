// vit: the tutorial deck. Every page teaches one part of the API: the
// left column is what you write, the right column is what it does, and the
// line under it says when to reach for it and when not to.
//
// One compile per format with (TYPST_PACKAGE_PATH=..) for the tween: the PDF,
// and the deck for the browser, a bundle (index.html and one SVG per frame),
// opened locally or on a static site. The PDF goes beside the page, where its download button
// looks for it.
//
//   typst compile --root . examples/tutorial.typ examples/tutorial/index.pdf
//   typst compile --root . --features bundle,html -f bundle examples/tutorial.typ examples/tutorial
//
#import "lessons/common.typ": deck, show-theorion

#show: show-theorion

#let body = {
  include "lessons/basics.typ"
  include "lessons/marks.typ"
  include "lessons/animation.typ"
  include "lessons/epicycles.typ"
  include "lessons/applications.typ"
}

#deck(title: "vit: a tutorial", remote: sys.inputs.at("controller", default: true), body)
