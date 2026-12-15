<script>
  import { onDestroy } from "svelte";
  import ChevronLeft from "@lucide/svelte/icons/chevron-left";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";
  import Badge from "./ui/Badge.svelte";
  import Button from "./ui/Button.svelte";
  import NativeSelect from "./ui/NativeSelect.svelte";
  import Progress from "./ui/Progress.svelte";
  import { INK_VIEWBOX } from "./ink.js";
  import Toggle from "./ui/Toggle.svelte";

  let { view, port, speaker, end, onTilt } = $props();
  let state = $state.raw({ speed: 1, first: true });
  let showing = $derived(state.mode === "present");
  let inactive = $derived(!showing || state.black);
  let drawing = $state(false);
  let tilting = $state(false);
  let latency = $state("");
  $effect(() => {
    if (inactive && tilting) {
      tilting = false;
      onTilt?.(false);
    }
  });
  let clock = $state("00:00");
  let start, timer;
  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const send = (type, value) => port.send({ type, value });

  function goToPage() {
    const page = Number(view.prompt("Page number (1–" + state.pages + ")", state.label.split(".")[0]));
    if (Number.isInteger(page) && page > 0 && page <= state.pages) send("page", page);
  }

  function tick() {
    const seconds = start == null ? 0 : Math.max(0, Math.floor((Date.now() - start) / 1000));
    const fields = [Math.floor(seconds / 60) % 60, seconds % 60];
    if (seconds >= 3600) fields.unshift(Math.floor(seconds / 3600));
    clock = fields.map(n => String(n).padStart(2, "0")).join(":");
  }

  export function update(message) {
    if (message.type === "pong") {
      latency = Math.round(performance.now() - message.value) + " ms";
      return;
    }
    state = message;
    if (speaker) drawing = state.drawing;
    start = state.elapsed == null ? null : Date.now() - state.elapsed;
    tick();
    timer ??= view.setInterval(tick, 500);
  }

  onDestroy(() => view.clearInterval(timer));
</script>

<header>
  <div class="brand flex items-center gap-2">
    <b class="font-semibold tracking-tight">vit</b>
    <Badge variant="secondary">{speaker ? "Speaker" : "Remote"}</Badge>
  </div>
  <div class="tools">
    {#if !speaker}<span id="latency" title="Round trip to the deck">{latency}</span>{/if}
  </div>
  {#if !speaker}
    <Toggle id="aim" variant="outline" disabled={inactive} bind:pressed={tilting}
      title="Aim by tilting your phone. Hold on the slide to aim."
      onPressedChange={async pressed => {
        if (pressed && drawing) drawing = false;
        if (await onTilt?.(pressed) === false) tilting = false;
      }}>Tilt</Toggle>
  {/if}
  <Button id="timer" variant="ghost" aria-label="Reset timer" title="Time the talk from now"
    onclick={() => send("timer")}><time>{clock}</time></Button>
  {#if !speaker}
    <Button id="end" variant="ghost" aria-label="Disconnect" onclick={end}>End</Button>
  {/if}
</header>
<Progress aria-label="Presentation progress" value={parseFloat(state.progress) || 0} />
<section id="slides">
  <main>
    <div class="caption">
      <Button id="position" variant="secondary" size="sm" title="Go to page" disabled={!state.label || state.black}
        onclick={goToPage}>{state.label ? state.label + " / " + state.pages : ""}</Button>
      <strong id="title">{state.title ?? ""}</strong>
    </div>
    <div class="stage">
      <div class="preview rounded-lg ring-1 ring-border" id="current">
        {#if speaker}
          <iframe class="vit-mirror" name="vit-mirror" title="Current slide"></iframe>
        {:else}
          <img alt="Current slide" draggable="false" hidden />
          <!-- SVGElement has no hidden setter; undefined removes the attribute, false would set hidden="false". -->
          <svg id="ink" viewBox={INK_VIEWBOX} preserveAspectRatio="none" hidden={showing ? undefined : ""}></svg>
          <i id="dot" hidden></i>
        {/if}
      </div>
    </div>
    <div class="actions">
      <Toggle id="pen" variant="outline" disabled={inactive} bind:pressed={drawing}
        title={speaker ? "Draw on the slide" : "Draw with a finger or mouse. Apple Pencil always draws."}
        onPressedChange={pressed => {
          if (pressed && tilting) { tilting = false; onTilt?.(false); }
          if (speaker) send("draw");
        }}>Draw</Toggle>
      <Button id="clear" variant="outline" disabled={inactive}
        onclick={() => port.send({ type: "clear", label: state.label })}>Clear</Button>
      <Button id="blank" variant={state.black ? "default" : "outline"} aria-pressed={!!state.black}
        onclick={() => send("blank")}>{state.black ? "Restore" : "Blackout"}</Button>
      <NativeSelect id="speed" class="ml-auto" aria-label="Playback speed" value={state.speed} disabled={state.black}
        onchange={event => send("speed", Number(event.currentTarget.value))}>
        {#each speeds as speed}
          <option value={speed}>{speed}×</option>
        {/each}
        {#if !speeds.includes(state.speed)}
          <option data-custom value={state.speed}>{Number(state.speed.toFixed(2))}×</option>
        {/if}
      </NativeSelect>
    </div>
    {#if !speaker}<p id="motion-hint" role="status"></p>{/if}
  </main>
  <aside>
    <div class="upcoming" hidden={!state.next}>
      <div class="caption" id="upnext">Next · {state.next ?? ""}</div>
      <div class="preview rounded-lg ring-1 ring-border" id="following">
        {#if speaker}
          <iframe class="vit-mirror" name="vit-mirror-ahead" title="Next slide"></iframe>
        {:else}
          <img alt="Next slide" draggable="false" hidden />
        {/if}
      </div>
    </div>
    <div class="script">
      <div class="caption">Speaker notes</div>
      <div class="vit-notes" id="notes">{#if !speaker}{state.notes || "No notes for this page."}{/if}</div>
    </div>
  </aside>
</section>
<footer>
  <Button id="mode" variant="outline" size="lg" disabled={state.black}
    onclick={() => send("mode", showing ? "desk" : "present")}>{showing ? "Desk" : "Present"}</Button>
  <Button id="prev" variant="outline" size="lg" aria-label="Previous" disabled={state.first || state.black}
    onclick={() => send("prev")}><ChevronLeft /></Button>
  <Button id="next" size="lg" disabled={!state.next || state.black} onclick={() => send("next")}>
    Next <ChevronRight />
  </Button>
</footer>
