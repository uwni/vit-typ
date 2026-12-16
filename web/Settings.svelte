<script>
  import X from "@lucide/svelte/icons/x";
  import Button from "./ui/Button.svelte";
  import ButtonGroup from "./ui/ButtonGroup.svelte";
  import Card from "./ui/Card.svelte";
  import CardHeader from "./ui/CardHeader.svelte";
  import CardAction from "./ui/CardAction.svelte";
  import CardTitle from "./ui/CardTitle.svelte";
  import CardContent from "./ui/CardContent.svelte";
  import CardFooter from "./ui/CardFooter.svelte";
  import Slider from "./ui/Slider.svelte";
  import { MAX_SPEED, MIN_SPEED } from "./transitions.js";
  import Input from "./ui/Input.svelte";

  let { values, change, reset, clear, close } = $props();

  // The slider writes a snapped value back on mount. Include an off-grid
  // deck default so opening the panel never turns it into a user preference.
  function stops(min, max, step, value) {
    if (value >= min && value <= max && Math.round((value - min) * 100) % Math.round(step * 100) === 0) return step;
    const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => +(min + i * step).toFixed(2));
    return [...ticks, value];
  }
</script>

{#snippet range(key, label, min, max, step, disabled = false)}
  {@const value = values[key].value}
  <div class="vit-row">
    <span>{label}</span>
    <Slider type="single" data-set={key} thumbLabel={label} {disabled}
      min={Math.min(min, value)} max={Math.max(max, value)} step={stops(min, max, step, value)}
      {value} onValueChange={value => change(key, value)} />
    <output data-out={key}>{values[key].text}</output>
  </div>
{/snippet}

{#snippet choices(key, label, options)}
  <div class="vit-row">
    <span>{label}</span>
    <ButtonGroup class="vit-seg" data-set={key} aria-label={label}>
      {#each options as [value, name]}
        {@const selected = values[key].value === value}
        <Button data-value={value} aria-pressed={selected} variant={selected ? "default" : "outline"}
          onclick={() => change(key, value)}>{name}</Button>
      {/each}
    </ButtonGroup>
  </div>
{/snippet}

<Card>
  <CardHeader>
    <CardTitle id="vit-settings-title">Settings</CardTitle>
    <CardAction>
      <Button variant="ghost" size="icon-sm" aria-label="Close" onclick={close}><X /></Button>
    </CardAction>
  </CardHeader>
  <CardContent class="grid gap-5">
    {@render range("speed", "Speed", MIN_SPEED, MAX_SPEED, 0.05)}
    {@render range("trail", "Tracer", 0, 1000, 50, values["trail-mode"].value === "keep")}
    {@render choices("trail-mode", "Trail mode", [["fade", "Fading"], ["keep", "Persistent"]])}
    <div class="vit-row">
      <label for="vit-ink">Laser</label>
      <Input id="vit-ink" type="color" data-set="ink" value={values.ink.value}
        oninput={event => change("ink", event.currentTarget.value)} />
      <output data-out="ink">{values.ink.text}</output>
    </div>
    {@render range("size", "Laser size", 16, 64, 2)}
    {@render choices("theme", "Theme", [["auto", "System"], ["light", "Light"], ["dark", "Dark"]])}
  </CardContent>
  <CardFooter class="justify-between">
    <Button variant="outline" data-act="reset" onclick={reset}>Reset</Button>
    <Button variant="destructive" data-act="clear-strokes" disabled={!values.hasInk} onclick={clear}>Clear page strokes</Button>
  </CardFooter>
</Card>
