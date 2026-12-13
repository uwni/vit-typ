/// The speaker view's body, as a `<template>` for the runtime to import into
/// the window it opens. Both previews are copies of this very document, so
/// nothing here is rendered twice. The two previews behave differently, and
/// each says which one it is in its `name`.
///
/// `main` is a mirror: it plays the page change out, because it is the one
/// place the presenter can see the audience's screen. Because it is a copy of
/// this document, its drawings stay in step with theirs. `aside` runs
/// ahead, with nothing yet to be in step with, so it lands at once and stays
/// readable while it is read. Element animations run either way.

#import "bar.typ": bar

#let speaker(pdf: none) = html.template(class: "vit-speaker-body", {
  html.iframe(class: "vit-mirror", name: "vit-mirror", "")
  html.iframe(class: "vit-mirror", name: "vit-mirror-ahead", "")
  bar(pdf: pdf, modes: false)
})
