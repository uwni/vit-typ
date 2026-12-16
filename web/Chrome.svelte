<script>
  import Download from "@lucide/svelte/icons/download";
  import Expand from "@lucide/svelte/icons/expand";
  import Grid from "@lucide/svelte/icons/grid-2x2";
  import Laser from "@lucide/svelte/icons/laser";
  import Monitor from "@lucide/svelte/icons/monitor";
  import Notes from "@lucide/svelte/icons/notebook-text";
  import Play from "@lucide/svelte/icons/play";
  import Shrink from "@lucide/svelte/icons/shrink";
  import Sliders from "@lucide/svelte/icons/sliders-horizontal";
  import Smartphone from "@lucide/svelte/icons/smartphone";
  import X from "@lucide/svelte/icons/x";
  import Button from "./ui/Button.svelte";
  import Card from "./ui/Card.svelte";
  import CardHeader from "./ui/CardHeader.svelte";
  import CardAction from "./ui/CardAction.svelte";
  import CardTitle from "./ui/CardTitle.svelte";
  import CardContent from "./ui/CardContent.svelte";
  import CardFooter from "./ui/CardFooter.svelte";
  import Kbd from "./ui/Kbd.svelte";
  import Settings from "./Settings.svelte";

  let { speaker, actions, pdf, about, change, remoteHelp } = $props();
  export const elements = $state({});
  export const tools = $state({ count: "", mode: "desk", laser: false, fullscreen: false, remote: "idle" });
  let settings = $state.raw(null);
  export function updateSettings(values) { settings = values; }
  export function updateDeck(link, info) { pdf = link; about = info; }

  const shortcuts = [
    ["→ ↓ PageDown Space Enter n j", "Next step, frame or page"],
    ["← ↑ PageUp Backspace p k", "Previous"],
    ["Home End", "First or last page"],
    ["1–9", "Go to page"], ["o a", "Overview"], ["Esc Enter", "Desk or present"],
    ["f", "Full screen"], ["l", "Laser pointer"], ["c", "Clear page strokes"],
    ["s", "Speaker view"], ["r", null], ["b .", "Black screen"],
    ["- = 0", "Slower, faster or normal speed"], [",", "Settings"], ["?", "Keyboard shortcuts"],
  ];
</script>

{#snippet tool(act, Icon, title, pressed = undefined)}
  <Button size="icon" variant={pressed ? "secondary" : "ghost"} data-act={act} {title}
    aria-label={title} aria-pressed={pressed} disabled={act === "remote" && tools.remote === "loading"}
    onclick={event => { event.stopPropagation(); actions[act](); }}>
    <Icon />
  </Button>
{/snippet}

<div class="vit-ui vit-bar" bind:this={elements.bar}>
  <div class="vit-count">{tools.count}</div>
  {#if !speaker}
    {@render tool("desk", tools.mode === "desk" ? Play : Monitor, tools.mode === "desk" ? "Present (Enter)" : "Desk (Esc)")}
    {@render tool("overview", Grid, "Overview (o)", tools.mode === "overview")}
  {/if}
  {@render tool("laser", Laser, "Laser pointer (l)", tools.laser)}
  {#if !speaker}
    {@render tool("speaker", Notes, "Speaker view (s)")}
    {#if actions.remote}
      {@render tool("remote", Smartphone, tools.remote === "connected" ? "Remote connected (r)" : "Pair remote (r)", tools.remote === "connected")}
    {/if}
  {/if}
  {@render tool("settings", Sliders, "Settings (,)")}
  {#if pdf}
    <Button variant="ghost" size="icon" class="vit-dl" download href={pdf} target="_blank" rel="noopener"
      title="Download PDF" aria-label="Download PDF" onclick={event => event.stopPropagation()}><Download /></Button>
  {/if}
  {@render tool("full", tools.fullscreen ? Shrink : Expand, tools.fullscreen ? "Exit full screen (f)" : "Full screen (f)")}
</div>

<dialog class="vit-ui vit-help" bind:this={elements.help} aria-labelledby="vit-keys">
  <Card>
    <CardHeader>
      <CardTitle id="vit-keys">Keyboard shortcuts</CardTitle>
      <CardAction>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onclick={() => elements.help.close()}><X /></Button>
      </CardAction>
    </CardHeader>
    <CardContent>
      <table class="w-full text-sm">
        <tbody>
          {#each shortcuts as [keys, label]}
            {#if label || remoteHelp}
              <tr>
                <td class="py-1 pr-3"><div class="flex flex-wrap gap-1">
                  {#each keys.split(" ") as key}<Kbd>{key}</Kbd>{/each}
                </div></td>
                <td class="py-1">{label ?? remoteHelp}</td>
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>
    </CardContent>
    <CardFooter class="text-xs text-muted-foreground">{about}</CardFooter>
  </Card>
</dialog>

<dialog class="vit-ui vit-settings" bind:this={elements.panel} aria-labelledby="vit-settings-title"
  onkeydown={event => event.stopPropagation()}>
  {#if settings}
    <Settings values={settings} {change} reset={actions.reset} clear={actions.clear} close={() => elements.panel.close()} />
  {/if}
</dialog>
