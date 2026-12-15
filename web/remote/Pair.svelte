<script>
  import ScanQrCode from "@lucide/svelte/icons/scan-qr-code";
  import ChevronDown from "@lucide/svelte/icons/chevron-down";
  import QrCode from "@lucide/svelte/icons/qr-code";
  import X from "@lucide/svelte/icons/x";
  import Button from "../ui/Button.svelte";
  import Card from "../ui/Card.svelte";
  import CardAction from "../ui/CardAction.svelte";
  import CardContent from "../ui/CardContent.svelte";
  import CardDescription from "../ui/CardDescription.svelte";
  import CardFooter from "../ui/CardFooter.svelte";
  import CardHeader from "../ui/CardHeader.svelte";
  import CardTitle from "../ui/CardTitle.svelte";
  import NativeSelect from "../ui/NativeSelect.svelte";
  import Textarea from "../ui/Textarea.svelte";
  import { isHttpUrl } from "./protocol.js";
import * as CodeBlock from "../ui/code-block/index.js";

  let { host, scan, selectCamera, accept, start, disconnect, dismiss } = $props();
  export const ui = $state({
    phase: "start", camera: null, cameras: [], cameraId: "", notice: "", manual: false, input: "", code: "", signaling: false,
  });
  let showing = $derived(ui.phase === "code");
  let receiving = $derived(host ? showing : ui.phase === "start");
  let instructions = $derived({
    start: host ? ["Creating a code…", ""] :
      ["Pair with your Mac", "Join the same Wi-Fi. Press R in the deck, then scan the code on the Mac."],
    code: host
      ? ["Pair a remote", ui.signaling
          ? "Scan with your phone’s camera to connect automatically. Or choose Scan reply below for offline pairing."
          : isHttpUrl(ui.code)
            ? "Scan with your phone’s camera to open " + new URL(ui.code).host + ". Then scan its reply here."
            : "Open vit remote on your phone or tablet. Scan this code there, then scan its reply here."]
      : ["Show this to your Mac", "Choose Scan reply on the PC and hold this code in front of its camera."],
    connecting: [host ? "Connecting…" : "Connecting to your Mac…", ""],
    connected: ["Remote connected", "This device can change slides and see the current and next slide, and your notes."],
    failed: ["Pair again", "Keep both devices on the same network with the remote open."],
  }[ui.phase]);

</script>

<Card>
  <CardHeader>
    <CardTitle>
      <h1 class="flex items-center gap-2"><QrCode size={18} />{instructions[0]}</h1>
    </CardTitle>
    {#if host}
      <CardAction>
        <Button variant="ghost" size="icon-sm" class="dismiss" aria-label="Close" onclick={dismiss}><X /></Button>
      </CardAction>
    {/if}
    {#if instructions[1]}<CardDescription class="hint">{instructions[1]}</CardDescription>{/if}
  </CardHeader>
  <CardContent class="grid gap-3">
    <canvas class="code rounded-lg" aria-label="Pairing QR code" hidden={!showing || ui.camera === "live"}></canvas>
    <video muted playsinline class="rounded-lg" hidden={ui.camera !== "live"}></video>
    {#if ui.camera === "live" && ui.cameras.length > 1}
      <NativeSelect class="camera-select w-full" aria-label="Camera" value={ui.cameraId}
        onchange={event => selectCamera(event.currentTarget.value)}>
        {#each ui.cameras as item}
          <option value={item.id}>{item.label}</option>
        {/each}
      </NativeSelect>
    {/if}
    <p class="notice text-destructive text-sm empty:hidden" role="status">{ui.notice}</p>
    <Button class="scan" hidden={!receiving} onclick={scan}>
      <ScanQrCode />
      {ui.camera ? "Cancel scan" : host ? "Scan reply" : "Scan PC code"}
    </Button>
    {#if host}
      <Button variant="destructive" class="disconnect" hidden={ui.phase !== "connected"} onclick={disconnect}>Disconnect remote</Button>
    {/if}
    <Button class="retry" hidden={ui.phase !== "failed"} onclick={start}>Try again</Button>
    <Button variant="outline" class="reset" hidden={host || !showing} onclick={start}>Scan a different code</Button>
  </CardContent>
  {#if receiving || showing}
    <CardFooter>
      <details class="w-full min-w-0" bind:open={ui.manual}>
        <summary class="flex items-center justify-between text-sm font-medium">
          Pair without a camera <ChevronDown size={16} />
        </summary>
        <div class="sent mt-4 grid min-w-0 gap-2" hidden={!showing}>
          <div class="flex items-center justify-between gap-2">
            <label for="vit-sent">My code</label>
            <CodeBlock.CopyButton value={ui.code} size="icon-sm" class="text-muted-foreground -my-1 -me-1.5" />
          </div>
          <CodeBlock.Root size="sm">
            <CodeBlock.Content id="vit-sent" wrap code={ui.code} class="max-h-24 min-h-16 break-all" />
          </CodeBlock.Root>
        </div>
        <div class="received mt-4 grid gap-2" hidden={!receiving}>
          <label for="vit-received">Code from the other device</label>
          <Textarea id="vit-received" class="max-h-24" rows={2} spellcheck="false" autocapitalize="off" autocomplete="off"
            maxlength={5000} placeholder="Paste code here" bind:value={ui.input} />
          <Button class="apply" onclick={() => accept(ui.input)}>Use code</Button>
        </div>
      </details>
    </CardFooter>
  {/if}
</Card>
